from datetime import datetime
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.database.app_store import (
    AppDataStore,
    SearchHistoryRecord,
    UserRecord,
    get_app_store,
)
from app.database.neo4j_db import Neo4jDatabase, get_neo4j_db
from app.services.graph_service import GraphService
from app.utils.security import get_current_user

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])


class FrequencyItem(BaseModel):
    label: str
    entity_id: str
    count: int


class HistoryItem(BaseModel):
    id: int
    entity_type: str
    query_text: str
    entity_id: str
    entity_label: str
    action_type: str
    created_at: datetime


class DashboardStatsResponse(BaseModel):
    """Dashboard metrics computed strictly from real Neo4j and user-store records."""

    total_genes: int
    total_diseases: int
    total_drugs: int
    total_relationships: int
    sample_nodes: int
    live_nodes: int
    neo4j_connected: bool
    recent_searches: list[HistoryItem]
    recent_graphs: list[HistoryItem]
    top_genes: list[FrequencyItem]
    top_diseases: list[FrequencyItem]
    top_drugs: list[FrequencyItem]


@router.get(
    "/stats",
    response_model=DashboardStatsResponse,
    summary="Get real-time dashboard counts, recent searches, and top entities",
)
async def get_dashboard_stats(
    _current_user: UserRecord = Depends(get_current_user),
    store: AppDataStore = Depends(get_app_store),
    neo4j_db: Neo4jDatabase = Depends(get_neo4j_db),
) -> DashboardStatsResponse:
    """Compute all dashboard metrics directly from Neo4j and PostgreSQL/MongoDB."""
    total_genes = total_diseases = total_drugs = total_relationships = 0
    sample_nodes = live_nodes = 0
    neo4j_connected = False

    if neo4j_db.settings.is_neo4j_configured:
        try:
            stats = await GraphService(neo4j_db).get_graph_stats()
            total_genes = stats.genes
            total_diseases = stats.diseases
            total_drugs = stats.drugs
            total_relationships = stats.relationships
            sample_nodes = stats.sample_nodes
            live_nodes = stats.live_nodes
            neo4j_connected = True
        except Exception:
            neo4j_connected = False

    def _to_history(row: SearchHistoryRecord) -> HistoryItem:
        return HistoryItem(
            id=row.id,
            entity_type=row.entity_type,
            query_text=row.query_text,
            entity_id=row.entity_id,
            entity_label=row.entity_label,
            action_type=row.action_type,
            created_at=row.created_at,
        )

    return DashboardStatsResponse(
        total_genes=total_genes,
        total_diseases=total_diseases,
        total_drugs=total_drugs,
        total_relationships=total_relationships,
        sample_nodes=sample_nodes,
        live_nodes=live_nodes,
        neo4j_connected=neo4j_connected,
        recent_searches=[_to_history(r) for r in store.get_recent_searches(_current_user.id, 8)],
        recent_graphs=[_to_history(r) for r in store.get_recent_graphs(_current_user.id, 6)],
        top_genes=[
            FrequencyItem(label=t.label, entity_id=t.entity_id, count=t.count)
            for t in store.get_top_entities("Gene", 5)
        ],
        top_diseases=[
            FrequencyItem(label=t.label, entity_id=t.entity_id, count=t.count)
            for t in store.get_top_entities("Disease", 5)
        ],
        top_drugs=[
            FrequencyItem(label=t.label, entity_id=t.entity_id, count=t.count)
            for t in store.get_top_entities("Drug", 5)
        ],
    )
