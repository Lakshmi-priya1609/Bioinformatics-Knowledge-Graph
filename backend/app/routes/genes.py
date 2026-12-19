from fastapi import APIRouter, Depends, Query

from app.database.app_store import UserRecord
from app.models.biomedical import GeneDetailResponse, GeneSearchResponse
from app.services.biomedical_service import BiomedicalService, get_biomedical_service
from app.services.history_service import record_search_event
from app.utils.security import get_current_user

router = APIRouter(prefix="/genes", tags=["Genes"])


@router.get(
    "/search",
    response_model=GeneSearchResponse,
    summary="Search genes by symbol, name, or ID",
    description="Searches MyGene.info (with Open Targets fallback) and returns normalized human genes.",
)
async def search_genes(
    q: str = Query(..., min_length=1, description="Gene symbol, name, Ensembl ID, or Entrez ID"),
    limit: int = Query(default=10, ge=1, le=50),
    service: BiomedicalService = Depends(get_biomedical_service),
    current_user: UserRecord = Depends(get_current_user),
) -> GeneSearchResponse:
    """Search external biomedical APIs for matching genes."""
    results = await service.search_genes(query=q, limit=limit)
    record_search_event(user_id=current_user.id, entity_type="Gene", query_text=q, action_type="search")
    return GeneSearchResponse(query=q, total=len(results), results=results)


@router.get(
    "/{gene_id}",
    response_model=GeneDetailResponse,
    summary="Get gene details, diseases, drugs, and save to Neo4j",
    description=(
        "Retrieves normalized gene metadata from MyGene.info, Open Targets, and UniProt, "
        "and merges supported nodes/relationships into Neo4j when configured."
    ),
)
async def get_gene(
    gene_id: str,
    save_to_graph: bool = Query(default=True, description="Save retrieved data into Neo4j"),
    service: BiomedicalService = Depends(get_biomedical_service),
    current_user: UserRecord = Depends(get_current_user),
) -> GeneDetailResponse:
    """Retrieve full gene profile by Ensembl ID, Entrez ID, or gene symbol."""
    detail = await service.get_gene_detail(gene_identifier=gene_id, save_to_graph=save_to_graph)
    record_search_event(
        user_id=current_user.id,
        entity_type="Gene",
        query_text=gene_id,
        action_type="detail",
        entity_id=detail.gene_id,
        entity_label=detail.symbol,
    )
    return detail
