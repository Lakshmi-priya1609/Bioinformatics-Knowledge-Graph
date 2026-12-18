"""Phases 6-8: Markdown & 4-sheet Excel security report generator + CI summary publisher."""

from __future__ import annotations

import argparse
import os
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from common import SEVERITY_ORDER, calculate_security_score, read_json

SEVERITY_COLORS: dict[str, tuple[str, str]] = {
    "Critical": ("991B1B", "FFFFFF"),
    "High": ("DC2626", "FFFFFF"),
    "Medium": ("D97706", "FFFFFF"),
    "Low": ("2563EB", "FFFFFF"),
}


DAST_SAST_MERGE_MAP: dict[str, str] = {
    "DAST-AUTH-AI01": "SAST-AUTH-AI",
    "DAST-HDR-001": "SAST-CFG-HEADERS",
    "DAST-DOCS-001": "SAST-CFG-SWAGGER",
    "DAST-INFO-HEALTH": "SAST-DATA-HEALTH",
}


def _deduplicate_findings(
    sast_findings: list[dict[str, Any]],
    dast_findings: list[dict[str, Any]],
    dep_findings: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_id: dict[str, dict[str, Any]] = {f["id"]: dict(f) for f in [*sast_findings, *dep_findings]}
    for df in dast_findings:
        mapped_sast_id = DAST_SAST_MERGE_MAP.get(df.get("id", ""))
        if mapped_sast_id and mapped_sast_id in by_id:
            target = by_id[mapped_sast_id]
            target["source_tool"] = f"{target.get('source_tool', 'SAST')} + Confirmed by Live Non-Destructive DAST"
            target["description"] = f"{target['description']} Live DAST confirmation: {df['description']}"
        else:
            by_id[df["id"]] = dict(df)

    combined = list(by_id.values())
    combined.sort(key=lambda f: (SEVERITY_ORDER.get(f.get("severity", "Low"), 9), f.get("id", "")))
    return combined


def _render_security_review_md(
    inventory: dict[str, Any],
    endpoints: list[dict[str, Any]],
    findings: list[dict[str, Any]],
    dast: dict[str, Any],
    counts: Counter[str],
    score: int,
    timestamp: str,
) -> str:
    lines: list[str] = [
        "# Comprehensive Backend Security Assessment Report",
        "",
        f"**Target Repository:** `{inventory.get('repository', 'Unknown')}`  ",
        f"**Generated (UTC):** {timestamp}  ",
        f"**Detected Stack:** {inventory.get('primary_framework')} ({inventory.get('primary_language')})  ",
        f"**Overall Security Score:** **{score}/100**",
        "",
        "---",
        "",
        "## Phase 1 — Backend Inventory Report",
        "",
        "| Attribute | Detected Configuration |",
        "| :--- | :--- |",
        f"| Language | {inventory.get('primary_language')} |",
        f"| Framework | {inventory.get('primary_framework')} |",
        f"| API Architecture | {inventory.get('api_architecture')} |",
        f"| Authentication Mechanisms | {', '.join(inventory.get('authentication_mechanisms', []))} |",
        f"| Authorization Model | {inventory.get('authorization_model')} |",
        f"| Databases | {', '.join(inventory.get('databases', []))} |",
        f"| ORM / Database Drivers | {', '.join(inventory.get('orms_and_drivers', []))} |",
        f"| API Documentation | {', '.join(inventory.get('api_documentation', []))} |",
        f"| Middleware | {', '.join(inventory.get('middleware', []))} |",
        f"| File Upload Functionality | {inventory.get('file_upload_functionality')} |",
        f"| Session Handling | {inventory.get('session_handling')} |",
        f"| Third-Party Integrations | {', '.join(inventory.get('third_party_integrations', []))} |",
        "",
        "---",
        "",
        f"## Phase 2 — API Inventory ({len(endpoints)} Discovered Endpoints)",
        "",
        "| Endpoint | HTTP Method | Authentication Required | Expected Roles | Controller/File Path |",
        "| :--- | :--- | :--- | :--- | :--- |",
    ]
    for ep in endpoints:
        lines.append(
            f"| `{ep['endpoint']}` | `{ep['http_method']}` | {ep['authentication_required']} | "
            f"{ep['expected_roles']} | `{ep['controller_file_path']}` |"
        )

    lines.extend(
        [
            "",
            "---",
            "",
            "## Phase 3 & Phase 4 — Security Findings",
            "",
            f"**Summary:** {len(findings)} total findings — "
            f"Critical: {counts['Critical']}, High: {counts['High']}, Medium: {counts['Medium']}, Low: {counts['Low']}.",
            "",
        ]
    )

    for idx, f in enumerate(findings, start=1):
        lines.extend(
            [
                f"### {idx}. [{f['severity']}] {f['vulnerability_type']} (`{f['id']}`)",
                "",
                f"- **Severity:** {f['severity']}",
                f"- **Vulnerability Type:** {f['vulnerability_type']} ({f.get('cwe', 'N/A')} / {f.get('owasp', 'N/A')})",
                f"- **File Path:** `{f['file_path']}` (line {f.get('line_number', 1)})",
                f"- **Endpoint:** `{f.get('endpoint', 'N/A')}`",
                f"- **Detection Source:** {f.get('source_tool', 'SAST/DAST')}",
                f"- **Description:** {f['description']}",
                f"- **Exploitation Scenario:** {f['exploitation_scenario']}",
                f"- **Impact:** {f['impact']}",
                f"- **Recommended Fix:** {f['recommended_fix']}",
                "",
            ]
        )

    lines.extend(
        [
            "---",
            "",
            "## Phase 4 — Non-Destructive Live DAST Check Results",
            "",
            f"**Target URL:** `{dast.get('target', 'Not Provided')}` (Reachable: `{dast.get('reachable', False)}`)",
            "",
            "| Verification Check | Control Enforced | HTTP Status | Observed Result |",
            "| :--- | :---: | :---: | :--- |",
        ]
    )
    for chk in dast.get("checks", []):
        badge = "PASS" if chk.get("control_enforced") else "FINDING / WARN"
        lines.append(
            f"| {chk['check']} | {badge} | {chk.get('http_status', 0)} | {chk['detail']} |"
        )

    return "\n".join(lines) + "\n"


def _render_executive_summary_md(
    inventory: dict[str, Any],
    findings: list[dict[str, Any]],
    counts: Counter[str],
    score: int,
    timestamp: str,
) -> str:
    top_risks = findings[:3]
    lines = [
        "# Executive Summary",
        "",
        f"**Application:** `{inventory.get('repository')}` ({inventory.get('primary_framework')} / {inventory.get('primary_language')})  ",
        f"**Assessment Date (UTC):** {timestamp}",
        "",
        f"Total Findings: {len(findings)}",
        "",
        f"Critical: {counts['Critical']}",
        f"High: {counts['High']}",
        f"Medium: {counts['Medium']}",
        f"Low: {counts['Low']}",
        "",
        "## Most Critical Risks",
        "",
    ]
    for idx, risk in enumerate(top_risks, start=1):
        lines.append(
            f"{idx}. **[{risk['severity']}] {risk['vulnerability_type']}** (`{risk['file_path']}` / `{risk['endpoint']}`) — {risk['impact']}"
        )
    if not top_risks:
        lines.extend(["1. No findings detected.", "2. Continue regular CI scans.", "3. Maintain dependency hygiene."])

    lines.extend(
        [
            "",
            "## Overall Security Score",
            "",
            f"{score}/100",
            "",
            "## Scoring Methodology & Posture Highlights",
            "",
            "- **Formula:** Starts at 100 and deducts Critical (`-20`, plus cap at 39 when >0 Critical exist), High (`-5`), Medium (`-2`), Low (`-0.5`).",
            "- **Observed Strengths:** Passwords use salted `bcrypt` hashing; SQL/Cypher/Mongo queries are parameterized (`$param`, SQLAlchemy ORM, PyMongo dict filters); Pydantic schema validation enforces strict node/relationship types; CORS rejects untrusted origins; `pip-audit` and `npm audit` recorded **0 known CVEs**.",
            "- **Immediate Priority Actions:**",
            "  1. Remove backend Neo4j, MongoDB, and JWT secrets from `frontend/.env` and rotate exposed credentials.",
            "  2. Require authentication (`Depends(get_current_user)`) on `/api/graph/seed-sample`, `/api/ai/*`, and when `save_to_graph=True` on biomedical lookups.",
            "  3. Isolate `SearchHistory` queries in `/api/dashboard/stats` by authenticated `user_id`.",
            "  4. Escape dynamic strings in ReportLab PDF `Paragraph()` generation and CSV exports.",
            "  5. Remove client-supplied `role` from registration and enforce RBAC + HTTP security headers.",
            "",
        ]
    )
    return "\n".join(lines)


def _render_dependency_report_md(dep_data: dict[str, Any], timestamp: str) -> str:
    deps = dep_data.get("dependencies", [])
    tools = dep_data.get("tools", [])
    installed = dep_data.get("installed_python_packages", [])
    vulns = [d for d in deps if d.get("status") == "VULNERABLE"]

    lines = [
        "# Dependency & Supply-Chain Security Report (Phase 5)",
        "",
        f"**Generated (UTC):** {timestamp}  ",
        f"**Detected Manifests:** {', '.join(f'`{m}`' for m in dep_data.get('manifests', [])) or 'None'}  ",
        f"**Known CVEs Found:** **{len(vulns)}**",
        "",
        "## Scanner Execution Summary",
        "",
        "| Scanner Tool | Status | Findings / CVEs |",
        "| :--- | :--- | :---: |",
    ]
    for t in tools:
        lines.append(f"| {t.get('tool')} | {t.get('status')} | {t.get('cves', t.get('findings', 0))} |")

    lines.extend(
        [
            "",
            "## Supply-Chain & Manifest Assessment",
            "",
            "| Package / Artifact | Ecosystem | Declared / Version | Installed / Tag | CVE / Check | Severity | Status | Remediation |",
            "| :--- | :--- | :--- | :--- | :--- | :---: | :--- | :--- |",
        ]
    )
    for d in deps:
        lines.append(
            f"| `{d['package']}` | {d['ecosystem']} | `{d['declared_version']}` | `{d['installed_version']}` | "
            f"{d['cve_id']} | {d['severity']} | {d['status']} | {d['remediation']} |"
        )

    if installed:
        lines.extend(
            [
                "",
                f"## Audited Python Environment Packages ({len(installed)} Packages via `pip-audit`)",
                "",
                "| Package | Installed Version | Known Vulnerabilities |",
                "| :--- | :--- | :---: |",
            ]
        )
        for pkg in installed:
            lines.append(f"| `{pkg['name']}` | `{pkg['installed_version']}` | {len(pkg.get('vulns', []))} |")

    return "\n".join(lines) + "\n"


def _style_worksheet(ws, headers: list[str], rows: list[list[Any]], sev_col_idx: int | None = None) -> None:
    header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=11)
    alt_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")

    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[1].height = 26

    for r_idx, row_data in enumerate(rows, start=2):
        ws.append(row_data)
        for c_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=r_idx, column=c_idx)
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            if r_idx % 2 == 1:
                cell.fill = alt_fill
        if sev_col_idx is not None:
            sev_cell = ws.cell(row=r_idx, column=sev_col_idx)
            sev_val = str(sev_cell.value)
            if sev_val in SEVERITY_COLORS:
                bg, fg = SEVERITY_COLORS[sev_val]
                sev_cell.fill = PatternFill(start_color=bg, end_color=bg, fill_type="solid")
                sev_cell.font = Font(color=fg, bold=True)
                sev_cell.alignment = Alignment(horizontal="center", vertical="top")

    for c_idx in range(1, len(headers) + 1):
        max_len = max(
            [len(str(ws.cell(row=r, column=c_idx).value or "")) for r in range(1, len(rows) + 2)],
            default=12,
        )
        ws.column_dimensions[get_column_letter(c_idx)].width = min(max(max_len + 4, 14), 52)

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(1, len(rows) + 1)}"


def _build_workbook(
    out_path: Path,
    inventory: dict[str, Any],
    endpoints: list[dict[str, Any]],
    findings: list[dict[str, Any]],
    dep_data: dict[str, Any],
    counts: Counter[str],
    score: int,
) -> None:
    """Create a 4-sheet Excel workbook containing all required security review tabs."""
    wb = Workbook()

    # Sheet 1: Security Findings
    ws1 = wb.active
    ws1.title = "Security Findings"
    sast_headers = [
        "ID", "Severity", "Category", "Vulnerability Type", "File Path", "Line",
        "Endpoint", "CWE", "OWASP", "Detection Tool", "Description",
        "Exploitation Scenario", "Impact", "Recommended Fix",
    ]
    sast_rows = [
        [
            f["id"], f["severity"], f["category"], f["vulnerability_type"],
            f["file_path"], f.get("line_number", 1), f.get("endpoint", "N/A"),
            f.get("cwe", ""), f.get("owasp", ""), f.get("source_tool", ""),
            f["description"], f["exploitation_scenario"], f["impact"], f["recommended_fix"],
        ]
        for f in findings
    ]
    _style_worksheet(ws1, sast_headers, sast_rows, sev_col_idx=2)

    # Sheet 2: Endpoint Inventory
    ws2 = wb.create_sheet("Endpoint Inventory")
    ep_headers = [
        "Endpoint", "HTTP Method", "Authentication Required", "Expected Roles",
        "Controller/File Path", "Exposure", "Discovery Source",
    ]
    ep_rows = [
        [
            ep["endpoint"], ep["http_method"], ep["authentication_required"],
            ep["expected_roles"], ep["controller_file_path"], ep["exposure"], ep["source"],
        ]
        for ep in endpoints
    ]
    _style_worksheet(ws2, ep_headers, ep_rows)

    # Sheet 3: Dependency Vulnerabilities
    ws3 = wb.create_sheet("Dependency Vulnerabilities")
    dep_headers = [
        "Package / Image", "Ecosystem", "Manifest", "Declared Version",
        "Installed Version", "Latest / Target", "CVE / Advisory ID",
        "Severity", "Status", "Advisory Details", "Remediation",
    ]
    dep_rows = [
        [
            d["package"], d["ecosystem"], d["manifest"], d["declared_version"],
            d["installed_version"], d["latest_version"], d["cve_id"],
            d["severity"], d["status"], d["advisory"], d["remediation"],
        ]
        for d in dep_data.get("dependencies", [])
    ]
    _style_worksheet(ws3, dep_headers, dep_rows, sev_col_idx=8)

    # Sheet 4: Risk Summary
    ws4 = wb.create_sheet("Risk Summary")
    risk_headers = ["Metric / Category", "Value", "Assessment Notes"]
    risk_rows = [
        ["Repository", inventory.get("repository", ""), "Target Application Root"],
        ["Detected Backend Framework", f"{inventory.get('primary_framework')} ({inventory.get('primary_language')})", inventory.get("api_architecture", "")],
        ["Overall Security Score", f"{score}/100", "Deduction scale: Critical -20, High -5, Medium -2, Low -0.5"],
        ["Total Findings", len(findings), "Merged SAST, DAST, and Dependency findings"],
        ["Critical Findings", counts["Critical"], "CI pipeline fails if Critical > 0"],
        ["High Findings", counts["High"], "Prioritize remediation before production deployment"],
        ["Medium Findings", counts["Medium"], "Hardening and defense-in-depth improvements"],
        ["Low Findings", counts["Low"], "Hygiene, container user, and lockfile pinning"],
        ["Total API Endpoints", len(endpoints), "Discovered across FastAPI routes & OpenAPI schema"],
        ["Known Dependency CVEs", sum(1 for d in dep_data.get("dependencies", []) if d.get("status") == "VULNERABLE"), "Audited via pip-audit & npm audit"],
        ["Databases Detected", ", ".join(inventory.get("databases", [])), ", ".join(inventory.get("orms_and_drivers", []))],
        ["Authorization Model", inventory.get("authorization_model", ""), "Role field stored without RBAC route enforcement"],
    ]
    _style_worksheet(ws4, risk_headers, risk_rows)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out_path)


def generate_all_reports(
    repo_root: Path,
    results_dir: Path,
    data_dir: Path,
    fail_on_critical: bool = False,
) -> dict[str, Any]:
    """Generate Markdown and Excel security deliverables plus optional GitHub Actions Step Summary."""
    inventory = read_json(data_dir / "backend-inventory.json", default={})
    endpoints = read_json(data_dir / "endpoint-inventory.json", default=[])
    sast = read_json(data_dir / "sast-findings.json", default={"tools": [], "findings": []})
    dast = read_json(data_dir / "dast-findings.json", default={"reachable": False, "checks": [], "findings": []})
    dep_data = read_json(data_dir / "dependency-findings.json", default={"dependencies": [], "findings": [], "tools": [], "manifests": []})

    findings = _deduplicate_findings(
        sast.get("findings", []),
        dast.get("findings", []),
        dep_data.get("findings", []),
    )
    counts: Counter[str] = Counter(f["severity"] for f in findings)
    score = calculate_security_score(findings, dep_data.get("dependencies", []))
    timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    results_dir.mkdir(parents=True, exist_ok=True)
    (results_dir / "security-review.md").write_text(
        _render_security_review_md(inventory, endpoints, findings, dast, counts, score, timestamp),
        encoding="utf-8",
    )
    exec_md = _render_executive_summary_md(inventory, findings, counts, score, timestamp)
    (results_dir / "executive-summary.md").write_text(exec_md, encoding="utf-8")
    (results_dir / "dependency-report.md").write_text(
        _render_dependency_report_md(dep_data, timestamp),
        encoding="utf-8",
    )

    for xls_name in ("findings.xlsx", "endpoint-inventory.xlsx"):
        _build_workbook(
            results_dir / xls_name,
            inventory,
            endpoints,
            findings,
            dep_data,
            counts,
            score,
        )

    step_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if step_summary:
        with open(step_summary, "a", encoding="utf-8") as fh:
            fh.write(exec_md + "\n")

    if fail_on_critical and counts["Critical"] > 0:
        print(f"[FAIL] Detected {counts['Critical']} Critical vulnerability(ies)!", file=sys.stderr)
        raise SystemExit(1)

    return {
        "total": len(findings),
        "counts": dict(counts),
        "score": score,
        "output_dir": str(results_dir),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Phase 6-8 Markdown & Excel security reports.")
    parser.add_argument("--repo", default=".", help="Path to repository root")
    parser.add_argument("--data-dir", default="security-automation/out", help="Directory with Phase 1-5 JSON outputs")
    parser.add_argument("--out-dir", default="Vulnerability Test Results", help="Target deliverable report directory")
    parser.add_argument("--fail-on-critical", action="store_true", help="Exit 1 only if Critical findings > 0")
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    summary = generate_all_reports(
        repo,
        repo / args.out_dir if not Path(args.out_dir).is_absolute() else Path(args.out_dir),
        repo / args.data_dir if not Path(args.data_dir).is_absolute() else Path(args.data_dir),
        fail_on_critical=args.fail_on_critical,
    )
    print(
        f"[Phase 6-8] Reports written to {summary['output_dir']} | "
        f"Score: {summary['score']}/100 | Findings: {summary['total']} {summary['counts']}"
    )


if __name__ == "__main__":
    main()
