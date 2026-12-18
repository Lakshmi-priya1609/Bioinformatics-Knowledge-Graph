from datetime import datetime, timezone
from fastapi import APIRouter, Depends

from app.config import Settings, get_settings
from app.database.mongo_db import MongoDatabase, get_mongo_db
from app.database.neo4j_db import Neo4jDatabase, get_neo4j_db
from app.database.postgres_db import PostgresDatabase, get_postgres_db
from app.models.common import HealthResponse, PlatformInfoResponse

router = APIRouter(tags=["System & Health"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Check backend, Neo4j, and PostgreSQL health",
    description="Returns live service health, Neo4j and PostgreSQL connection statuses, version, and UTC timestamp.",
)
async def health_check(
    settings: Settings = Depends(get_settings),
    neo4j_db: Neo4jDatabase = Depends(get_neo4j_db),
    postgres_db: PostgresDatabase = Depends(get_postgres_db),
    mongo_db: MongoDatabase = Depends(get_mongo_db),
) -> HealthResponse:
    """Verify that the FastAPI server is running and report database statuses."""
    neo4j_status = await neo4j_db.check_health()
    postgres_status = postgres_db.check_health()
    mongo_status = mongo_db.check_health()
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        neo4j=neo4j_status,
        postgres=postgres_status,
        mongodb=mongo_status,
        timestamp_utc=datetime.now(timezone.utc),
    )


@router.get(
    "/info",
    response_model=PlatformInfoResponse,
    summary="Get platform capabilities and schema overview",
    description="Returns academic disclaimer, biomedical sources, and graph schema overview.",
)
async def platform_info(settings: Settings = Depends(get_settings)) -> PlatformInfoResponse:
    """Return high-level metadata about the biomedical knowledge graph platform."""
    return PlatformInfoResponse(
        name=settings.app_name,
        phase="Phase 8: Complete Full-Stack Application (Reports, Testing & Deployment Ready)",
        academic_disclaimer=(
            "Designed strictly for academic research and educational exploration, "
            "not for clinical diagnosis or treatment recommendations."
        ),
        planned_data_sources=[
            "MyGene.info",
            "Open Targets Platform",
            "ChEMBL",
            "UniProt",
        ],
        graph_node_types=["Gene", "Disease", "Drug"],
        graph_relationship_types=["ASSOCIATED_WITH", "TARGETS", "INDICATED_FOR"],
    )
