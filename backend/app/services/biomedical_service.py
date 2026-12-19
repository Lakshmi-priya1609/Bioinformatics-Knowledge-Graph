import asyncio
import logging
import re
from datetime import datetime, timezone
from typing import Any

from fastapi import Depends, HTTPException, status

from app.database.neo4j_db import Neo4jDatabase, get_neo4j_db
from app.models.biomedical import (
    BioactivityItem,
    DiseaseDetailResponse,
    DiseaseSearchHit,
    DrugDetailResponse,
    DrugIndicationItem,
    DrugSearchHit,
    DrugTargetItem,
    GeneDetailResponse,
    GeneSearchHit,
    RelatedDiseaseItem,
    RelatedDrugItem,
    RelatedGeneItem,
)
from app.models.graph import DiseaseNode, DrugNode, GeneNode, RelationshipCreate
from app.services.biomedical_apis import BiomedicalAPIClient
from app.services.graph_service import GraphService
from app.utils.normalizer import (
    TAXON_NAMES,
    clean_text,
    deduplicate_records,
    format_clinical_stage,
    normalize_disease_id,
    normalize_drug_id,
)

def _validate_safe_identifier(value: str, label: str = "identifier") -> str:
    """Reject URL path-traversal characters, query delimiters, and empty inputs cleanly."""
    clean = clean_text(value)
    if not clean or any(tok in clean for tok in ("/", "\\", "..", "?", "#")):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid {label} format.",
        )
    return clean


logger = logging.getLogger("biograph_ai.biomedical")


def _extract_ensembl_id(hit: dict[str, Any]) -> str:
    """Extract Ensembl gene ID whether MyGene returns a dict or a list of dicts."""
    ensembl = hit.get("ensembl")
    if isinstance(ensembl, dict):
        return clean_text(ensembl.get("gene"))
    if isinstance(ensembl, list):
        for item in ensembl:
            if isinstance(item, dict) and item.get("gene"):
                return clean_text(item["gene"])
    return ""


def _extract_uniprot_id(hit: dict[str, Any]) -> str:
    """Extract primary Swiss-Prot UniProt accession from a MyGene hit."""
    uniprot = hit.get("uniprot")
    if not isinstance(uniprot, dict):
        return ""
    swiss_prot = uniprot.get("Swiss-Prot")
    if isinstance(swiss_prot, str):
        return clean_text(swiss_prot)
    if isinstance(swiss_prot, list) and swiss_prot:
        return clean_text(swiss_prot[0])
    return ""


def _extract_uniprot_function(entry: dict[str, Any] | None) -> str:
    """Extract protein function description text from a UniProtKB JSON entry."""
    if not entry:
        return ""
    parts: list[str] = []
    for comment in entry.get("comments", []):
        if comment.get("commentType") == "FUNCTION":
            for text_obj in comment.get("texts", []):
                val = clean_text(text_obj.get("value"))
                if val:
                    parts.append(val)
    return " ".join(parts)


class BiomedicalService:
    """Coordinates live biomedical API retrieval, normalization, and Neo4j persistence."""

    def __init__(self, api_client: BiomedicalAPIClient, neo4j_db: Neo4jDatabase) -> None:
        self.api = api_client
        self.neo4j_db = neo4j_db
        self.graph_service = GraphService(neo4j_db)

    async def _try_save_to_graph(self, save_coro) -> tuple[bool, str]:
        """Persist normalized records when Neo4j is configured, without breaking API search if offline."""
        if not self.neo4j_db.settings.is_neo4j_configured:
            return False, "Neo4j not configured in backend/.env; returned live API data only."
        try:
            await self.neo4j_db.ensure_connected()
            await self.neo4j_db.init_constraints()
            await save_coro()
            return True, "Normalized entity and relationships saved to Neo4j (data_origin='live_api')."
        except Exception as exc:
            logger.warning("Could not persist live API data to Neo4j: %s", exc)
            return False, f"Returned live API data; Neo4j save skipped ({exc})."

    # ---------------- GENE ----------------
    async def search_genes(self, query: str, limit: int = 10) -> list[GeneSearchHit]:
        """Search genes using MyGene.info with Open Targets fallback, normalized and deduplicated."""
        hits = await self.api.search_mygene(query, size=limit)
        raw_records: list[dict[str, Any]] = []
        for hit in hits:
            ensembl_id = _extract_ensembl_id(hit)
            symbol = clean_text(hit.get("symbol"))
            entrez_id = clean_text(hit.get("entrezgene"))
            gene_id = ensembl_id or (f"NCBIGENE:{entrez_id}" if entrez_id else symbol)
            if not gene_id or not symbol:
                continue
            taxid = hit.get("taxid")
            organism = TAXON_NAMES.get(taxid, f"Taxon {taxid}" if taxid else "Homo sapiens")
            raw_records.append(
                {
                    "gene_id": gene_id,
                    "symbol": symbol,
                    "name": clean_text(hit.get("name"), default=symbol),
                    "entrez_id": entrez_id,
                    "uniprot_id": _extract_uniprot_id(hit),
                    "organism": organism,
                    "source": "MyGene.info",
                    "data_origin": "live_api",
                }
            )

        if not raw_records:
            ot_hits = await self.api.search_opentargets(query, ["target"], size=limit)
            for hit in ot_hits:
                raw_records.append(
                    {
                        "gene_id": clean_text(hit.get("id")),
                        "symbol": clean_text(hit.get("name")),
                        "name": clean_text(hit.get("description"), default=clean_text(hit.get("name"))),
                        "entrez_id": "",
                        "uniprot_id": "",
                        "organism": "Homo sapiens",
                        "source": "Open Targets Platform",
                        "data_origin": "live_api",
                    }
                )

        deduped = deduplicate_records(raw_records, "gene_id")
        return [GeneSearchHit(**item) for item in deduped[:limit]]

    async def get_gene_detail(
        self, gene_identifier: str, save_to_graph: bool = True
    ) -> GeneDetailResponse:
        """Retrieve normalized gene details, UniProt function, diseases, and drugs; save to Neo4j."""
        identifier = _validate_safe_identifier(gene_identifier, "gene identifier")
        mygene_hits = await self.api.search_mygene(identifier, size=5)
        matched_hit = None
        upper_id = identifier.upper()
        for hit in mygene_hits:
            if (
                _extract_ensembl_id(hit).upper() == upper_id
                or clean_text(hit.get("symbol")).upper() == upper_id
                or clean_text(hit.get("entrezgene")) == identifier
            ):
                matched_hit = hit
                break
        if matched_hit is None and mygene_hits:
            matched_hit = mygene_hits[0]

        ensembl_id = _extract_ensembl_id(matched_hit) if matched_hit else (
            upper_id if upper_id.startswith("ENSG") else ""
        )
        if not ensembl_id:
            ot_hits = await self.api.search_opentargets(identifier, ["target"], size=1)
            if ot_hits:
                ensembl_id = clean_text(ot_hits[0].get("id"))

        uniprot_id = _extract_uniprot_id(matched_hit) if matched_hit else ""
        if ensembl_id and uniprot_id:
            ot_target, uniprot_entry = await asyncio.gather(
                self.api.fetch_opentargets_target(ensembl_id, disease_limit=15),
                self.api.fetch_uniprot_entry(uniprot_id),
            )
        else:
            ot_target = (
                await self.api.fetch_opentargets_target(ensembl_id, disease_limit=15)
                if ensembl_id
                else None
            )
            uniprot_entry = await self.api.fetch_uniprot_entry(uniprot_id) if uniprot_id else None

        if matched_hit is None and ot_target is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Gene '{gene_identifier}' was not found in MyGene.info or Open Targets.",
            )

        uniprot_function = _extract_uniprot_function(uniprot_entry)

        sources: list[str] = []
        if matched_hit:
            sources.append("MyGene.info")
        if ot_target:
            sources.append("Open Targets Platform")
        if uniprot_entry:
            sources.append("UniProtKB")

        symbol = clean_text(
            (ot_target or {}).get("approvedSymbol")
            or (matched_hit or {}).get("symbol")
            or identifier.upper()
        )
        name = clean_text(
            (ot_target or {}).get("approvedName")
            or (matched_hit or {}).get("name")
            or symbol
        )
        gene_id = ensembl_id or f"NCBIGENE:{clean_text((matched_hit or {}).get('entrezgene'))}" or symbol
        ot_funcs = (ot_target or {}).get("functionDescriptions") or []
        description = clean_text(
            (matched_hit or {}).get("summary")
            or (ot_funcs[0] if ot_funcs else "")
            or uniprot_function
        )
        taxid = (matched_hit or {}).get("taxid")
        organism = TAXON_NAMES.get(taxid, "Homo sapiens")

        raw_diseases: list[dict[str, Any]] = []
        for row in ((ot_target or {}).get("associatedDiseases") or {}).get("rows", []):
            dis = row.get("disease") or {}
            dis_id = clean_text(dis.get("id"))
            dis_name = clean_text(dis.get("name"))
            if not dis_id or not dis_name:
                continue
            raw_diseases.append(
                {
                    "disease_id": dis_id,
                    "disease_name": dis_name,
                    "description": clean_text(dis.get("description")),
                    "association_score": round(float(row["score"]), 4) if row.get("score") is not None else None,
                    "evidence_source": "Open Targets Platform",
                }
            )
        related_diseases = [
            RelatedDiseaseItem(**item)
            for item in deduplicate_records(raw_diseases, "disease_id")
        ]

        raw_drugs: list[dict[str, Any]] = []
        for row in ((ot_target or {}).get("drugAndClinicalCandidates") or {}).get("rows", [])[:20]:
            drug = row.get("drug") or {}
            drug_id = normalize_drug_id(drug.get("id"))
            drug_name = clean_text(drug.get("name"))
            if not drug_id or not drug_name:
                continue
            stage_code, is_approved, _ = format_clinical_stage(
                row.get("maxClinicalStage") or drug.get("maximumClinicalStage")
            )
            raw_drugs.append(
                {
                    "drug_id": drug_id,
                    "drug_name": drug_name,
                    "drug_type": clean_text(drug.get("drugType")),
                    "mechanism_of_action": "",
                    "clinical_stage": stage_code,
                    "is_approved": is_approved,
                    "evidence_source": "Open Targets Platform",
                }
            )
        associated_drugs = [
            RelatedDrugItem(**item)
            for item in deduplicate_records(raw_drugs, "drug_id")
        ]

        saved = False
        graph_msg = "Graph persistence skipped (save_to_graph=false)."
        if save_to_graph:
            today = datetime.now(timezone.utc).date().isoformat()

            async def _persist() -> None:
                await self.graph_service.upsert_gene(
                    GeneNode(
                        gene_id=gene_id,
                        symbol=symbol,
                        name=name,
                        organism=organism,
                        description=description,
                        source=", ".join(sources),
                        data_origin="live_api",
                    )
                )
                for dis in related_diseases[:10]:
                    await self.graph_service.upsert_disease(
                        DiseaseNode(
                            disease_id=dis.disease_id,
                            disease_name=dis.disease_name,
                            description=dis.description,
                            ontology_id=dis.disease_id.replace("_", ":"),
                            source="Open Targets Platform",
                            data_origin="live_api",
                        )
                    )
                    await self.graph_service.upsert_relationship(
                        RelationshipCreate(
                            source_type="Gene",
                            source_id=gene_id,
                            relationship_type="ASSOCIATED_WITH",
                            target_type="Disease",
                            target_id=dis.disease_id,
                            evidence_source="Open Targets Platform",
                            evidence_type="opentargets_association",
                            confidence_score=dis.association_score,
                            last_updated=today,
                            data_origin="live_api",
                        )
                    )
                for dr in associated_drugs[:10]:
                    await self.graph_service.upsert_drug(
                        DrugNode(
                            drug_id=dr.drug_id,
                            drug_name=dr.drug_name,
                            mechanism=dr.mechanism_of_action or dr.drug_type,
                            source="Open Targets Platform",
                            data_origin="live_api",
                        )
                    )
                    await self.graph_service.upsert_relationship(
                        RelationshipCreate(
                            source_type="Drug",
                            source_id=dr.drug_id,
                            relationship_type="TARGETS",
                            target_type="Gene",
                            target_id=gene_id,
                            evidence_source="Open Targets Platform",
                            evidence_type="clinical_target_candidate",
                            last_updated=today,
                            data_origin="live_api",
                        )
                    )

            saved, graph_msg = await self._try_save_to_graph(_persist)

        return GeneDetailResponse(
            gene_id=gene_id,
            symbol=symbol,
            name=name,
            entrez_id=clean_text((matched_hit or {}).get("entrezgene")),
            uniprot_id=uniprot_id,
            organism=organism,
            description=description,
            uniprot_function=uniprot_function,
            related_diseases=related_diseases,
            associated_drugs=associated_drugs,
            sources=sources,
            retrieved_at=datetime.now(timezone.utc),
            data_origin="live_api",
            saved_to_graph=saved,
            graph_message=graph_msg,
        )

    # ---------------- DISEASE ----------------
    async def search_diseases(self, query: str, limit: int = 10) -> list[DiseaseSearchHit]:
        """Search diseases via Open Targets Platform GraphQL API."""
        hits = await self.api.search_opentargets(query, ["disease"], size=limit)
        raw_records = [
            {
                "disease_id": clean_text(hit.get("id")),
                "disease_name": clean_text(hit.get("name")),
                "description": clean_text(hit.get("description")),
                "source": "Open Targets Platform",
                "data_origin": "live_api",
            }
            for hit in hits
            if hit.get("id") and hit.get("name")
        ]
        deduped = deduplicate_records(raw_records, "disease_id")
        return [DiseaseSearchHit(**item) for item in deduped[:limit]]

    async def get_disease_detail(
        self, disease_identifier: str, save_to_graph: bool = True
    ) -> DiseaseDetailResponse:
        """Retrieve normalized disease details, associated genes, and related drugs; save to Neo4j."""
        safe_id = _validate_safe_identifier(disease_identifier, "disease identifier")
        normalized_id = normalize_disease_id(safe_id)
        ot_disease = await self.api.fetch_opentargets_disease(normalized_id, target_limit=15)
        if ot_disease is None:
            hits = await self.api.search_opentargets(disease_identifier, ["disease"], size=1)
            if hits:
                ot_disease = await self.api.fetch_opentargets_disease(
                    clean_text(hits[0].get("id")), target_limit=15
                )

        if ot_disease is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Disease '{disease_identifier}' was not found in Open Targets Platform.",
            )

        disease_id = clean_text(ot_disease.get("id"))
        disease_name = clean_text(ot_disease.get("name"))
        description = clean_text(ot_disease.get("description"))
        cross_refs = [clean_text(x) for x in (ot_disease.get("dbXRefs") or []) if clean_text(x)]

        raw_genes: list[dict[str, Any]] = []
        for row in (ot_disease.get("associatedTargets") or {}).get("rows", []):
            tgt = row.get("target") or {}
            gene_id = clean_text(tgt.get("id"))
            symbol = clean_text(tgt.get("approvedSymbol"))
            if not gene_id or not symbol:
                continue
            raw_genes.append(
                {
                    "gene_id": gene_id,
                    "symbol": symbol,
                    "name": clean_text(tgt.get("approvedName"), default=symbol),
                    "association_score": round(float(row["score"]), 4) if row.get("score") is not None else None,
                    "evidence_source": "Open Targets Platform",
                }
            )
        associated_genes = [
            RelatedGeneItem(**item)
            for item in deduplicate_records(raw_genes, "gene_id")
        ]

        raw_drugs: list[dict[str, Any]] = []
        for row in (ot_disease.get("drugAndClinicalCandidates") or {}).get("rows", [])[:20]:
            drug = row.get("drug") or {}
            drug_id = normalize_drug_id(drug.get("id"))
            drug_name = clean_text(drug.get("name"))
            if not drug_id or not drug_name:
                continue
            stage_code, is_approved, _ = format_clinical_stage(
                row.get("maxClinicalStage") or drug.get("maximumClinicalStage")
            )
            raw_drugs.append(
                {
                    "drug_id": drug_id,
                    "drug_name": drug_name,
                    "drug_type": clean_text(drug.get("drugType")),
                    "mechanism_of_action": "",
                    "clinical_stage": stage_code,
                    "is_approved": is_approved,
                    "evidence_source": "Open Targets Platform",
                }
            )
        related_drugs = [
            RelatedDrugItem(**item)
            for item in deduplicate_records(raw_drugs, "drug_id")
        ]

        saved = False
        graph_msg = "Graph persistence skipped (save_to_graph=false)."
        if save_to_graph:
            today = datetime.now(timezone.utc).date().isoformat()

            async def _persist() -> None:
                await self.graph_service.upsert_disease(
                    DiseaseNode(
                        disease_id=disease_id,
                        disease_name=disease_name,
                        description=description,
                        ontology_id=disease_id.replace("_", ":"),
                        source="Open Targets Platform",
                        data_origin="live_api",
                    )
                )
                for g in associated_genes[:10]:
                    await self.graph_service.upsert_gene(
                        GeneNode(
                            gene_id=g.gene_id,
                            symbol=g.symbol,
                            name=g.name,
                            organism="Homo sapiens",
                            source="Open Targets Platform",
                            data_origin="live_api",
                        )
                    )
                    await self.graph_service.upsert_relationship(
                        RelationshipCreate(
                            source_type="Gene",
                            source_id=g.gene_id,
                            relationship_type="ASSOCIATED_WITH",
                            target_type="Disease",
                            target_id=disease_id,
                            evidence_source="Open Targets Platform",
                            evidence_type="opentargets_association",
                            confidence_score=g.association_score,
                            last_updated=today,
                            data_origin="live_api",
                        )
                    )
                for dr in related_drugs[:10]:
                    await self.graph_service.upsert_drug(
                        DrugNode(
                            drug_id=dr.drug_id,
                            drug_name=dr.drug_name,
                            mechanism=dr.drug_type,
                            source="Open Targets Platform",
                            data_origin="live_api",
                        )
                    )
                    await self.graph_service.upsert_relationship(
                        RelationshipCreate(
                            source_type="Drug",
                            source_id=dr.drug_id,
                            relationship_type="INDICATED_FOR",
                            target_type="Disease",
                            target_id=disease_id,
                            evidence_source="Open Targets Platform",
                            evidence_type="clinical_indication",
                            last_updated=today,
                            data_origin="live_api",
                        )
                    )

            saved, graph_msg = await self._try_save_to_graph(_persist)

        return DiseaseDetailResponse(
            disease_id=disease_id,
            disease_name=disease_name,
            description=description,
            ontology_id=disease_id.replace("_", ":"),
            cross_references=cross_refs,
            associated_genes=associated_genes,
            related_drugs=related_drugs,
            sources=["Open Targets Platform"],
            retrieved_at=datetime.now(timezone.utc),
            data_origin="live_api",
            saved_to_graph=saved,
            graph_message=graph_msg,
        )

    # ---------------- DRUG ----------------
    async def search_drugs(self, query: str, limit: int = 10) -> list[DrugSearchHit]:
        """Search drugs and compounds via ChEMBL with concurrent fast Open Targets fallback."""
        chembl_res, ot_res = await asyncio.gather(
            asyncio.wait_for(self.api.search_chembl_molecules(query, limit=limit), timeout=10.0),
            self.api.search_opentargets(query, ["drug"], size=limit),
            return_exceptions=True,
        )
        molecules = chembl_res if isinstance(chembl_res, list) else []
        raw_records: list[dict[str, Any]] = []
        for mol in molecules:
            chembl_id = normalize_drug_id(mol.get("molecule_chembl_id"))
            name = clean_text(mol.get("pref_name")) or chembl_id
            if not chembl_id:
                continue
            stage_code, is_approved, _ = format_clinical_stage(None, mol.get("max_phase"))
            raw_records.append(
                {
                    "drug_id": chembl_id,
                    "drug_name": name,
                    "molecule_type": clean_text(mol.get("molecule_type")),
                    "clinical_stage": stage_code,
                    "is_approved": is_approved,
                    "source": "ChEMBL",
                    "data_origin": "live_api",
                }
            )

        if not raw_records:
            ot_hits = ot_res if isinstance(ot_res, list) else []
            for hit in ot_hits:
                raw_records.append(
                    {
                        "drug_id": normalize_drug_id(hit.get("id")),
                        "drug_name": clean_text(hit.get("name")),
                        "molecule_type": "",
                        "clinical_stage": "UNKNOWN",
                        "is_approved": False,
                        "source": "Open Targets Platform",
                        "data_origin": "live_api",
                    }
                )

        deduped = deduplicate_records(raw_records, "drug_id")
        return [DrugSearchHit(**item) for item in deduped[:limit]]

    async def get_drug_detail(
        self, drug_identifier: str, save_to_graph: bool = True
    ) -> DrugDetailResponse:
        """Retrieve normalized drug info, MoA, targets, indications, and ChEMBL bioactivities."""
        safe_id = _validate_safe_identifier(drug_identifier, "drug identifier")
        chembl_id = normalize_drug_id(safe_id)
        if chembl_id.startswith("CHEMBL") and not re.fullmatch(r"CHEMBL\d+", chembl_id):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid ChEMBL drug identifier format.",
            )
        if not chembl_id.startswith("CHEMBL"):
            hits = await self.search_drugs(drug_identifier, limit=1)
            if not hits:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Drug '{drug_identifier}' was not found in ChEMBL or Open Targets.",
                )
            chembl_id = hits[0].drug_id

        ot_drug, ch_mol, ch_mechs, ch_acts = await asyncio.gather(
            self.api.fetch_opentargets_drug(chembl_id),
            self.api.fetch_chembl_molecule(chembl_id),
            self.api.fetch_chembl_mechanisms(chembl_id),
            self.api.fetch_chembl_activities(chembl_id, limit=10),
        )
        if ot_drug is None and ch_mol is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Drug '{chembl_id}' was not found in ChEMBL or Open Targets.",
            )

        sources: list[str] = []
        if ot_drug:
            sources.append("Open Targets Platform")
        if ch_mol or ch_mechs or ch_acts:
            sources.append("ChEMBL")

        drug_name = clean_text(
            (ot_drug or {}).get("name") or (ch_mol or {}).get("pref_name") or chembl_id
        )
        drug_type = clean_text(
            (ot_drug or {}).get("drugType") or (ch_mol or {}).get("molecule_type")
        )
        description = clean_text((ot_drug or {}).get("description"))
        stage_code, is_approved, approval_status = format_clinical_stage(
            (ot_drug or {}).get("maximumClinicalStage"),
            (ch_mol or {}).get("max_phase"),
        )

        mechanisms: list[str] = []
        raw_targets: list[dict[str, Any]] = []
        for row in ((ot_drug or {}).get("mechanismsOfAction") or {}).get("rows", []):
            moa = clean_text(row.get("mechanismOfAction"))
            action_type = clean_text(row.get("actionType"))
            if moa and moa not in mechanisms:
                mechanisms.append(moa)
            for tgt in row.get("targets") or []:
                gene_id = clean_text(tgt.get("id"))
                symbol = clean_text(tgt.get("approvedSymbol"))
                if not gene_id or not symbol:
                    continue
                raw_targets.append(
                    {
                        "gene_id": gene_id,
                        "symbol": symbol,
                        "name": clean_text(tgt.get("approvedName"), default=symbol),
                        "action_type": action_type,
                        "mechanism_of_action": moa,
                        "evidence_source": "Open Targets Platform",
                    }
                )
        for row in ch_mechs:
            moa = clean_text(row.get("mechanism_of_action"))
            if moa and moa not in mechanisms:
                mechanisms.append(moa)

        molecular_targets = [
            DrugTargetItem(**item)
            for item in deduplicate_records(raw_targets, "gene_id")
        ]

        raw_indications: list[dict[str, Any]] = []
        for row in ((ot_drug or {}).get("indications") or {}).get("rows", [])[:15]:
            dis = row.get("disease") or {}
            dis_id = clean_text(dis.get("id"))
            dis_name = clean_text(dis.get("name"))
            if not dis_id or not dis_name:
                continue
            ind_stage, ind_approved, _ = format_clinical_stage(row.get("maxClinicalStage"))
            raw_indications.append(
                {
                    "disease_id": dis_id,
                    "disease_name": dis_name,
                    "description": clean_text(dis.get("description")),
                    "clinical_stage": ind_stage,
                    "is_approved_indication": ind_approved,
                    "evidence_source": "Open Targets Platform",
                }
            )
        associated_diseases = [
            DrugIndicationItem(**item)
            for item in deduplicate_records(raw_indications, "disease_id")
        ]

        bioactivities: list[BioactivityItem] = [
            BioactivityItem(
                assay_chembl_id=clean_text(act.get("assay_chembl_id")),
                target_chembl_id=clean_text(act.get("target_chembl_id")),
                target_pref_name=clean_text(act.get("target_pref_name")),
                standard_type=clean_text(act.get("standard_type")),
                standard_relation=clean_text(act.get("standard_relation")),
                standard_value=clean_text(act.get("standard_value")),
                standard_units=clean_text(act.get("standard_units")),
                assay_description=clean_text(act.get("assay_description")),
                document_chembl_id=clean_text(act.get("document_chembl_id")),
            )
            for act in ch_acts
        ]

        saved = False
        graph_msg = "Graph persistence skipped (save_to_graph=false)."
        if save_to_graph:
            today = datetime.now(timezone.utc).date().isoformat()
            mech_summary = "; ".join(mechanisms) if mechanisms else drug_type

            async def _persist() -> None:
                await self.graph_service.upsert_drug(
                    DrugNode(
                        drug_id=chembl_id,
                        drug_name=drug_name,
                        mechanism=mech_summary,
                        source=", ".join(sources),
                        data_origin="live_api",
                    )
                )
                for tgt in molecular_targets[:10]:
                    await self.graph_service.upsert_gene(
                        GeneNode(
                            gene_id=tgt.gene_id,
                            symbol=tgt.symbol,
                            name=tgt.name,
                            organism="Homo sapiens",
                            source="Open Targets Platform",
                            data_origin="live_api",
                        )
                    )
                    await self.graph_service.upsert_relationship(
                        RelationshipCreate(
                            source_type="Drug",
                            source_id=chembl_id,
                            relationship_type="TARGETS",
                            target_type="Gene",
                            target_id=tgt.gene_id,
                            evidence_source="Open Targets / ChEMBL",
                            evidence_type=tgt.action_type or "mechanism_of_action",
                            last_updated=today,
                            data_origin="live_api",
                        )
                    )
                for ind in associated_diseases[:10]:
                    await self.graph_service.upsert_disease(
                        DiseaseNode(
                            disease_id=ind.disease_id,
                            disease_name=ind.disease_name,
                            description=ind.description,
                            ontology_id=ind.disease_id.replace("_", ":"),
                            source="Open Targets Platform",
                            data_origin="live_api",
                        )
                    )
                    await self.graph_service.upsert_relationship(
                        RelationshipCreate(
                            source_type="Drug",
                            source_id=chembl_id,
                            relationship_type="INDICATED_FOR",
                            target_type="Disease",
                            target_id=ind.disease_id,
                            evidence_source="Open Targets / ChEMBL",
                            evidence_type=ind.clinical_stage,
                            last_updated=today,
                            data_origin="live_api",
                        )
                    )

            saved, graph_msg = await self._try_save_to_graph(_persist)

        return DrugDetailResponse(
            drug_id=chembl_id,
            drug_name=drug_name,
            drug_type=drug_type,
            description=description,
            clinical_stage=stage_code,
            approval_status=approval_status,
            is_approved=is_approved,
            mechanisms=mechanisms,
            molecular_targets=molecular_targets,
            associated_diseases=associated_diseases,
            bioactivities=bioactivities,
            sources=sources,
            retrieved_at=datetime.now(timezone.utc),
            data_origin="live_api",
            saved_to_graph=saved,
            graph_message=graph_msg,
        )


def get_biomedical_service(
    neo4j_db: Neo4jDatabase = Depends(get_neo4j_db),
) -> BiomedicalService:
    """FastAPI dependency returning a BiomedicalService instance."""
    return BiomedicalService(api_client=BiomedicalAPIClient(), neo4j_db=neo4j_db)
