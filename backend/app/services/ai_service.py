import asyncio
import json
import logging
import re
from collections import Counter
from typing import Any

import httpx
from fastapi import Depends
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from app.config import Settings, get_settings
from app.database.neo4j_db import Neo4jDatabase, get_neo4j_db
from app.models.ai import (
    AIAskResponse,
    AISummarizeRequest,
    AISummarizeResponse,
    EvidenceReference,
)
from app.models.graph import GraphEdgeResponse, GraphNodeResponse
from app.services.graph_service import GraphService

logger = logging.getLogger("biograph_ai.ai")

NLP_STOPWORDS = {
    "what", "which", "who", "whom", "where", "when", "why", "how", "is", "are", "was",
    "were", "be", "been", "being", "have", "has", "had", "do", "does", "did", "the", "a",
    "an", "and", "or", "of", "in", "on", "to", "for", "with", "between", "about", "from",
    "explain", "describe", "show", "tell", "me", "list", "find", "compare", "summarize",
    "summary", "relationship", "relationships", "association", "associations", "associated",
    "connected", "connection", "connections", "network", "knowledge", "graph", "displayed",
    "gene", "genes", "disease", "diseases", "drug", "drugs", "target", "targets",
    "targeting", "indicated", "indication", "indications", "please", "can", "you",
}


def detect_intent(question: str) -> str:
    """Classify the biomedical question intent using keyword rules."""
    q = question.lower()
    if "summarize" in q or "summary" in q or "overview" in q:
        return "graph_summary"
    if "compare" in q or "difference" in q or "versus" in q or " vs " in q:
        return "relationship_comparison"
    if ("drug" in q or "target" in q or "inhibitor" in q) and ("disease" in q or "cancer" in q or "diabetes" in q):
        return "drug_gene_disease_network"
    if "drug" in q or "target" in q or "targets" in q:
        return "drug_gene_target"
    if "indicated" in q or "indication" in q or "treat" in q:
        return "drug_disease_indication"
    if "disease" in q or "associated" in q or "cancer" in q or "diabetes" in q:
        return "gene_disease_association"
    return "general_biomedical_qa"


def extract_candidate_terms(question: str) -> list[str]:
    """Extract biomedical entity tokens and multi-word phrases from a natural-language question."""
    cleaned = re.sub(r"[^\w\s:-]", " ", question)
    tokens = [tok.strip() for tok in cleaned.split() if tok.strip()]
    content_tokens = [tok for tok in tokens if tok.lower() not in NLP_STOPWORDS and len(tok) >= 2]

    candidates: list[str] = []
    seen: set[str] = set()

    def _add(term: str) -> None:
        key = term.lower()
        if key and key not in seen:
            seen.add(key)
            candidates.append(term)

    # Prioritize explicit IDs and uppercase gene symbols first
    for tok in content_tokens:
        if tok.isupper() or tok.upper().startswith(("ENSG", "CHEMBL", "EFO", "MONDO")):
            _add(tok)

    # Add 2-gram and 3-gram phrases for multi-word diseases like "breast cancer" or "lung carcinoma"
    for n in (3, 2):
        for idx in range(len(content_tokens) - n + 1):
            _add(" ".join(content_tokens[idx : idx + n]))

    for tok in content_tokens:
        _add(tok)

    return candidates[:12]


def build_reference_url(pub_ref: str, source_id: str, target_id: str) -> str:
    """Build a verifiable official reference URL from PubMed, Open Targets, or ChEMBL IDs."""
    ref = (pub_ref or "").strip()
    if ref.upper().startswith("PMID:"):
        pmid = ref.split(":", 1)[1].strip()
        if pmid.isdigit():
            return f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/"
    for eid in (source_id, target_id):
        upper = (eid or "").upper()
        if upper.startswith("CHEMBL"):
            return f"https://www.ebi.ac.uk/chembl/compound_report_card/{upper}/"
        if upper.startswith("ENSG"):
            return f"https://platform.opentargets.org/target/{upper}"
        if upper.startswith(("EFO_", "MONDO_")):
            return f"https://platform.opentargets.org/disease/{upper}"
    return ""


def rank_edges_with_tfidf(
    question: str,
    edges: list[GraphEdgeResponse],
    node_labels: dict[str, str],
    top_k: int = 20,
) -> list[GraphEdgeResponse]:
    """Use scikit-learn TF-IDF + cosine similarity to rank retrieved relationships by relevance."""
    if len(edges) <= 1:
        return edges

    corpus = [
        " ".join(
            [
                node_labels.get(edge.source, edge.source),
                edge.source,
                edge.source_type,
                edge.relationship_type.replace("_", " "),
                node_labels.get(edge.target, edge.target),
                edge.target,
                edge.target_type,
                edge.evidence_source,
                edge.evidence_type,
            ]
        )
        for edge in edges
    ]
    try:
        vectorizer = TfidfVectorizer(stop_words="english")
        matrix = vectorizer.fit_transform([question] + corpus)
        sims = cosine_similarity(matrix[0:1], matrix[1:]).flatten()
        ranked = sorted(
            zip(edges, sims),
            key=lambda pair: (round(float(pair[1]), 4), pair[0].confidence_score or 0.0),
            reverse=True,
        )
        return [edge for edge, _score in ranked[:top_k]]
    except ValueError:
        return edges[:top_k]


class AIService:
    """Evidence-grounded NLP, Neo4j retrieval, and AI explanation orchestrator."""

    def __init__(self, neo4j_db: Neo4jDatabase, settings: Settings) -> None:
        self.neo4j_db = neo4j_db
        self.graph_service = GraphService(neo4j_db)
        self.settings = settings

    async def _call_llm(self, system_prompt: str, user_prompt: str) -> str | None:
        """
        Optionally call an OpenAI-compatible or Gemini LLM API when LLM_API_KEY is configured.
        Returns None cleanly if unconfigured or on transient failure so deterministic fallback runs.
        """
        api_key = self.settings.llm_api_key.strip()
        provider = self.settings.llm_provider.strip().lower()
        if not api_key or provider == "none":
            return None

        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(25.0)) as client:
                if provider == "gemini":
                    url = (
                        f"https://generativelanguage.googleapis.com/v1beta/models/"
                        f"{self.settings.llm_model}:generateContent"
                    )
                    resp = await client.post(
                        url,
                        params={"key": api_key},
                        json={
                            "systemInstruction": {"parts": [{"text": system_prompt}]},
                            "contents": [{"parts": [{"text": user_prompt}]}],
                            "generationConfig": {"temperature": 0.2},
                        },
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    return data["candidates"][0]["content"]["parts"][0]["text"]

                url = f"{self.settings.llm_base_url.rstrip('/')}/chat/completions"
                resp = await client.post(
                    url,
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": self.settings.llm_model,
                        "temperature": 0.2,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                    },
                )
                resp.raise_for_status()
                data = resp.json()
                return data["choices"][0]["message"]["content"]
        except Exception as exc:
            logger.warning("External LLM request failed; using evidence synthesizer: %s", exc)
            return None

    async def ask_question(self, question: str, limit: int = 25) -> AIAskResponse:
        """Execute NLP entity extraction -> Neo4j retrieval -> TF-IDF ranking -> explanation."""
        intent = detect_intent(question)
        extracted_terms = extract_candidate_terms(question)

        matched_nodes_map: dict[str, GraphNodeResponse] = {}
        edges_map: dict[str, GraphEdgeResponse] = {}

        # Step 1: Query Neo4j concurrently for nodes matching extracted phrases/symbols
        if extracted_terms:
            hit_lists = await asyncio.gather(
                *(self.graph_service.search_nodes(query=term, limit=5) for term in extracted_terms)
            )
            for hits in hit_lists:
                for hit in hits:
                    matched_nodes_map[hit.id] = hit

        # Step 2: Expand 1-hop neighborhoods around matched entities concurrently
        seed_nodes = list(matched_nodes_map.values())[:6]
        if seed_nodes:
            subgraphs = await asyncio.gather(
                *(
                    self.graph_service.get_entity_subgraph(
                        entity_type=node.entity_type, entity_id=node.id, limit=limit
                    )
                    for node in seed_nodes
                )
            )
            for subgraph in subgraphs:
                for n in subgraph.nodes:
                    matched_nodes_map[n.id] = n
                for e in subgraph.edges:
                    edges_map[e.id] = e

        # Step 3: If no specific node matched (e.g., general overview question), inspect overview
        if not matched_nodes_map and intent == "graph_summary":
            overview = await self.graph_service.get_overview_graph(limit=limit)
            for n in overview.nodes:
                matched_nodes_map[n.id] = n
            for e in overview.edges:
                edges_map[e.id] = e

        matched_nodes = list(matched_nodes_map.values())
        node_labels = {n.id: n.label for n in matched_nodes}
        ranked_edges = await asyncio.to_thread(
            rank_edges_with_tfidf,
            question=question,
            edges=list(edges_map.values()),
            node_labels=node_labels,
            top_k=limit,
        )

        evidence: list[EvidenceReference] = [
            EvidenceReference(
                relationship_type=e.relationship_type,
                source_id=e.source,
                source_label=node_labels.get(e.source, e.source),
                source_type=e.source_type,
                target_id=e.target,
                target_label=node_labels.get(e.target, e.target),
                target_type=e.target_type,
                evidence_source=e.evidence_source,
                evidence_type=e.evidence_type,
                confidence_score=e.confidence_score,
                publication_ref=e.publication_ref,
                reference_url=build_reference_url(e.publication_ref, e.source, e.target),
                data_origin=e.data_origin,
            )
            for e in ranked_edges
        ]

        if not matched_nodes and not evidence:
            return AIAskResponse(
                question=question,
                detected_intent=intent,
                extracted_entities=extracted_terms,
                matched_nodes=[],
                evidence=[],
                evidence_found=False,
                mode="no_evidence",
                answer=(
                    "No supporting information was retrieved from the Neo4j knowledge graph for "
                    f"your question (extracted terms: {', '.join(extracted_terms) or 'none'}). "
                    "Please search for the relevant Gene, Disease, or Drug first (or load the "
                    "sample CSV dataset) so verified records exist in Neo4j."
                ),
            )

        context_payload = {
            "question": question,
            "intent": intent,
            "nodes": [
                {
                    "id": n.id,
                    "type": n.entity_type,
                    "label": n.label,
                    "description": n.properties.get("description") or n.properties.get("mechanism") or "",
                    "data_origin": n.data_origin,
                }
                for n in matched_nodes[:20]
            ],
            "evidence": [ev.model_dump() for ev in evidence],
        }
        system_prompt = (
            "You are a biomedical knowledge graph research assistant. Answer strictly using the "
            "retrieved Neo4j nodes and evidence JSON provided. Never invent drug targets, disease "
            "associations, scores, or publications. Never claim an association score proves causation. "
            "Cite source IDs, evidence sources, and publication references when present."
        )
        llm_answer = await self._call_llm(
            system_prompt=system_prompt,
            user_prompt=f"Retrieved Neo4j context:\n{json.dumps(context_payload, indent=2)}",
        )

        if llm_answer:
            return AIAskResponse(
                question=question,
                detected_intent=intent,
                extracted_entities=extracted_terms,
                matched_nodes=matched_nodes,
                evidence=evidence,
                answer=llm_answer,
                mode="llm",
                evidence_found=True,
            )

        # Deterministic strictly evidence-grounded explanation
        lines: list[str] = []
        primary_labels = ", ".join(f"{n.label} ({n.entity_type}: {n.id})" for n in matched_nodes[:6])
        lines.append(f"Retrieved Neo4j entities: {primary_labels}.")

        if not evidence:
            lines.append(
                "No connecting relationships (ASSOCIATED_WITH, TARGETS, or INDICATED_FOR) were "
                "retrieved in Neo4j for these entities yet."
            )
        else:
            assoc = [ev for ev in evidence if ev.relationship_type == "ASSOCIATED_WITH"]
            targets = [ev for ev in evidence if ev.relationship_type == "TARGETS"]
            indications = [ev for ev in evidence if ev.relationship_type == "INDICATED_FOR"]

            if assoc:
                lines.append("\nGene–Disease Associations (ASSOCIATED_WITH):")
                for ev in assoc[:8]:
                    score_txt = f" | score={ev.confidence_score}" if ev.confidence_score is not None else ""
                    pub_txt = f" | ref={ev.publication_ref}" if ev.publication_ref else ""
                    lines.append(
                        f"- {ev.source_label} -> {ev.target_label} "
                        f"[{ev.evidence_source}{score_txt}{pub_txt}; {ev.data_origin}]"
                    )
            if targets:
                lines.append("\nDrug–Gene Targets (TARGETS):")
                for ev in targets[:8]:
                    score_txt = f" | score={ev.confidence_score}" if ev.confidence_score is not None else ""
                    pub_txt = f" | ref={ev.publication_ref}" if ev.publication_ref else ""
                    lines.append(
                        f"- {ev.source_label} targets {ev.target_label} "
                        f"[{ev.evidence_source}{score_txt}{pub_txt}; {ev.data_origin}]"
                    )
            if indications:
                lines.append("\nDrug–Disease Indications (INDICATED_FOR):")
                for ev in indications[:8]:
                    score_txt = f" | score={ev.confidence_score}" if ev.confidence_score is not None else ""
                    pub_txt = f" | ref={ev.publication_ref}" if ev.publication_ref else ""
                    lines.append(
                        f"- {ev.source_label} indicated for {ev.target_label} "
                        f"[{ev.evidence_source}{score_txt}{pub_txt}; {ev.data_origin}]"
                    )

        return AIAskResponse(
            question=question,
            detected_intent=intent,
            extracted_entities=extracted_terms,
            matched_nodes=matched_nodes,
            evidence=evidence,
            answer="\n".join(lines),
            mode="evidence_synthesizer",
            evidence_found=True,
        )

    async def summarize_graph(self, req: AISummarizeRequest) -> AISummarizeResponse:
        """Generate an evidence-grounded summary for a displayed subgraph or Neo4j overview."""
        nodes = req.nodes
        edges = req.edges

        if not nodes and req.entity_type and req.entity_id:
            subgraph = await self.graph_service.get_entity_subgraph(
                entity_type=req.entity_type, entity_id=req.entity_id
            )
            nodes = subgraph.nodes
            edges = subgraph.edges
        elif not nodes:
            overview = await self.graph_service.get_overview_graph(limit=60)
            nodes = overview.nodes
            edges = overview.edges

        node_counts = Counter(n.entity_type for n in nodes)
        rel_counts = Counter(e.relationship_type for e in edges)
        node_lookup = {n.id: n for n in nodes}

        degree_counter: Counter[str] = Counter()
        refs: list[str] = []
        seen_refs: set[str] = set()
        for e in edges:
            degree_counter[e.source] += 1
            degree_counter[e.target] += 1
            for r in (e.publication_ref, e.evidence_source):
                if r and r not in seen_refs:
                    seen_refs.add(r)
                    refs.append(r)

        hub_entities = [
            {
                "id": nid,
                "label": node_lookup[nid].label if nid in node_lookup else nid,
                "entity_type": node_lookup[nid].entity_type if nid in node_lookup else "Unknown",
                "connections": count,
            }
            for nid, count in degree_counter.most_common(5)
        ]

        if not nodes:
            return AISummarizeResponse(
                summary="No nodes or relationships are currently available in Neo4j to summarize.",
                mode="no_evidence",
                total_nodes=0,
                total_edges=0,
                node_breakdown={},
                relationship_breakdown={},
                hub_entities=[],
                references=[],
            )

        summary_context = {
            "total_nodes": len(nodes),
            "total_edges": len(edges),
            "node_breakdown": dict(node_counts),
            "relationship_breakdown": dict(rel_counts),
            "hub_entities": hub_entities,
            "sample_edges": [
                {
                    "source": node_lookup[e.source].label if e.source in node_lookup else e.source,
                    "type": e.relationship_type,
                    "target": node_lookup[e.target].label if e.target in node_lookup else e.target,
                    "score": e.confidence_score,
                    "source_db": e.evidence_source,
                    "pub": e.publication_ref,
                }
                for e in edges[:15]
            ],
        }
        llm_summary = await self._call_llm(
            system_prompt=(
                "Summarize the biomedical knowledge graph strictly using the provided nodes, "
                "relationship counts, hubs, and evidence. Do not invent entities or causal claims."
            ),
            user_prompt=json.dumps(summary_context, indent=2),
        )

        if llm_summary:
            summary_text = llm_summary
            mode = "llm"
        else:
            mode = "evidence_synthesizer"
            parts = [
                f"This knowledge graph contains {len(nodes)} nodes "
                f"({node_counts.get('Gene', 0)} Genes, {node_counts.get('Disease', 0)} Diseases, "
                f"{node_counts.get('Drug', 0)} Drugs) connected by {len(edges)} directed relationships "
                f"({rel_counts.get('ASSOCIATED_WITH', 0)} ASSOCIATED_WITH, "
                f"{rel_counts.get('TARGETS', 0)} TARGETS, "
                f"{rel_counts.get('INDICATED_FOR', 0)} INDICATED_FOR)."
            ]
            if hub_entities:
                hubs_str = ", ".join(
                    f"{h['label']} ({h['entity_type']}, {h['connections']} links)"
                    for h in hub_entities[:3]
                )
                parts.append(f"Most connected hub entities: {hubs_str}.")
            scored = [e for e in edges if e.confidence_score is not None]
            if scored:
                top_edge = max(scored, key=lambda e: e.confidence_score or 0.0)
                src_name = node_lookup[top_edge.source].label if top_edge.source in node_lookup else top_edge.source
                dst_name = node_lookup[top_edge.target].label if top_edge.target in node_lookup else top_edge.target
                parts.append(
                    f"Highest-scored relationship in view: {src_name} -[{top_edge.relationship_type}]-> "
                    f"{dst_name} (score: {top_edge.confidence_score}, source: {top_edge.evidence_source})."
                )
            summary_text = " ".join(parts)

        return AISummarizeResponse(
            summary=summary_text,
            mode=mode,
            total_nodes=len(nodes),
            total_edges=len(edges),
            node_breakdown=dict(node_counts),
            relationship_breakdown=dict(rel_counts),
            hub_entities=hub_entities,
            references=refs[:12],
        )


def get_ai_service(
    neo4j_db: Neo4jDatabase = Depends(get_neo4j_db),
    settings: Settings = Depends(get_settings),
) -> AIService:
    """FastAPI dependency returning an AIService instance."""
    return AIService(neo4j_db=neo4j_db, settings=settings)
