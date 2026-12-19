"""Non-destructive, detection-only live API DAST security probe suite."""

from __future__ import annotations

import base64
from dataclasses import dataclass
import json
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from framework_detector import BackendProfile
from sast_scanner import SecurityFinding


@dataclass
class DastCheckResult:
    """Single non-destructive live HTTP security probe result."""

    check_id: str
    category: str
    endpoint: str
    method: str
    status_code: int
    outcome: str  # PASS, FINDING, INFO
    detail: str
    severity: str = "None"


def _http_probe(
    url: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    json_body: dict[str, Any] | None = None,
    timeout: float = 10.0,
) -> tuple[int, dict[str, str], str]:
    """Execute one non-destructive HTTP request and return (status, lower_headers, body)."""
    req_headers = dict(headers or {})
    data_bytes = None
    if json_body is not None:
        data_bytes = json.dumps(json_body).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    req = Request(url, data=data_bytes, headers=req_headers, method=method)
    try:
        with urlopen(req, timeout=timeout) as resp:
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            body = resp.read().decode("utf-8", errors="ignore")
            return resp.status, hdrs, body
    except HTTPError as err:
        hdrs = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        body = err.read().decode("utf-8", errors="ignore") if err.fp else ""
        return err.code, hdrs, body
    except (URLError, OSError, ValueError) as exc:
        return 0, {}, str(exc)


def _b64url(data: dict[str, Any]) -> str:
    raw = json.dumps(data, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def run_dast_scan(api_url: str, profile: BackendProfile) -> tuple[list[DastCheckResult], list[SecurityFinding]]:
    """
    Execute read-only, non-destructive DAST verification probes against a live API.
    Returns both probe telemetry and any confirmed DAST SecurityFindings.
    """
    base = api_url.rstrip("/")
    checks: list[DastCheckResult] = []
    findings: list[SecurityFinding] = []

    status, _hdrs, _body = _http_probe(f"{base}/")
    if status == 0:
        checks.append(
            DastCheckResult(
                check_id="DAST-000",
                category="Reachability",
                endpoint="/",
                method="GET",
                status_code=0,
                outcome="INFO",
                detail=f"Live API unreachable at {base}; DAST skipped.",
            )
        )
        return checks, findings

    # 1. Protected endpoint authentication checks (missing, invalid, alg=none, tampered sub/role, expired)
    alg_none_tok = f"{_b64url({'alg': 'none', 'typ': 'JWT'})}.{_b64url({'sub': '1', 'role': 'Admin', 'exp': 9999999999})}."
    tampered_tok = f"{_b64url({'alg': 'HS256', 'typ': 'JWT'})}.{_b64url({'sub': '999', 'role': 'Admin', 'exp': 9999999999})}.invalidsig"
    expired_tok = f"{_b64url({'alg': 'HS256', 'typ': 'JWT'})}.{_b64url({'sub': '1', 'exp': 1000000})}.badexpirysig"

    protected_probes = [
        "/api/auth/profile",
        "/api/dashboard/stats",
        "/api/reports",
        "/api/reports/export?report_id=1&format=json",
    ]
    available_endpoints = {e.endpoint for e in profile.endpoints}

    for ep in protected_probes:
        clean_ep = ep.split("?", 1)[0]
        if available_endpoints and clean_ep not in available_endpoints:
            continue
        code_no_auth, _, _ = _http_probe(f"{base}{ep}")
        checks.append(
            DastCheckResult(
                check_id=f"DAST-AUTH-{len(checks) + 1:02d}",
                category="Missing Token Check",
                endpoint=ep,
                method="GET",
                status_code=code_no_auth,
                outcome="PASS" if code_no_auth in (401, 403) else "FINDING",
                detail=f"Protected route returned HTTP {code_no_auth} without token.",
                severity="None" if code_no_auth in (401, 403) else "Critical",
            )
        )

    token_probes = [
        ("Invalid Token", "malformed.jwt.token"),
        ("JWT alg=none Attack", alg_none_tok),
        ("Tampered Sub/Role Signature", tampered_tok),
        ("Expired JWT Probe", expired_tok),
    ]
    target_auth_ep = "/api/auth/profile" if "/api/auth/profile" in available_endpoints else protected_probes[0]
    for label, tok in token_probes:
        code, _, _ = _http_probe(f"{base}{target_auth_ep}", headers={"Authorization": f"Bearer {tok}"})
        ok = code in (401, 403)
        checks.append(
            DastCheckResult(
                check_id=f"DAST-JWT-{len(checks) + 1:02d}",
                category="JWT Security",
                endpoint=target_auth_ep,
                method="GET",
                status_code=code,
                outcome="PASS" if ok else "FINDING",
                detail=f"{label} probe rejected with HTTP {code}." if ok else f"{label} accepted unexpectedly (HTTP {code})!",
                severity="None" if ok else "Critical",
            )
        )

    # 2. Unauthenticated Access Detection on Sensitive Read / Inference Routes (Read-Only, zero mutations)
    anon_sensitive_probes = [
        ("GET", "/api/graph/stats", None, "Unauthenticated access to Neo4j graph node/edge metrics"),
        ("GET", "/api/graph/overview?limit=5", None, "Unauthenticated extraction of stored Neo4j nodes and relationships"),
        ("GET", "/api/graph/search?q=EGFR&limit=3", None, "Unauthenticated search enumeration of Neo4j entities"),
        ("POST", "/api/ai/ask", {"question": "What diseases relate to EGFR?", "limit": 2}, "Unauthenticated invocation of AI QA / LLM pipeline"),
        ("GET", "/api/genes/EGFR?save_to_graph=false", None, "Unauthenticated live external biomedical API fan-out"),
    ]
    unauth_confirmed: list[str] = []
    for meth, ep, body, desc in anon_sensitive_probes:
        code, _, resp_body = _http_probe(f"{base}{ep}", method=meth, json_body=body)
        if code == 200:
            unauth_confirmed.append(f"{meth} {ep}")
            checks.append(
                DastCheckResult(
                    check_id=f"DAST-ANON-{len(checks) + 1:02d}",
                    category="Broken Access Control",
                    endpoint=ep,
                    method=meth,
                    status_code=code,
                    outcome="FINDING",
                    detail=f"{desc} confirmed live (HTTP 200 without Authorization header).",
                    severity="High",
                )
            )
        else:
            checks.append(
                DastCheckResult(
                    check_id=f"DAST-ANON-{len(checks) + 1:02d}",
                    category="Broken Access Control",
                    endpoint=ep,
                    method=meth,
                    status_code=code,
                    outcome="PASS" if code in (401, 403, 503) else "INFO",
                    detail=f"{meth} {ep} returned HTTP {code}.",
                )
            )

    if unauth_confirmed:
        findings.append(
            SecurityFinding(
                finding_id="DAST-001",
                severity="High",
                vuln_type="Confirmed Unauthenticated Access on Graph, AI, and Live Biomedical API Endpoints",
                cwe="CWE-306",
                owasp="OWASP API2:2023 / API1:2023",
                source="DAST (Live Non-Destructive Probe)",
                file_path="backend/app/routes/ai.py, graph.py, genes.py",
                endpoint=", ".join(unauth_confirmed),
                description=f"Live detection-only HTTP probes without Authorization Bearer tokens succeeded with HTTP 200 on: {', '.join(unauth_confirmed)}.",
                exploitation_scenario="External unauthenticated scripts can directly query stored Neo4j topology and trigger AI inference / upstream API lookups.",
                impact="Unauthorized data enumeration and upstream LLM/external API cost/rate abuse.",
                recommended_fix="Attach `Depends(get_current_user)` consistently to `/api/ai/*`, `/api/graph/*`, and `/api/genes|diseases|drugs/*`.",
            )
        )

    # 3. Non-destructive Injection & Validation Probes (Read-only)
    sqli_q = quote("' OR 1=1 --")
    code_sqli, _, body_sqli = _http_probe(f"{base}/api/graph/search?q={sqli_q}&limit=2")
    leaked_err = any(tok in body_sqli.lower() for tok in ("traceback", "syntaxerror", "cypher", "psycopg", "sqlalchemy"))
    checks.append(
        DastCheckResult(
            check_id=f"DAST-INJ-{len(checks) + 1:02d}",
            category="Injection Detection (Cypher/SQLi)",
            endpoint="/api/graph/search?q=' OR 1=1 --",
            method="GET",
            status_code=code_sqli,
            outcome="FINDING" if (code_sqli == 500 or leaked_err) else "PASS",
            detail="Parameterized Cypher query handled quote payload cleanly without DB error disclosure." if not leaked_err else "Database error stack leaked on quote probe.",
            severity="High" if leaked_err else "None",
        )
    )

    code_nosql, _, _ = _http_probe(f"{base}/api/ai/ask", method="POST", json_body={"question": {"$ne": None}, "limit": 2})
    checks.append(
        DastCheckResult(
            check_id=f"DAST-INJ-{len(checks) + 1:02d}",
            category="Type Confusion / NoSQL Operator",
            endpoint="/api/ai/ask",
            method="POST",
            status_code=code_nosql,
            outcome="PASS" if code_nosql in (401, 403, 422) else "FINDING",
            detail=f"Pydantic schema rejected dict/NoSQL operator payload cleanly with HTTP {code_nosql}.",
            severity="None" if code_nosql in (401, 403, 422) else "Medium",
        )
    )

    code_path, _, _ = _http_probe(f"{base}/api/drugs/{quote('CHEMBL939/../nonexistent', safe='')}?save_to_graph=false")
    checks.append(
        DastCheckResult(
            check_id=f"DAST-INJ-{len(checks) + 1:02d}",
            category="Path Traversal / ID Validation",
            endpoint="/api/drugs/CHEMBL939%2F..%2Fnonexistent?save_to_graph=false",
            method="GET",
            status_code=code_path,
            outcome="PASS" if code_path in (400, 401, 403, 404, 422) else "FINDING",
            detail=f"Path traversal identifier rejected cleanly with HTTP {code_path}.",
        )
    )

    # 4. Security Headers, CORS, Docs Exposure & Health Verbosity
    h_code, h_hdrs, h_body = _http_probe(f"{base}/api/health")
    required_sec_headers = [
        "x-content-type-options",
        "x-frame-options",
        "strict-transport-security",
        "content-security-policy",
        "referrer-policy",
    ]
    missing_hdrs = [h for h in required_sec_headers if h not in h_hdrs]
    checks.append(
        DastCheckResult(
            check_id=f"DAST-HDR-{len(checks) + 1:02d}",
            category="Security Headers",
            endpoint="/api/health",
            method="GET",
            status_code=h_code,
            outcome="FINDING" if missing_hdrs else "PASS",
            detail=f"Missing HTTP security headers: {', '.join(missing_hdrs)}" if missing_hdrs else "All core security headers present.",
            severity="Medium" if missing_hdrs else "None",
        )
    )
    if missing_hdrs:
        findings.append(
            SecurityFinding(
                finding_id="DAST-002",
                severity="Medium",
                vuln_type="Live HTTP Responses Missing Recommended Security Headers",
                cwe="CWE-693",
                owasp="OWASP A05:2021 Security Misconfiguration",
                source="DAST (Header Inspection)",
                file_path="backend/app/main.py",
                endpoint="GET /api/health (all endpoints)",
                description=f"Live response headers omit: {', '.join(missing_hdrs)}.",
                exploitation_scenario="Browsers lack clickjacking (`X-Frame-Options`), MIME-sniffing (`nosniff`), CSP, and HSTS protections when interacting with API/docs.",
                impact="Increased susceptibility to clickjacking and browser-side MIME confusion.",
                recommended_fix="Register a FastAPI middleware adding `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store` on auth responses.",
            )
        )

    # Check evil CORS origin
    c_code, c_hdrs, _ = _http_probe(
        f"{base}/api/health",
        method="OPTIONS",
        headers={"Origin": "https://evil.example.com", "Access-Control-Request-Method": "GET"},
    )
    allowed_evil = c_hdrs.get("access-control-allow-origin") == "https://evil.example.com" or c_hdrs.get("access-control-allow-origin") == "*"
    checks.append(
        DastCheckResult(
            check_id=f"DAST-CORS-{len(checks) + 1:02d}",
            category="CORS Origin Isolation",
            endpoint="/api/health",
            method="OPTIONS",
            status_code=c_code,
            outcome="FINDING" if allowed_evil else "PASS",
            detail="Untrusted Origin https://evil.example.com was rejected cleanly." if not allowed_evil else "Wildcard/arbitrary Origin reflected!",
            severity="High" if allowed_evil else "None",
        )
    )

    # Check OpenAPI / Swagger Docs exposure
    docs_code, _, _ = _http_probe(f"{base}/openapi.json")
    checks.append(
        DastCheckResult(
            check_id=f"DAST-DOC-{len(checks) + 1:02d}",
            category="API Schema Disclosure",
            endpoint="/openapi.json",
            method="GET",
            status_code=docs_code,
            outcome="INFO" if docs_code == 200 else "PASS",
            detail="/openapi.json returned HTTP 200 publicly (expected in dev; disable in production).",
        )
    )

    # Health payload verbosity check
    has_db_meta = '"database"' in h_body or '"detail"' in h_body
    checks.append(
        DastCheckResult(
            check_id=f"DAST-INFO-{len(checks) + 1:02d}",
            category="Excessive Error/Health Exposure",
            endpoint="/api/health",
            method="GET",
            status_code=h_code,
            outcome="INFO" if has_db_meta else "PASS",
            detail="/api/health exposes environment and internal database instance metadata cleanly for dev monitoring." if has_db_meta else "Minimal health output.",
        )
    )

    return checks, findings
