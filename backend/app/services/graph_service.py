import asyncio
import csv
from datetime import datetime, timezone
from pathlib import Path
import time
from typing import Any

from fastapi import HTTPException, status

from app.database.neo4j_db import Neo4jDatabase
from app.models.graph import (
    DiseaseNode,
    DrugNode,
    EntityType,
    GeneNode,
    GraphEdgeResponse,
    GraphNodeResponse,
    GraphStatsResponse,
    OverviewGraphResponse,
    RelationshipCreate,
    RelationshipType,
    SeedResultResponse,
    SubgraphResponse,
)

# Maps each entity type to its unique ID property and display label property
ENTITY_KEY_MAP: dict[EntityType, tuple[str, str]] = {
    "Gene": ("gene_id", "symbol"),
    "Disease": ("disease_id", "disease_name"),
    "Drug": ("drug_id", "drug_name"),
}

# Fixed parameterized Cypher queries per allowed relationship type (no dynamic label interpolation)
RELATIONSHIP_MERGE_QUERIES: dict[RelationshipType, str] = {
    "ASSOCIATED_WITH": """
        MATCH (src:Gene {gene_id: $source_id})
        MATCH (dst:Disease {disease_id: $target_id})
        MERGE (src)-[r:ASSOCIATED_WITH]->(dst)
        SET r.evidence_source = $evidence_source,
            r.evidence_type = $evidence_type,
            r.confidence_score = $confidence_score,
            r.publication_ref = $publication_ref,
            r.last_updated = $last_updated,
            r.data_origin = $data_origin
        RETURN elementId(r) AS rel_id
    """,
    "TARGETS": """
        MATCH (src:Drug {drug_id: $source_id})
        MATCH (dst:Gene {gene_id: $target_id})
        MERGE (src)-[r:TARGETS]->(dst)
        SET r.evidence_source = $evidence_source,
            r.evidence_type = $evidence_type,
            r.confidence_score = $confidence_score,
            r.publication_ref = $publication_ref,
            r.last_updated = $last_updated,
            r.data_origin = $data_origin
        RETURN elementId(r) AS rel_id
    """,
    "INDICATED_FOR": """
        MATCH (src:Drug {drug_id: $source_id})
        MATCH (dst:Disease {disease_id: $target_id})
        MERGE (src)-[r:INDICATED_FOR]->(dst)
        SET r.evidence_source = $evidence_source,
            r.evidence_type = $evidence_type,
            r.confidence_score = $confidence_score,
            r.publication_ref = $publication_ref,
            r.last_updated = $last_updated,
            r.data_origin = $data_origin
        RETURN elementId(r) AS rel_id
    """,
}


def _serialize_node(entity_type: EntityType, props: dict[str, Any]) -> GraphNodeResponse:
    """Convert raw Neo4j node properties into a standardized GraphNodeResponse."""
    id_field, label_field = ENTITY_KEY_MAP[entity_type]
    node_id = str(props.get(id_field, ""))
    label = str(props.get(label_field) or node_id)
    return GraphNodeResponse(
        id=node_id,
        entity_type=entity_type,
        label=label,
        data_origin=str(props.get("data_origin", "unknown")),
        properties=props,
    )


def _extract_entity_type(labels: list[str]) -> EntityType:
    """Resolve primary entity label from a Neo4j node label list."""
    for label in labels:
        if label in ENTITY_KEY_MAP:
            return label  # type: ignore[return-value]
    raise ValueError(f"Unsupported node labels returned from Neo4j: {labels}")


def _serialize_edge(
    rel_id: str,
    rel_type: RelationshipType,
    rel_props: dict[str, Any],
    src_labels: list[str],
    src_props: dict[str, Any],
    dst_labels: list[str],
    dst_props: dict[str, Any],
) -> GraphEdgeResponse:
    """Convert Neo4j relationship record fields into GraphEdgeResponse."""
    src_type = _extract_entity_type(src_labels)
    dst_type = _extract_entity_type(dst_labels)
    src_id = str(src_props.get(ENTITY_KEY_MAP[src_type][0], ""))
    dst_id = str(dst_props.get(ENTITY_KEY_MAP[dst_type][0], ""))
    score = rel_props.get("confidence_score")
    return GraphEdgeResponse(
        id=str(rel_id),
        source=src_id,
        target=dst_id,
        source_type=src_type,
        target_type=dst_type,
        relationship_type=rel_type,
        evidence_source=str(rel_props.get("evidence_source", "")),
        evidence_type=str(rel_props.get("evidence_type", "")),
        confidence_score=float(score) if score is not None else None,
        publication_ref=str(rel_props.get("publication_ref", "")),
        last_updated=str(rel_props.get("last_updated", "")),
        data_origin=str(rel_props.get("data_origin", "unknown")),
    )


_GRAPH_CACHE_TTL_SECONDS = 30.0
_GRAPH_CACHE_MAX_ENTRIES = 256
_CACHE_GENERATION = 0
_GRAPH_READ_CACHE: dict[tuple[Any, ...], tuple[float, Any]] = {}
_INFLIGHT_READS: dict[tuple[Any, ...], asyncio.Task[Any]] = {}


def invalidate_graph_cache() -> None:
    """Clear read-through graph cache immediately upon any Neo4j write."""
    global _CACHE_GENERATION
    _CACHE_GENERATION += 1
    _GRAPH_READ_CACHE.clear()


def _graph_cache_get(key: tuple[Any, ...]) -> tuple[bool, Any]:
    entry = _GRAPH_READ_CACHE.get(key)
    if entry is None:
        return False, None
    expires_at, val = entry
    if expires_at <= time.monotonic():
        _GRAPH_READ_CACHE.pop(key, None)
        return False, None
    return True, val


def _graph_cache_set(key: tuple[Any, ...], val: Any, gen_snapshot: int | None = None) -> None:
    if gen_snapshot is not None and gen_snapshot != _CACHE_GENERATION:
        return
    if len(_GRAPH_READ_CACHE) >= _GRAPH_CACHE_MAX_ENTRIES:
        _GRAPH_READ_CACHE.clear()
    _GRAPH_READ_CACHE[key] = (time.monotonic() + _GRAPH_CACHE_TTL_SECONDS, val)


async def _singleflight_read(key: tuple[Any, ...], loader) -> Any:
    """Coalesce concurrent Neo4j reads for the same key so expiry never triggers stampedes."""
    hit, cached = _graph_cache_get(key)
    if hit:
        return cached
    task = _INFLIGHT_READS.get(key)
    if task is None:
        gen_before = _CACHE_GENERATION

        async def _run() -> Any:
            val = await loader()
            _graph_cache_set(key, val, gen_snapshot=gen_before)
            return val

        task = asyncio.create_task(_run())
        _INFLIGHT_READS[key] = task
        try:
            return await task
        finally:
            if _INFLIGHT_READS.get(key) is task:
                _INFLIGHT_READS.pop(key, None)
    return await task


class GraphService:
    """Encapsulates Neo4j read/write operations for the biomedical knowledge graph."""

    def __init__(self, db: Neo4jDatabase) -> None:
        self.db = db

    async def upsert_gene(self, gene: GeneNode) -> None:
        """Create or update a Gene node using MERGE to prevent duplicates."""
        query = """
            MERGE (g:Gene {gene_id: $gene_id})
            SET g.symbol = $symbol,
                g.name = $name,
                g.organism = $organism,
                g.description = $description,
                g.source = $source,
                g.data_origin = $data_origin,
                g.updated_at = $updated_at
        """
        params = gene.model_dump()
        params["updated_at"] = datetime.now(timezone.utc).isoformat()
        await self.db.execute_write(query, params)
        invalidate_graph_cache()

    async def upsert_disease(self, disease: DiseaseNode) -> None:
        """Create or update a Disease node using MERGE to prevent duplicates."""
        query = """
            MERGE (d:Disease {disease_id: $disease_id})
            SET d.disease_name = $disease_name,
                d.description = $description,
                d.ontology_id = $ontology_id,
                d.source = $source,
                d.data_origin = $data_origin,
                d.updated_at = $updated_at
        """
        params = disease.model_dump()
        params["updated_at"] = datetime.now(timezone.utc).isoformat()
        await self.db.execute_write(query, params)
        invalidate_graph_cache()

    async def upsert_drug(self, drug: DrugNode) -> None:
        """Create or update a Drug node using MERGE to prevent duplicates."""
        query = """
            MERGE (dr:Drug {drug_id: $drug_id})
            SET dr.drug_name = $drug_name,
                dr.mechanism = $mechanism,
                dr.source = $source,
                dr.data_origin = $data_origin,
                dr.updated_at = $updated_at
        """
        params = drug.model_dump()
        params["updated_at"] = datetime.now(timezone.utc).isoformat()
        await self.db.execute_write(query, params)
        invalidate_graph_cache()

    async def upsert_relationship(self, rel: RelationshipCreate) -> None:
        """Create or update a validated relationship between existing nodes."""
        query = RELATIONSHIP_MERGE_QUERIES[rel.relationship_type]
        params = rel.model_dump()
        if not params["last_updated"]:
            params["last_updated"] = datetime.now(timezone.utc).date().isoformat()
        records = await self.db.execute_write(query, params)
        invalidate_graph_cache()
        if not records:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=(
                    f"Cannot create {rel.relationship_type}: missing node "
                    f"{rel.source_type}({rel.source_id}) or {rel.target_type}({rel.target_id})."
                ),
            )

    async def seed_from_csv_directory(self, datasets_dir: Path) -> SeedResultResponse:
        """Load sample CSV files into Neo4j, marking every record as sample_csv."""
        await self.db.ensure_connected()
        await self.db.init_constraints()

        genes_path = datasets_dir / "genes.csv"
        diseases_path = datasets_dir / "diseases.csv"
        drugs_path = datasets_dir / "drugs.csv"
        rels_path = datasets_dir / "relationships.csv"

        for file_path in (genes_path, diseases_path, drugs_path, rels_path):
            if not file_path.exists():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Sample dataset file not found: {file_path}",
                )

        genes_count = 0
        with genes_path.open("r", encoding="utf-8", newline="") as handle:
            for row in csv.DictReader(handle):
                row["data_origin"] = "sample_csv"
                await self.upsert_gene(GeneNode(**row))
                genes_count += 1

        diseases_count = 0
        with diseases_path.open("r", encoding="utf-8", newline="") as handle:
            for row in csv.DictReader(handle):
                row["data_origin"] = "sample_csv"
                await self.upsert_disease(DiseaseNode(**row))
                diseases_count += 1

        drugs_count = 0
        with drugs_path.open("r", encoding="utf-8", newline="") as handle:
            for row in csv.DictReader(handle):
                row["data_origin"] = "sample_csv"
                await self.upsert_drug(DrugNode(**row))
                drugs_count += 1

        rels_count = 0
        with rels_path.open("r", encoding="utf-8", newline="") as handle:
            for row in csv.DictReader(handle):
                raw_score = (row.get("confidence_score") or "").strip()
                row["confidence_score"] = float(raw_score) if raw_score else None
                row["data_origin"] = "sample_csv"
                await self.upsert_relationship(RelationshipCreate(**row))
                rels_count += 1

        return SeedResultResponse(
            genes_merged=genes_count,
            diseases_merged=diseases_count,
            drugs_merged=drugs_count,
            relationships_merged=rels_count,
            data_origin="sample_csv",
        )

    async def get_graph_stats(self) -> GraphStatsResponse:
        """Return actual node and relationship counts stored in Neo4j."""
        async def _load() -> GraphStatsResponse:
            node_rows, rel_rows = await asyncio.gather(
                self.db.execute_read(
                    """
                    MATCH (n)
                    WHERE n:Gene OR n:Disease OR n:Drug
                    RETURN
                        count(CASE WHEN n:Gene THEN 1 END) AS genes,
                        count(CASE WHEN n:Disease THEN 1 END) AS diseases,
                        count(CASE WHEN n:Drug THEN 1 END) AS drugs,
                        count(CASE WHEN n.data_origin = 'sample_csv' THEN 1 END) AS sample_nodes,
                        count(CASE WHEN n.data_origin = 'live_api' THEN 1 END) AS live_nodes
                    """
                ),
                self.db.execute_read(
                    "MATCH ()-[r:ASSOCIATED_WITH|TARGETS|INDICATED_FOR]->() RETURN count(r) AS relationships"
                ),
            )
            node_data = node_rows[0] if node_rows else {}
            rel_data = rel_rows[0] if rel_rows else {}
            return GraphStatsResponse(
                genes=int(node_data.get("genes", 0)),
                diseases=int(node_data.get("diseases", 0)),
                drugs=int(node_data.get("drugs", 0)),
                relationships=int(rel_data.get("relationships", 0)),
                sample_nodes=int(node_data.get("sample_nodes", 0)),
                live_nodes=int(node_data.get("live_nodes", 0)),
            )

        return await _singleflight_read(("stats",), _load)

    async def search_nodes(
        self, query: str, entity_type: EntityType | None = None, limit: int = 20
    ) -> list[GraphNodeResponse]:
        """Search Gene, Disease, or Drug nodes by ID, symbol, or name."""
        term = query.strip().lower()
        if not term:
            return []

        async def _load() -> list[GraphNodeResponse]:
            cypher = """
                MATCH (n)
                WHERE ($entity_type IS NULL OR $entity_type IN labels(n))
                  AND (n:Gene OR n:Disease OR n:Drug)
                  AND (
                    toLower(coalesce(n.gene_id, '')) CONTAINS $term OR
                    toLower(coalesce(n.symbol, '')) CONTAINS $term OR
                    toLower(coalesce(n.name, '')) CONTAINS $term OR
                    toLower(coalesce(n.disease_id, '')) CONTAINS $term OR
                    toLower(coalesce(n.disease_name, '')) CONTAINS $term OR
                    toLower(coalesce(n.drug_id, '')) CONTAINS $term OR
                    toLower(coalesce(n.drug_name, '')) CONTAINS $term
                  )
                RETURN labels(n) AS labels, properties(n) AS props
                LIMIT $limit
            """
            rows = await self.db.execute_read(
                cypher, {"term": term, "entity_type": entity_type, "limit": limit}
            )
            return [
                _serialize_node(_extract_entity_type(row["labels"]), row["props"])
                for row in rows
            ]

        return await _singleflight_read(("search", term, entity_type, limit), _load)

    async def get_entity_subgraph(
        self, entity_type: EntityType, entity_id: str, limit: int = 50
    ) -> SubgraphResponse:
        """Retrieve a central node and its immediate connected nodes and relationships."""
        async def _load() -> SubgraphResponse:
            id_field = ENTITY_KEY_MAP[entity_type][0]
            center_queries: dict[EntityType, str] = {
                "Gene": "MATCH (c:Gene {gene_id: $entity_id}) RETURN labels(c) AS labels, properties(c) AS props",
                "Disease": "MATCH (c:Disease {disease_id: $entity_id}) RETURN labels(c) AS labels, properties(c) AS props",
                "Drug": "MATCH (c:Drug {drug_id: $entity_id}) RETURN labels(c) AS labels, properties(c) AS props",
            }
            center_rows = await self.db.execute_read(
                center_queries[entity_type], {"entity_id": entity_id}
            )
            if not center_rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"{entity_type} with {id_field}='{entity_id}' was not found in Neo4j.",
                )

            center_node = _serialize_node(entity_type, center_rows[0]["props"])

            neighbor_queries: dict[EntityType, str] = {
                "Gene": """
                    MATCH (c:Gene {gene_id: $entity_id})-[r:ASSOCIATED_WITH|TARGETS]-(other)
                    RETURN elementId(r) AS rel_id, type(r) AS rel_type, properties(r) AS rel_props,
                           labels(startNode(r)) AS src_labels, properties(startNode(r)) AS src_props,
                           labels(endNode(r)) AS dst_labels, properties(endNode(r)) AS dst_props,
                           labels(other) AS other_labels, properties(other) AS other_props
                    LIMIT $limit
                """,
                "Disease": """
                    MATCH (c:Disease {disease_id: $entity_id})-[r:ASSOCIATED_WITH|INDICATED_FOR]-(other)
                    RETURN elementId(r) AS rel_id, type(r) AS rel_type, properties(r) AS rel_props,
                           labels(startNode(r)) AS src_labels, properties(startNode(r)) AS src_props,
                           labels(endNode(r)) AS dst_labels, properties(endNode(r)) AS dst_props,
                           labels(other) AS other_labels, properties(other) AS other_props
                    LIMIT $limit
                """,
                "Drug": """
                    MATCH (c:Drug {drug_id: $entity_id})-[r:TARGETS|INDICATED_FOR]-(other)
                    RETURN elementId(r) AS rel_id, type(r) AS rel_type, properties(r) AS rel_props,
                           labels(startNode(r)) AS src_labels, properties(startNode(r)) AS src_props,
                           labels(endNode(r)) AS dst_labels, properties(endNode(r)) AS dst_props,
                           labels(other) AS other_labels, properties(other) AS other_props
                    LIMIT $limit
                """,
            }
            rel_rows = await self.db.execute_read(
                neighbor_queries[entity_type], {"entity_id": entity_id, "limit": limit}
            )

            nodes_by_key: dict[tuple[str, str], GraphNodeResponse] = {
                (center_node.entity_type, center_node.id): center_node
            }
            edges: list[GraphEdgeResponse] = []
            for row in rel_rows:
                other_type = _extract_entity_type(row["other_labels"])
                other_node = _serialize_node(other_type, row["other_props"])
                nodes_by_key[(other_node.entity_type, other_node.id)] = other_node
                edges.append(
                    _serialize_edge(
                        rel_id=row["rel_id"],
                        rel_type=row["rel_type"],
                        rel_props=row["rel_props"],
                        src_labels=row["src_labels"],
                        src_props=row["src_props"],
                        dst_labels=row["dst_labels"],
                        dst_props=row["dst_props"],
                    )
                )

            nodes = list(nodes_by_key.values())
            return SubgraphResponse(
                center_entity=center_node,
                nodes=nodes,
                edges=edges,
                total_nodes=len(nodes),
                total_edges=len(edges),
            )

        return await _singleflight_read(("subgraph", entity_type, entity_id, limit), _load)

    async def get_relationships(
        self,
        relationship_type: RelationshipType | None = None,
        data_origin: str | None = None,
        skip: int = 0,
        limit: int = 25,
    ) -> list[GraphEdgeResponse]:
        """List stored relationships with optional type/origin filters and pagination."""
        cypher = """
            MATCH (src)-[r:ASSOCIATED_WITH|TARGETS|INDICATED_FOR]->(dst)
            WHERE ($relationship_type IS NULL OR type(r) = $relationship_type)
              AND ($data_origin IS NULL OR r.data_origin = $data_origin)
            RETURN elementId(r) AS rel_id, type(r) AS rel_type, properties(r) AS rel_props,
                   labels(src) AS src_labels, properties(src) AS src_props,
                   labels(dst) AS dst_labels, properties(dst) AS dst_props
            ORDER BY r.confidence_score DESC
            SKIP $skip
            LIMIT $limit
        """
        rows = await self.db.execute_read(
            cypher,
            {
                "relationship_type": relationship_type,
                "data_origin": data_origin,
                "skip": skip,
                "limit": limit,
            },
        )
        return [
            _serialize_edge(
                rel_id=row["rel_id"],
                rel_type=row["rel_type"],
                rel_props=row["rel_props"],
                src_labels=row["src_labels"],
                src_props=row["src_props"],
                dst_labels=row["dst_labels"],
                dst_props=row["dst_props"],
            )
            for row in rows
        ]

    async def get_overview_graph(self, limit: int = 60) -> OverviewGraphResponse:
        """Retrieve a bounded overview of nodes and relationships stored in Neo4j."""
        async def _load() -> OverviewGraphResponse:
            rel_rows = await self.db.execute_read(
                """
                MATCH (src)-[r:ASSOCIATED_WITH|TARGETS|INDICATED_FOR]->(dst)
                RETURN elementId(r) AS rel_id, type(r) AS rel_type, properties(r) AS rel_props,
                       labels(src) AS src_labels, properties(src) AS src_props,
                       labels(dst) AS dst_labels, properties(dst) AS dst_props
                LIMIT $limit
                """,
                {"limit": limit},
            )
            nodes_by_key: dict[tuple[str, str], GraphNodeResponse] = {}
            edges: list[GraphEdgeResponse] = []
            for row in rel_rows:
                src_type = _extract_entity_type(row["src_labels"])
                dst_type = _extract_entity_type(row["dst_labels"])
                src_node = _serialize_node(src_type, row["src_props"])
                dst_node = _serialize_node(dst_type, row["dst_props"])
                nodes_by_key[(src_node.entity_type, src_node.id)] = src_node
                nodes_by_key[(dst_node.entity_type, dst_node.id)] = dst_node
                edges.append(
                    _serialize_edge(
                        rel_id=row["rel_id"],
                        rel_type=row["rel_type"],
                        rel_props=row["rel_props"],
                        src_labels=row["src_labels"],
                        src_props=row["src_props"],
                        dst_labels=row["dst_labels"],
                        dst_props=row["dst_props"],
                    )
                )

            if not nodes_by_key:
                node_rows = await self.db.execute_read(
                    """
                    MATCH (n)
                    WHERE n:Gene OR n:Disease OR n:Drug
                    RETURN labels(n) AS labels, properties(n) AS props
                    LIMIT $limit
                    """,
                    {"limit": limit},
                )
                for row in node_rows:
                    node = _serialize_node(_extract_entity_type(row["labels"]), row["props"])
                    nodes_by_key[(node.entity_type, node.id)] = node

            nodes = list(nodes_by_key.values())
            return OverviewGraphResponse(
                nodes=nodes,
                edges=edges,
                total_nodes=len(nodes),
                total_edges=len(edges),
            )

        return await _singleflight_read(("overview", limit), _load)
