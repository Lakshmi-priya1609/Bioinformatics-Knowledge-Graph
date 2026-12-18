from datetime import datetime
from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    """Response model for API health checks."""

    status: str = Field(..., examples=["ok"])
    service: str = Field(..., examples=["AI Knowledge Graph for Gene-Disease-Drug Networks"])
    version: str = Field(..., examples=["0.5.0"])
    environment: str = Field(..., examples=["development"])
    neo4j: dict[str, str]
    postgres: dict[str, str]
    mongodb: dict[str, str]
    timestamp_utc: datetime


class PlatformInfoResponse(BaseModel):
    """Metadata describing platform scope, data sources, and current phase."""

    name: str
    phase: str
    academic_disclaimer: str
    planned_data_sources: list[str]
    graph_node_types: list[str]
    graph_relationship_types: list[str]


class ErrorResponse(BaseModel):
    """Standardized error payload returned on validation or server failures."""

    error: str
    detail: str | list
