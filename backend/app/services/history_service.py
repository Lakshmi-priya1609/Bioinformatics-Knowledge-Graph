import logging
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.app_store import MongoAppStore, PostgresAppStore
from app.database.mongo_db import get_mongo_db
from app.database.postgres_db import get_postgres_db

logger = logging.getLogger("biograph_ai.history")


def record_search_event(
    user_id: int | None,
    entity_type: str,
    query_text: str,
    action_type: str = "search",
    entity_id: str = "",
    entity_label: str = "",
    db: Session | None = None,
) -> None:
    """
    Record an authenticated user's search or entity exploration in PostgreSQL or MongoDB.
    Fails silently with a warning if the store is offline so biomedical lookups stay resilient.
    """
    if user_id is None:
        return

    session: Session | None = None
    try:
        if db is not None:
            PostgresAppStore(db).add_search_history(
                user_id=user_id,
                entity_type=entity_type,
                query_text=query_text.strip()[:255],
                entity_id=entity_id.strip()[:120],
                entity_label=entity_label.strip()[:255],
                action_type=action_type,
            )
            return

        settings = get_settings()
        if settings.is_postgres_configured:
            session = get_postgres_db().get_session()
            PostgresAppStore(session).add_search_history(
                user_id=user_id,
                entity_type=entity_type,
                query_text=query_text.strip()[:255],
                entity_id=entity_id.strip()[:120],
                entity_label=entity_label.strip()[:255],
                action_type=action_type,
            )
            return

        if settings.is_mongodb_configured:
            MongoAppStore(get_mongo_db().get_db()).add_search_history(
                user_id=user_id,
                entity_type=entity_type,
                query_text=query_text.strip()[:255],
                entity_id=entity_id.strip()[:120],
                entity_label=entity_label.strip()[:255],
                action_type=action_type,
            )
    except Exception as exc:
        logger.warning("Could not record search history event: %s", exc)
    finally:
        if session is not None:
            session.close()
