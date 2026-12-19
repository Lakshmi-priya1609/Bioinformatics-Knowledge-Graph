import logging
from typing import Any

from fastapi import HTTPException, status
from neo4j import AsyncDriver, AsyncGraphDatabase
from neo4j.exceptions import Neo4jError

from app.config import Settings, get_settings

logger = logging.getLogger("biograph_ai.neo4j")

SCHEMA_STATEMENTS = [
    "CREATE CONSTRAINT gene_id_unique IF NOT EXISTS FOR (g:Gene) REQUIRE g.gene_id IS UNIQUE",
    "CREATE CONSTRAINT disease_id_unique IF NOT EXISTS FOR (d:Disease) REQUIRE d.disease_id IS UNIQUE",
    "CREATE CONSTRAINT drug_id_unique IF NOT EXISTS FOR (dr:Drug) REQUIRE dr.drug_id IS UNIQUE",
    "CREATE INDEX gene_symbol_idx IF NOT EXISTS FOR (g:Gene) ON (g.symbol)",
    "CREATE INDEX disease_name_idx IF NOT EXISTS FOR (d:Disease) ON (d.disease_name)",
    "CREATE INDEX drug_name_idx IF NOT EXISTS FOR (dr:Drug) ON (dr.drug_name)",
]


class Neo4jDatabase:
    """Manages the asynchronous Neo4j driver lifecycle and schema constraints."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.driver: AsyncDriver | None = None
        self._constraints_initialized: bool = False

    async def connect(self) -> bool:
        """Create the Neo4j driver and verify connectivity if credentials are set."""
        if not self.settings.is_neo4j_configured:
            logger.warning(
                "Neo4j password is not configured in backend/.env. "
                "Graph database endpoints will remain unavailable until configured."
            )
            return False

        try:
            self.driver = AsyncGraphDatabase.driver(
                self.settings.neo4j_uri,
                auth=(self.settings.neo4j_user, self.settings.neo4j_password),
            )
            await self.driver.verify_connectivity()
            await self.init_constraints()
            logger.info("Connected to Neo4j at %s", self.settings.neo4j_uri)
            return True
        except Exception as exc:
            logger.error("Failed to connect to Neo4j: %s", exc)
            await self.close()
            return False

    async def close(self) -> None:
        """Close the Neo4j driver cleanly on shutdown."""
        self._constraints_initialized = False
        if self.driver is not None:
            await self.driver.close()
            self.driver = None
            logger.info("Neo4j driver closed.")

    async def init_constraints(self) -> None:
        """Create unique constraints and search indexes once per driver session."""
        if self.driver is None or self._constraints_initialized:
            return
        async with self.driver.session(database=self.settings.neo4j_database) as session:
            for statement in SCHEMA_STATEMENTS:
                await session.run(statement)
        self._constraints_initialized = True
        logger.info("Verified Neo4j unique constraints and indexes.")

    async def ensure_connected(self) -> AsyncDriver:
        """Return an active Neo4j driver or raise 503 with clear instructions."""
        if self.driver is None:
            connected = await self.connect()
            if not connected or self.driver is None:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=(
                        "Neo4j is not connected. Start your Neo4j instance and set "
                        "NEO4J_URI, NEO4J_USER, and NEO4J_PASSWORD in backend/.env."
                    ),
                )
        return self.driver

    async def execute_read(
        self, query: str, parameters: dict[str, Any] | None = None
    ) -> list[dict[str, Any]]:
        """Run a read Cypher query and return records as dictionaries."""
        driver = await self.ensure_connected()
        try:
            async with driver.session(database=self.settings.neo4j_database) as session:
                result = await session.run(query, parameters or {})
                return [record.data() async for record in result]
        except Neo4jError as exc:
            logger.error("Neo4j read error: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Neo4j query failed. Check backend logs for details.",
            ) from exc

    async def execute_write(
        self, query: str, parameters: dict[str, Any] | None = None
    ) -> list[dict[str, Any]]:
        """Run a write Cypher query and return records as dictionaries."""
        driver = await self.ensure_connected()
        try:
            async with driver.session(database=self.settings.neo4j_database) as session:
                result = await session.run(query, parameters or {})
                return [record.data() async for record in result]
        except Neo4jError as exc:
            logger.error("Neo4j write error: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Neo4j write failed. Check backend logs for details.",
            ) from exc

    async def check_health(self) -> dict[str, str]:
        """Return non-throwing Neo4j connectivity status for /api/health."""
        if not self.settings.is_neo4j_configured:
            return {"status": "not_configured"}
        try:
            if self.driver is None:
                self.driver = AsyncGraphDatabase.driver(
                    self.settings.neo4j_uri,
                    auth=(self.settings.neo4j_user, self.settings.neo4j_password),
                )
            await self.driver.verify_connectivity()
            return {"status": "connected"}
        except Exception as exc:
            logger.warning("Neo4j health check failed: %s", exc)
            await self.close()
            return {"status": "disconnected"}


_neo4j_db: Neo4jDatabase | None = None


def get_neo4j_db() -> Neo4jDatabase:
    """Return the singleton Neo4jDatabase manager."""
    global _neo4j_db
    if _neo4j_db is None:
        _neo4j_db = Neo4jDatabase(get_settings())
    return _neo4j_db
