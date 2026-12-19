from fastapi import APIRouter, Depends, Query

from app.database.app_store import UserRecord
from app.models.biomedical import DiseaseDetailResponse, DiseaseSearchResponse
from app.services.biomedical_service import BiomedicalService, get_biomedical_service
from app.services.history_service import record_search_event
from app.utils.security import get_current_user

router = APIRouter(prefix="/diseases", tags=["Diseases"])


@router.get(
    "/search",
    response_model=DiseaseSearchResponse,
    summary="Search diseases by name or ontology ID",
    description="Searches Open Targets Platform for diseases matching name, MONDO, EFO, or DOID ID.",
)
async def search_diseases(
    q: str = Query(..., min_length=1, description="Disease name or ontology identifier"),
    limit: int = Query(default=10, ge=1, le=50),
    service: BiomedicalService = Depends(get_biomedical_service),
    current_user: UserRecord = Depends(get_current_user),
) -> DiseaseSearchResponse:
    """Search external biomedical APIs for matching diseases."""
    results = await service.search_diseases(query=q, limit=limit)
    record_search_event(user_id=current_user.id, entity_type="Disease", query_text=q, action_type="search")
    return DiseaseSearchResponse(query=q, total=len(results), results=results)


@router.get(
    "/{disease_id}",
    response_model=DiseaseDetailResponse,
    summary="Get disease details, associated genes, drugs, and save to Neo4j",
    description=(
        "Retrieves normalized disease annotations, gene associations, and drug candidates "
        "from Open Targets Platform and merges them into Neo4j when configured."
    ),
)
async def get_disease(
    disease_id: str,
    save_to_graph: bool = Query(default=True, description="Save retrieved data into Neo4j"),
    service: BiomedicalService = Depends(get_biomedical_service),
    current_user: UserRecord = Depends(get_current_user),
) -> DiseaseDetailResponse:
    """Retrieve full disease profile by EFO/MONDO ID or disease name."""
    detail = await service.get_disease_detail(
        disease_identifier=disease_id, save_to_graph=save_to_graph
    )
    record_search_event(
        user_id=current_user.id,
        entity_type="Disease",
        query_text=disease_id,
        action_type="detail",
        entity_id=detail.disease_id,
        entity_label=detail.disease_name,
    )
    return detail
