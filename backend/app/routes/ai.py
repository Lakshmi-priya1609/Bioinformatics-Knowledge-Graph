from fastapi import APIRouter, Depends

from app.database.app_store import UserRecord
from app.models.ai import (
    AIAskRequest,
    AIAskResponse,
    AISummarizeRequest,
    AISummarizeResponse,
)
from app.services.ai_service import AIService, get_ai_service
from app.utils.security import get_current_user

router = APIRouter(prefix="/ai", tags=["AI Analysis"])


@router.post(
    "/ask",
    response_model=AIAskResponse,
    summary="Ask natural-language questions grounded in Neo4j evidence",
    description=(
        "Extracts biomedical entities, retrieves matching subgraphs from Neo4j, ranks "
        "relationships with TF-IDF, and generates an evidence-grounded explanation."
    ),
)
async def ask_ai(
    payload: AIAskRequest,
    _current_user: UserRecord = Depends(get_current_user),
    service: AIService = Depends(get_ai_service),
) -> AIAskResponse:
    """Answer natural-language questions about Genes, Diseases, and Drugs using Neo4j."""
    return await service.ask_question(question=payload.question, limit=payload.limit)


@router.post(
    "/summarize",
    response_model=AISummarizeResponse,
    summary="Summarize a displayed or stored knowledge graph",
)
async def summarize_graph(
    payload: AISummarizeRequest,
    _current_user: UserRecord = Depends(get_current_user),
    service: AIService = Depends(get_ai_service),
) -> AISummarizeResponse:
    """Generate a structured summary of a subgraph or Neo4j network overview."""
    return await service.summarize_graph(payload)
