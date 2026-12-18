import logging

from fastapi import HTTPException, status
from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.database import Database

from app.config import Settings, get_settings

logger = logging.getLogger("biograph_ai.mongodb")


class MongoDatabase:
    """Manages the PyMongo client and collections for MongoDB Atlas."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.client: MongoClient | None = None
        self.db: Database | None = None

    def connect(self) -> bool:
        """Initialize the MongoClient, verify connectivity, and ensure indexes."""
        if not self.settings.is_mongodb_configured:
            return False

        try:
            self.client = MongoClient(
                self.settings.mongodb_uri,
                serverSelectionTimeoutMS=8000,
            )
            self.client.admin.command("ping")
            self.db = self.client[self.settings.mongodb_database]
            self.db["users"].create_index([("email", ASCENDING)], unique=True)
            self.db["users"].create_index([("id", ASCENDING)], unique=True)
            self.db["search_history"].create_index([("created_at", DESCENDING)])
            self.db["search_history"].create_index([("entity_type", ASCENDING)])
            self.db["reports"].create_index([("user_id", ASCENDING), ("created_at", DESCENDING)])
            logger.info(
                "Connected to MongoDB Atlas database '%s'.",
                self.settings.mongodb_database,
            )
            return True
        except Exception as exc:
            logger.error("Failed to connect to MongoDB: %s", exc)
            self.close()
            return False

    def close(self) -> None:
        """Close the MongoClient cleanly on shutdown."""
        if self.client is not None:
            self.client.close()
            self.client = None
            self.db = None
            logger.info("MongoDB client closed.")

    def get_db(self) -> Database:
        """Return an active PyMongo Database or raise 503 if unavailable."""
        if self.db is None:
            if not self.connect() or self.db is None:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="MongoDB is not connected. Verify MONGODB_URI in backend/.env.",
                )
        return self.db

    def check_health(self) -> dict[str, str]:
        """Return non-throwing MongoDB connectivity status for /api/health."""
        if not self.settings.is_mongodb_configured:
            return {
                "status": "not_configured",
                "detail": "Set MONGODB_URI in backend/.env",
            }
        try:
            if self.client is None:
                if not self.connect():
                    return {"status": "disconnected", "detail": "Unable to connect to MongoDB"}
            assert self.client is not None
            self.client.admin.command("ping")
            return {"status": "connected", "database": self.settings.mongodb_database}
        except Exception as exc:
            return {"status": "disconnected", "detail": str(exc)}


_mongo_db: MongoDatabase | None = None


def get_mongo_db() -> MongoDatabase:
    """Return the singleton MongoDatabase manager."""
    global _mongo_db
    if _mongo_db is None:
        _mongo_db = MongoDatabase(get_settings())
    return _mongo_db
