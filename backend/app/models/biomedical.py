from datetime import datetime
from pydantic import BaseModel, Field


class GeneSearchHit(BaseModel):
    """Normalized summary item returned when searching for genes."""

    gene_id: str
    symbol: str
    name: str
    entrez_id: str = ""
    uniprot_id: str = ""
    organism: str = "Homo sapiens"
    source: str
    data_origin: str = "live_api"


class GeneSearchResponse(BaseModel):
    """Response for GET /api/genes/search."""

    query: str
    total: int
    results: list[GeneSearchHit]


class RelatedDiseaseItem(BaseModel):
    """Disease associated with a gene."""

    disease_id: str
    disease_name: str
    description: str = ""
    association_score: float | None = Field(default=None, ge=0.0, le=1.0)
    evidence_source: str = "Open Targets Platform"
    score_note: str = "Association score reflects aggregated evidence strength, not proof of causation."


class RelatedDrugItem(BaseModel):
    """Drug or clinical candidate targeting a gene or linked to a disease."""

    drug_id: str
    drug_name: str
    drug_type: str = ""
    mechanism_of_action: str = ""
    clinical_stage: str = "UNKNOWN"
    is_approved: bool = False
    evidence_source: str = "Open Targets Platform"


class GeneDetailResponse(BaseModel):
    """Full normalized gene profile with diseases, drugs, UniProt function, and provenance."""

    gene_id: str
    symbol: str
    name: str
    entrez_id: str = ""
    uniprot_id: str = ""
    organism: str = "Homo sapiens"
    description: str = ""
    uniprot_function: str = ""
    related_diseases: list[RelatedDiseaseItem] = []
    associated_drugs: list[RelatedDrugItem] = []
    sources: list[str] = []
    retrieved_at: datetime
    data_origin: str = "live_api"
    saved_to_graph: bool = False
    graph_message: str = ""


class DiseaseSearchHit(BaseModel):
    """Normalized summary item returned when searching for diseases."""

    disease_id: str
    disease_name: str
    description: str = ""
    source: str = "Open Targets Platform"
    data_origin: str = "live_api"


class DiseaseSearchResponse(BaseModel):
    """Response for GET /api/diseases/search."""

    query: str
    total: int
    results: list[DiseaseSearchHit]


class RelatedGeneItem(BaseModel):
    """Gene associated with a disease."""

    gene_id: str
    symbol: str
    name: str
    association_score: float | None = Field(default=None, ge=0.0, le=1.0)
    evidence_source: str = "Open Targets Platform"
    score_note: str = "Association score reflects aggregated evidence strength, not proof of causation."


class DiseaseDetailResponse(BaseModel):
    """Full normalized disease profile with associated genes, drugs, and ontology refs."""

    disease_id: str
    disease_name: str
    description: str = ""
    ontology_id: str = ""
    cross_references: list[str] = []
    associated_genes: list[RelatedGeneItem] = []
    related_drugs: list[RelatedDrugItem] = []
    sources: list[str] = []
    retrieved_at: datetime
    data_origin: str = "live_api"
    saved_to_graph: bool = False
    graph_message: str = ""


class DrugSearchHit(BaseModel):
    """Normalized summary item returned when searching for drugs or compounds."""

    drug_id: str
    drug_name: str
    molecule_type: str = ""
    clinical_stage: str = "UNKNOWN"
    is_approved: bool = False
    source: str
    data_origin: str = "live_api"


class DrugSearchResponse(BaseModel):
    """Response for GET /api/drugs/search."""

    query: str
    total: int
    results: list[DrugSearchHit]


class DrugTargetItem(BaseModel):
    """Molecular gene target of a drug."""

    gene_id: str
    symbol: str
    name: str
    action_type: str = ""
    mechanism_of_action: str = ""
    evidence_source: str = "Open Targets / ChEMBL"


class DrugIndicationItem(BaseModel):
    """Disease indication for a drug."""

    disease_id: str
    disease_name: str
    description: str = ""
    clinical_stage: str = "UNKNOWN"
    is_approved_indication: bool = False
    evidence_source: str = "Open Targets / ChEMBL"


class BioactivityItem(BaseModel):
    """Bioactivity measurement retrieved from ChEMBL."""

    assay_chembl_id: str = ""
    target_chembl_id: str = ""
    target_pref_name: str = ""
    standard_type: str = ""
    standard_relation: str = ""
    standard_value: str = ""
    standard_units: str = ""
    assay_description: str = ""
    document_chembl_id: str = ""


class DrugDetailResponse(BaseModel):
    """Full normalized drug profile with mechanism, targets, indications, and ChEMBL bioactivity."""

    drug_id: str
    drug_name: str
    drug_type: str = ""
    description: str = ""
    clinical_stage: str = "UNKNOWN"
    approval_status: str = "Investigational / Unapproved"
    is_approved: bool = False
    mechanisms: list[str] = []
    molecular_targets: list[DrugTargetItem] = []
    associated_diseases: list[DrugIndicationItem] = []
    bioactivities: list[BioactivityItem] = []
    sources: list[str] = []
    retrieved_at: datetime
    data_origin: str = "live_api"
    saved_to_graph: bool = False
    graph_message: str = ""
