from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.services.ai_service import (
    AIService,
    build_reference_url,
    detect_intent,
    extract_candidate_terms,
    get_ai_service,
)


class FakeAINeo4jDatabase:
    """Deterministic Neo4j mock returning real-shaped EGFR/Gefitinib/Lung carcinoma graph records."""

    async def ensure_connected(self):
        return self

    async def execute_read(self, query: str, parameters: dict | None = None) -> list[dict]:
        params = parameters or {}
        if "CONTAINS $term" in query:
            term = str(params.get("term", ""))
            if "egfr" in term:
                return [
                    {
                        "labels": ["Gene"],
                        "props": {
                            "gene_id": "ENSG00000146648",
                            "symbol": "EGFR",
                            "name": "Epidermal growth factor receptor",
                            "data_origin": "sample_csv",
                        },
                    }
                ]
            return []

        if "MATCH (c:Gene {gene_id: $entity_id}) RETURN" in query:
            return [
                {
                    "labels": ["Gene"],
                    "props": {
                        "gene_id": "ENSG00000146648",
                        "symbol": "EGFR",
                        "name": "Epidermal growth factor receptor",
                        "data_origin": "sample_csv",
                    },
                }
            ]

        if "MATCH (c:Gene {gene_id: $entity_id})-[r:ASSOCIATED_WITH|TARGETS]-(other)" in query:
            return [
                {
                    "rel_id": "r1",
                    "rel_type": "ASSOCIATED_WITH",
                    "rel_props": {
                        "evidence_source": "Open Targets",
                        "evidence_type": "somatic_mutation",
                        "confidence_score": 0.89,
                        "publication_ref": "PMID:15118073",
                        "last_updated": "2026-12-10",
                        "data_origin": "sample_csv",
                    },
                    "src_labels": ["Gene"],
                    "src_props": {"gene_id": "ENSG00000146648", "symbol": "EGFR", "data_origin": "sample_csv"},
                    "dst_labels": ["Disease"],
                    "dst_props": {"disease_id": "EFO_0001071", "disease_name": "Lung carcinoma", "data_origin": "sample_csv"},
                    "other_labels": ["Disease"],
                    "other_props": {"disease_id": "EFO_0001071", "disease_name": "Lung carcinoma", "data_origin": "sample_csv"},
                },
                {
                    "rel_id": "r2",
                    "rel_type": "TARGETS",
                    "rel_props": {
                        "evidence_source": "ChEMBL",
                        "evidence_type": "inhibitor",
                        "confidence_score": 0.98,
                        "publication_ref": "PMID:12142006",
                        "last_updated": "2026-12-10",
                        "data_origin": "sample_csv",
                    },
                    "src_labels": ["Drug"],
                    "src_props": {"drug_id": "CHEMBL939", "drug_name": "Gefitinib", "data_origin": "sample_csv"},
                    "dst_labels": ["Gene"],
                    "dst_props": {"gene_id": "ENSG00000146648", "symbol": "EGFR", "data_origin": "sample_csv"},
                    "other_labels": ["Drug"],
                    "other_props": {"drug_id": "CHEMBL939", "drug_name": "Gefitinib", "data_origin": "sample_csv"},
                },
            ]
        return []


def test_nlp_helpers_and_reference_urls() -> None:
    """Verify intent classification, entity extraction, and PubMed/ChEMBL URL generation."""
    assert detect_intent("Which drugs target EGFR?") == "drug_gene_target"
    terms = extract_candidate_terms("What diseases are associated with EGFR?")
    assert "EGFR" in terms
    assert build_reference_url("PMID:15118073", "ENSG00000146648", "EFO_0001071") == (
        "https://pubmed.ncbi.nlm.nih.gov/15118073/"
    )


def test_ai_ask_grounded_and_missing_evidence() -> None:
    """AI Q&A uses retrieved Neo4j evidence and refuses to fabricate when none is found."""
    fake_service = AIService(neo4j_db=FakeAINeo4jDatabase(), settings=get_settings())  # type: ignore[arg-type]
    app.dependency_overrides[get_ai_service] = lambda: fake_service
    try:
        client = TestClient(app)

        res = client.post("/api/ai/ask", json={"question": "Which drugs target EGFR?"})
        assert res.status_code == 200
        body = res.json()
        assert body["evidence_found"] is True
        assert body["mode"] == "evidence_synthesizer"
        assert "Gefitinib" in body["answer"]
        assert len(body["evidence"]) == 2
        assert any("pubmed.ncbi.nlm.nih.gov" in ev["reference_url"] for ev in body["evidence"])

        missing = client.post(
            "/api/ai/ask",
            json={"question": "What diseases are linked to NONEXISTENTGENE999?"},
        )
        assert missing.status_code == 200
        miss_body = missing.json()
        assert miss_body["evidence_found"] is False
        assert miss_body["mode"] == "no_evidence"
        assert "No supporting information was retrieved" in miss_body["answer"]
    finally:
        app.dependency_overrides.clear()


def test_ai_summarize_displayed_graph() -> None:
    """POST /api/ai/summarize summarizes passed nodes and edges accurately."""
    fake_service = AIService(neo4j_db=FakeAINeo4jDatabase(), settings=get_settings())  # type: ignore[arg-type]
    app.dependency_overrides[get_ai_service] = lambda: fake_service
    try:
        client = TestClient(app)
        payload = {
            "nodes": [
                {"id": "ENSG00000146648", "entity_type": "Gene", "label": "EGFR", "data_origin": "sample_csv", "properties": {}},
                {"id": "EFO_0001071", "entity_type": "Disease", "label": "Lung carcinoma", "data_origin": "sample_csv", "properties": {}},
                {"id": "CHEMBL939", "entity_type": "Drug", "label": "Gefitinib", "data_origin": "sample_csv", "properties": {}},
            ],
            "edges": [
                {
                    "id": "e1",
                    "source": "ENSG00000146648",
                    "target": "EFO_0001071",
                    "source_type": "Gene",
                    "target_type": "Disease",
                    "relationship_type": "ASSOCIATED_WITH",
                    "evidence_source": "Open Targets",
                    "confidence_score": 0.89,
                    "publication_ref": "PMID:15118073",
                    "data_origin": "sample_csv",
                }
            ],
        }
        res = client.post("/api/ai/summarize", json=payload)
        assert res.status_code == 200
        data = res.json()
        assert data["total_nodes"] == 3
        assert data["total_edges"] == 1
        assert "3 nodes" in data["summary"]
        assert "PMID:15118073" in data["references"]
    finally:
        app.dependency_overrides.clear()
