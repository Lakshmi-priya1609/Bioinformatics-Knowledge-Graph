from pathlib import Path
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.database.postgres_db import Base, get_db_session
from app.main import app
from app.models.db_models import User
from app.services.history_service import record_search_event


def test_auth_register_login_profile_and_dashboard_stats(tmp_path: Path) -> None:
    """Verify registration, bcrypt hashing, JWT auth, protected routes, and real dashboard aggregations."""
    db_file = tmp_path / "test_biograph.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def _override_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db_session] = _override_db
    try:
        client = TestClient(app)

        # Unauthenticated profile request must fail with 401
        assert client.get("/api/auth/profile").status_code == 401
        assert client.get("/api/dashboard/stats").status_code == 401

        # Register user
        reg = client.post(
            "/api/auth/register",
            json={
                "full_name": "Ada Lovelace",
                "email": "ada@example.edu",
                "password": "StrongPassword123!",
                "institution": "BioResearch Lab",
            },
        )
        assert reg.status_code == 201
        token = reg.json()["access_token"]
        user_id = reg.json()["user"]["id"]

        # Duplicate email rejected
        dup = client.post(
            "/api/auth/register",
            json={
                "full_name": "Ada Two",
                "email": "ada@example.edu",
                "password": "StrongPassword123!",
            },
        )
        assert dup.status_code == 409

        # Password must be hashed in DB
        with TestingSessionLocal() as session:
            stored = session.scalar(select(User).where(User.id == user_id))
            assert stored is not None
            assert stored.hashed_password != "StrongPassword123!"
            assert stored.hashed_password.startswith("$2")

        # Wrong password rejected
        bad_login = client.post(
            "/api/auth/login",
            json={"email": "ada@example.edu", "password": "wrong"},
        )
        assert bad_login.status_code == 401

        # Valid login works
        good_login = client.post(
            "/api/auth/login",
            json={"email": "ada@example.edu", "password": "StrongPassword123!"},
        )
        assert good_login.status_code == 200
        headers = {"Authorization": f"Bearer {token}"}

        # Protected profile works
        profile = client.get("/api/auth/profile", headers=headers)
        assert profile.status_code == 200
        assert profile.json()["email"] == "ada@example.edu"

        # Record real search & detail events and verify dashboard aggregates
        with TestingSessionLocal() as session:
            record_search_event(user_id, "Gene", "EGFR", "detail", "ENSG00000146648", "EGFR", db=session)
            record_search_event(user_id, "Gene", "EGFR", "search", db=session)
            record_search_event(user_id, "Disease", "Lung carcinoma", "detail", "MONDO_0005138", "lung carcinoma", db=session)
            record_search_event(user_id, "Drug", "Gefitinib", "detail", "CHEMBL939", "GEFITINIB", db=session)

        dash = client.get("/api/dashboard/stats", headers=headers)
        assert dash.status_code == 200
        data = dash.json()
        assert len(data["recent_searches"]) == 4
        assert len(data["recent_graphs"]) == 3
        assert data["top_genes"][0]["label"] == "EGFR"
        assert data["top_genes"][0]["count"] == 2
        assert data["top_diseases"][0]["label"] == "lung carcinoma"
        assert data["top_drugs"][0]["label"] == "GEFITINIB"
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
