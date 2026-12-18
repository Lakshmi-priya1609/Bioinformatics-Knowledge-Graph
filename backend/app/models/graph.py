from typing import Any, Literal
from pydantic import BaseModel, Field, model_validator

EntityType = Literal["Gene", "Disease", "Drug"]
RelationshipType = Literal["ASSOCIATED_WITH", "TARGETS", "INDICATED_FOR"]
DataOrigin = Literal["sample_csv", "live_api"]

ALLOWED_RELATIONSHIP_SCHEMAS: dict[RelationshipType, tuple[EntityType, EntityType]] = {
    "ASSOCIATED_WITH": ("Gene", "Disease"),
    "TARGETS": ("Drug", "Gene"),
    "INDICATED_FOR": ("Drug", "Disease"),
}


class GeneNode(BaseModel):
    """Schema for a Gene node in Neo4j."""

    gene_id: str = Field(..., min_length=1, examples=["ENSG00000146648"])
    symbol: str = Field(..., min_length=1, examples=["EGFR"])
    name: str = Field(..., min_length=1, examples=["Epidermal growth factor receptor"])
    organism: str = Field(default="Homo sapiens", min_length=1)
    description: str = Field(default="")
    source: str = Field(default="Unknown")
    data_origin: DataOrigin = Field(default="live_api")


class DiseaseNode(BaseModel):
    """Schema for a Disease node in Neo4j."""

    disease_id: str = Field(..., min_length=1, examples=["EFO_0001071"])
    disease_name: str = Field(..., min_length=1, examples=["Lung carcinoma"])
    description: str = Field(default="")
    ontology_id: str = Field(default="")
    source: str = Field(default="Unknown")
    data_origin: DataOrigin = Field(default="live_api")


class DrugNode(BaseModel):
    """Schema for a Drug node in Neo4j."""

    drug_id: str = Field(..., min_length=1, examples=["CHEMBL939"])
    drug_name: str = Field(..., min_length=1, examples=["Gefitinib"])
    mechanism: str = Field(default="")
    source: str = Field(default="Unknown")
    data_origin: DataOrigin = Field(default="live_api")


class RelationshipCreate(BaseModel):
    """Validated relationship connecting two biomedical entities."""

    source_type: EntityType
    source_id: str = Field(..., min_length=1)
    relationship_type: RelationshipType
    target_type: EntityType
    target_id: str = Field(..., min_length=1)
    evidence_source: str = Field(..., min_length=1)
    evidence_type: str = Field(default="curated_association")
    confidence_score: float | None = Field(default=None, ge=0.0, le=1.0)
    publication_ref: str = Field(default="")
    last_updated: str = Field(default="")
    data_origin: DataOrigin = Field(default="live_api")

    @model_validator(mode="after")
    def validate_relationship_endpoints(self) -> "RelationshipCreate":
        """Reject unsupported node-pair combinations."""
        expected = ALLOWED_RELATIONSHIP_SCHEMAS[self.relationship_type]
        actual = (self.source_type, self.target_type)
        if actual != expected:
            raise ValueError(
                f"Invalid endpoints for {self.relationship_type}: expected {expected[0]} -> {expected[1]}, "
                f"got {actual[0]} -> {actual[1]}."
            )
        return self


class GraphNodeResponse(BaseModel):
    """Serialized node returned to REST and Cytoscape.js clients."""

    id: str
    entity_type: EntityType
    label: str
    data_origin: str
    properties: dict[str, Any]


class GraphEdgeResponse(BaseModel):
    """Serialized relationship returned to REST and Cytoscape.js clients."""

    id: str
    source: str
    target: str
    source_type: EntityType
    target_type: EntityType
    relationship_type: RelationshipType
    evidence_source: str = ""
    evidence_type: str = ""
    confidence_score: float | None = None
    publication_ref: str = ""
    last_updated: str = ""
    data_origin: str = ""


class SubgraphResponse(BaseModel):
    """Subgraph payload centered around a searched or selected entity."""

    center_entity: GraphNodeResponse
    nodes: list[GraphNodeResponse]
    edges: list[GraphEdgeResponse]
    total_nodes: int
    total_edges: int


class OverviewGraphResponse(BaseModel):
    """Overview subgraph returned from stored Neo4j nodes and relationships."""

    nodes: list[GraphNodeResponse]
    edges: list[GraphEdgeResponse]
    total_nodes: int
    total_edges: int


class GraphSearchResponse(BaseModel):
    """Search results across Neo4j nodes."""

    query: str
    total: int
    results: list[GraphNodeResponse]


class RelationshipListResponse(BaseModel):
    """Paginated list of stored relationships with provenance metadata."""

    total: int
    skip: int
    limit: int
    relationships: list[GraphEdgeResponse]


class GraphStatsResponse(BaseModel):
    """Live node and relationship counts read directly from Neo4j."""

    genes: int
    diseases: int
    drugs: int
    relationships: int
    sample_nodes: int
    live_nodes: int


class SeedResultResponse(BaseModel):
    """Summary returned after seeding the sample CSV dataset into Neo4j."""

    genes_merged: int
    diseases_merged: int
    drugs_merged: int
    relationships_merged: int
    data_origin: str = "sample_csv"
