import logging
from collections.abc import Generator

from fastapi import HTTPException, status
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import Settings, get_settings

logger = logging.getLogger("biograph_ai.postgres")


class Base(DeclarativeBase):
    """SQLAlchemy declarative base for PostgreSQL tables."""


class PostgresDatabase:
    """Manages SQLAlchemy engine and sessions for PostgreSQL."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.engine: Engine | None = None
        self.session_factory: sessionmaker[Session] | None = None

    def connect(self) -> bool:
        """Initialize the SQLAlchemy engine and create tables if configured."""
        if not self.settings.is_postgres_configured:
            logger.warning(
                "DATABASE_URL is not configured in backend/.env. "
                "Authentication and search history require PostgreSQL."
            )
            return False

        try:
            is_sqlite = self.settings.database_url.startswith("sqlite")
            if is_sqlite:
                engine_kwargs: dict = {
                    "future": True,
                    "pool_size": 30,
                    "max_overflow": 70,
                    "pool_timeout": 15,
                    "connect_args": {"check_same_thread": False, "timeout": 15},
                }
            else:
                engine_kwargs = {
                    "pool_pre_ping": True,
                    "pool_size": 30,
                    "max_overflow": 70,
                    "pool_timeout": 15,
                    "future": True,
                }
            self.engine = create_engine(
                self.settings.database_url,
                **engine_kwargs,
            )
            self.session_factory = sessionmaker(
                bind=self.engine,
                autoflush=False,
                autocommit=False,
                expire_on_commit=False,
            )
            # Import models so Base.metadata knows all tables before create_all
            from app.models import db_models  # noqa: F401

            Base.metadata.create_all(bind=self.engine)
            with self.engine.connect() as conn:
                if is_sqlite:
                    conn.execute(text("PRAGMA journal_mode=WAL"))
                    conn.execute(text("PRAGMA synchronous=NORMAL"))
                    conn.execute(text("PRAGMA busy_timeout=5000"))
                conn.execute(text("SELECT 1"))
            logger.info("Connected to PostgreSQL and verified schema.")
            return True
        except Exception as exc:
            logger.error("Failed to connect to PostgreSQL: %s", exc)
            self.close()
            return False

    def close(self) -> None:
        """Dispose the SQLAlchemy engine on shutdown."""
        if self.engine is not None:
            self.engine.dispose()
            self.engine = None
            self.session_factory = None
            logger.info("PostgreSQL engine disposed.")

    def get_session(self) -> Session:
        """Return a new SQLAlchemy session or raise 503 if Postgres is unavailable."""
        if self.session_factory is None:
            if not self.connect() or self.session_factory is None:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=(
                        "PostgreSQL is not connected. Start PostgreSQL and configure "
                        "DATABASE_URL in backend/.env."
                    ),
                )
        return self.session_factory()

    def check_health(self) -> dict[str, str]:
        """Return non-throwing PostgreSQL health status for /api/health."""
        if not self.settings.is_postgres_configured:
            return {"status": "not_configured"}
        try:
            if self.engine is None:
                if not self.connect():
                    return {"status": "disconnected"}
            assert self.engine is not None
            with self.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return {"status": "connected"}
        except Exception as exc:
            logger.warning("PostgreSQL health check failed: %s", exc)
            return {"status": "disconnected"}


_postgres_db: PostgresDatabase | None = None


def get_postgres_db() -> PostgresDatabase:
    """Return the singleton PostgresDatabase manager."""
    global _postgres_db
    if _postgres_db is None:
        _postgres_db = PostgresDatabase(get_settings())
    return _postgres_db


def get_db_session() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a PostgreSQL session per request."""
    db = get_postgres_db()
    session = db.get_session()
    try:
        yield session
    finally:
        session.close()
