from contextlib import asynccontextmanager
import anyio
from fastapi import FastAPI, Request, status
from fastapi.encoders import jsonable_encoder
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
    limiter = anyio.to_thread.current_default_thread_limiter()
    limiter.total_tokens = 128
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


is_production = settings.environment.strip().lower() == "production"

app = FastAPI(
    title=settings.app_name,
    description=(
        "REST API for the AI Knowledge Graph for Gene-Disease-Drug Networks. "
        "For academic research and educational exploration only."
    ),
    version=settings.app_version,
    docs_url=None if is_production else "/docs",
    redoc_url=None if is_production else "/redoc",
    openapi_url=None if is_production else "/openapi.json",
    lifespan=lifespan,
)


class SecurityHeadersMiddleware:
    """Pure ASGI HTTP security headers middleware with zero BaseHTTPMiddleware stream overhead."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")

        async def send_with_headers(message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.extend(
                    [
                        (b"x-content-type-options", b"nosniff"),
                        (b"x-frame-options", b"DENY"),
                        (b"referrer-policy", b"no-referrer"),
                        (b"strict-transport-security", b"max-age=31536000; includeSubDomains"),
                    ]
                )
                if not path.startswith(("/docs", "/redoc")):
                    headers.append((b"content-security-policy", b"default-src 'self'; frame-ancestors 'none'"))
                if path.startswith("/api/auth"):
                    headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)
app.add_middleware(
    InMemoryRateLimitMiddleware,
    max_requests_per_minute=settings.rate_limit_per_minute,
    auth_max_requests_per_minute=settings.auth_rate_limit_per_minute,
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Return clean JSON validation error responses without non-serializable ctx objects."""
    safe_errors = jsonable_encoder(exc.errors())
    logger.warning("Validation error on %s: %s", request.url.path, safe_errors)
    return JSONResponse(
        status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422),
        content={"error": "Validation Error", "detail": safe_errors},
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
