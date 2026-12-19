from typing import Any
from pydantic import BaseModel, Field

from app.models.graph import EntityType, GraphEdgeResponse, GraphNodeResponse


class AIAskRequest(BaseModel):
    """Natural-language question payload for POST /api/ai/ask."""

    question: str = Field(..., min_length=3, max_length=1000)
    limit: int = Field(default=25, ge=1, le=100)


class EvidenceReference(BaseModel):
    """Structured biomedical evidence record retrieved from Neo4j."""

    relationship_type: str
    source_id: str
    source_label: str
    source_type: str
    target_id: str
    target_label: str
    target_type: str
    evidence_source: str = ""
    evidence_type: str = ""
    confidence_score: float | None = None
    publication_ref: str = ""
    reference_url: str = ""
    data_origin: str = ""


class AIAskResponse(BaseModel):
    """Evidence-grounded answer returned by POST /api/ai/ask."""

    question: str
    detected_intent: str
    extracted_entities: list[str]
    matched_nodes: list[GraphNodeResponse]
    evidence: list[EvidenceReference]
    answer: str
    mode: str
    evidence_found: bool
    disclaimer: str = (
        "Academic research summary grounded solely in retrieved Neo4j records. "
        "Association scores do not prove causation, and this output is not clinical advice."
    )


class AISummarizeRequest(BaseModel):
    """Graph summary payload: accepts displayed subgraph elements or an entity lookup."""

    nodes: list[GraphNodeResponse] = Field(default_factory=list, max_length=500)
    edges: list[GraphEdgeResponse] = Field(default_factory=list, max_length=1000)
    entity_type: EntityType | None = None
    entity_id: str | None = None


class AISummarizeResponse(BaseModel):
    """AI-generated summary of a knowledge graph or entity neighborhood."""

    summary: str
    mode: str
    total_nodes: int
    total_edges: int
    node_breakdown: dict[str, int]
    relationship_breakdown: dict[str, int]
    hub_entities: list[dict[str, Any]]
    references: list[str]
    disclaimer: str = (
        "Summary derived strictly from displayed/retrieved Neo4j nodes and edges. "
        "For academic exploration only, not clinical guidance."
    )
