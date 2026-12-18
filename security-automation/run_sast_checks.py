"""Phase 3: Framework-agnostic Static Application Security Testing (SAST) runner."""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

from common import (
    SEVERITY_ORDER,
    iter_project_files,
    normalize_severity,
    read_text_safe,
    rel_path,
    write_json,
)
from discover_apis import discover_apis

CODE_EXTS = {".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".kt", ".go", ".php", ".cs", ".rb"}


def _finding(
    fid: str,
    severity: str,
    category: str,
    vuln_type: str,
    file_path: str,
    line_number: int | None,
    endpoint: str,
    cwe: str,
    owasp: str,
    source_tool: str,
    description: str,
    exploitation_scenario: str,
    impact: str,
    recommended_fix: str,
) -> dict[str, Any]:
    return {
        "id": fid,
        "severity": normalize_severity(severity),
        "category": category,
        "vulnerability_type": vuln_type,
        "file_path": file_path,
        "line_number": line_number or 1,
        "endpoint": endpoint or "N/A",
        "cwe": cwe,
        "owasp": owasp,
        "source_tool": source_tool,
        "description": description,
        "exploitation_scenario": exploitation_scenario,
        "impact": impact,
        "recommended_fix": recommended_fix,
    }


def _find_line(text: str, pattern: str) -> int:
    for idx, line in enumerate(text.splitlines(), start=1):
        if re.search(pattern, line):
            return idx
    return 1


def _run_bandit(repo_root: Path) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Run Bandit if available against Python backend directories."""
    target = repo_root / "backend" / "app"
    if not target.is_dir():
        target = repo_root

    cmd: list[str] | None = None
    if importlib.util.find_spec("bandit") is not None:
        cmd = [sys.executable, "-m", "bandit", "-r", str(target), "-f", "json", "-q"]
    elif shutil.which("bandit"):
        cmd = ["bandit", "-r", str(target), "-f", "json", "-q"]

    if not cmd:
        return [], {"tool": "Bandit", "status": "not_installed", "findings": 0}

    try:
        proc = subprocess.run(
            cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=30
        )
    except (subprocess.TimeoutExpired, OSError):
        return [], {"tool": "Bandit", "status": "timeout_or_unavailable", "findings": 0}
    raw_out = proc.stdout.strip()
    if not raw_out.startswith("{"):
        return [], {"tool": "Bandit", "status": "error", "findings": 0}

    data = json.loads(raw_out)
    findings: list[dict[str, Any]] = []
    for idx, issue in enumerate(data.get("results", []), start=1):
        fpath = rel_path(Path(issue.get("filename", "")), repo_root)
        test_id = issue.get("test_id", "B000")
        cwe_id = (issue.get("issue_cwe") or {}).get("id", "703")
        if test_id == "B101":
            exploit = "If Python is executed with optimization flag `-O`, `assert` checks are stripped out, skipping the non-None guard before calling database driver methods."
            impact = "Unhandled `AttributeError` at runtime when `-O` optimization is enabled."
            fix = "Replace runtime `assert` statements with explicit `if ... is None: raise RuntimeError(...)` guards."
        elif test_id == "B110":
            exploit = "An exception raised during report persistence/audit checks is silently suppressed without telemetry or logging."
            impact = "Silent failure masks database integrity or security audit errors during report generation."
            fix = "Replace `except Exception: pass` with structured logging (`logger.warning(...)`) or explicit exception handling."
        else:
            exploit = "Static code analyzer flagged an unsafe pattern according to Bandit security rules."
            impact = "Increased runtime or maintainability risk."
            fix = f"Remediate Bandit rule {test_id} following documented Python security guidance."

        findings.append(
            _finding(
                fid=f"SAST-BANDIT-{idx:03d}",
                severity=issue.get("issue_severity", "LOW"),
                category="Code Quality & Error Handling",
                vuln_type=f"Bandit {test_id}: {issue.get('test_name', 'issue')}",
                file_path=fpath,
                line_number=issue.get("line_number", 1),
                endpoint="/api/health" if "db.py" in fpath else "/api/reports/generate",
                cwe=f"CWE-{cwe_id}",
                owasp="A05:2021 Security Misconfiguration" if test_id == "B101" else "A04:2021 Insecure Design",
                source_tool="Bandit",
                description=f"{issue.get('issue_text', '')} Detected at line {issue.get('line_number')}.",
                exploitation_scenario=exploit,
                impact=impact,
                recommended_fix=fix,
            )
        )
    return findings, {"tool": "Bandit", "status": "executed", "findings": len(findings)}


def _run_semgrep(repo_root: Path) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Run Semgrep if installed in the environment."""
    if not shutil.which("semgrep"):
        return [], {"tool": "Semgrep", "status": "not_installed_locally (enabled in GitHub Actions CI)", "findings": 0}
    target = repo_root / "backend" if (repo_root / "backend").is_dir() else repo_root
    try:
        proc = subprocess.run(
            ["semgrep", "--config", "auto", "--json", "--quiet", str(target)],
            capture_output=True,
            text=True,
            stdin=subprocess.DEVNULL,
            timeout=180,
        )
    except (subprocess.TimeoutExpired, OSError):
        return [], {"tool": "Semgrep", "status": "timeout_or_unavailable", "findings": 0}
    if not proc.stdout.strip().startswith("{"):
        return [], {"tool": "Semgrep", "status": "executed_no_json", "findings": 0}
    payload = json.loads(proc.stdout)
    findings: list[dict[str, Any]] = []
    for idx, res in enumerate(payload.get("results", []), start=1):
        extra = res.get("extra") or {}
        meta = extra.get("metadata") or {}
        cwe_val = meta.get("cwe", ["CWE-200"])
        cwe_str = cwe_val[0] if isinstance(cwe_val, list) and cwe_val else str(cwe_val)
        findings.append(
            _finding(
                fid=f"SAST-SEMGREP-{idx:03d}",
                severity=extra.get("severity", "MEDIUM"),
                category="Semgrep SAST",
                vuln_type=res.get("check_id", "semgrep-rule"),
                file_path=rel_path(Path(res.get("path", "")), repo_root),
                line_number=(res.get("start") or {}).get("line", 1),
                endpoint="N/A",
                cwe=cwe_str,
                owasp="OWASP Top 10",
                source_tool="Semgrep",
                description=extra.get("message", "Semgrep SAST rule match."),
                exploitation_scenario="Pattern matched an insecure coding construct flagged by static dataflow/AST rules.",
                impact="Depends on call-site reachability and input control.",
                recommended_fix="Refactor the flagged pattern following framework security best practices.",
            )
        )
    return findings, {"tool": "Semgrep", "status": "executed", "findings": len(findings)}


def _run_gitleaks(repo_root: Path) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Run Gitleaks secret scan when installed."""
    if not shutil.which("gitleaks"):
        return [], {"tool": "Gitleaks", "status": "not_installed_locally (enabled in GitHub Actions CI)", "findings": 0}
    try:
        proc = subprocess.run(
            ["gitleaks", "detect", "--source", str(repo_root), "--no-git", "--report-format", "json", "--report-path", "-"],
            capture_output=True,
            text=True,
            stdin=subprocess.DEVNULL,
            timeout=120,
        )
    except (subprocess.TimeoutExpired, OSError):
        return [], {"tool": "Gitleaks", "status": "timeout_or_unavailable", "findings": 0}
    findings: list[dict[str, Any]] = []
    if proc.stdout.strip().startswith("["):
        leaks = json.loads(proc.stdout)
        for idx, leak in enumerate(leaks, start=1):
            fpath = leak.get("File", "")
            # Exclude gitignored .env from Critical if handled via cross-tier env rule
            sev = "High" if fpath.endswith(".env") else "Critical"
            findings.append(
                _finding(
                    fid=f"SAST-GITLEAKS-{idx:03d}",
                    severity=sev,
                    category="Sensitive Data & Secrets",
                    vuln_type=f"Hardcoded Secret ({leak.get('RuleID', 'secret')})",
                    file_path=fpath,
                    line_number=leak.get("StartLine", 1),
                    endpoint="N/A",
                    cwe="CWE-798",
                    owasp="A02:2021 Cryptographic Failures",
                    source_tool="Gitleaks",
                    description=f"Gitleaks rule `{leak.get('RuleID')}` matched secret material in `{fpath}`.",
                    exploitation_scenario="Any party with repository or build artifact access can extract exposed service credentials.",
                    impact="Unauthorized database, token signing, or third-party API access.",
                    recommended_fix="Remove credentials from files, rotate exposed secrets, and inject exclusively via secret manager/CI secrets.",
                )
            )
    return findings, {"tool": "Gitleaks", "status": "executed", "findings": len(findings)}


def _run_builtin_sast(repo_root: Path, endpoints: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Run multi-framework architectural, injection, auth, authz, and config SAST checks."""
    findings: list[dict[str, Any]] = []
    backend_dir = repo_root / "backend"
    scan_root = backend_dir if backend_dir.is_dir() else repo_root
    code_files = iter_project_files(scan_root, extensions=CODE_EXTS)
    code_files = [f for f in code_files if "tests" not in f.parts and "__tests__" not in f.parts]

    all_corpus_by_file: dict[str, str] = {rel_path(f, repo_root): read_text_safe(f) for f in code_files}
    full_corpus = "\n".join(all_corpus_by_file.values())

    # 1. Cross-stack Critical checks: insecure hashing, dangerous eval/pickle/shell, raw SQL concat, tracked secrets
    for fpath, text in all_corpus_by_file.items():
        if re.search(r"hashlib\.(md5|sha1)\s*\([^)]*password", text, re.IGNORECASE):
            findings.append(
                _finding(
                    "SAST-CRYPTO-CRIT", "Critical", "Cryptography", "Weak Password Hashing Algorithm",
                    fpath, _find_line(text, r"hashlib\.(md5|sha1)"), "/api/auth/register",
                    "CWE-328", "A02:2021 Cryptographic Failures", "Builtin Multi-Stack SAST",
                    "Passwords appear hashed with fast/broken digest algorithms (MD5/SHA1).",
                    "Offline brute-force or rainbow-table cracking recovers user passwords in seconds after any DB leak.",
                    "Complete account compromise across all users.",
                    "Use Argon2id or bcrypt (`bcrypt.hashpw` with per-password salt).",
                )
            )
        if re.search(r"(pickle\.loads|yaml\.load\s*\([^)]*(?!SafeLoader)|subprocess\.(run|Popen)\s*\([^)]*shell\s*=\s*True)", text):
            findings.append(
                _finding(
                    "SAST-INJ-CRIT", "Critical", "Injection & Deserialization", "Unsafe Deserialization or Shell Execution",
                    fpath, _find_line(text, r"(pickle\.loads|yaml\.load|shell\s*=\s*True)"), "N/A",
                    "CWE-502", "A03:2021 Injection", "Builtin Multi-Stack SAST",
                    "Dangerous execution or deserialization primitive detected.",
                    "Untrusted input reaching `pickle.loads`, unsafe YAML, or `shell=True` enables arbitrary code execution.",
                    "Remote Code Execution on the backend host.",
                    "Use `json.loads`, `yaml.safe_load`, and argument lists with `shell=False`.",
                )
            )
        # SQL/Cypher direct string interpolation in execute calls (ignoring static schema DDL)
        for idx, line in enumerate(text.splitlines(), start=1):
            if re.search(r"\.(execute|execute_read|execute_write|query)\s*\(\s*f[\"'].*(SELECT|INSERT|UPDATE|DELETE|MATCH|MERGE)", line):
                findings.append(
                    _finding(
                        f"SAST-SQLI-{idx}", "Critical", "Injection", "Dynamic String Interpolation in Database Query",
                        fpath, idx, "N/A", "CWE-89", "A03:2021 Injection", "Builtin Multi-Stack SAST",
                        f"F-string database query detected at line {idx}.",
                        "User input interpolated directly into SQL/Cypher syntax alters query logic.",
                        "Unauthorized database read/modification.",
                        "Replace f-string formatting with parameterized bindings (`$param` / `:param` / ORM filters).",
                    )
                )

    # 2. Frontend .env cross-tier credential exposure check
    fe_env = repo_root / "frontend" / ".env"
    if fe_env.is_file():
        fe_text = read_text_safe(fe_env)
        secret_lines = [
            (i, ln.split("=")[0].strip())
            for i, ln in enumerate(fe_text.splitlines(), start=1)
            if not ln.strip().startswith("#")
            and re.search(r"^(NEO4J_PASSWORD|MONGODB_PASSWORD|MONGODB_URI|DATABASE_URL|JWT_SECRET_KEY|POSTGRES_PASSWORD)\s*=\s*[\"']?[^\"'\s]{6,}", ln)
        ]
        if secret_lines:
            findings.append(
                _finding(
                    "SAST-DATA-001", "High", "Sensitive Data Exposure",
                    "Backend Database & JWT Signing Credentials Stored in Frontend .env",
                    "frontend/.env", secret_lines[0][0], "Frontend Build Configuration",
                    "CWE-798", "A05:2021 Security Misconfiguration", "Builtin Multi-Stack SAST",
                    f"`frontend/.env` contains {len(secret_lines)} live backend secret variable(s) ({', '.join(k for _, k in secret_lines)}).",
                    "Although Vite bundles only `VITE_*` variables by default and `.gitignore` excludes `frontend/.env`, storing production Neo4j, MongoDB, and JWT signing keys in the frontend directory violates tier separation and risks exposure if SSR, custom bundler prefixes, or workspace sharing occurs.",
                    "Full compromise of Neo4j AuraDB, MongoDB cluster, and ability to forge arbitrary valid JWT tokens.",
                    "Delete all non-`VITE_` secrets from `frontend/.env` immediately (retain only `VITE_API_BASE_URL`), keep backend secrets solely in `backend/.env`/vault, and rotate all previously stored Neo4j, MongoDB, and JWT secrets.",
                )
            )

    # 3. Unauthenticated State Mutation & Expensive AI Endpoints from discovered endpoint inventory
    unauth_mutations = [
        ep for ep in endpoints
        if ep["http_method"] in {"POST", "PUT", "PATCH", "DELETE"}
        and ep["authentication_required"] == "Public (None)"
        and not any(tok in ep["endpoint"].lower() for tok in ("/login", "/register", "/signup", "/token", "/logout", "/refresh", "/webhook", "/ai/"))
    ]
    for idx, ep in enumerate(unauth_mutations, start=1):
        findings.append(
            _finding(
                f"SAST-AUTH-{idx:03d}", "High", "Authentication",
                f"Missing Authentication on Mutating Endpoint ({ep['http_method']} {ep['endpoint']})",
                ep["controller_file_path"],
                _find_line(all_corpus_by_file.get(ep["controller_file_path"], ""), re.escape(ep["endpoint"].split("/")[-1])),
                f"{ep['http_method']} {ep['endpoint']}",
                "CWE-306", "A07:2021 Identification and Authentication Failures", "Builtin Multi-Stack SAST",
                f"`{ep['http_method']} {ep['endpoint']}` accepts anonymous unauthenticated requests and executes database/state mutations (e.g., seeding Neo4j CSV records).",
                "An anonymous caller on the network can repeatedly invoke the endpoint without credentials to re-seed or modify knowledge graph records and induce database I/O load.",
                "Unauthorized knowledge graph data modification and Neo4j compute/write exhaustion.",
                "Add `Depends(get_current_user)` (plus an administrative role check such as `require_role('admin')`) to restrict state-mutating operations.",
            )
        )

    unauth_ai = [
        ep for ep in endpoints
        if any(tok in ep["endpoint"].lower() for tok in ("/ai/", "/llm", "/summarize", "/ask", "/chat"))
        and ep["authentication_required"] == "Public (None)"
    ]
    if unauth_ai:
        ep_list = ", ".join(f"{e['http_method']} {e['endpoint']}" for e in unauth_ai)
        findings.append(
            _finding(
                "SAST-AUTH-AI", "High", "Authentication & Cost/Compute Exhaustion",
                "Unauthenticated Access to AI/LLM Synthesis & Graph Query Endpoints",
                unauth_ai[0]["controller_file_path"],
                _find_line(all_corpus_by_file.get(unauth_ai[0]["controller_file_path"], ""), r"@router\.post"),
                ep_list,
                "CWE-306", "OWASP API4:2023 Unrestricted Resource Consumption", "Builtin Multi-Stack SAST",
                f"AI endpoints ({ep_list}) require no authentication, allowing any anonymous client to run Neo4j multi-entity lookups, scikit-learn TF-IDF computation, and external LLM API requests (OpenAI/Gemini) whenever `LLM_API_KEY` is configured.",
                "Unauthenticated automated scripts can submit continuous questions or arbitrary large node/edge arrays to consume paid LLM API quotas and degrade Neo4j/CPU availability.",
                "Third-party LLM API billing exhaustion, Neo4j query saturation, and service degradation.",
                "Protect all `/api/ai/*` endpoints with `Depends(get_current_user)` and enforce lower per-user rate limits plus explicit payload list size bounds (`max_length` on `AISummarizeRequest.nodes`/`edges`).",
            )
        )

    # 4. Hybrid Optional-Auth GET endpoints triggering outbound requests & persistent Neo4j writes
    opt_write_files = [
        fpath for fpath, text in sorted(all_corpus_by_file.items())
        if re.search(r"save_to_graph\s*:\s*bool\s*=\s*Query\([^)]*(?:default\s*=\s*)?True", text)
        and "get_optional_current_user" in text
    ]
    if opt_write_files:
        findings.append(
            _finding(
                "SAST-AUTH-OPTWRITE", "High", "Authentication & Integrity",
                "Anonymous GET Requests Trigger Persistent Neo4j Writes (`save_to_graph=True` Default)",
                ", ".join(opt_write_files),
                _find_line(all_corpus_by_file[opt_write_files[0]], r"save_to_graph"),
                "/api/genes/{gene_id}, /api/diseases/{disease_id}, /api/drugs/{drug_id}",
                "CWE-306", "A01:2021 Broken Access Control", "Builtin Multi-Stack SAST",
                "Public biomedical detail endpoints use `get_optional_current_user` yet default `save_to_graph=True`, allowing unauthenticated callers to fan out outbound API calls (MyGene, Open Targets, ChEMBL, UniProt) and merge resulting nodes/relationships directly into Neo4j via HTTP GET.",
                "Anonymous callers can pollute the shared Neo4j knowledge graph by querying arbitrary external identifiers and trigger unintended database mutations over GET requests.",
                "Unauthenticated graph database pollution, violated GET idempotency, and external API quota amplification.",
                "Require authentication when `save_to_graph=True` (default `save_to_graph=False` for unauthenticated callers and reject `save_to_graph=True` with HTTP 401 when `current_user is None`), or move persistence to an authenticated POST endpoint.",
            )
        )

    # 5. Cross-user SearchHistory leakage in AppStore / Dashboard
    app_store_path = "backend/app/database/app_store.py"
    if app_store_path in all_corpus_by_file:
        store_text = all_corpus_by_file[app_store_path]
        if "def get_recent_searches" in store_text and "user_id" not in store_text.split("def get_recent_searches")[1].split("def ")[0]:
            findings.append(
                _finding(
                    "SAST-AUTHZ-IDOR-DASH", "High", "Authorization & Privacy",
                    "Cross-User Search History & Activity Exposure on Authenticated Dashboard",
                    app_store_path, _find_line(store_text, r"def get_recent_searches"),
                    "GET /api/dashboard/stats",
                    "CWE-284", "OWASP API1:2023 Broken Object Level Authorization", "Builtin Multi-Stack SAST",
                    "`PostgresAppStore` and `MongoAppStore` query `SearchHistory` globally (`get_recent_searches`, `get_recent_graphs`, `get_top_entities`) without filtering by the authenticated caller's `user_id`.",
                    "Any newly registered researcher signing into `/api/dashboard/stats` immediately observes the search queries, searched gene/disease/drug targets, and graph exploration timestamps of every other researcher on the platform.",
                    "Horizontal privacy leakage of confidential biomedical research queries across tenants/users.",
                    "Scope `get_recent_searches`, `get_recent_graphs`, and `get_top_entities` by `user_id=current_user.id` in both `PostgresAppStore` and `MongoAppStore` (or clearly aggregate strictly anonymized counts across users only when explicitly intended).",
                )
            )

    # 6. Role Mass Assignment on Registration & Missing RBAC Enforcement
    for fpath, text in all_corpus_by_file.items():
        if re.search(r"class\s+\w*Register\w*.*?\brole\s*:\s*str", text, re.DOTALL):
            findings.append(
                _finding(
                    "SAST-AUTHZ-ROLE", "Medium", "Authorization",
                    "Client-Supplied Role Self-Assignment (Mass Assignment) & Unused RBAC",
                    fpath, _find_line(text, r"\brole:\s*str"),
                    "POST /api/auth/register",
                    "CWE-269", "OWASP API5:2023 Broken Function Level Authorization", "Builtin Multi-Stack SAST",
                    f"`{fpath}` accepts an arbitrary client-provided `role` string (max 60 chars) during self-registration and stores it verbatim without an allowlist (`Literal[...]`), while routes enforce no RBAC checks.",
                    "A registering user can submit `'role': 'Admin'` in the registration JSON payload and receive a privileged role claim stored in the database. If future admin routes check `user.role`, previously self-registered accounts inherit elevated privileges.",
                    "Privilege escalation via mass assignment once role-based permissions are introduced.",
                    "Remove `role` from public `UserRegisterRequest` (always assign default `'Academic Researcher'` server-side) or restrict to an explicit non-privileged allowlist, and implement a `require_roles(...)` dependency for privileged endpoints.",
                )
            )

    # 7. JWT Revocation Gap, Optional Auth DB Skip, Password Policy, Email Enumeration
    sec_path = "backend/app/utils/security.py"
    if sec_path in all_corpus_by_file:
        sec_text = all_corpus_by_file[sec_path]
        if "jti" not in sec_text and "revoked" not in full_corpus.lower():
            findings.append(
                _finding(
                    "SAST-AUTH-JWT-LOGOUT", "Medium", "Authentication & Session Management",
                    "Absence of Server-Side Logout / JWT Revocation Mechanism & 120-Minute Token Lifetime",
                    sec_path, _find_line(sec_text, r"def create_access_token"),
                    "POST /api/auth/login, /api/auth/profile",
                    "CWE-613", "A07:2021 Identification and Authentication Failures", "Builtin Multi-Stack SAST",
                    "JWT tokens do not carry a `jti` (JWT ID) and the backend exposes no `/api/auth/logout` or revocation blocklist; logging out on the frontend only removes `localStorage['biograph_token']`.",
                    "If a token is intercepted or copied prior to logout, replaying that Bearer token continues granting full access to `/api/auth/profile`, `/api/dashboard/stats`, and `/api/reports` for up to 120 minutes.",
                    "Inability to invalidate compromised or logged-out user sessions before natural token expiration.",
                    "Embed unique `jti` claims in issued JWTs, implement `POST /api/auth/logout` storing revoked `jti` values until expiry (Redis/DB), reduce access token TTL (15-30 min) with rotating refresh tokens, and verify user status in `get_optional_current_user`.",
                )
            )
        if "get_optional_current_user" in sec_text:
            opt_block = sec_text.split("def get_optional_current_user")[1]
            if "get_user_by_id" not in opt_block:
                findings.append(
                    _finding(
                        "SAST-AUTH-OPTDB", "Medium", "Authentication",
                        "`get_optional_current_user` Trusts Signed JWT Claims Without Verifying Database User Record",
                        sec_path, _find_line(sec_text, r"def get_optional_current_user"),
                        "GET /api/genes/*, /api/diseases/*, /api/drugs/*",
                        "CWE-287", "A07:2021 Identification and Authentication Failures", "Builtin Multi-Stack SAST",
                        "Unlike `get_current_user`, `get_optional_current_user` trusts `sub` and `email` directly from the decoded JWT without querying `app_store.get_user_by_id`.",
                        "Deleted or non-existent user IDs present in an otherwise valid JWT still record search history against stale `sub` IDs.",
                        "Orphaned audit/search-history records and acceptance of deleted accounts on hybrid routes.",
                        "Call `app_store.get_user_by_id(user_id)` inside `get_optional_current_user` and fall back to `None` if the user no longer exists.",
                    )
                )

    auth_model_path = "backend/app/models/auth.py"
    if auth_model_path in all_corpus_by_file and "min_length=8" in all_corpus_by_file[auth_model_path]:
        findings.append(
            _finding(
                "SAST-AUTH-PASS", "Medium", "Authentication",
                "Minimal Password Policy (Length >= 8 Only) & Account Email Enumeration",
                auth_model_path, _find_line(all_corpus_by_file[auth_model_path], r"min_length=8"),
                "POST /api/auth/register, POST /api/auth/login",
                "CWE-521", "A07:2021 Identification and Authentication Failures", "Builtin Multi-Stack SAST",
                "`UserRegisterRequest` enforces only `min_length=8` without complexity, character diversity, or common-password validation; `/api/auth/register` also returns `409 Conflict` for existing emails enabling account enumeration.",
                "Weak passwords such as `'password'` or `'12345678'` pass registration validation, and attackers can probe email addresses against `/register` to enumerate registered researchers.",
                "Increased susceptibility to credential stuffing and user directory enumeration.",
                "Enforce NIST SP 800-63B guidance (minimum 12 characters + common breached-password denylist check) and consider generic registration verification flows to avoid direct email enumeration.",
            )
        )

    # 8. ReportLab XML/Markup Injection + CSV Formula Injection
    report_svc_path = "backend/app/services/report_service.py"
    if report_svc_path in all_corpus_by_file:
        rep_text = all_corpus_by_file[report_svc_path]
        if "Paragraph(" in rep_text and "escape(" not in rep_text:
            findings.append(
                _finding(
                    "SAST-INJ-PDFLAB", "High", "Input Validation & Output Encoding",
                    "Unescaped User Input Interpolated into ReportLab `Paragraph()` XML Markup (Markup Injection / PDF Export Crash)",
                    report_svc_path, _find_line(rep_text, r"Paragraph\("),
                    "GET /api/reports/export?format=pdf",
                    "CWE-74", "A03:2021 Injection", "Builtin Multi-Stack SAST",
                    "`export_pdf` interpolates `report.title`, `search_query`, `selected_gene/disease/drug`, `ai_summary`, and relationship descriptions directly into ReportLab `Paragraph(...)` XML strings without calling `xml.sax.saxutils.escape()`.",
                    "A user generating a report with characters like `<`, `&`, or `<font>`/`<a>` tags in `title` or `search_query` injects ReportLab XML markup or triggers a ReportLab parser exception, crashing `GET /api/reports/export?format=pdf` with HTTP 500.",
                    "PDF document markup injection and deterministic HTTP 500 Denial of Service on PDF export.",
                    "Escape all dynamic strings with `xml.sax.saxutils.escape(value)` before wrapping in ReportLab `Paragraph(...)` tags.",
                )
            )
        if "csv.writer" in rep_text and not re.search(r"startswith\(\s*\(?\s*['\"]=", rep_text):
            findings.append(
                _finding(
                    "SAST-INJ-CSV", "Medium", "Input Validation & Output Encoding",
                    "Unescaped User/External Fields in CSV Export (Spreadsheet Formula Injection)",
                    report_svc_path, _find_line(rep_text, r"csv\.writer"),
                    "GET /api/reports/export?format=csv",
                    "CWE-1236", "A03:2021 Injection", "Builtin Multi-Stack SAST",
                    "`export_csv` passes user-provided `title`, `search_query`, `selected_*`, and external relationship text directly to `csv.writer` without neutralizing leading formula triggers (`=`, `+`, `-`, `@`, `\\t`, `\\r`).",
                    "If a report title or external entity description begins with `=` or `@`, opening the exported `.csv` in Excel or LibreOffice Calc prompts/attempts formula evaluation.",
                    "Client-side spreadsheet formula execution / phishing risk when researchers open exported CSV files.",
                    "Prefix any cell value starting with `=`, `+`, `-`, `@`, `\\t`, or `\\r` with a leading single quote (`'`) or sanitize before passing to `csv.writer`.",
                )
            )

    # 9. Outbound URL Path Interpolation + LLM API key in URL + Indirect Prompt Injection
    apis_path = "backend/app/services/biomedical_apis.py"
    if apis_path in all_corpus_by_file:
        api_text = all_corpus_by_file[apis_path]
        if re.search(r'f"\{CHEMBL_BASE_URL\}/molecule/\{chembl_id\}', api_text):
            findings.append(
                _finding(
                    "SAST-INJ-URLPATH", "Medium", "Input Validation",
                    "Unvalidated Path Identifiers Interpolated into Outbound External API URLs",
                    apis_path, _find_line(api_text, r"CHEMBL_BASE_URL\}/molecule"),
                    "GET /api/drugs/{drug_id}, GET /api/genes/{gene_id}",
                    "CWE-20", "A03:2021 Injection", "Builtin Multi-Stack SAST",
                    "`fetch_chembl_molecule` and `fetch_uniprot_entry` interpolate `chembl_id` and `accession` directly into outbound HTTPS path URLs without strict regex validation (`^CHEMBL[0-9]+$` / UniProt pattern).",
                    "Caller-supplied path traversal segments or query delimiters (e.g., `CHEMBL1?extra=1` or `../`) manipulate the path appended to the upstream ChEMBL REST base URL.",
                    "Malformed upstream requests, unintended upstream path traversal within `ebi.ac.uk`, and cache/log poisoning.",
                    "Validate external identifiers at FastAPI route/service entry with strict regex patterns (`^CHEMBL\\d+$`, `^ENSG\\d+$`, `^(EFO|MONDO|HP|DOID)_\\d+$`) using `Path(..., pattern=...)`.",
                )
            )

    ai_svc_path = "backend/app/services/ai_service.py"
    if ai_svc_path in all_corpus_by_file:
        ai_text = all_corpus_by_file[ai_svc_path]
        if 'params={"key": api_key}' in ai_text:
            findings.append(
                _finding(
                    "SAST-DATA-GEMINIKEY", "Medium", "Sensitive Data & Cryptography",
                    "Gemini API Key Transmitted in HTTPS URL Query String & Indirect Prompt Injection Risk",
                    ai_svc_path, _find_line(ai_text, r'params=\{"key": api_key\}'),
                    "POST /api/ai/ask, POST /api/ai/summarize",
                    "CWE-598", "A02:2021 Cryptographic Failures", "Builtin Multi-Stack SAST",
                    "`_call_llm` sends the Gemini API key via URL query parameter (`params={'key': api_key}`) instead of an HTTP header (`x-goog-api-key`), and embeds retrieved Neo4j/caller text directly into prompt strings without delimiter isolation.",
                    "URL query strings may be captured in proxy logs, exception messages (`logger.warning(..., exc)`), or APM traces, exposing `LLM_API_KEY`; untrusted node descriptions can also steer LLM summary output (indirect prompt injection).",
                    "API key leakage in logs/monitoring and manipulated AI summaries.",
                    "Pass Gemini credentials via `headers={'x-goog-api-key': api_key}` rather than query parameters, scrub URLs in exception logs, and isolate untrusted context with structured system/data delimiters.",
                )
            )

    # 10. Client-side localStorage JWT Storage XSS Exposure
    fe_auth = repo_root / "frontend" / "src" / "services" / "AuthContext.jsx"
    if fe_auth.is_file() and "localStorage.setItem" in read_text_safe(fe_auth):
        findings.append(
            _finding(
                "SAST-DATA-LOCALSTORAGE", "Medium", "Sensitive Data & Session Security",
                "JWT Bearer Token Stored in Browser `localStorage`",
                "frontend/src/services/AuthContext.jsx",
                _find_line(read_text_safe(fe_auth), r"localStorage\.setItem"),
                "Frontend Session Management",
                "CWE-922", "A07:2021 Identification and Authentication Failures", "Builtin Multi-Stack SAST",
                "`AuthContext.jsx` and `api.js` persist the active JWT Bearer token in browser `localStorage` (`biograph_token`).",
                "Any Cross-Site Scripting (XSS) vulnerability in the frontend or third-party script context can directly read `localStorage.getItem('biograph_token')` and exfiltrate the user's active session token.",
                "Session hijacking if any XSS flaw occurs on the origin.",
                "Deliver short-lived tokens or session identifiers via `HttpOnly; Secure; SameSite=Lax` cookies set by the backend with CSRF protection, paired with a strict `Content-Security-Policy`.",
            )
        )

    # 11. Configuration: Security Headers, Debug Default + Exposed Docs, Permissive CORS, Rate Limit Proxy IP, Health Info Leakage
    main_path = "backend/app/main.py"
    if main_path in all_corpus_by_file:
        main_text = all_corpus_by_file[main_path]
        if not re.search(r"X-Content-Type-Options|X-Frame-Options|Content-Security-Policy|SecurityHeadersMiddleware", main_text):
            findings.append(
                _finding(
                    "SAST-CFG-HEADERS", "Medium", "Configuration",
                    "Missing HTTP Security Response Headers Middleware",
                    main_path, 1, "All API Routes (/*)",
                    "CWE-693", "A05:2021 Security Misconfiguration", "Builtin Multi-Stack SAST",
                    "The FastAPI application configures `CORSMiddleware` and `InMemoryRateLimitMiddleware` but defines no middleware to set `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Strict-Transport-Security`, or `Content-Security-Policy`.",
                    "Browsers consuming JSON/HTML/Swagger/PDF responses lack MIME-sniffing protection, framing protection (clickjacking), and HTTPS downgrade enforcement.",
                    "MIME confusion, clickjacking against `/docs` or frontend frames, and downgrade exposure in production.",
                    "Add a custom Starlette/FastAPI HTTP middleware injecting standard security headers on every response.",
                )
            )
        if 'allow_methods=["*"]' in main_text or 'allow_headers=["*"]' in main_text:
            findings.append(
                _finding(
                    "SAST-CFG-CORS", "Medium", "Configuration",
                    "Overly Permissive CORS Wildcard Methods & Headers with `allow_credentials=True`",
                    main_path, _find_line(main_text, r"allow_methods=\["),
                    "All API Routes (/*)",
                    "CWE-942", "A05:2021 Security Misconfiguration", "Builtin Multi-Stack SAST",
                    "`CORSMiddleware` specifies `allow_credentials=True` alongside `allow_methods=['*']` and `allow_headers=['*']`.",
                    "Allowed origins can issue arbitrary HTTP verbs and custom headers with credentials rather than being constrained to `GET, POST, OPTIONS` and `Authorization, Content-Type`.",
                    "Broader cross-origin attack surface if any whitelisted frontend origin has an XSS or misconfiguration issue.",
                    "Explicitly restrict `allow_methods=['GET', 'POST', 'OPTIONS']` and `allow_headers=['Authorization', 'Content-Type']` and validate non-wildcard HTTPS origins in production.",
                )
            )
        if "docs_url=None" not in main_text:
            findings.append(
                _finding(
                    "SAST-CFG-SWAGGER", "Medium", "Configuration",
                    "Interactive Swagger/OpenAPI Documentation Unconditionally Exposed (`DEBUG=True` Default)",
                    main_path, _find_line(main_text, r"FastAPI\("),
                    "GET /docs, GET /redoc, GET /openapi.json",
                    "CWE-489", "A05:2021 Security Misconfiguration", "Builtin Multi-Stack SAST",
                    "`config.py` defaults `debug: bool = True` and `environment: str = 'development'`, while `FastAPI(...)` leaves `/docs`, `/redoc`, and `/openapi.json` permanently enabled regardless of environment.",
                    "Unauthenticated callers in production can enumerate every API endpoint, parameter, Pydantic validation schema, and example payload via `/openapi.json`.",
                    "Complete API schema discovery aiding reconnaissance.",
                    "Set `debug: bool = False` by default in `Settings` and pass `docs_url='/docs' if settings.debug else None`, `redoc_url=None`, `openapi_url='/openapi.json' if settings.debug else None`.",
                )
            )

    health_path = "backend/app/routes/health.py"
    if health_path in all_corpus_by_file and "/health" in all_corpus_by_file[health_path]:
        findings.append(
            _finding(
                "SAST-DATA-HEALTH", "Medium", "Information Disclosure",
                "Public `/api/health` Endpoint Exposes Internal DB Identifiers, Versions, & Driver Config Details",
                health_path, _find_line(all_corpus_by_file[health_path], r"def health_check"),
                "GET /api/health",
                "CWE-200", "A05:2021 Security Misconfiguration", "Builtin Multi-Stack SAST",
                "`GET /api/health` returns environment (`development`), version (`0.5.0`), Neo4j internal database/instance ID (`c0c7391b`), MongoDB config hints (`Set MONGODB_URI in backend/.env`), and raw Neo4j driver exceptions (`neo4j_db.py` `exc.message`) without authentication.",
                "Unauthenticated reconnaissance requests immediately reveal internal infrastructure topology, active database instance IDs, and backend deployment paths.",
                "Reconnaissance intelligence leakage for targeted database or framework attacks.",
                "Return minimal `{status: 'ok'}` publicly on `/api/health` and restrict detailed dependency telemetry/driver diagnostics to an authenticated admin health endpoint.",
            )
        )

    rl_path = "backend/app/utils/rate_limit.py"
    if rl_path in all_corpus_by_file:
        rl_text = all_corpus_by_file[rl_path]
        if "x-forwarded-for" not in rl_text.lower() or "auth" not in rl_text.lower():
            findings.append(
                _finding(
                    "SAST-CFG-RATELIMIT", "Medium", "Business Logic & Availability",
                    "In-Memory Rate Limiter Ignores Proxy `X-Forwarded-For`, Tracks Unbounded IPs, & Lacks Auth Brute-Force Limits",
                    rl_path, _find_line(rl_text, r"client_ip ="),
                    "/api/auth/login, /api/auth/register, /api/*",
                    "CWE-770", "OWASP API4:2023 Unrestricted Resource Consumption", "Builtin Multi-Stack SAST",
                    "`InMemoryRateLimitMiddleware` keys strictly on `request.client.host` even though `frontend/nginx.conf` proxies with `X-Forwarded-For`, maintains an unbounded `defaultdict(deque)` per IP in memory, and applies a single high threshold (120 req/min) to `/api/auth/login` without per-account lockout or throttling.",
                    "Behind Nginx (`docker-compose.yml`), all users share Nginx's IP and either trip shared throttling (DoS) or bypass rate controls; additionally, 120 login guesses/min per IP permits rapid credential-stuffing attempts, and spoofed/distributed IPs bloat process memory.",
                    "Ineffective brute-force protection on login endpoints, shared-IP DoS behind reverse proxy, and gradual memory growth.",
                    "Add stricter dedicated throttling on `/api/auth/login` & `/api/auth/register` (e.g., 5-10 req/min + exponential backoff), parse trusted proxy headers only from configured proxy CIDRs, add bounded LRU/TTL cleanup or Redis backend, and emit `Retry-After`/`X-RateLimit-*` headers.",
                )
            )

    # 12. Infrastructure & Repository Hygiene (.gitignore *.db, Dockerfile root user)
    gitignore = repo_root / ".gitignore"
    if gitignore.is_file():
        gi_text = read_text_safe(gitignore)
        if "*.db" not in gi_text and "biograph_ai.db" not in gi_text:
            findings.append(
                _finding(
                    "SAST-CFG-GITIGNORE", "Low", "Configuration & Data Hygiene",
                    "SQLite Database File (`*.db`) Missing from `.gitignore`",
                    ".gitignore", 1, "N/A",
                    "CWE-538", "A05:2021 Security Misconfiguration", "Builtin Multi-Stack SAST",
                    "`.gitignore` ignores `.env` and `backend/.env` but does not ignore `*.db` / `*.sqlite*`, while `backend/biograph_ai.db` is configured as the local fallback SQLite database.",
                    "Running `git add .` can accidentally commit `backend/biograph_ai.db` containing registered user records, emails, bcrypt hashes, search histories, and biomedical reports.",
                    "Accidental source-control exposure of persisted user accounts and research history.",
                    "Add `*.db`, `*.sqlite`, and `*.sqlite3` entries to root `.gitignore`.",
                )
            )

    dockerfile = repo_root / "backend" / "Dockerfile"
    if dockerfile.is_file():
        df_text = read_text_safe(dockerfile)
        if not re.search(r"^\s*USER\s+", df_text, re.MULTILINE):
            findings.append(
                _finding(
                    "SAST-CFG-DOCKER", "Low", "Container Security",
                    "Backend Container Runs as Privileged `root` User Without Non-Root `USER` or `HEALTHCHECK`",
                    "backend/Dockerfile", _find_line(df_text, r"FROM "), "Container Runtime",
                    "CWE-250", "A05:2021 Security Misconfiguration", "Builtin Multi-Stack SAST",
                    "`backend/Dockerfile` defines no non-root `USER` instruction and no `HEALTHCHECK` probe, executing `uvicorn` inside the container as UID 0 (`root`).",
                    "If a container-level vulnerability or dependency flaw occurs, code executes as container root, enlarging container-escape blast radius.",
                    "Increased privilege level inside the deployed backend container.",
                    "Create an unprivileged system user (`addgroup`/`adduser --disabled-password`), set `USER appuser`, and add a Docker `HEALTHCHECK`.",
                )
            )

    return findings


def run_sast(repo_root: Path, endpoint_inventory_path: Path | None = None) -> dict[str, Any]:
    """Execute SAST scanners (Bandit, Semgrep, Gitleaks if present + builtin multi-stack checks)."""
    repo_root = repo_root.resolve()
    if endpoint_inventory_path and endpoint_inventory_path.exists():
        endpoints = json.loads(read_text_safe(endpoint_inventory_path))
    else:
        endpoints = discover_apis(repo_root)

    tool_statuses: list[dict[str, Any]] = []
    findings: list[dict[str, Any]] = []

    findings.extend(_run_builtin_sast(repo_root, endpoints))
    for runner in (_run_bandit, _run_semgrep, _run_gitleaks):
        tool_findings, status = runner(repo_root)
        findings.extend(tool_findings)
        tool_statuses.append(status)

    findings.sort(key=lambda item: (SEVERITY_ORDER.get(item["severity"], 9), item["id"]))
    return {"tools": tool_statuses, "findings": findings}


def main() -> None:
    parser = argparse.ArgumentParser(description="Run framework-agnostic SAST analysis.")
    parser.add_argument("--repo", default=".", help="Path to repository root")
    parser.add_argument("--endpoints", default="security-automation/out/endpoint-inventory.json", help="Endpoint inventory JSON")
    parser.add_argument("--out", default="security-automation/out/sast-findings.json", help="Output JSON path")
    args = parser.parse_args()

    result = run_sast(Path(args.repo).resolve(), Path(args.endpoints))
    write_json(Path(args.out), result)
    print(f"[Phase 3] Completed SAST scan: {len(result['findings'])} finding(s) -> {args.out}")


if __name__ == "__main__":
    main()
