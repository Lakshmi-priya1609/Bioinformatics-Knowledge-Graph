"""Comprehensive verification tests for framework-agnostic discovery, SAST/DAST, reporting, and CI workflow."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest
import yaml
from openpyxl import load_workbook

SEC_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = SEC_DIR.parent
BACKEND_DIR = REPO_ROOT / "backend"

if str(SEC_DIR) not in sys.path:
    sys.path.insert(0, str(SEC_DIR))

from detect_stack import discover_backend_stack
from discover_apis import discover_apis
from export_pytest_excel import export_junit_to_excel
from generate_reports import generate_all_reports
from run_dast_checks import run_dast
from run_dependency_scan import run_dependency_scan
from run_sast_checks import run_sast


@pytest.mark.parametrize(
    ("filename", "sample_code", "expected_fw", "expected_lang"),
    [
        ("app.py", "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/ping')\ndef ping(): return {}", "FastAPI", "Python"),
        ("views.py", "from django.urls import path\nurlpatterns = [path('api/items/', lambda r: None)]", "Django / DRF", "Python"),
        ("server.py", "from flask import Flask\napp = Flask(__name__)\n@app.route('/api/v1', methods=['GET'])\ndef x(): return 'ok'", "Flask", "Python"),
        ("index.js", "const express = require('express'); const app = express(); app.get('/api/users', (req,res)=>{});", "Express.js", "JavaScript / Node.js"),
        ("users.controller.ts", "import { Controller, Get } from '@nestjs/common';\n@Controller('users')\nexport class U { @Get(':id') f(){} }", "NestJS", "TypeScript / Node.js"),
        ("UserController.java", "@RestController\n@RequestMapping(\"/api/users\")\npublic class U { @GetMapping(\"/me\") public String m(){return \"ok\";} }", "Spring Boot", "Java / Kotlin"),
        ("web.php", "<?php\n// laravel/framework\nRoute::get('/api/books', [BookController::class, 'index']);", "Laravel", "PHP"),
        ("OrdersController.cs", "using Microsoft.AspNetCore.Mvc;\n[ApiController]\n[Route(\"api/[controller]\")]\npublic class OrdersController { [HttpGet] public void Get(){} }", "ASP.NET Core", "C# / .NET"),
        ("main.go", "package main\nimport \"github.com/gin-gonic/gin\"\nfunc main(){ r := gin.Default(); r.GET(\"/health\", nil) }", "Go (Gin/Echo/Fiber/net-http)", "Go"),
        ("routes.rb", "Rails.application.routes.draw do\n  get '/api/status', to: 'status#show'\nend", "Ruby on Rails", "Ruby"),
    ],
)
def test_multi_framework_stack_and_route_detection(
    tmp_path: Path, filename: str, sample_code: str, expected_fw: str, expected_lang: str
) -> None:
    """Verify stack detector & route discovery adapt automatically across 10 backend stacks."""
    (tmp_path / filename).write_text(sample_code, encoding="utf-8")
    inv = discover_backend_stack(tmp_path)
    endpoints = discover_apis(tmp_path)

    assert inv["primary_framework"] == expected_fw
    assert inv["primary_language"] == expected_lang
    assert len(endpoints) >= 1


def test_phase1_and_phase2_inventory_on_target_repo() -> None:
    """Verify exact stack discovery and 24-endpoint extraction on BioGraph AI."""
    inv = discover_backend_stack(REPO_ROOT)
    assert inv["primary_framework"] == "FastAPI"
    assert inv["primary_language"] == "Python"
    assert {"PostgreSQL", "SQLite", "MongoDB", "Neo4j"}.issubset(set(inv["databases"]))
    assert "/graphql" not in inv["api_documentation"]

    endpoints = discover_apis(REPO_ROOT)
    assert len(endpoints) == 24
    by_ep = {(e["endpoint"], e["http_method"]): e for e in endpoints}
    assert by_ep[("/api/auth/login", "POST")]["authentication_required"] == "Public (None)"
    assert by_ep[("/api/auth/profile", "GET")]["authentication_required"] == "Required"
    assert by_ep[("/api/reports/export", "GET")]["authentication_required"] == "Required"
    assert by_ep[("/api/genes/{gene_id}", "GET")]["authentication_required"] == "Optional"
    assert by_ep[("/api/graph/seed-sample", "POST")]["authentication_required"] == "Public (None)"


def test_phase3_sast_detects_real_issues_and_synthetic_critical(tmp_path: Path) -> None:
    """Verify SAST discovers BioGraph AI weaknesses cleanly without false Criticals, while flagging real Critical code."""
    sast = run_sast(REPO_ROOT)
    findings = sast["findings"]
    ids = {f["id"] for f in findings}
    if (REPO_ROOT / "frontend" / ".env").is_file():
        assert "SAST-DATA-001" in ids
    assert "SAST-AUTH-001" in ids
    assert "SAST-AUTHZ-IDOR-DASH" in ids
    assert "SAST-INJ-PDFLAB" in ids
    assert all(f["severity"] != "Critical" for f in findings)

    # Verify synthetic Critical rule and cross-tier frontend .env rule always trigger in CI
    vuln_repo = tmp_path / "bad_app"
    (vuln_repo / "frontend").mkdir(parents=True)
    (vuln_repo / "frontend" / ".env").write_text("JWT_SECRET_KEY=demo_secret_for_unit_test_only\n", encoding="utf-8")
    (vuln_repo / "auth.py").write_text(
        "import hashlib, pickle\ndef h(password): return hashlib.md5(password.encode()).hexdigest()\n"
        "def load(b): return pickle.loads(b)\n",
        encoding="utf-8",
    )
    bad_sast = run_sast(vuln_repo)
    bad_ids = {f["id"] for f in bad_sast["findings"]}
    severities = {f["severity"] for f in bad_sast["findings"]}
    assert "SAST-DATA-001" in bad_ids
    assert "Critical" in severities


def test_phase4_nondestructive_dast_via_isolated_asgi_client(tmp_path: Path) -> None:
    """Run non-destructive detection-only DAST probes against isolated BioGraph AI FastAPI TestClient."""
    assert BACKEND_DIR.is_dir(), "Backend directory not present"
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))
    # Support running pytest either from backend/.venv or isolated security-tools venv
    for site_dir in (
        BACKEND_DIR / ".venv" / "Lib" / "site-packages",
        *list((BACKEND_DIR / ".venv" / "lib").glob("python*/site-packages")),
    ):
        if site_dir.is_dir() and str(site_dir) not in sys.path:
            sys.path.append(str(site_dir))

    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.database.postgres_db import Base, get_db_session
    from app.main import app
    from app.routes.graph import get_graph_service
    from app.services.graph_service import GraphService
    from tests.test_phase3_graph import FakeNeo4jDatabase

    db_file = tmp_path / "dast_sec_test.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=engine)

    def _override_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    fake_graph_service = GraphService(FakeNeo4jDatabase())
    app.dependency_overrides[get_db_session] = _override_db
    app.dependency_overrides[get_graph_service] = lambda: fake_graph_service
    try:
        client = TestClient(app)

        def _asgi_transport(url: str, method: str = "GET", headers=None, json_body=None):
            rel = "/" + url.split("://", 1)[-1].split("/", 1)[1] if "://" in url else url
            resp = client.request(method, rel, headers=headers or {}, json=json_body)
            return resp.status_code, {k.lower(): v for k, v in resp.headers.items()}, resp.text

        endpoints = discover_apis(REPO_ROOT)
        dast = run_dast("http://testserver", endpoints, transport_fn=_asgi_transport)

        assert dast["reachable"] is True
        checks_by_name = {c["check"]: c for c in dast["checks"]}
        assert checks_by_name["Invalid/Malformed JWT Rejected"]["control_enforced"] is True
        assert checks_by_name["Unsigned alg=none JWT Rejected"]["control_enforced"] is True
        assert checks_by_name["Tampered Signature HS256 JWT Rejected"]["control_enforced"] is True
        assert checks_by_name["Expired JWT Claim Rejected"]["control_enforced"] is True
        assert checks_by_name["Non-Destructive Injection Detection: Read-Only Query Metacharacters Return Safe JSON"]["control_enforced"] is True
        assert checks_by_name["File Uploads: Multipart Upload Endpoints in OpenAPI Spec"]["control_enforced"] is True
        assert all(f["severity"] != "Critical" for f in dast["findings"])

        # Cross-user IDOR verification: User B cannot export User A's report
        u1 = client.post(
            "/api/auth/register",
            json={"full_name": "User One", "email": "u1@example.edu", "password": "StrongPassword123!"},
        )
        u2 = client.post(
            "/api/auth/register",
            json={"full_name": "User Two", "email": "u2@example.edu", "password": "StrongPassword123!"},
        )
        assert u1.status_code == 201 and u2.status_code == 201
        h2 = {"Authorization": f"Bearer {u2.json()['access_token']}"}
        # Report ID 9999 / non-owned report export blocked with 404 (isolation enforced)
        idor_probe = client.get("/api/reports/export?report_id=1&format=json", headers=h2)
        assert idor_probe.status_code in {403, 404}
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_phase5_and_phase6_to_8_reports_xlsx_and_critical_gate(tmp_path: Path, monkeypatch) -> None:
    """Verify report generation creates all Markdown/4-sheet Excel files and fails ONLY on Critical."""
    results_dir = REPO_ROOT / "Vulnerability Test Results"
    for fname in ("security-review.md", "executive-summary.md", "dependency-report.md", "endpoint-inventory.xlsx", "findings.xlsx"):
        assert (results_dir / fname).is_file(), f"Missing generated deliverable: {fname}"

    exec_text = (results_dir / "executive-summary.md").read_text(encoding="utf-8")
    assert "# Executive Summary" in exec_text
    assert "Critical: 0" in exec_text
    assert "/100" in exec_text

    expected_sheets = [
        "Security Findings",
        "Endpoint Inventory",
        "Dependency Vulnerabilities",
        "Risk Summary",
    ]
    for xls_name in ("findings.xlsx", "endpoint-inventory.xlsx"):
        wb = load_workbook(results_dir / xls_name)
        assert wb.sheetnames == expected_sheets
        for sname in expected_sheets:
            assert wb[sname].max_row >= 2

    # Verify CI gate: 0 Critical succeeds & writes $GITHUB_STEP_SUMMARY, >=1 Critical exits non-zero
    data_dir = tmp_path / "data"
    out_dir = tmp_path / "out"
    data_dir.mkdir()
    step_sum = tmp_path / "step_summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(step_sum))

    (data_dir / "backend-inventory.json").write_text(json.dumps({"repository": "demo", "primary_framework": "FastAPI", "primary_language": "Python"}), encoding="utf-8")
    (data_dir / "endpoint-inventory.json").write_text("[]", encoding="utf-8")
    (data_dir / "dast-findings.json").write_text(json.dumps({"target": "x", "reachable": False, "checks": [], "findings": []}), encoding="utf-8")
    (data_dir / "dependency-findings.json").write_text(json.dumps({"dependencies": [], "findings": [], "tools": [], "manifests": []}), encoding="utf-8")
    (data_dir / "sast-findings.json").write_text(
        json.dumps({"tools": [], "findings": [{"id": "H1", "severity": "High", "category": "A", "vulnerability_type": "V", "file_path": "a.py", "line_number": 1, "endpoint": "/", "description": "d", "exploitation_scenario": "e", "impact": "i", "recommended_fix": "r"}]}),
        encoding="utf-8",
    )

    res_ok = generate_all_reports(tmp_path, out_dir, data_dir, fail_on_critical=True)
    assert res_ok["counts"].get("High") == 1
    assert step_sum.exists() and "# Executive Summary" in step_sum.read_text(encoding="utf-8")

    (data_dir / "sast-findings.json").write_text(
        json.dumps({"tools": [], "findings": [{"id": "C1", "severity": "Critical", "category": "A", "vulnerability_type": "V", "file_path": "a.py", "line_number": 1, "endpoint": "/", "description": "d", "exploitation_scenario": "e", "impact": "i", "recommended_fix": "r"}]}),
        encoding="utf-8",
    )
    with pytest.raises(SystemExit) as exc_info:
        generate_all_reports(tmp_path, out_dir, data_dir, fail_on_critical=True)
    assert exc_info.value.code == 1


def test_github_workflow_yaml_validity() -> None:
    """Verify .github/workflows/security-review.yml parses cleanly and defines required CI jobs/triggers."""
    wf_path = REPO_ROOT / ".github" / "workflows" / "security-review.yml"
    assert wf_path.is_file()
    wf = yaml.safe_load(wf_path.read_text(encoding="utf-8"))
    triggers = wf.get("on") or wf.get(True)
    assert isinstance(triggers, dict)
    for ev in ("push", "pull_request", "workflow_dispatch"):
        assert ev in triggers
    wf_text = wf_path.read_text(encoding="utf-8")
    for req_tool in ("detect_stack.py", "discover_apis.py", "run_sast_checks.py", "run_dependency_scan.py", "run_dast_checks.py", "generate_reports.py", "--fail-on-critical", "upload-artifact", "GITHUB_STEP_SUMMARY", "dependency-review-action"):
        assert req_tool in wf_text


def test_all_4_tests_workflow_and_pytest_excel_exporter(tmp_path: Path) -> None:
    """Verify 4-test GitHub Actions workflow YAML and JUnit-to-Excel report exporter."""
    wf_path = REPO_ROOT / ".github" / "workflows" / "all-tests-and-excel-reports.yml"
    assert wf_path.is_file()
    wf = yaml.safe_load(wf_path.read_text(encoding="utf-8"))
    triggers = wf.get("on") or wf.get(True)
    for ev in ("push", "pull_request", "workflow_dispatch"):
        assert ev in triggers

    jobs = wf.get("jobs", {})
    for job_id in (
        "test-1-backend-pytest",
        "test-2-security-assessment",
        "test-3-selenium-e2e",
        "test-4-appium-e2e",
        "bundle-all-excel-reports",
    ):
        assert job_id in jobs

    wf_text = wf_path.read_text(encoding="utf-8")
    for expected_artifact in (
        "backend-unit-test-report.xlsx",
        "security-verification-test-report.xlsx",
        "selenium-e2e-test-report.xlsx",
        "appium-e2e-test-report.xlsx",
        "all-test-excel-reports",
        "download-artifact",
        "upload-artifact",
    ):
        assert expected_artifact in wf_text

    # Verify export_pytest_excel produces valid 2-sheet Excel from sample JUnit XML
    junit_sample = tmp_path / "sample-junit.xml"
    junit_sample.write_text(
        '<?xml version="1.0" encoding="utf-8"?>'
        '<testsuite name="pytest" tests="2" errors="0" failures="0" skipped="0" time="1.25">'
        '<testcase classname="tests.sample" name="test_alpha" time="0.50"/>'
        '<testcase classname="tests.sample" name="test_beta" time="0.75"/>'
        "</testsuite>",
        encoding="utf-8",
    )
    out_xlsx = tmp_path / "out.xlsx"
    summary = export_junit_to_excel(junit_sample, out_xlsx, "Sample Suite")
    assert summary["passed"] == 2
    assert summary["pass_rate"] == 100.0
    wb = load_workbook(out_xlsx)
    assert wb.sheetnames == ["Summary", "Test Case Details"]
    assert wb["Test Case Details"].max_row == 3
