"""Verification tests for the stack-adaptive security assessment toolkit."""

from __future__ import annotations

from pathlib import Path
import sys
import zipfile

AUTOMATION_DIR = Path(__file__).resolve().parent.parent
if str(AUTOMATION_DIR) not in sys.path:
    sys.path.insert(0, str(AUTOMATION_DIR))

from dependency_scanner import DependencyVulnerability, scan_dependencies
from framework_detector import discover_backend
from generate_reports import compute_security_score, write_all_reports
from sast_scanner import run_sast_scan


REPO_ROOT = AUTOMATION_DIR.parent


def test_detects_fastapi_backend_and_routes() -> None:
    profile = discover_backend(REPO_ROOT)
    assert "FastAPI" in profile.framework
    assert "Python" in profile.language
    endpoints = {(e.method, e.endpoint) for e in profile.endpoints}
    assert ("POST", "/api/auth/register") in endpoints
    assert ("POST", "/api/auth/login") in endpoints
    assert ("GET", "/api/reports/export") in endpoints
    assert ("POST", "/api/ai/ask") in endpoints


def test_sast_flags_known_backend_risks_accurately(tmp_path: Path) -> None:
    """Verify SAST scanner detects role mass-assignment, missing auth, PDF XMLi, and CSV injection on vulnerable fixtures."""
    (tmp_path / "requirements.txt").write_text("fastapi==0.168.3\n", encoding="utf-8")
    app_dir = tmp_path / "app"
    for sub in ("models", "routes", "services", "utils"):
        (app_dir / sub).mkdir(parents=True)
    (app_dir / "models" / "auth.py").write_text(
        'class UserRegisterRequest:\n    role: str = "Academic Researcher"\n',
        encoding="utf-8",
    )
    (app_dir / "routes" / "auth.py").write_text(
        '@router.post("/register")\ndef register(): pass\n',
        encoding="utf-8",
    )
    (app_dir / "routes" / "graph.py").write_text(
        '@router.post("/seed-sample")\ndef seed(): pass\n',
        encoding="utf-8",
    )
    (app_dir / "services" / "report_service.py").write_text(
        "import csv\nParagraph(report.title)\nwriter = csv.writer(buf)\n",
        encoding="utf-8",
    )
    (app_dir / "utils" / "security.py").write_text("jwt.decode(tok, key)\n", encoding="utf-8")

    profile = discover_backend(tmp_path)
    findings = run_sast_scan(tmp_path, profile, use_external_tools=False)
    ids = {f.finding_id for f in findings}
    assert "SAST-001" in ids  # Role mass assignment
    assert "SAST-002" in ids  # Unauthenticated Neo4j seed/persist
    assert "SAST-005" in ids  # ReportLab Paragraph XML injection
    assert "SAST-007" in ids  # CSV formula injection


def test_hardened_backend_has_zero_sast_findings() -> None:
    """Verify remediated backend reports zero SAST findings and 100/100 static score."""
    profile = discover_backend(REPO_ROOT)
    findings = run_sast_scan(REPO_ROOT, profile, use_external_tools=False)
    assert findings == []
    counts, score = compute_security_score(findings, [])
    assert sum(counts.values()) == 0
    assert score == 100


def test_multi_framework_auto_detection_works_on_node_express(tmp_path: Path) -> None:
    (tmp_path / "package.json").write_text('{"name":"demo","dependencies":{"express":"^4.19.2","jsonwebtoken":"^9.0.0"}}', encoding="utf-8")
    (tmp_path / "server.js").write_text('const express = require("express");\nconst app = express();\napp.get("/health", (req, res) => res.json({ok:true}));\n', encoding="utf-8")
    profile = discover_backend(tmp_path)
    assert "Express.js" in profile.framework
    assert any(e.endpoint == "/health" and e.method == "GET" for e in profile.endpoints)
    dep_vulns, meta = scan_dependencies(tmp_path, profile)
    assert meta["total_packages_scanned"] == 2
    assert any(d.package == "express" and d.ecosystem == "npm" for d in dep_vulns)


def test_multi_framework_auto_detection_works_on_spring_boot(tmp_path: Path) -> None:
    (tmp_path / "pom.xml").write_text("<project><artifactId>spring-boot-starter-web</artifactId></project>", encoding="utf-8")
    src_dir = tmp_path / "src" / "main" / "java"
    src_dir.mkdir(parents=True)
    (src_dir / "DemoController.java").write_text('@GetMapping("/api/v1/items")\npublic String list() { return "ok"; }\n', encoding="utf-8")
    profile = discover_backend(tmp_path)
    assert "Spring Boot" in profile.framework
    assert any(e.endpoint == "/api/v1/items" and e.method == "GET" for e in profile.endpoints)


def test_reports_and_4_sheet_excel_generation(tmp_path: Path) -> None:
    profile = discover_backend(REPO_ROOT)
    findings = run_sast_scan(REPO_ROOT, profile, use_external_tools=False)
    sample_deps = [
        DependencyVulnerability(
            package="fastapi",
            installed_version="0.168.3",
            declared_spec=">=0.115.0",
            ecosystem="PyPI",
            cve_ids="None (OSV clean)",
            severity="Low",
            fixed_version="Pin exact ==",
            outdated_status="Clean",
            supply_chain_risk="Unpinned >=",
            summary="Sample dependency row",
            source_file="backend/requirements.txt",
        )
    ]
    summary = write_all_reports(
        out_dir=tmp_path,
        profile=profile,
        findings=findings,
        dep_vulns=sample_deps,
        dep_meta={"total_packages_scanned": 1, "unpinned_specifiers": 1, "osv_online": True},
        dast_checks=[],
    )
    assert (tmp_path / "security-review.md").exists()
    assert (tmp_path / "executive-summary.md").exists()
    assert (tmp_path / "dependency-report.md").exists()
    for xlsx_name in ("endpoint-inventory.xlsx", "findings.xlsx"):
        xlsx_path = tmp_path / xlsx_name
        assert xlsx_path.exists()
        with zipfile.ZipFile(xlsx_path, "r") as zf:
            wb_xml = zf.read("xl/workbook.xml").decode("utf-8")
            for sheet_name in (
                "Security Findings",
                "Endpoint Inventory",
                "Dependency Vulnerabilities",
                "Risk Summary",
            ):
                assert sheet_name in wb_xml
    counts, score = compute_security_score(findings, sample_deps)
    assert counts["Critical"] == 0
    assert score == 100
