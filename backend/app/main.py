from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.database.mongo_db import get_mongo_db
from app.database.neo4j_db import get_neo4j_db
from app.database.postgres_db import get_postgres_db
from app.routes.ai import router as ai_router
from app.routes.auth import router as auth_router
from app.routes.dashboard import router as dashboard_router
from app.routes.diseases import router as diseases_router
from app.routes.drugs import router as drugs_router
from app.routes.genes import router as genes_router
from app.routes.graph import router as graph_router
from app.routes.health import router as health_router
from app.routes.reports import router as reports_router
from app.utils.logger import configure_logging
from app.utils.rate_limit import InMemoryRateLimitMiddleware

settings = get_settings()
logger = configure_logging(settings.log_level)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Connect to Neo4j, PostgreSQL, and MongoDB on startup (when configured) and close cleanly."""
    neo4j_db = get_neo4j_db()
    postgres_db = get_postgres_db()
    mongo_db = get_mongo_db()
    await neo4j_db.connect()
    postgres_db.connect()
    mongo_db.connect()
    try:
        yield
    finally:
        await neo4j_db.close()
        postgres_db.close()
        mongo_db.close()


app = FastAPI(
    title=settings.app_name,
    description=(
        "REST API for the AI Knowledge Graph for Gene-Disease-Drug Networks. "
        "For academic research and educational exploration only."
    ),
    version=settings.app_version,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(
    InMemoryRateLimitMiddleware,
    max_requests_per_minute=settings.rate_limit_per_minute,
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Return clean validation error responses for malformed requests."""
    logger.warning("Validation error on %s: %s", request.url.path, exc.errors())
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={"error": "Validation Error", "detail": exc.errors()},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Catch unexpected errors without exposing internal stack traces."""
    logger.exception("Unhandled error on %s", request.url.path)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "error": "Internal Server Error",
            "detail": "An unexpected server error occurred. Check backend logs for details.",
        },
    )


@app.get("/", tags=["Root"], summary="API Root")
async def root() -> dict[str, str]:
    """Provide quick links to interactive API documentation and health check."""
    return {
        "message": f"Welcome to {settings.app_name} API",
        "docs": "/docs",
        "redoc": "/redoc",
        "health": "/api/health",
    }


app.include_router(health_router, prefix="/api")
app.include_router(auth_router, prefix="/api")
app.include_router(dashboard_router, prefix="/api")
app.include_router(genes_router, prefix="/api")
app.include_router(diseases_router, prefix="/api")
app.include_router(drugs_router, prefix="/api")
app.include_router(graph_router, prefix="/api")
app.include_router(ai_router, prefix="/api")
app.include_router(reports_router, prefix="/api")
logger.info("FastAPI application initialized in %s mode.", settings.environment)
