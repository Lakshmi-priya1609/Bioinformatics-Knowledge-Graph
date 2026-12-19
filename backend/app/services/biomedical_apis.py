import logging
import re
import time
from typing import Any
import httpx

logger = logging.getLogger("biograph_ai.external_apis")

MYGENE_BASE_URL = "https://mygene.info/v3"
OPENTARGETS_GRAPHQL_URL = "https://api.platform.opentargets.org/api/v4/graphql"
CHEMBL_BASE_URL = "https://www.ebi.ac.uk/chembl/api/data"
UNIPROT_BASE_URL = "https://rest.uniprot.org/uniprotkb"
CHEMBL_ID_RE = re.compile(r"^CHEMBL\d+$")
UNIPROT_ID_RE = re.compile(r"^[A-Z0-9]{6,10}$")
_CACHE_TTL_SECONDS = 300.0
_CACHE_MAX_ENTRIES = 256
_API_RESPONSE_CACHE: dict[str, tuple[float, Any]] = {}


def _cache_get(key: str) -> tuple[bool, Any]:
    now = time.monotonic()
    entry = _API_RESPONSE_CACHE.get(key)
    if entry is None:
        return False, None
    expires_at, payload = entry
    if expires_at <= now:
        del _API_RESPONSE_CACHE[key]
        return False, None
    return True, payload


def _cache_set(key: str, payload: Any) -> None:
    now = time.monotonic()
    if len(_API_RESPONSE_CACHE) >= _CACHE_MAX_ENTRIES:
        oldest_key = min(_API_RESPONSE_CACHE, key=lambda k: _API_RESPONSE_CACHE[k][0])
        del _API_RESPONSE_CACHE[oldest_key]
    _API_RESPONSE_CACHE[key] = (now + _CACHE_TTL_SECONDS, payload)


class BiomedicalAPIClient:
    """Async HTTP client wrapping MyGene.info, Open Targets, ChEMBL, and UniProt."""

    def __init__(self, timeout_seconds: float = 15.0) -> None:
        self.timeout = httpx.Timeout(timeout_seconds)

    async def _get_json(self, url: str, params: dict[str, Any] | None = None) -> dict[str, Any] | None:
        """Perform a GET request and return parsed JSON, or None on transient failure."""
        cache_key = f"GET:{url}:{sorted((params or {}).items())}"
        hit, cached = _cache_get(cache_key)
        if hit:
            return cached
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                response = await client.get(url, params=params)
                if response.status_code == 404:
                    return None
                response.raise_for_status()
                data = response.json()
                _cache_set(cache_key, data)
                return data
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("External GET failed for %s: %s", url, exc)
            return None

    async def _post_opentargets(
        self, query: str, variables: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Execute a GraphQL query against Open Targets Platform v4 API."""
        cache_key = f"OT:{query.strip()}:{repr(sorted(variables.items()))}"
        hit, cached = _cache_get(cache_key)
        if hit:
            return cached
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                response = await client.post(
                    OPENTARGETS_GRAPHQL_URL,
                    json={"query": query, "variables": variables},
                )
                response.raise_for_status()
                payload = response.json()
                if payload.get("errors"):
                    logger.warning("Open Targets GraphQL errors: %s", payload["errors"])
                data = payload.get("data")
                if data is not None:
                    _cache_set(cache_key, data)
                return data
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("Open Targets GraphQL request failed: %s", exc)
            return None

    # --- MyGene.info ---
    async def search_mygene(self, query: str, size: int = 10) -> list[dict[str, Any]]:
        """Query MyGene.info v3 for human genes matching symbol, name, or ID."""
        data = await self._get_json(
            f"{MYGENE_BASE_URL}/query",
            params={
                "q": query,
                "species": "human",
                "fields": "symbol,name,ensembl.gene,entrezgene,summary,taxid,uniprot",
                "size": size,
            },
        )
        return (data or {}).get("hits", [])

    # --- UniProt ---
    async def fetch_uniprot_entry(self, accession: str) -> dict[str, Any] | None:
        """Fetch protein annotation JSON from UniProtKB REST API."""
        clean_acc = (accession or "").strip().upper()
        if not UNIPROT_ID_RE.fullmatch(clean_acc):
            return None
        return await self._get_json(f"{UNIPROT_BASE_URL}/{clean_acc}.json")

    # --- Open Targets Platform ---
    async def search_opentargets(
        self, query: str, entity_names: list[str], size: int = 10
    ) -> list[dict[str, Any]]:
        """Search targets, diseases, or drugs on Open Targets Platform."""
        gql = """
        query($q: String!, $entities: [String!]!, $size: Int!) {
          search(queryString: $q, entityNames: $entities, page: {index: 0, size: $size}) {
            hits {
              id
              entity
              name
              description
            }
          }
        }
        """
        data = await self._post_opentargets(
            gql, {"q": query, "entities": entity_names, "size": size}
        )
        return ((data or {}).get("search") or {}).get("hits", [])

    async def fetch_opentargets_target(
        self, ensembl_id: str, disease_limit: int = 15
    ) -> dict[str, Any] | None:
        """Fetch target details, associated diseases, and clinical drug candidates."""
        gql = """
        query($id: String!, $size: Int!) {
          target(ensemblId: $id) {
            id
            approvedSymbol
            approvedName
            functionDescriptions
            associatedDiseases(page: {index: 0, size: $size}) {
              rows {
                score
                disease {
                  id
                  name
                  description
                }
              }
            }
            drugAndClinicalCandidates {
              count
              rows {
                id
                maxClinicalStage
                drug {
                  id
                  name
                  drugType
                  maximumClinicalStage
                }
              }
            }
          }
        }
        """
        data = await self._post_opentargets(gql, {"id": ensembl_id, "size": disease_limit})
        return (data or {}).get("target")

    async def fetch_opentargets_disease(
        self, disease_id: str, target_limit: int = 15
    ) -> dict[str, Any] | None:
        """Fetch disease details, associated targets, and clinical drug candidates."""
        gql = """
        query($id: String!, $size: Int!) {
          disease(efoId: $id) {
            id
            name
            description
            dbXRefs
            associatedTargets(page: {index: 0, size: $size}) {
              rows {
                score
                target {
                  id
                  approvedSymbol
                  approvedName
                }
              }
            }
            drugAndClinicalCandidates {
              count
              rows {
                id
                maxClinicalStage
                drug {
                  id
                  name
                  drugType
                  maximumClinicalStage
                }
              }
            }
          }
        }
        """
        data = await self._post_opentargets(gql, {"id": disease_id, "size": target_limit})
        return (data or {}).get("disease")

    async def fetch_opentargets_drug(self, chembl_id: str) -> dict[str, Any] | None:
        """Fetch drug mechanisms of action and clinical indications from Open Targets."""
        gql = """
        query($id: String!) {
          drug(chemblId: $id) {
            id
            name
            description
            drugType
            maximumClinicalStage
            mechanismsOfAction {
              rows {
                mechanismOfAction
                actionType
                targetName
                targets {
                  id
                  approvedSymbol
                  approvedName
                }
              }
            }
            indications {
              rows {
                maxClinicalStage
                disease {
                  id
                  name
                  description
                }
              }
            }
          }
        }
        """
        data = await self._post_opentargets(gql, {"id": chembl_id})
        return (data or {}).get("drug")

    # --- ChEMBL ---
    async def search_chembl_molecules(self, query: str, limit: int = 10) -> list[dict[str, Any]]:
        """Search ChEMBL molecules by name, synonym, or ChEMBL ID."""
        data = await self._get_json(
            f"{CHEMBL_BASE_URL}/molecule/search.json",
            params={"q": query, "limit": limit},
        )
        return (data or {}).get("molecules", [])

    async def fetch_chembl_molecule(self, chembl_id: str) -> dict[str, Any] | None:
        """Fetch molecule metadata from ChEMBL."""
        clean_id = (chembl_id or "").strip().upper()
        if not CHEMBL_ID_RE.fullmatch(clean_id):
            return None
        return await self._get_json(f"{CHEMBL_BASE_URL}/molecule/{clean_id}.json")

    async def fetch_chembl_mechanisms(self, chembl_id: str) -> list[dict[str, Any]]:
        """Fetch curated mechanisms of action from ChEMBL."""
        clean_id = (chembl_id or "").strip().upper()
        if not CHEMBL_ID_RE.fullmatch(clean_id):
            return []
        data = await self._get_json(
            f"{CHEMBL_BASE_URL}/mechanism.json",
            params={"molecule_chembl_id": clean_id},
        )
        return (data or {}).get("mechanisms", [])

    async def fetch_chembl_activities(self, chembl_id: str, limit: int = 10) -> list[dict[str, Any]]:
        """Fetch bioactivity records (IC50, Ki, Kd, etc.) from ChEMBL."""
        clean_id = (chembl_id or "").strip().upper()
        if not CHEMBL_ID_RE.fullmatch(clean_id):
            return []
        data = await self._get_json(
            f"{CHEMBL_BASE_URL}/activity.json",
            params={"molecule_chembl_id": clean_id, "limit": limit},
        )
        return (data or {}).get("activities", [])
