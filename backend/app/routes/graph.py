from pathlib import Path
from fastapi import APIRouter, Depends, Query

from app.database.app_store import UserRecord
from app.database.neo4j_db import Neo4jDatabase, get_neo4j_db
from app.models.graph import (
    DataOrigin,
    EntityType,
    GraphSearchResponse,
    GraphStatsResponse,
    OverviewGraphResponse,
    RelationshipListResponse,
    RelationshipType,
    SeedResultResponse,
    SubgraphResponse,
)
from app.services.graph_service import GraphService
from app.services.history_service import record_search_event
from app.utils.security import get_current_user

router = APIRouter(prefix="/graph", tags=["Knowledge Graph (Neo4j)"])

DATASETS_DIR = Path(__file__).resolve().parent.parent.parent.parent / "datasets"


def get_graph_service(db: Neo4jDatabase = Depends(get_neo4j_db)) -> GraphService:
    """Dependency injector for GraphService."""
    return GraphService(db)


@router.get(
    "/stats",
    response_model=GraphStatsResponse,
    summary="Get Neo4j node and relationship counts",
)
async def graph_stats(
    _current_user: UserRecord = Depends(get_current_user),
    service: GraphService = Depends(get_graph_service),
) -> GraphStatsResponse:
    """Return actual counts of stored Gene, Disease, Drug nodes and relationships."""
    return await service.get_graph_stats()


@router.post(
    "/seed-sample",
    response_model=SeedResultResponse,
    summary="Load sample CSV datasets into Neo4j",
    description=(
        "Idempotently merges datasets/genes.csv, diseases.csv, drugs.csv, and "
        "relationships.csv into Neo4j with data_origin='sample_csv'."
    ),
)
async def seed_sample_dataset(
    _current_user: UserRecord = Depends(get_current_user),
    service: GraphService = Depends(get_graph_service),
) -> SeedResultResponse:
    """Seed Neo4j with the starter CSV dataset for Phase 3 verification."""
    return await service.seed_from_csv_directory(DATASETS_DIR)


@router.get(
    "/overview",
    response_model=OverviewGraphResponse,
    summary="Get overview subgraph from Neo4j",
)
async def graph_overview(
    limit: int = Query(default=60, ge=1, le=200),
    _current_user: UserRecord = Depends(get_current_user),
    service: GraphService = Depends(get_graph_service),
) -> OverviewGraphResponse:
    """Return a bounded overview of stored Gene, Disease, Drug nodes and edges."""
    return await service.get_overview_graph(limit=limit)


@router.get(
    "/search",
    response_model=GraphSearchResponse,
    summary="Search Neo4j knowledge graph nodes",
)
async def search_graph(
    q: str = Query(..., min_length=1, description="Gene symbol, disease name, drug name, or ID"),
    entity_type: EntityType | None = Query(default=None, description="Optional node label filter"),
    limit: int = Query(default=20, ge=1, le=100),
    _current_user: UserRecord = Depends(get_current_user),
    service: GraphService = Depends(get_graph_service),
) -> GraphSearchResponse:
    """Search stored Gene, Disease, and Drug nodes in Neo4j."""
    results = await service.search_nodes(query=q, entity_type=entity_type, limit=limit)
    return GraphSearchResponse(query=q, total=len(results), results=results)


@router.get(
    "/relationships",
    response_model=RelationshipListResponse,
    summary="List stored biomedical relationships",
)
async def list_relationships(
    relationship_type: RelationshipType | None = Query(default=None),
    data_origin: DataOrigin | None = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=25, ge=1, le=100),
    _current_user: UserRecord = Depends(get_current_user),
    service: GraphService = Depends(get_graph_service),
) -> RelationshipListResponse:
    """Retrieve paginated relationships with evidence metadata."""
    relationships = await service.get_relationships(
        relationship_type=relationship_type,
        data_origin=data_origin,
        skip=skip,
        limit=limit,
    )
    return RelationshipListResponse(
        total=len(relationships),
        skip=skip,
        limit=limit,
        relationships=relationships,
    )


@router.get(
    "/{entity_type}/{entity_id}",
    response_model=SubgraphResponse,
    summary="Get entity neighborhood subgraph",
)
async def get_entity_graph(
    entity_type: EntityType,
    entity_id: str,
    limit: int = Query(default=50, ge=1, le=200),
    service: GraphService = Depends(get_graph_service),
    current_user: UserRecord = Depends(get_current_user),
) -> SubgraphResponse:
    """Retrieve a specific entity and its connected nodes and relationships from Neo4j."""
    subgraph = await service.get_entity_subgraph(
        entity_type=entity_type, entity_id=entity_id, limit=limit
    )
    record_search_event(
        user_id=current_user.id,
        entity_type=entity_type,
        query_text=entity_id,
        action_type="graph",
        entity_id=subgraph.center_entity.id,
        entity_label=subgraph.center_entity.label,
    )
    return subgraph
