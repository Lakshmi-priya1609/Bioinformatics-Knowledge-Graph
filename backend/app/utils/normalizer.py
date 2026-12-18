import re
from typing import Any
import pandas as pd


TAXON_NAMES: dict[int, str] = {
    9606: "Homo sapiens",
    10090: "Mus musculus",
    10116: "Rattus norvegicus",
}


def clean_text(value: Any, default: str = "") -> str:
    """Normalize arbitrary scalar values to stripped text without 'None'/'nan' artifacts."""
    if value is None:
        return default
    text = str(value).strip()
    if text.lower() in {"", "none", "null", "nan"}:
        return default
    return re.sub(r"\s+", " ", text)


def normalize_disease_id(disease_id: str) -> str:
    """Convert colon-separated ontology IDs (EFO:0001071) to Open Targets format (EFO_0001071)."""
    cleaned = clean_text(disease_id).upper()
    if ":" in cleaned and not cleaned.startswith("HTTP"):
        return cleaned.replace(":", "_", 1)
    return cleaned


def normalize_drug_id(drug_id: str) -> str:
    """Normalize ChEMBL identifiers to uppercase without whitespace."""
    return clean_text(drug_id).upper()


def format_clinical_stage(stage: Any, max_phase: Any = None) -> tuple[str, bool, str]:
    """
    Convert Open Targets clinical stage or ChEMBL max_phase into:
    (stage_code, is_approved, human_readable_status).
    Never assumes an investigational compound is an approved medicine.
    """
    raw_stage = clean_text(stage).upper()
    if raw_stage:
        is_approved = raw_stage == "APPROVAL"
        if is_approved:
            return raw_stage, True, "Approved medicine (clinical approval reached)"
        return raw_stage, False, f"Experimental / investigational ({raw_stage.replace('_', ' ').title()})"

    if max_phase is not None:
        try:
            phase_num = float(max_phase)
            if phase_num >= 4.0:
                return "APPROVAL", True, "Approved medicine (ChEMBL max phase 4)"
            if phase_num > 0:
                return f"PHASE_{int(phase_num)}", False, f"Investigational compound (ChEMBL max phase {phase_num:g})"
            return "PRECLINICAL", False, "Preclinical / experimental compound (not approved)"
        except (TypeError, ValueError):
            pass

    return "UNKNOWN", False, "Clinical approval status unverified / investigational"


def deduplicate_records(records: list[dict[str, Any]], key_field: str) -> list[dict[str, Any]]:
    """Use pandas to clean missing key values and drop duplicate records preserving order."""
    if not records:
        return []
    df = pd.DataFrame(records)
    if key_field not in df.columns:
        return records
    df[key_field] = df[key_field].fillna("").astype(str).str.strip()
    df = df[df[key_field] != ""]
    df = df.drop_duplicates(subset=[key_field], keep="first")
    return df.to_dict(orient="records")
