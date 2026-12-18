from fastapi.testclient import TestClient

from app.main import app
from app.services.biomedical_service import BiomedicalService, get_biomedical_service
from app.utils.normalizer import (
    deduplicate_records,
    format_clinical_stage,
    normalize_disease_id,
)
from tests.test_phase3_graph import FakeNeo4jDatabase


class FakeBiomedicalAPIClient:
    """Deterministic fake external API client for unit testing normalization and routes."""

    async def search_mygene(self, query: str, size: int = 10):
        return [
            {
                "symbol": "EGFR",
                "name": "epidermal growth factor receptor",
                "ensembl": {"gene": "ENSG00000146648"},
                "entrezgene": "1956",
                "summary": "Receptor tyrosine kinase.",
                "taxid": 9606,
                "uniprot": {"Swiss-Prot": "P00533"},
            },
            {
                "symbol": "EGFR",
                "name": "duplicate entry",
                "ensembl": {"gene": "ENSG00000146648"},
                "taxid": 9606,
            },
        ]

    async def fetch_uniprot_entry(self, accession: str):
        return {
            "primaryAccession": "P00533",
            "comments": [
                {
                    "commentType": "FUNCTION",
                    "texts": [{"value": "Receptor tyrosine kinase binding EGF ligands."}],
                }
            ],
        }

    async def search_opentargets(self, query: str, entity_names: list[str], size: int = 10):
        return [
            {
                "id": "MONDO_0005138",
                "entity": "disease",
                "name": "lung carcinoma",
                "description": "Carcinoma of lung epithelial cells.",
            }
        ]

    async def fetch_opentargets_target(self, ensembl_id: str, disease_limit: int = 15):
        return {
            "id": ensembl_id,
            "approvedSymbol": "EGFR",
            "approvedName": "epidermal growth factor receptor",
            "functionDescriptions": ["Tyrosine kinase receptor."],
            "associatedDiseases": {
                "rows": [
                    {
                        "score": 0.8922,
                        "disease": {
                            "id": "MONDO_0005138",
                            "name": "lung carcinoma",
                            "description": "Carcinoma of lung epithelial cells.",
                        },
                    }
                ]
            },
            "drugAndClinicalCandidates": {
                "count": 1,
                "rows": [
                    {
                        "id": "ct-1",
                        "maxClinicalStage": "APPROVAL",
                        "drug": {
                            "id": "CHEMBL939",
                            "name": "GEFITINIB",
                            "drugType": "Small molecule",
                            "maximumClinicalStage": "APPROVAL",
                        },
                    }
                ],
            },
        }

    async def fetch_opentargets_disease(self, disease_id: str, target_limit: int = 15):
        return {
            "id": disease_id,
            "name": "lung carcinoma",
            "description": "Carcinoma of lung epithelial cells.",
            "dbXRefs": ["EFO:0001071", "DOID:3905"],
            "associatedTargets": {
                "rows": [
                    {
                        "score": 0.8922,
                        "target": {
                            "id": "ENSG00000146648",
                            "approvedSymbol": "EGFR",
                            "approvedName": "epidermal growth factor receptor",
                        },
                    }
                ]
            },
            "drugAndClinicalCandidates": {
                "count": 1,
                "rows": [
                    {
                        "id": "cid-1",
                        "maxClinicalStage": "APPROVAL",
                        "drug": {
                            "id": "CHEMBL939",
                            "name": "GEFITINIB",
                            "drugType": "Small molecule",
                            "maximumClinicalStage": "APPROVAL",
                        },
                    }
                ],
            },
        }

    async def search_chembl_molecules(self, query: str, limit: int = 10):
        return [
            {"molecule_chembl_id": "CHEMBL1234", "pref_name": "TEST COMPOUND", "max_phase": 1.0, "molecule_type": "Small molecule"}
        ]

    async def fetch_opentargets_drug(self, chembl_id: str):
        return {
            "id": chembl_id,
            "name": "TEST COMPOUND",
            "description": "Investigational kinase inhibitor.",
            "drugType": "Small molecule",
            "maximumClinicalStage": "PHASE_1",
            "mechanismsOfAction": {
                "rows": [
                    {
                        "mechanismOfAction": "EGFR inhibitor",
                        "actionType": "INHIBITOR",
                        "targetName": "EGFR",
                        "targets": [
                            {
                                "id": "ENSG00000146648",
                                "approvedSymbol": "EGFR",
                                "approvedName": "epidermal growth factor receptor",
                            }
                        ],
                    }
                ]
            },
            "indications": {
                "rows": [
                    {
                        "maxClinicalStage": "PHASE_1",
                        "disease": {
                            "id": "MONDO_0005138",
                            "name": "lung carcinoma",
                            "description": "Lung carcinoma.",
                        },
                    }
                ]
            },
        }

    async def fetch_chembl_molecule(self, chembl_id: str):
        return {"molecule_chembl_id": chembl_id, "pref_name": "TEST COMPOUND", "max_phase": 1.0}

    async def fetch_chembl_mechanisms(self, chembl_id: str):
        return [{"mechanism_of_action": "EGFR inhibitor"}]

    async def fetch_chembl_activities(self, chembl_id: str, limit: int = 10):
        return [
            {
                "assay_chembl_id": "CHEMBL1",
                "target_chembl_id": "CHEMBL203",
                "target_pref_name": "Epidermal growth factor receptor",
                "standard_type": "IC50",
                "standard_relation": "=",
                "standard_value": "12.5",
                "standard_units": "nM",
                "assay_description": "Inhibition of EGFR",
                "document_chembl_id": "CHEMBL1135",
            }
        ]


def test_normalizer_helpers() -> None:
    """Verify ID normalization, clinical approval safety, and pandas deduplication."""
    assert normalize_disease_id("efo:0001071") == "EFO_0001071"
    stage, approved, status_text = format_clinical_stage("PHASE_2", 2.0)
    assert stage == "PHASE_2"
    assert approved is False
    assert "Experimental" in status_text

    deduped = deduplicate_records(
        [{"id": "A", "v": 1}, {"id": "A", "v": 2}, {"id": "", "v": 3}],
        "id",
    )
    assert len(deduped) == 1
    assert deduped[0]["v"] == 1


def test_gene_disease_drug_endpoints_normalized() -> None:
    """Test search and detail endpoints with deterministic fake APIs and fake Neo4j."""
    fake_db = FakeNeo4jDatabase()
    fake_service = BiomedicalService(FakeBiomedicalAPIClient(), fake_db)  # type: ignore[arg-type]
    app.dependency_overrides[get_biomedical_service] = lambda: fake_service
    try:
        client = TestClient(app)

        g_search = client.get("/api/genes/search?q=EGFR")
        assert g_search.status_code == 200
        assert g_search.json()["total"] == 1  # duplicate removed

        g_detail = client.get("/api/genes/EGFR?save_to_graph=false")
        assert g_detail.status_code == 200
        assert g_detail.json()["gene_id"] == "ENSG00000146648"
        assert g_detail.json()["uniprot_id"] == "P00533"
        assert g_detail.json()["data_origin"] == "live_api"

        d_detail = client.get("/api/diseases/MONDO_0005138?save_to_graph=false")
        assert d_detail.status_code == 200
        assert d_detail.json()["associated_genes"][0]["symbol"] == "EGFR"

        dr_detail = client.get("/api/drugs/CHEMBL1234?save_to_graph=false")
        assert dr_detail.status_code == 200
        dr_json = dr_detail.json()
        assert dr_json["is_approved"] is False
        assert dr_json["bioactivities"][0]["standard_type"] == "IC50"
    finally:
        app.dependency_overrides.clear()
