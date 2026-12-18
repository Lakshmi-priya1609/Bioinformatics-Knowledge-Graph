import csv
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.database.neo4j_db import Neo4jDatabase, get_neo4j_db
from app.main import app
from app.models.graph import DiseaseNode, DrugNode, GeneNode, RelationshipCreate
from app.routes.graph import get_graph_service
from app.services.graph_service import GraphService

DATASETS_DIR = Path(__file__).resolve().parent.parent.parent / "datasets"


class FakeNeo4jDatabase:
    """In-memory fake Neo4j driver for deterministic unit testing of GraphService."""

    def __init__(self) -> None:
        self.queries: list[tuple[str, dict]] = []
        self.constraints_initialized = False

    async def ensure_connected(self):
        return self

    async def init_constraints(self) -> None:
        self.constraints_initialized = True

    async def execute_write(self, query: str, parameters: dict | None = None) -> list[dict]:
        self.queries.append((query, parameters or {}))
        return [{"rel_id": "fake-rel-1"}]

    async def execute_read(self, query: str, parameters: dict | None = None) -> list[dict]:
        self.queries.append((query, parameters or {}))
        if "count(CASE WHEN n:Gene" in query:
            return [
                {
                    "genes": 5,
                    "diseases": 4,
                    "drugs": 4,
                    "sample_nodes": 13,
                    "live_nodes": 0,
                }
            ]
        if "RETURN count(r) AS relationships" in query:
            return [{"relationships": 12}]
        if "MATCH (src)-[r:ASSOCIATED_WITH|TARGETS|INDICATED_FOR]->(dst)" in query:
            return [
                {
                    "rel_id": "rel-1",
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
                }
            ]
        return []


def test_relationship_schema_rejects_invalid_pairs() -> None:
    """Unsupported entity-pair combinations must fail Pydantic validation."""
    with pytest.raises(ValidationError):
        RelationshipCreate(
            source_type="Gene",
            source_id="ENSG00000146648",
            relationship_type="TARGETS",
            target_type="Drug",
            target_id="CHEMBL939",
            evidence_source="UnitTest",
        )


def test_sample_csv_datasets_validate_cleanly() -> None:
    """All sample CSV files must parse cleanly and mark data_origin as sample_csv."""
    with (DATASETS_DIR / "genes.csv").open("r", encoding="utf-8") as handle:
        genes = [GeneNode(**row) for row in csv.DictReader(handle)]
    with (DATASETS_DIR / "diseases.csv").open("r", encoding="utf-8") as handle:
        diseases = [DiseaseNode(**row) for row in csv.DictReader(handle)]
    with (DATASETS_DIR / "drugs.csv").open("r", encoding="utf-8") as handle:
        drugs = [DrugNode(**row) for row in csv.DictReader(handle)]
    with (DATASETS_DIR / "relationships.csv").open("r", encoding="utf-8") as handle:
        rels = [
            RelationshipCreate(
                **{
                    **row,
                    "confidence_score": float(row["confidence_score"])
                    if row.get("confidence_score")
                    else None,
                }
            )
            for row in csv.DictReader(handle)
        ]

    assert len(genes) == 5
    assert len(diseases) == 4
    assert len(drugs) == 4
    assert len(rels) == 12
    assert all(g.data_origin == "sample_csv" for g in genes)
    assert all(r.data_origin == "sample_csv" for r in rels)


def test_seed_and_stats_endpoints_with_fake_neo4j() -> None:
    """Graph endpoints serialize seed counts and live stats accurately."""
    fake_db = FakeNeo4jDatabase()
    app.dependency_overrides[get_graph_service] = lambda: GraphService(fake_db)  # type: ignore[arg-type]
    try:
        client = TestClient(app)
        seed_res = client.post("/api/graph/seed-sample")
        assert seed_res.status_code == 200
        assert seed_res.json() == {
            "genes_merged": 5,
            "diseases_merged": 4,
            "drugs_merged": 4,
            "relationships_merged": 12,
            "data_origin": "sample_csv",
        }
        assert fake_db.constraints_initialized is True

        stats_res = client.get("/api/graph/stats")
        assert stats_res.status_code == 200
        assert stats_res.json()["genes"] == 5
        assert stats_res.json()["relationships"] == 12

        overview_res = client.get("/api/graph/overview")
        assert overview_res.status_code == 200
        ov = overview_res.json()
        assert ov["total_nodes"] == 2
        assert ov["total_edges"] == 1
        assert ov["edges"][0]["relationship_type"] == "TARGETS"
    finally:
        app.dependency_overrides.clear()


def test_health_and_unconfigured_neo4j_error() -> None:
    """When Neo4j password is unset, /api/health reports not_configured and graph routes return 503."""
    unconfigured_db = Neo4jDatabase(Settings(neo4j_password=""))
    app.dependency_overrides[get_neo4j_db] = lambda: unconfigured_db
    try:
        client = TestClient(app)
        health_res = client.get("/api/health")
        assert health_res.status_code == 200
        assert health_res.json()["neo4j"]["status"] == "not_configured"

        stats_res = client.get("/api/graph/stats")
        assert stats_res.status_code == 503
    finally:
        app.dependency_overrides.clear()
