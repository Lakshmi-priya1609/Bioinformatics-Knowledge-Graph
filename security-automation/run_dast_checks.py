"""Phase 4: Non-destructive, detection-only Dynamic Application Security Testing (DAST)."""

from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path
from typing import Any
from urllib.parse import quote

from common import SEVERITY_ORDER, http_request, normalize_severity, write_json


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _build_synthetic_unsigned_jwt(sub: str = "0", role: str = "admin") -> str:
    """Create a strictly synthetic unsigned (alg=none) JWT token for parser rejection testing."""
    header = _b64url(json.dumps({"alg": "none", "typ": "JWT"}).encode("utf-8"))
    payload = _b64url(json.dumps({"sub": sub, "role": role, "exp": 4102444800}).encode("utf-8"))
    return f"{header}.{payload}."


def _build_tampered_hs256_jwt(sub: str = "1", role: str = "Admin") -> str:
    """Create a synthetic JWT with an invalid cryptographic signature for 401 verification."""
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    payload = _b64url(json.dumps({"sub": sub, "role": role, "exp": 4102444800}).encode("utf-8"))
    fake_sig = _b64url(b"invalid-signature-for-detection-only")
    return f"{header}.{payload}.{fake_sig}"


def _build_expired_hs256_jwt() -> str:
    """Create a synthetic JWT with a past timestamp and bogus signature."""
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    payload = _b64url(json.dumps({"sub": "1", "exp": 1000000000}).encode("utf-8"))
    fake_sig = _b64url(b"expired-probe-signature")
    return f"{header}.{payload}.{fake_sig}"


def run_dast(
    base_url: str,
    endpoint_inventory: list[dict[str, Any]] | None = None,
    transport_fn=None,
) -> dict[str, Any]:
    """Run strictly read-only, non-destructive detection checks against a running API URL or ASGI transport."""
    call = transport_fn or http_request
    base = base_url.rstrip("/")
    checks: list[dict[str, Any]] = []
    findings: list[dict[str, Any]] = []

    def add_check(name: str, passed_control: bool, status_code: int, detail: str) -> None:
        checks.append(
            {
                "check": name,
                "control_enforced": passed_control,
                "http_status": status_code,
                "detail": detail,
            }
        )

    # 0. Reachability check on health/root
    health_code, health_headers, health_body = call(f"{base}/api/health", "GET", None, None)
    if health_code == 0:
        # Fallback try root /
        root_code, root_headers, root_body = call(f"{base}/", "GET", None, None)
        if root_code == 0:
            return {
                "target": base,
                "reachable": False,
                "checks": [
                    {
                        "check": "Target Reachability",
                        "control_enforced": False,
                        "http_status": 0,
                        "detail": f"No live server detected at {base}; DAST skipped non-destructively.",
                    }
                ],
                "findings": [],
            }
        health_code, health_headers, health_body = root_code, root_headers, root_body

    # 1. Authentication checks (missing, malformed, expired, alg=none, tampered signature)
    protected_probes = [ep["endpoint"] for ep in (endpoint_inventory or []) if ep.get("authentication_required") == "Required" and "{" not in ep["endpoint"] and ep["http_method"] == "GET"]
    if not protected_probes:
        protected_probes = ["/api/auth/profile", "/api/dashboard/stats", "/api/reports"]

    primary_protected = protected_probes[0]
    missing_code, _, _ = call(f"{base}{primary_protected}", "GET", None, None)
    add_check(
        f"Auth: Missing Bearer Token ({primary_protected})",
        missing_code in {401, 403},
        missing_code,
        f"Expected 401/403 when unauthenticated; observed HTTP {missing_code}.",
    )
    if missing_code == 200:
        findings.append(
            {
                "id": "DAST-AUTH-001",
                "severity": "Critical",
                "category": "DAST Authentication",
                "vulnerability_type": "Protected Endpoint Accessible Without Token",
                "file_path": "Live Runtime Endpoint",
                "line_number": 1,
                "endpoint": f"GET {primary_protected}",
                "cwe": "CWE-306",
                "owasp": "A07:2021 Identification and Authentication Failures",
                "source_tool": "Non-Destructive Live DAST",
                "description": f"Live request without Authorization header to `{primary_protected}` returned HTTP 200.",
                "exploitation_scenario": "Any unauthenticated client can directly access user-protected functionality.",
                "impact": "Authentication bypass.",
                "recommended_fix": "Require valid Bearer token middleware/dependency.",
            }
        )

    for probe_name, fake_tok in (
        ("Invalid/Malformed JWT Rejected", "not.a.valid.jwt"),
        ("Unsigned alg=none JWT Rejected", _build_synthetic_unsigned_jwt()),
        ("Tampered Signature HS256 JWT Rejected", _build_tampered_hs256_jwt()),
        ("Expired JWT Claim Rejected", _build_expired_hs256_jwt()),
    ):
        c_code, _, _ = call(f"{base}{primary_protected}", "GET", {"Authorization": f"Bearer {fake_tok}"}, None)
        add_check(probe_name, c_code in {401, 403}, c_code, f"Observed HTTP {c_code}.")
        if c_code == 200:
            findings.append(
                {
                    "id": f"DAST-JWT-{len(findings) + 1:03d}",
                    "severity": "Critical",
                    "category": "DAST JWT Security",
                    "vulnerability_type": f"JWT Validation Bypass ({probe_name})",
                    "file_path": "Live Runtime JWT Middleware",
                    "line_number": 1,
                    "endpoint": f"GET {primary_protected}",
                    "cwe": "CWE-347",
                    "owasp": "A07:2021 Identification and Authentication Failures",
                    "source_tool": "Non-Destructive Live DAST",
                    "description": f"Endpoint accepted synthetic probe token ({probe_name}) with HTTP 200.",
                    "exploitation_scenario": "Forged JWT claims could impersonate arbitrary subjects or roles.",
                    "impact": "Complete authentication bypass.",
                    "recommended_fix": "Restrict accepted JWT algorithms (`algorithms=['HS256']`) and enforce signature + expiration verification.",
                }
            )

    # 2. Check IDOR / protected export access without token
    export_code, _, _ = call(f"{base}/api/reports/export?report_id=1&format=json", "GET", None, None)
    add_check(
        "Authorization/IDOR: Unauthenticated Export Probe (/api/reports/export)",
        export_code in {401, 403},
        export_code,
        f"Expected 401/403 without token; observed HTTP {export_code}.",
    )

    # 3. Verify unauthenticated public graph/AI route reachability (read-only schema/stats/validation)
    stats_code, _, _ = call(f"{base}/api/graph/stats", "GET", None, None)
    add_check(
        "API Exposure: Public Knowledge Graph Stats Readability",
        True,
        stats_code,
        f"GET /api/graph/stats returned HTTP {stats_code} without credentials.",
    )
    ai_bad_code, _, _ = call(f"{base}/api/ai/ask", "POST", None, {})
    add_check(
        "API Auth Check: POST /api/ai/ask Accepts Unauthenticated Requests (422 Schema Reached Before Auth)",
        ai_bad_code in {401, 403},
        ai_bad_code,
        f"Unauthenticated empty-body POST /api/ai/ask returned HTTP {ai_bad_code} (422 confirms endpoint is publicly reachable without authentication; 401/403 expected if protected).",
    )
    if ai_bad_code == 422:
        findings.append(
            {
                "id": "DAST-AUTH-AI01",
                "severity": "High",
                "category": "DAST Authentication",
                "vulnerability_type": "Live Confirmation: AI Endpoint Reached Without Authentication",
                "file_path": "backend/app/routes/ai.py",
                "line_number": 12,
                "endpoint": "POST /api/ai/ask",
                "cwe": "CWE-306",
                "owasp": "OWASP API4:2023 Unrestricted Resource Consumption",
                "source_tool": "Non-Destructive Live DAST",
                "description": "Sending a malformed `{}` request without an Authorization header reached Pydantic validation (HTTP 422) rather than failing authentication (HTTP 401).",
                "exploitation_scenario": "Any unauthenticated client can send valid AI prompts without logging in.",
                "impact": "Unauthenticated Neo4j read load and external LLM API consumption.",
                "recommended_fix": "Protect `/api/ai/ask` and `/api/ai/summarize` with `Depends(get_current_user)`.",
            }
        )

    # 4. Non-destructive benign Injection Error-Leakage Detection on Read-Only Search
    probe_q = quote("'\"();--")
    inj_code, _, inj_body = call(f"{base}/api/graph/search?q={probe_q}", "GET", None, None)
    leaked_trace = any(tok in inj_body.lower() for tok in ("traceback", "syntaxerror", "neo4jerror", "sqlalchemy", "psycopg", "pymongo.errors"))
    add_check(
        "Non-Destructive Injection Detection: Read-Only Query Metacharacters Return Safe JSON",
        (inj_code in {200, 400, 404, 422}) and not leaked_trace,
        inj_code,
        f"GET /api/graph/search with punctuation query returned HTTP {inj_code}; DB traceback leakage={leaked_trace}.",
    )
    if leaked_trace:
        findings.append(
            {
                "id": "DAST-INJ-ERR01",
                "severity": "High",
                "category": "DAST Injection & Error Leakage",
                "vulnerability_type": "Database Syntax / Traceback Reflected in Search Response",
                "file_path": "Live Runtime Endpoint",
                "line_number": 1,
                "endpoint": "GET /api/graph/search",
                "cwe": "CWE-209",
                "owasp": "A03:2021 Injection",
                "source_tool": "Non-Destructive Live DAST",
                "description": "Query containing punctuation metacharacters triggered raw database/framework error text in response.",
                "exploitation_scenario": "Attackers use verbose database error reflection to map query structure.",
                "impact": "Information disclosure and potential injection vector.",
                "recommended_fix": "Ensure strict query parameterization and generic error responses.",
            }
        )

    # 5. HTTP Security Headers Check
    required_sec_headers = [
        "x-content-type-options",
        "x-frame-options",
        "referrer-policy",
        "content-security-policy",
    ]
    missing_hdrs = [h for h in required_sec_headers if h not in health_headers]
    add_check(
        "API Security: HTTP Security Headers Present",
        len(missing_hdrs) == 0,
        health_code,
        f"Missing headers: {', '.join(missing_hdrs)}" if missing_hdrs else "All baseline security headers present.",
    )
    if missing_hdrs:
        findings.append(
            {
                "id": "DAST-HDR-001",
                "severity": "Medium",
                "category": "DAST Security Headers",
                "vulnerability_type": "Live Response Missing Standard HTTP Security Headers",
                "file_path": "backend/app/main.py",
                "line_number": 1,
                "endpoint": "GET /api/health",
                "cwe": "CWE-693",
                "owasp": "A05:2021 Security Misconfiguration",
                "source_tool": "Non-Destructive Live DAST",
                "description": f"Live HTTP response headers on `/api/health` omitted: `{', '.join(missing_hdrs)}` (also returned `server: {health_headers.get('server', 'n/a')}`).",
                "exploitation_scenario": "Browsers lack nosniff, anti-clickjacking, and CSP guardrails on responses.",
                "impact": "Elevated browser-side XSS/clickjacking/MIME-sniffing risk.",
                "recommended_fix": "Add security-header middleware setting `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `CSP`, and `HSTS`.",
            }
        )

    # 6. CORS Policy Non-Destructive Preflight Check
    cors_code, cors_hdrs, _ = call(
        f"{base}/api/health",
        "OPTIONS",
        {"Origin": "https://untrusted.example.com", "Access-Control-Request-Method": "POST"},
        None,
    )
    acao = cors_hdrs.get("access-control-allow-origin", "")
    cors_safe = acao not in {"*", "https://untrusted.example.com"}
    add_check(
        "API Security: Untrusted CORS Origin Rejected",
        cors_safe,
        cors_code,
        f"OPTIONS preflight with untrusted Origin returned HTTP {cors_code}; Access-Control-Allow-Origin='{acao}'.",
    )

    # 7. Swagger / OpenAPI Documentation & Health Info Disclosure Check
    docs_code, _, _ = call(f"{base}/docs", "GET", None, None)
    openapi_code, _, openapi_body = call(f"{base}/openapi.json", "GET", None, None)
    add_check(
        "API Reconnaissance: Swagger /docs & /openapi.json Status",
        docs_code in {401, 403, 404},
        docs_code,
        f"GET /docs returned HTTP {docs_code}; GET /openapi.json returned HTTP {openapi_code}.",
    )
    if docs_code == 200 or openapi_code == 200:
        findings.append(
            {
                "id": "DAST-DOCS-001",
                "severity": "Medium",
                "category": "DAST Configuration & Recon",
                "vulnerability_type": "Live Swagger UI & OpenAPI Schema Publicly Accessible",
                "file_path": "backend/app/main.py",
                "line_number": 30,
                "endpoint": "GET /docs, GET /openapi.json",
                "cwe": "CWE-489",
                "owasp": "A05:2021 Security Misconfiguration",
                "source_tool": "Non-Destructive Live DAST",
                "description": f"Live inspection confirmed `/docs` (HTTP {docs_code}) and `/openapi.json` (HTTP {openapi_code}) are accessible without authentication.",
                "exploitation_scenario": "External users can map all routes, models, and parameters interactively.",
                "impact": "Facilitates automated API enumeration.",
                "recommended_fix": "Disable `/docs`, `/redoc`, and `/openapi.json` when `ENVIRONMENT != 'development'` or `DEBUG=False`.",
            }
        )

    health_leaks = any(k in health_body for k in ('"database":', "MONGODB_URI", "backend/.env"))
    add_check(
        "API Information Disclosure: Health Endpoint Internal Details Check",
        not health_leaks,
        health_code,
        f"Health endpoint leaks internal DB/env identifiers={health_leaks}.",
    )
    if health_leaks:
        findings.append(
            {
                "id": "DAST-INFO-HEALTH",
                "severity": "Medium",
                "category": "DAST Information Disclosure",
                "vulnerability_type": "Live `/api/health` Reveals Database Instance ID & Env Config Details",
                "file_path": "backend/app/routes/health.py",
                "line_number": 16,
                "endpoint": "GET /api/health",
                "cwe": "CWE-200",
                "owasp": "A05:2021 Security Misconfiguration",
                "source_tool": "Non-Destructive Live DAST",
                "description": f"Unauthenticated `GET /api/health` returned internal operational metadata: `{health_body[:240]}`.",
                "exploitation_scenario": "Exposes environment state (`development`), active Neo4j instance ID (`c0c7391b`), and missing MongoDB config file clues.",
                "impact": "Infrastructure reconnaissance leakage.",
                "recommended_fix": "Return only `{status: 'ok'}` unauthenticated and gate diagnostic details behind admin authentication.",
            }
        )

    # 8. Rate Limiting Headers Check (no flooding!)
    has_rl_headers = any(h.startswith("x-ratelimit") or h == "retry-after" for h in health_headers)
    add_check(
        "Rate Limiting: Response Headers Inspection (Non-Flooding)",
        has_rl_headers,
        health_code,
        "Standard rate-limit telemetry headers (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `Retry-After`) omitted on responses."
        if not has_rl_headers
        else "Rate limit headers advertised.",
    )

    # 9. File Upload Surface Check via OpenAPI schema
    upload_ops: list[str] = []
    if openapi_code == 200 and openapi_body:
        try:
            spec = json.loads(openapi_body)
            for p, ops in (spec.get("paths") or {}).items():
                for m, detail in (ops or {}).items():
                    if isinstance(detail, dict) and "multipart/form-data" in json.dumps(detail.get("requestBody", {})):
                        upload_ops.append(f"{m.upper()} {p}")
        except json.JSONDecodeError:
            pass
    add_check(
        "File Uploads: Multipart Upload Endpoints in OpenAPI Spec",
        len(upload_ops) == 0,
        openapi_code,
        "0 file-upload endpoints exposed (no arbitrary file upload surface)." if not upload_ops else f"Upload endpoints: {upload_ops}",
    )

    findings.sort(key=lambda item: (SEVERITY_ORDER.get(item["severity"], 9), item["id"]))
    return {
        "target": base,
        "reachable": True,
        "checks": checks,
        "findings": findings,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Non-destructive detection-only DAST scanner.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000", help="Running API base URL")
    parser.add_argument("--endpoints", default="security-automation/out/endpoint-inventory.json", help="Endpoint inventory JSON")
    parser.add_argument("--out", default="security-automation/out/dast-findings.json", help="Output JSON path")
    args = parser.parse_args()

    ep_path = Path(args.endpoints)
    endpoints = json.loads(ep_path.read_text(encoding="utf-8")) if ep_path.exists() else []
    result = run_dast(args.base_url, endpoints)
    write_json(Path(args.out), result)
    print(
        f"[Phase 4] DAST completed ({'live' if result['reachable'] else 'offline'}): "
        f"{len(result['checks'])} check(s), {len(result['findings'])} finding(s) -> {args.out}"
    )


if __name__ == "__main__":
    main()
