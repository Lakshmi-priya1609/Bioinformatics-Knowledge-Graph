from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field

ExportFormat = Literal["csv", "pdf", "json"]


class ReportGenerateRequest(BaseModel):
    """Request payload for POST /api/reports/generate."""

    title: str = Field(default="", max_length=255)
    search_query: str = Field(default="", max_length=255)
    selected_gene: str = Field(default="", max_length=120)
    selected_disease: str = Field(default="", max_length=120)
    selected_drug: str = Field(default="", max_length=120)


class ReportRelationshipItem(BaseModel):
    """Relationship entry included in a generated biomedical report."""

    source: str
    source_type: str
    relationship_type: str
    target: str
    target_type: str
    description: str
    evidence_source: str = ""
    evidence_type: str = ""
    confidence_score: float | None = None
    publication_ref: str = ""
    data_origin: str = ""


class ReportDetailResponse(BaseModel):
    """Full generated report stored in PostgreSQL and exportable as CSV/PDF/JSON."""

    id: int
    title: str
    search_query: str
    selected_gene: str
    selected_disease: str
    selected_drug: str
    related_entities: list[dict[str, Any]]
    relationships: list[ReportRelationshipItem]
    ai_summary: str
    references: list[str]
    created_at: datetime
    disclaimer: str = (
        "Generated for academic research and educational exploration only. "
        "Association scores do not imply causation and are not clinical guidance."
    )


class ReportListResponse(BaseModel):
    """Response for GET /api/reports."""

    total: int
    reports: list[ReportDetailResponse]
