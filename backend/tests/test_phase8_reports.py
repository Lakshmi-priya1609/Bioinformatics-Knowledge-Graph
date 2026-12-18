from pathlib import Path
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import get_settings
from app.database.postgres_db import Base, get_db_session
from app.main import app
from app.routes.reports import get_report_service
from app.services.report_service import ReportService
from tests.test_phase7_ai import FakeAINeo4jDatabase


def test_reports_generate_list_and_export_csv_pdf_json(tmp_path: Path) -> None:
    """Verify protected report generation and CSV/PDF/JSON downloads."""
    db_file = tmp_path / "test_reports.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def _override_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    fake_neo4j = FakeAINeo4jDatabase()
    fake_neo4j.settings = get_settings().model_copy(update={"neo4j_password": "test"})  # type: ignore[attr-defined]
    fake_report_service = ReportService(neo4j_db=fake_neo4j, settings=get_settings())  # type: ignore[arg-type]

    app.dependency_overrides[get_db_session] = _override_db
    app.dependency_overrides[get_report_service] = lambda: fake_report_service
    try:
        client = TestClient(app)

        # Protected routes require JWT
        assert client.get("/api/reports").status_code == 401
        assert client.post("/api/reports/generate", json={"selected_gene": "EGFR"}).status_code == 401

        reg = client.post(
            "/api/auth/register",
            json={
                "full_name": "Rosalind Franklin",
                "email": "rosalind@example.edu",
                "password": "StrongPassword123!",
            },
        )
        assert reg.status_code == 201
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

        gen = client.post(
            "/api/reports/generate",
            headers=headers,
            json={
                "title": "EGFR Network Analysis",
                "search_query": "EGFR",
                "selected_gene": "EGFR",
                "selected_disease": "Lung carcinoma",
                "selected_drug": "Gefitinib",
            },
        )
        assert gen.status_code == 200
        rep = gen.json()
        assert rep["title"] == "EGFR Network Analysis"
        assert len(rep["relationships"]) == 2
        assert "PMID:15118073" in rep["references"]
        report_id = rep["id"]

        listed = client.get("/api/reports", headers=headers)
        assert listed.status_code == 200
        assert listed.json()["total"] == 1

        json_exp = client.get(f"/api/reports/export?report_id={report_id}&format=json", headers=headers)
        assert json_exp.status_code == 200
        assert json_exp.json()["id"] == report_id

        csv_exp = client.get(f"/api/reports/export?report_id={report_id}&format=csv", headers=headers)
        assert csv_exp.status_code == 200
        assert "EGFR Network Analysis" in csv_exp.text
        assert "ASSOCIATED_WITH" in csv_exp.text

        pdf_exp = client.get(f"/api/reports/export?report_id={report_id}&format=pdf", headers=headers)
        assert pdf_exp.status_code == 200
        assert pdf_exp.content.startswith(b"%PDF-")
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
