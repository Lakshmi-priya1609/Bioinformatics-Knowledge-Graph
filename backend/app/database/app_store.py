from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Protocol

from fastapi import Depends, HTTPException, Request, status
from pymongo import DESCENDING, ReturnDocument
from pymongo.database import Database
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database.mongo_db import get_mongo_db
from app.database.postgres_db import get_db_session, get_postgres_db
from app.models.db_models import Report, SearchHistory, User


@dataclass
class UserRecord:
    id: int
    full_name: str
    email: str
    hashed_password: str
    institution: str
    role: str
    created_at: datetime


@dataclass
class SearchHistoryRecord:
    id: int
    user_id: int
    entity_type: str
    query_text: str
    entity_id: str
    entity_label: str
    action_type: str
    created_at: datetime


@dataclass
class TopEntityRecord:
    label: str
    entity_id: str
    count: int


@dataclass
class ReportRecord:
    id: int
    user_id: int
    title: str
    search_query: str
    selected_gene: str
    selected_disease: str
    selected_drug: str
    ai_summary: str
    payload_json: str
    created_at: datetime


class AppDataStore(Protocol):
    """Unified persistence contract implemented for both PostgreSQL and MongoDB."""

    def get_user_by_email(self, email: str) -> UserRecord | None: ...
    def get_user_by_id(self, user_id: int) -> UserRecord | None: ...
    def create_user(
        self, full_name: str, email: str, hashed_password: str, institution: str, role: str
    ) -> UserRecord: ...
    def add_search_history(
        self,
        user_id: int,
        entity_type: str,
        query_text: str,
        entity_id: str,
        entity_label: str,
        action_type: str,
    ) -> None: ...
    def get_recent_searches(self, user_id: int, limit: int = 8) -> list[SearchHistoryRecord]: ...
    def get_recent_graphs(self, user_id: int, limit: int = 6) -> list[SearchHistoryRecord]: ...
    def get_top_entities(self, entity_type: str, limit: int = 5) -> list[TopEntityRecord]: ...
    def create_report(
        self,
        user_id: int,
        title: str,
        search_query: str,
        selected_gene: str,
        selected_disease: str,
        selected_drug: str,
        ai_summary: str,
        payload_json: str,
    ) -> ReportRecord: ...
    def list_reports(self, user_id: int, limit: int = 50) -> list[ReportRecord]: ...
    def get_report(self, report_id: int, user_id: int) -> ReportRecord | None: ...


class PostgresAppStore:
    """SQLAlchemy-backed store for PostgreSQL (and SQLite in unit tests)."""

    def __init__(self, session: Session) -> None:
        self.session = session

    def get_user_by_email(self, email: str) -> UserRecord | None:
        row = self.session.scalar(select(User).where(User.email == email))
        return self._to_user(row) if row else None

    def get_user_by_id(self, user_id: int) -> UserRecord | None:
        row = self.session.get(User, user_id)
        return self._to_user(row) if row else None

    def create_user(
        self, full_name: str, email: str, hashed_password: str, institution: str, role: str
    ) -> UserRecord:
        row = User(
            full_name=full_name,
            email=email,
            hashed_password=hashed_password,
            institution=institution,
            role=role,
        )
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return self._to_user(row)

    def add_search_history(
        self,
        user_id: int,
        entity_type: str,
        query_text: str,
        entity_id: str,
        entity_label: str,
        action_type: str,
    ) -> None:
        entry = SearchHistory(
            user_id=user_id,
            entity_type=entity_type,
            query_text=query_text,
            entity_id=entity_id,
            entity_label=entity_label,
            action_type=action_type,
        )
        self.session.add(entry)
        self.session.commit()

    def get_recent_searches(self, user_id: int, limit: int = 8) -> list[SearchHistoryRecord]:
        rows = self.session.scalars(
            select(SearchHistory)
            .where(SearchHistory.user_id == user_id)
            .order_by(desc(SearchHistory.created_at))
            .limit(limit)
        ).all()
        return [self._to_history(r) for r in rows]

    def get_recent_graphs(self, user_id: int, limit: int = 6) -> list[SearchHistoryRecord]:
        rows = self.session.scalars(
            select(SearchHistory)
            .where(
                SearchHistory.user_id == user_id,
                SearchHistory.action_type.in_(["detail", "graph"]),
            )
            .order_by(desc(SearchHistory.created_at))
            .limit(limit)
        ).all()
        return [self._to_history(r) for r in rows]

    def get_top_entities(self, entity_type: str, limit: int = 5) -> list[TopEntityRecord]:
        rows = self.session.execute(
            select(
                func.coalesce(
                    func.nullif(SearchHistory.entity_label, ""), SearchHistory.query_text
                ).label("label"),
                func.max(SearchHistory.entity_id).label("entity_id"),
                func.count(SearchHistory.id).label("cnt"),
            )
            .where(SearchHistory.entity_type == entity_type)
            .group_by("label")
            .order_by(desc("cnt"))
            .limit(limit)
        ).all()
        return [
            TopEntityRecord(
                label=str(r.label), entity_id=str(r.entity_id or ""), count=int(r.cnt)
            )
            for r in rows
        ]

    def create_report(
        self,
        user_id: int,
        title: str,
        search_query: str,
        selected_gene: str,
        selected_disease: str,
        selected_drug: str,
        ai_summary: str,
        payload_json: str,
    ) -> ReportRecord:
        row = Report(
            user_id=user_id,
            title=title,
            search_query=search_query,
            selected_gene=selected_gene,
            selected_disease=selected_disease,
            selected_drug=selected_drug,
            ai_summary=ai_summary,
            payload_json=payload_json,
        )
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return self._to_report(row)

    def list_reports(self, user_id: int, limit: int = 50) -> list[ReportRecord]:
        rows = self.session.scalars(
            select(Report)
            .where(Report.user_id == user_id)
            .order_by(desc(Report.created_at))
            .limit(limit)
        ).all()
        return [self._to_report(r) for r in rows]

    def get_report(self, report_id: int, user_id: int) -> ReportRecord | None:
        row = self.session.scalar(
            select(Report).where(Report.id == report_id, Report.user_id == user_id)
        )
        return self._to_report(row) if row else None

    @staticmethod
    def _to_user(row: User) -> UserRecord:
        return UserRecord(
            id=row.id,
            full_name=row.full_name,
            email=row.email,
            hashed_password=row.hashed_password,
            institution=row.institution,
            role=row.role,
            created_at=row.created_at,
        )

    @staticmethod
    def _to_history(row: SearchHistory) -> SearchHistoryRecord:
        return SearchHistoryRecord(
            id=row.id,
            user_id=row.user_id,
            entity_type=row.entity_type,
            query_text=row.query_text,
            entity_id=row.entity_id,
            entity_label=row.entity_label,
            action_type=row.action_type,
            created_at=row.created_at,
        )

    @staticmethod
    def _to_report(row: Report) -> ReportRecord:
        return ReportRecord(
            id=row.id,
            user_id=row.user_id,
            title=row.title,
            search_query=row.search_query,
            selected_gene=row.selected_gene,
            selected_disease=row.selected_disease,
            selected_drug=row.selected_drug,
            ai_summary=row.ai_summary,
            payload_json=row.payload_json,
            created_at=row.created_at,
        )


class MongoAppStore:
    """PyMongo-backed store for MongoDB Atlas."""

    def __init__(self, db: Database) -> None:
        self.db = db

    def _next_id(self, sequence_name: str) -> int:
        doc = self.db["counters"].find_one_and_update(
            {"_id": sequence_name},
            {"$inc": {"seq": 1}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
        return int(doc["seq"])

    def get_user_by_email(self, email: str) -> UserRecord | None:
        doc = self.db["users"].find_one({"email": email})
        return self._to_user(doc) if doc else None

    def get_user_by_id(self, user_id: int) -> UserRecord | None:
        doc = self.db["users"].find_one({"id": user_id})
        return self._to_user(doc) if doc else None

    def create_user(
        self, full_name: str, email: str, hashed_password: str, institution: str, role: str
    ) -> UserRecord:
        doc = {
            "id": self._next_id("users"),
            "full_name": full_name,
            "email": email,
            "hashed_password": hashed_password,
            "institution": institution,
            "role": role,
            "created_at": datetime.now(timezone.utc),
        }
        self.db["users"].insert_one(doc)
        return self._to_user(doc)

    def add_search_history(
        self,
        user_id: int,
        entity_type: str,
        query_text: str,
        entity_id: str,
        entity_label: str,
        action_type: str,
    ) -> None:
        self.db["search_history"].insert_one(
            {
                "id": self._next_id("search_history"),
                "user_id": user_id,
                "entity_type": entity_type,
                "query_text": query_text,
                "entity_id": entity_id,
                "entity_label": entity_label,
                "action_type": action_type,
                "created_at": datetime.now(timezone.utc),
            }
        )

    def get_recent_searches(self, user_id: int, limit: int = 8) -> list[SearchHistoryRecord]:
        docs = (
            self.db["search_history"]
            .find({"user_id": user_id})
            .sort("created_at", DESCENDING)
            .limit(limit)
        )
        return [self._to_history(d) for d in docs]

    def get_recent_graphs(self, user_id: int, limit: int = 6) -> list[SearchHistoryRecord]:
        docs = (
            self.db["search_history"]
            .find({"user_id": user_id, "action_type": {"$in": ["detail", "graph"]}})
            .sort("created_at", DESCENDING)
            .limit(limit)
        )
        return [self._to_history(d) for d in docs]

    def get_top_entities(self, entity_type: str, limit: int = 5) -> list[TopEntityRecord]:
        pipeline = [
            {"$match": {"entity_type": entity_type}},
            {
                "$project": {
                    "label": {
                        "$cond": [
                            {"$ne": ["$entity_label", ""]},
                            "$entity_label",
                            "$query_text",
                        ]
                    },
                    "entity_id": "$entity_id",
                }
            },
            {
                "$group": {
                    "_id": "$label",
                    "entity_id": {"$max": "$entity_id"},
                    "count": {"$sum": 1},
                }
            },
            {"$sort": {"count": -1}},
            {"$limit": limit},
        ]
        rows = self.db["search_history"].aggregate(pipeline)
        return [
            TopEntityRecord(
                label=str(r["_id"]),
                entity_id=str(r.get("entity_id") or ""),
                count=int(r["count"]),
            )
            for r in rows
        ]

    def create_report(
        self,
        user_id: int,
        title: str,
        search_query: str,
        selected_gene: str,
        selected_disease: str,
        selected_drug: str,
        ai_summary: str,
        payload_json: str,
    ) -> ReportRecord:
        doc = {
            "id": self._next_id("reports"),
            "user_id": user_id,
            "title": title,
            "search_query": search_query,
            "selected_gene": selected_gene,
            "selected_disease": selected_disease,
            "selected_drug": selected_drug,
            "ai_summary": ai_summary,
            "payload_json": payload_json,
            "created_at": datetime.now(timezone.utc),
        }
        self.db["reports"].insert_one(doc)
        return self._to_report(doc)

    def list_reports(self, user_id: int, limit: int = 50) -> list[ReportRecord]:
        docs = (
            self.db["reports"]
            .find({"user_id": user_id})
            .sort("created_at", DESCENDING)
            .limit(limit)
        )
        return [self._to_report(d) for d in docs]

    def get_report(self, report_id: int, user_id: int) -> ReportRecord | None:
        doc = self.db["reports"].find_one({"id": report_id, "user_id": user_id})
        return self._to_report(doc) if doc else None

    @staticmethod
    def _to_user(doc: dict) -> UserRecord:
        return UserRecord(
            id=int(doc["id"]),
            full_name=str(doc["full_name"]),
            email=str(doc["email"]),
            hashed_password=str(doc["hashed_password"]),
            institution=str(doc.get("institution", "")),
            role=str(doc.get("role", "Academic Researcher")),
            created_at=doc["created_at"],
        )

    @staticmethod
    def _to_history(doc: dict) -> SearchHistoryRecord:
        return SearchHistoryRecord(
            id=int(doc["id"]),
            user_id=int(doc["user_id"]),
            entity_type=str(doc["entity_type"]),
            query_text=str(doc["query_text"]),
            entity_id=str(doc.get("entity_id", "")),
            entity_label=str(doc.get("entity_label", "")),
            action_type=str(doc.get("action_type", "search")),
            created_at=doc["created_at"],
        )

    @staticmethod
    def _to_report(doc: dict) -> ReportRecord:
        return ReportRecord(
            id=int(doc["id"]),
            user_id=int(doc["user_id"]),
            title=str(doc["title"]),
            search_query=str(doc.get("search_query", "")),
            selected_gene=str(doc.get("selected_gene", "")),
            selected_disease=str(doc.get("selected_disease", "")),
            selected_drug=str(doc.get("selected_drug", "")),
            ai_summary=str(doc.get("ai_summary", "")),
            payload_json=str(doc.get("payload_json", "{}")),
            created_at=doc["created_at"],
        )


@contextmanager
def open_app_store(
    request: Request,
    settings: Settings,
) -> Generator[AppDataStore, None, None]:
    """Open and immediately close the active AppDataStore on exit."""
    override = request.app.dependency_overrides.get(get_db_session)
    if override is not None:
        gen = override()
        session = next(gen)
        try:
            yield PostgresAppStore(session)
        finally:
            try:
                next(gen)
            except StopIteration:
                pass
        return

    if settings.is_postgres_configured:
        session = get_postgres_db().get_session()
        try:
            yield PostgresAppStore(session)
        finally:
            session.close()
        return

    if settings.is_mongodb_configured:
        yield MongoAppStore(get_mongo_db().get_db())
        return

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=(
            "No application database is connected. Configure DATABASE_URL (PostgreSQL) "
            "or MONGODB_URI (MongoDB Atlas) in backend/.env."
        ),
    )


def get_app_store(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> Generator[AppDataStore, None, None]:
    """
    Yield the active AppDataStore (PostgreSQL when DATABASE_URL is configured or
    overridden in tests; otherwise MongoDB Atlas when MONGODB_URI is configured).
    """
    with open_app_store(request, settings) as store:
        yield store
