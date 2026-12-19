from fastapi import APIRouter, Depends, Query

from app.database.app_store import UserRecord
from app.models.biomedical import DrugDetailResponse, DrugSearchResponse
from app.services.biomedical_service import BiomedicalService, get_biomedical_service
from app.services.history_service import record_search_event
from app.utils.security import get_current_user

router = APIRouter(prefix="/drugs", tags=["Drugs"])


@router.get(
    "/search",
    response_model=DrugSearchResponse,
    summary="Search drugs and compounds by name or ChEMBL ID",
    description="Searches ChEMBL (with Open Targets fallback) and preserves clinical approval status.",
)
async def search_drugs(
    q: str = Query(..., min_length=1, description="Drug name or ChEMBL identifier"),
    limit: int = Query(default=10, ge=1, le=50),
    service: BiomedicalService = Depends(get_biomedical_service),
    current_user: UserRecord = Depends(get_current_user),
) -> DrugSearchResponse:
    """Search ChEMBL and Open Targets for matching drugs or experimental compounds."""
    results = await service.search_drugs(query=q, limit=limit)
    record_search_event(user_id=current_user.id, entity_type="Drug", query_text=q, action_type="search")
    return DrugSearchResponse(query=q, total=len(results), results=results)


@router.get(
    "/{drug_id}",
    response_model=DrugDetailResponse,
    summary="Get drug mechanism, targets, indications, bioactivity, and save to Neo4j",
    description=(
        "Retrieves normalized drug details from Open Targets and ChEMBL, including "
        "clinical stage (never assuming experimental compounds are approved), and saves to Neo4j."
    ),
)
async def get_drug(
    drug_id: str,
    save_to_graph: bool = Query(default=True, description="Save retrieved data into Neo4j"),
    service: BiomedicalService = Depends(get_biomedical_service),
    current_user: UserRecord = Depends(get_current_user),
) -> DrugDetailResponse:
    """Retrieve full drug profile by ChEMBL ID or drug name."""
    detail = await service.get_drug_detail(drug_identifier=drug_id, save_to_graph=save_to_graph)
    record_search_event(
        user_id=current_user.id,
        entity_type="Drug",
        query_text=drug_id,
        action_type="detail",
        entity_id=detail.drug_id,
        entity_label=detail.drug_name,
    )
    return detail
