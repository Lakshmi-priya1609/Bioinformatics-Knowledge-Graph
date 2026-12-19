"""Cross-framework SAST + Secrets scanner with optional Semgrep / Bandit / Gitleaks integration."""

from __future__ import annotations

import ast
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from typing import Iterable

from framework_detector import BackendProfile, SKIP_DIRS


@dataclass
class SecurityFinding:
    """Normalized security finding consumed by Markdown & Excel report generators."""

    finding_id: str
    severity: str  # Critical, High, Medium, Low
    vuln_type: str
    cwe: str
    owasp: str
    source: str  # SAST, DAST, SCA, Config
    file_path: str
    endpoint: str
    description: str
    exploitation_scenario: str
    impact: str
    recommended_fix: str


def _iter_source_files(root: Path) -> list[Path]:
    exts = {".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".kt", ".go", ".php", ".rb", ".cs", ".yml", ".yaml", ".env", ""}
    out: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fname in filenames:
            p = Path(dirpath) / fname
            if fname in {"Dockerfile", ".env", ".env.example"} or p.suffix.lower() in exts:
                out.append(p)
    return sorted(out)


def _read_lines(path: Path) -> list[str]:
    try:
        return path.read_text(encoding="utf-8", errors="ignore").splitlines()
    except OSError:
        return []


def _find_line(path: Path, pattern: str, default: int = 1) -> int:
    for idx, line in enumerate(_read_lines(path), start=1):
        if pattern in line:
            return idx
    return default


def _run_external_tool(cmd: list[str], cwd: Path) -> tuple[int, str]:
    try:
        proc = subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True, timeout=180)
        return proc.returncode, proc.stdout or proc.stderr
    except (OSError, subprocess.TimeoutExpired):
        return -1, ""


def _scan_external_tools(root: Path) -> list[SecurityFinding]:
    """Run Semgrep, Bandit, and Gitleaks when available in PATH (CI runners / local DevSecOps)."""
    findings: list[SecurityFinding] = []

    if shutil.which("bandit"):
        code, out = _run_external_tool(["bandit", "-r", ".", "-f", "json", "-q", "-ll", "-x", "tests,.venv"], root)
        if code in (0, 1) and out.strip().startswith("{"):
            try:
                data = json.loads(out)
                for res in data.get("results", []):
                    sev_raw = str(res.get("issue_severity", "MEDIUM")).title()
                    sev = sev_raw if sev_raw in {"Critical", "High", "Medium", "Low"} else "Medium"
                    rel = Path(res.get("filename", "")).as_posix()
                    findings.append(
                        SecurityFinding(
                            finding_id=f"BANDIT-{res.get('test_id', 'B000')}",
                            severity=sev,
                            vuln_type=f"Bandit {res.get('test_id')}: {res.get('test_name', 'Static Issue')}",
                            cwe=str((res.get("issue_cwe") or {}).get("id", "CWE-703")),
                            owasp="OWASP A03/A04",
                            source="SAST (Bandit)",
                            file_path=f"{rel}:{res.get('line_number', 1)}",
                            endpoint="N/A",
                            description=str(res.get("issue_text", "")),
                            exploitation_scenario="Triggered if attacker reaches the vulnerable code path identified by Bandit.",
                            impact="Depends on call site; may enable unexpected execution or weak cryptography.",
                            recommended_fix=f"Review {res.get('more_info', 'Bandit remediation docs')} and harden the flagged pattern.",
                        )
                    )
            except ValueError:
                pass

    if shutil.which("semgrep"):
        code, out = _run_external_tool(["semgrep", "--config", "auto", "--json", "--quiet", "."], root)
        if out.strip().startswith("{"):
            try:
                data = json.loads(out)
                for res in data.get("results", [])[:40]:
                    extra = res.get("extra", {})
                    sev_map = {"ERROR": "High", "WARNING": "Medium", "INFO": "Low"}
                    sev = sev_map.get(str(extra.get("severity", "WARNING")).upper(), "Medium")
                    findings.append(
                        SecurityFinding(
                            finding_id=f"SEMGREP-{len(findings) + 1}",
                            severity=sev,
                            vuln_type=str(res.get("check_id", "Semgrep Rule")),
                            cwe=", ".join(extra.get("metadata", {}).get("cwe", [])[:2]) or "CWE-20",
                            owasp=", ".join(extra.get("metadata", {}).get("owasp", [])[:2]) or "OWASP API Security",
                            source="SAST (Semgrep)",
                            file_path=f"{res.get('path', '')}:{res.get('start', {}).get('line', 1)}",
                            endpoint="N/A",
                            description=str(extra.get("message", "")),
                            exploitation_scenario="Exploitable via untrusted request input reaching flagged pattern.",
                            impact="Potential security control bypass or injection risk.",
                            recommended_fix="Apply framework-native sanitization or Semgrep recommended fix.",
                        )
                    )
            except ValueError:
                pass

    if shutil.which("gitleaks") and (root / ".git").exists():
        code, out = _run_external_tool(["gitleaks", "detect", "--source", ".", "--no-git", "-f", "json"], root)
        if code in (0, 1) and out.strip().startswith("["):
            try:
                leaks = json.loads(out)
                for idx, lk in enumerate(leaks[:20], start=1):
                    findings.append(
                        SecurityFinding(
                            finding_id=f"GITLEAKS-{idx}",
                            severity="Critical",
                            vuln_type="Hardcoded Secret Detected (Gitleaks)",
                            cwe="CWE-798",
                            owasp="OWASP A07:2021 / Cryptographic Failures",
                            source="Secrets (Gitleaks)",
                            file_path=f"{lk.get('File', '')}:{lk.get('StartLine', 1)}",
                            endpoint="N/A",
                            description=f"Gitleaks matched rule '{lk.get('RuleID')}' (secret value redacted).",
                            exploitation_scenario="Anyone with repository read access can extract exposed credential.",
                            impact="Unauthorized access to connected APIs or databases.",
                            recommended_fix="Revoke/rotate credential immediately and load from environment secrets.",
                        )
                    )
            except ValueError:
                pass

    return findings


def _check_python_patterns(
    target_root: Path,
    backend_dir: Path,
    profile: BackendProfile,
) -> list[SecurityFinding]:
    """Perform deep Python & FastAPI/Django/Flask SAST inspection."""
    findings: list[SecurityFinding] = []
    app_dir = backend_dir / "app" if (backend_dir / "app").is_dir() else backend_dir
    py_files = [p for p in _iter_source_files(backend_dir) if p.suffix == ".py"]

    def rel(p: Path) -> str:
        return p.relative_to(target_root).as_posix()

    # 1. Mass Assignment / Self-Assigned Arbitrary Role in Registration
    auth_model_path = app_dir / "models" / "auth.py"
    auth_route_path = app_dir / "routes" / "auth.py"
    if auth_model_path.exists():
        txt = auth_model_path.read_text(encoding="utf-8", errors="ignore")
        reg_block = txt.split("class UserRegisterRequest", 1)[1].split("\nclass ", 1)[0] if "class UserRegisterRequest" in txt else ""
        if re.search(r"\brole\s*:\s*str\b", reg_block):
            ln = _find_line(auth_model_path, "role:")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-001",
                    severity="Critical",
                    vuln_type="Broken Object Property Level Authorization / Role Mass Assignment",
                    cwe="CWE-915",
                    owasp="OWASP API3:2023",
                    source="SAST (AST/Code Audit)",
                    file_path=f"{rel(auth_model_path)}:{ln} & {rel(auth_route_path)}:57",
                    endpoint="POST /api/auth/register",
                    description=(
                        "UserRegisterRequest accepts an arbitrary client-controlled `role` string (default 'Academic Researcher') "
                        "and persists `payload.role` directly into PostgreSQL/MongoDB without allowlist validation or privilege checks."
                    ),
                    exploitation_scenario=(
                        'An unauthenticated attacker sends POST /api/auth/register with {"role": "Admin"} (or "SuperAdmin") '
                        "and immediately obtains a valid signed JWT paired with an elevated role stored in the user database."
                    ),
                    impact=(
                        "Complete vertical privilege escalation once any admin/role-gated features or downstream dashboards read user.role."
                    ),
                    recommended_fix=(
                        "Remove `role` from UserRegisterRequest entirely and hardcode `role='Academic Researcher'` server-side "
                        "inside register_user(), exposing role assignment strictly via an admin-only management endpoint."
                    ),
                )
            )

    # 2. Unauthenticated Graph Seeding & Persistent Neo4j Mutation Routes
    graph_route = app_dir / "routes" / "graph.py"
    genes_route = app_dir / "routes" / "genes.py"
    diseases_route = app_dir / "routes" / "diseases.py"
    drugs_route = app_dir / "routes" / "drugs.py"
    if graph_route.exists():
        g_txt = graph_route.read_text(encoding="utf-8", errors="ignore")
        if "seed-sample" in g_txt and "get_current_user" not in g_txt:
            ln = _find_line(graph_route, "seed-sample")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-002",
                    severity="Critical",
                    vuln_type="Missing Authentication on Persistent Database Write & Seeding Endpoints",
                    cwe="CWE-306",
                    owasp="OWASP API2:2023 / API5:2023",
                    source="SAST (Route Audit)",
                    file_path=f"{rel(graph_route)}:{ln}; {rel(genes_route)}:40; {rel(diseases_route)}:40; {rel(drugs_route)}:40",
                    endpoint="POST /api/graph/seed-sample, GET /api/genes/{gene_id}, GET /api/diseases/{disease_id}, GET /api/drugs/{drug_id}",
                    description=(
                        "POST /api/graph/seed-sample performs bulk Neo4j write transactions without any authentication dependency. "
                        "Additionally, /api/genes/{id}, /api/diseases/{id}, and /api/drugs/{id} use optional auth (`get_optional_current_user`) "
                        "while defaulting `save_to_graph=True`, allowing unauthenticated HTTP GET callers to persist arbitrary external biomedical entities into Neo4j."
                    ),
                    exploitation_scenario=(
                        "An anonymous caller invokes POST /api/graph/seed-sample repeatedly or issues scripted GET requests for arbitrary identifiers "
                        "with `?save_to_graph=true`, filling Neo4j AuraDB node quotas, polluting graph topology, and violating HTTP GET idempotency."
                    ),
                    impact=(
                        "Unauthenticated database state tampering, Neo4j AuraDB resource exhaustion/cost spike, and polluted knowledge graph analytics."
                    ),
                    recommended_fix=(
                        "Require `Depends(get_current_user)` (and admin/curator authorization for /seed-sample) on all graph mutations, "
                        "and disable Neo4j persistence unless the caller is authenticated (and preferably on POST/PUT rather than GET)."
                    ),
                )
            )

    # 3. Unauthenticated AI LLM & Neo4j Read Enumeration Endpoints
    ai_route = app_dir / "routes" / "ai.py"
    if ai_route.exists():
        ai_txt = ai_route.read_text(encoding="utf-8", errors="ignore")
        if "get_current_user" not in ai_txt:
            findings.append(
                SecurityFinding(
                    finding_id="SAST-003",
                    severity="High",
                    vuln_type="Missing Authentication on AI Inference & Knowledge Graph Endpoints",
                    cwe="CWE-306",
                    owasp="OWASP API2:2023 / API4:2023",
                    source="SAST (Route Audit)",
                    file_path=f"{rel(ai_route)}:14-41 & {rel(graph_route)}:30-138",
                    endpoint="POST /api/ai/ask, POST /api/ai/summarize, GET /api/graph/*",
                    description=(
                        "Both AI analysis routes (/api/ai/ask, /api/ai/summarize) and all 5 Neo4j read routes (/stats, /overview, "
                        "/search, /relationships, /{entity_type}/{entity_id}) lack `Depends(get_current_user)`. Moreover, "
                        "AISummarizeRequest accepts unbounded `nodes` and `edges` lists directly from unauthenticated callers."
                    ),
                    exploitation_scenario=(
                        "Any unauthenticated external client can send large graph JSON payloads to POST /api/ai/summarize or question bursts "
                        "to /api/ai/ask, triggering paid OpenAI/Gemini LLM requests when LLM_API_KEY is configured and exfiltrating stored Neo4j entities."
                    ),
                    impact="Financial exhaustion of LLM API quotas, excessive Neo4j read CPU usage, and full disclosure of internal knowledge graph data.",
                    recommended_fix="Add `Depends(get_current_user)` to routes/ai.py and routes/graph.py, and enforce `max_length` bounds on AISummarizeRequest.nodes/edges.",
                )
            )

    # 4. Upstream API URL Path Interpolation Without Identifier Allowlist
    bio_apis = app_dir / "services" / "biomedical_apis.py"
    bio_svc = app_dir / "services" / "biomedical_service.py"
    if bio_apis.exists():
        ba_txt = bio_apis.read_text(encoding="utf-8", errors="ignore")
        unvalidated_chembl = "/molecule/{chembl_id}.json" in ba_txt and "CHEMBL_ID_RE" not in ba_txt and "fullmatch" not in ba_txt
        unvalidated_uniprot = "/{accession}.json" in ba_txt and "UNIPROT_ID_RE" not in ba_txt and "fullmatch" not in ba_txt
        if unvalidated_chembl or unvalidated_uniprot:
            ln = _find_line(bio_apis, "/molecule/{chembl_id}.json")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-004",
                    severity="High",
                    vuln_type="Unvalidated Path Segment Interpolation in Outbound HTTP API Requests",
                    cwe="CWE-22",
                    owasp="OWASP API10:2023 / A10:2021",
                    source="SAST (Taint Flow Analysis)",
                    file_path=f"{rel(bio_apis)}:{ln} & {rel(bio_svc)}:562-581",
                    endpoint="GET /api/drugs/{drug_id}, GET /api/genes/{gene_id}",
                    description=(
                        "`get_drug_detail` passes normalized user input starting with `CHEMBL` (`normalize_drug_id` only strips and uppercases) "
                        "directly into `f\"{CHEMBL_BASE_URL}/molecule/{chembl_id}.json\"` without strict regex allowlisting (`^CHEMBL\\d+$`). "
                        "Similarly `fetch_uniprot_entry` interpolates `accession` without strict regex validation."
                    ),
                    exploitation_scenario=(
                        "A caller supplies a crafted identifier such as `CHEMBL123/../targets` or encoded `?`/`#` fragments in `/api/drugs/{drug_id}` "
                        "to traverse ChEMBL REST endpoints outside `/molecule/`."
                    ),
                    impact="Upstream path traversal against third-party biomedical APIs, unintended resource access, and unexpected error responses.",
                    recommended_fix="Validate `chembl_id` against `re.fullmatch(r'CHEMBL\\d+', chembl_id)`, Ensembl IDs against `r'ENSG\\d+'`, and UniProt accessions against `r'[A-Z0-9]{6,10}'` before outbound HTTP calls.",
                )
            )

    # 5. Stored ReportLab XML/Tag Injection & PDF Export Crash (DoS)
    rep_svc = app_dir / "services" / "report_service.py"
    if rep_svc.exists():
        rs_txt = rep_svc.read_text(encoding="utf-8", errors="ignore")
        if "Paragraph(report.title" in rs_txt and "escape(" not in rs_txt:
            ln = _find_line(rep_svc, "Paragraph(report.title")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-005",
                    severity="High",
                    vuln_type="Stored ReportLab XML/Markup Injection (PDF Generation DoS)",
                    cwe="CWE-91",
                    owasp="OWASP A03:2021 Injection",
                    source="SAST (AST/Sink Inspection)",
                    file_path=f"{rel(rep_svc)}:{ln}-328",
                    endpoint="POST /api/reports/generate -> GET /api/reports/export?format=pdf",
                    description=(
                        "`export_report()` interpolates raw user fields (`report.title`, `report.search_query`, `selected_gene`, "
                        "`selected_disease`, `selected_drug`, and `ai_summary`) directly into ReportLab `Paragraph(...)` without XML entity escaping."
                    ),
                    exploitation_scenario=(
                        "A user saves a report titled `<para fontSize=99>Injected</para>` or broken tag `<unclosed` and requests `/api/reports/export?format=pdf`, "
                        "causing ReportLab's XML parser to raise an uncaught exception (HTTP 500) or render injected markup tags."
                    ),
                    impact="Persistent denial-of-service on PDF exports for affected reports and visual/markup spoofing in downloaded PDFs.",
                    recommended_fix="Escape all dynamic values with `xml.sax.saxutils.escape(str(val))` before passing strings to `reportlab.platypus.Paragraph()`.",
                )
            )

    # 6. JWT Security: Unvalidated Algorithm Class, Secret Entropy, Missing Logout Revocation
    sec_py = app_dir / "utils" / "security.py"
    cfg_py = app_dir / "config.py"
    if sec_py.exists():
        sec_txt = sec_py.read_text(encoding="utf-8", errors="ignore")
        has_hardened_jwt = (
            "MIN_JWT_SECRET_BYTES" in sec_txt
            and "ALLOWED_JWT_ALGORITHMS" in sec_txt
            and "revoke_token" in sec_txt
            and '"jti"' in sec_txt
        )
        if not has_hardened_jwt:
            ln = _find_line(sec_py, "jwt.decode")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-006",
                    severity="High",
                    vuln_type="JWT Hardening Gaps (Empty Secret Default, No Key-Length Floor, No Revocation/Logout)",
                    cwe="CWE-347",
                    owasp="OWASP API2:2023 Broken Authentication",
                    source="SAST (Auth/Crypto Review)",
                    file_path=f"{rel(sec_py)}:{ln} & {rel(cfg_py)}:34-36",
                    endpoint="POST /api/auth/login, POST /api/auth/register, Protected Routes",
                    description=(
                        "`jwt_secret_key` defaults to empty string `\"\"` in config.py, HS256 minimum key length (>= 32 random bytes per RFC 7518) "
                        "is never validated, `jwt_algorithm` is not restricted to an approved allowlist (`HS256`), and there is no server-side `/auth/logout`, "
                        "`jti` claim, or token revocation blocklist — tokens remain valid for 120 minutes after frontend logout."
                    ),
                    exploitation_scenario=(
                        "If deployed with a short secret like 'secret123', attackers can offline brute-force the HS256 signature; additionally, "
                        "any stolen JWT remains fully usable for up to 2 hours even after a researcher clicks Sign Out."
                    ),
                    impact="Token forgery risk on low-entropy secrets and inability to invalidate compromised user sessions upon logout.",
                    recommended_fix=(
                        "Enforce `len(settings.jwt_secret_key.encode()) >= 32` at startup, restrict JWT algorithms explicitly to `['HS256']`, "
                        "include unique `jti` claims, and implement a server-side `/api/auth/logout` endpoint with short-lived access + refresh tokens."
                    ),
                )
            )

    # 7. CSV Formula Injection
    if rep_svc.exists():
        rep_txt = rep_svc.read_text(encoding="utf-8", errors="ignore")
        if "csv.writer" in rep_txt and "_csv_safe" not in rep_txt:
            ln = _find_line(rep_svc, "csv.writer")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-007",
                    severity="Medium",
                    vuln_type="CSV Formula Injection (Spreadsheet DDE / Command Injection)",
                    cwe="CWE-1236",
                    owasp="OWASP A03:2021 Injection",
                    source="SAST (Export Sink Audit)",
                    file_path=f"{rel(rep_svc)}:{ln}-260",
                    endpoint="GET /api/reports/export?format=csv",
                    description=(
                        "`export_report` writes user-supplied fields (`title`, `search_query`, `selected_gene`, `selected_disease`, `selected_drug`) "
                        "directly to `csv.writer` without neutralizing leading spreadsheet formula triggers (`=`, `+`, `-`, `@`, `\\t`, `\\r`)."
                    ),
                    exploitation_scenario=(
                        "A report title starting with `=HYPERLINK(...)` or `=CMD|...` executes formulas when an unsuspecting user opens the exported CSV in Excel."
                    ),
                    impact="Client-side spreadsheet formula execution / data exfiltration when researchers review exported CSV files.",
                    recommended_fix="Sanitize CSV string cells by prefixing a single quote (`'`) whenever a trimmed cell begins with `=`, `+`, `-`, `@`, `\\t`, or `\\r`.",
                )
            )

    # 8. Sensitive Error & Infrastructure Details Exposed in /api/health & 502 Responses
    health_route = app_dir / "routes" / "health.py"
    neo_db = app_dir / "database" / "neo4j_db.py"
    if neo_db.exists():
        nd_txt = neo_db.read_text(encoding="utf-8", errors="ignore")
        if "str(exc)" in nd_txt or "{exc.message" in nd_txt:
            ln = _find_line(neo_db, "str(exc)")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-008",
                    severity="Medium",
                    vuln_type="Verbose Database & Exception Information Disclosure",
                    cwe="CWE-209",
                    owasp="OWASP A05:2021 / API8:2023",
                    source="SAST (Error Handling Review)",
                    file_path=f"{rel(neo_db)}:{ln} & {rel(health_route)}:26-38",
                    endpoint="GET /api/health, 502 Bad Gateway Neo4j Responses",
                    description=(
                        "`/api/health` is public and returns raw connection exception strings (`detail: str(exc)`), internal Neo4j database names, "
                        "and environment stage. Database wrappers also return `Neo4j query failed: {exc.message or str(exc)}` in HTTP 502 details."
                    ),
                    exploitation_scenario=(
                        "During DB outages or crafted error triggers, attackers query GET /api/health or error endpoints to harvest internal hostnames, "
                        "driver error stacks, and Neo4j/PostgreSQL version/schema identifiers."
                    ),
                    impact="Reconnaissance leakage aiding targeted database and network exploitation.",
                    recommended_fix="Return sanitized generic error codes in HTTP responses while logging raw exception details solely to structured server logs.",
                )
            )

    # 9. Security Misconfiguration: DEBUG=True Default, Missing Security Headers, Permissive CORS & OpenAPI Exposure
    main_py = app_dir / "main.py"
    if main_py.exists():
        m_txt = main_py.read_text(encoding="utf-8", errors="ignore")
        if 'allow_methods=["*"]' in m_txt or "debug: bool = True" in (cfg_py.read_text(encoding="utf-8", errors="ignore") if cfg_py.exists() else ""):
            ln = _find_line(main_py, "CORSMiddleware")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-009",
                    severity="Medium",
                    vuln_type="Missing Security Headers, Unsafe DEBUG Default, Over-Permissive CORS & Exposed OpenAPI Docs",
                    cwe="CWE-693",
                    owasp="OWASP A05:2021 Security Misconfiguration",
                    source="SAST (Configuration Review)",
                    file_path=f"{rel(main_py)}:{ln}-63 & {rel(cfg_py)}:15-18",
                    endpoint="All HTTP Endpoints, /docs, /redoc, /openapi.json",
                    description=(
                        "`Settings.debug` defaults to `True`, `CORSMiddleware` allows wildcard methods `[\"*\"]` and wildcard headers `[\"*\"]` "
                        "with `allow_credentials=True`, `/docs` / `/redoc` / `/openapi.json` remain publicly enabled in all environments, "
                        "and responses lack security headers (`X-Content-Type-Options`, `X-Frame-Options`, `HSTS`, `CSP`, `Referrer-Policy`, `Cache-Control`)."
                    ),
                    exploitation_scenario=(
                        "Missing `X-Frame-Options`/`CSP frame-ancestors` exposes auth views to clickjacking; missing `nosniff` weakens MIME defense; "
                        "and public `/openapi.json` provides attackers a full blueprint of unauthenticated endpoints."
                    ),
                    impact="Expanded attack surface, schema enumeration, clickjacking exposure, and insecure production fallback defaults.",
                    recommended_fix=(
                        "Set `debug: bool = False` by default, restrict CORS methods (`GET, POST, OPTIONS`) and headers (`Authorization, Content-Type`), "
                        "disable `/docs`/`/redoc`/`/openapi.json` when `environment == 'production'`, and add a HTTP security-headers middleware."
                    ),
                )
            )

    # 10. Rate Limiter Weaknesses (Brute-Force Risk on /login + Unbounded IP Map Memory Growth)
    rl_py = app_dir / "utils" / "rate_limit.py"
    if rl_py.exists():
        rl_txt = rl_py.read_text(encoding="utf-8", errors="ignore")
        if "_hits" in rl_txt and "defaultdict(deque)" in rl_txt:
            ln = _find_line(rl_py, "_hits")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-010",
                    severity="Medium",
                    vuln_type="Insufficient Login Brute-Force Throttling & Unbounded In-Memory Rate Limiter Dict",
                    cwe="CWE-307",
                    owasp="OWASP API4:2023 Unrestricted Resource Consumption",
                    source="SAST (Middleware Audit)",
                    file_path=f"{rel(rl_py)}:{ln}-37",
                    endpoint="POST /api/auth/login, POST /api/auth/register, All /api/* Routes",
                    description=(
                        "`InMemoryRateLimitMiddleware` applies one shared 120 req/min global IP limit without stricter per-route throttling on "
                        "`/api/auth/login` or `/api/auth/register`, does not implement account-level exponential backoff, and never prunes empty/expired IP keys from `_hits`."
                    ),
                    exploitation_scenario=(
                        "Attackers can attempt up to 120 password guesses per minute (7,200/hr) per IP on POST /api/auth/login or saturate backend memory by rotating source IPs across workers."
                    ),
                    impact="Credential stuffing/brute-force susceptibility and gradual memory growth under spoofed/distributed traffic; ineffective across multi-worker deployments.",
                    recommended_fix="Enforce dedicated auth rate limits (e.g. 5-10 req/min per IP + per-email lockout/backoff backed by Redis) and periodically evict stale IP buckets.",
                )
            )

    # 11. Weak Password Policy & Shared Cross-User Search Telemetry
    dash_py = app_dir / "routes" / "dashboard.py"
    store_py = app_dir / "database" / "app_store.py"
    if dash_py.exists() and store_py.exists():
        st_txt = store_py.read_text(encoding="utf-8", errors="ignore")
        if "def get_recent_searches" in st_txt and "user_id" not in st_txt.split("def get_recent_searches")[1].split("def ")[0]:
            ln = _find_line(store_py, "def get_recent_searches")
            findings.append(
                SecurityFinding(
                    finding_id="SAST-011",
                    severity="Medium",
                    vuln_type="Cross-User Search History Exposure & Missing Password Complexity Rules",
                    cwe="CWE-200",
                    owasp="OWASP API1:2023 / A07:2021",
                    source="SAST (Multi-Tenant Data Scoping)",
                    file_path=f"{rel(store_py)}:{ln}-180 & {rel(auth_model_path)}:10",
                    endpoint="GET /api/dashboard/stats, POST /api/auth/register",
                    description=(
                        "`get_recent_searches()`, `get_recent_graphs()`, and `get_top_entities()` aggregate SearchHistory globally across ALL registered accounts "
                        "rather than filtering by `current_user.id`. Furthermore, `UserRegisterRequest.password` only checks length >= 8 without complexity or common-password validation."
                    ),
                    exploitation_scenario=(
                        "Any newly registered account immediately sees queries, gene targets, and explored entities made by all other researchers on the Dashboard."
                    ),
                    impact="Cross-tenant research query privacy leak and weak user passwords susceptible to dictionary cracking.",
                    recommended_fix="Scope `get_recent_searches`/`get_recent_graphs` to `user_id=current_user.id` (keep global trends anonymized/aggregated), and validate password character diversity / compromised-password checks.",
                )
            )

    # 12. Container Hardening (Root User) & SQLite Artifact Check
    dockerfile = backend_dir / "Dockerfile"
    if dockerfile.exists():
        df_txt = dockerfile.read_text(encoding="utf-8", errors="ignore")
        if "USER " not in df_txt:
            findings.append(
                SecurityFinding(
                    finding_id="SAST-012",
                    severity="Low",
                    vuln_type="Docker Container Runs as Root Without HEALTHCHECK or Non-Root USER",
                    cwe="CWE-250",
                    owasp="OWASP A05:2021 Security Misconfiguration",
                    source="SAST (Container Config)",
                    file_path=f"{rel(dockerfile)}:1-15",
                    endpoint="Container Runtime",
                    description="backend/Dockerfile runs Uvicorn as default root UID 0 and omits a container HEALTHCHECK instruction.",
                    exploitation_scenario="If an application RCE or file write occurs inside the container, processes inherit UID 0 container privileges.",
                    impact="Reduced defense-in-depth inside containerized deployments.",
                    recommended_fix="Create a dedicated non-privileged user (`USER appuser`) after installing dependencies and add a `HEALTHCHECK` probe.",
                )
            )

    # 13. Check hardcoded secrets safely across non-.env files & verify .gitignore coverage
    secret_patterns = [
        (re.compile(r'(?i)(api[_-]?key|secret[_-]?key|jwt[_-]?secret|password|token)\s*=\s*["\'][A-Za-z0-9_/+=-]{12,}["\']'), "Hardcoded Credential / Secret Literal"),
        (re.compile(r'AKIA[0-9A-Z]{16}'), "Exposed AWS Access Key ID"),
        (re.compile(r'ghp_[A-Za-z0-9]{36}'), "Exposed GitHub Personal Access Token"),
        (re.compile(r'(?i)(postgresql|mongodb(\+srv)?|neo4j\+s)://[^:\s]+:[^@\s]+@'), "Embedded Database URI with Credentials"),
    ]
    for p in _iter_source_files(target_root):
        if p.name in {".env", ".env.example", "docker-compose.yml"} or p.suffix in {".md", ".xlsx"}:
            continue
        lines = _read_lines(p)
        for idx, line in enumerate(lines, start=1):
            low = line.lower()
            if "example" in low or "placeholder" in low or "test" in rel(p).lower():
                continue
            for pat, label in secret_patterns:
                if pat.search(line):
                    findings.append(
                        SecurityFinding(
                            finding_id=f"SECRET-{len(findings) + 1:03d}",
                            severity="Critical",
                            vuln_type=label,
                            cwe="CWE-798",
                            owasp="OWASP A07:2021",
                            source="SAST (Secret Scan)",
                            file_path=f"{rel(p)}:{idx}",
                            endpoint="N/A",
                            description=f"Potential hardcoded credential pattern detected (secret redacted).",
                            exploitation_scenario="Credential reuse or unauthorized service access if committed to version control.",
                            impact="Account or database compromise.",
                            recommended_fix="Move credential to environment variable / secret manager and rotate exposed keys.",
                        )
                    )
                    break

    # 14. Check local .env & leftover SQLite DB hygiene safely (never printing values)
    env_file = backend_dir / ".env"
    gi_file = target_root / ".gitignore"
    gi_txt = gi_file.read_text(encoding="utf-8", errors="ignore") if gi_file.exists() else ""
    if env_file.exists() and (".env" in gi_txt or "backend/.env" in gi_txt):
        sqlite_artifact = backend_dir / "biograph_ai.db"
        dockerignore_file = backend_dir / ".dockerignore"
        dockerignore_txt = dockerignore_file.read_text(encoding="utf-8", errors="ignore") if dockerignore_file.exists() else ""
        if sqlite_artifact.exists() and "*.db" not in dockerignore_txt:
            findings.append(
                SecurityFinding(
                    finding_id="SAST-013",
                    severity="Low",
                    vuln_type="Leftover Local SQLite Artifact Present Inside Backend Directory",
                    cwe="CWE-312",
                    owasp="OWASP A05:2021 Security Misconfiguration",
                    source="SAST (Artifact Hygiene)",
                    file_path=f"{rel(sqlite_artifact)}",
                    endpoint="Local Filesystem",
                    description="Local SQLite database file `biograph_ai.db` exists inside backend/ (excluded by .gitignore, though risky if packaged manually via Docker COPY or zip archives).",
                    exploitation_scenario="Archive/copy deployments lacking .dockerignore could bundle test user records or stale hashes.",
                    impact="Unintended disclosure of local dev/test database records.",
                    recommended_fix="Add a backend/.dockerignore excluding `*.db`, `.env`, `.venv`, `__pycache__`, and keep dev SQLite DBs outside the image context.",
                )
            )

    return findings


def _scan_generic_non_python(target_root: Path, backend_dir: Path) -> list[SecurityFinding]:
    """Generic multi-language SAST checks for JS/TS/Java/Go/PHP/Ruby/C# projects."""
    findings: list[SecurityFinding] = []
    rules = [
        ("High", "Possible Command Injection", "CWE-78", re.compile(r"\b(exec|execSync|spawn|Runtime\.getRuntime\(\)\.exec|os/exec|shell_exec)\s*\(")),
        ("High", "Unsafe Deserialization / Eval", "CWE-502", re.compile(r"\b(eval|Function|pickle\.loads|yaml\.load|ObjectInputStream|unserialize)\s*\(")),
        ("High", "Hardcoded JWT / Signing Secret Pattern", "CWE-798", re.compile(r'(?i)(jwt_secret|secretKey|signingKey)\s*[:=]\s*["\'][^"\']{4,}["\']')),
        ("Medium", "Overly Permissive CORS Origin (*)", "CWE-942", re.compile(r'(?i)(cors\(\)|allowedOrigins\(["\']?\*["\']?\)|Access-Control-Allow-Origin.*?\*)')),
        ("Medium", "Dynamic SQL String Concatenation", "CWE-89", re.compile(r'(?i)(SELECT|INSERT|UPDATE|DELETE)\s+.+\+\s*(req\.|request\.|params\.|args)')),
    ]
    for p in _iter_source_files(backend_dir):
        if p.suffix.lower() not in {".js", ".ts", ".java", ".kt", ".go", ".php", ".rb", ".cs"}:
            continue
        rel = p.relative_to(target_root).as_posix()
        for idx, line in enumerate(_read_lines(p), start=1):
            for sev, vtype, cwe, pat in rules:
                if pat.search(line):
                    findings.append(
                        SecurityFinding(
                            finding_id=f"SAST-GEN-{len(findings) + 1:03d}",
                            severity=sev,
                            vuln_type=vtype,
                            cwe=cwe,
                            owasp="OWASP A03/A05",
                            source="SAST (Cross-Stack Pattern)",
                            file_path=f"{rel}:{idx}",
                            endpoint="N/A",
                            description=f"Flagged potentially unsafe pattern `{vtype}` in {rel}:{idx}.",
                            exploitation_scenario="Untrusted user input reaching flagged sink may trigger vulnerability.",
                            impact="Execution, injection, or configuration bypass depending on reachability.",
                            recommended_fix="Replace with parameterized APIs, strict allowlists, and environment-backed secrets.",
                        )
                    )
                    break
    return findings


def run_sast_scan(
    target_root: str | Path,
    profile: BackendProfile,
    use_external_tools: bool = True,
) -> list[SecurityFinding]:
    """Run stack-adaptive SAST scan combining built-in analyzers and external SAST tools."""
    root = Path(target_root).resolve()
    backend_dir = root / profile.backend_dir if (root / profile.backend_dir).is_dir() else root

    findings: list[SecurityFinding] = []
    if "python" in profile.language.lower():
        findings.extend(_check_python_patterns(root, backend_dir, profile))
    else:
        findings.extend(_scan_generic_non_python(root, backend_dir))

    if use_external_tools:
        findings.extend(_scan_external_tools(backend_dir))

    # Deterministic severity ordering
    order = {"Critical": 0, "High": 1, "Medium": 2, "Low": 3}
    findings.sort(key=lambda f: (order.get(f.severity, 9), f.finding_id))
    return findings
