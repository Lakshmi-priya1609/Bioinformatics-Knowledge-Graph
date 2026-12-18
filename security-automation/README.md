# Framework-Agnostic DevSecOps Security Assessment Suite

Automated, detection-only DevSecOps security pipeline covering **Phases 1–8**:

1. **Phase 1 — Backend Discovery (`detect_stack.py`)**: Auto-detects language, framework (FastAPI, Django, Flask, Express, NestJS, Spring Boot, Laravel, ASP.NET Core, Go, Ruby on Rails), auth mechanisms, databases, ORMs, middleware, file uploads, sessions, and third-party APIs.
2. **Phase 2 — API Discovery (`discover_apis.py`)**: Extracts REST and GraphQL routes statically from source code (`APIRouter`/`include_router`, Express/NestJS, Spring MVC, Django, Laravel, ASP.NET, Go, Rails, `.graphql`) and enriches from OpenAPI/Swagger specs.
3. **Phase 3 — SAST (`run_sast_checks.py`)**: Combines Bandit, Semgrep, and Gitleaks (when installed) with built-in multi-framework security rules covering authentication, RBAC/mass assignment, IDOR/cross-user queries, PDF/CSV injection, secrets tiering, CORS, security headers, rate limiting, and container hygiene.
4. **Phase 4 — Non-Destructive DAST (`run_dast_checks.py`)**: Strictly read-only, non-destructive runtime probes checking missing/malformed/expired/`alg=none`/tampered-signature JWT rejection, CORS preflight enforcement, HTTP security headers, error reflection under benign metacharacters, Swagger exposure, health telemetry exposure, and file-upload surface.
5. **Phase 5 — Dependency & Supply-Chain Scanning (`run_dependency_scan.py`)**: Runs `pip-audit`, `npm audit`, and integrates Trivy / GitHub Dependency Review / OWASP Dependency-Check while checking manifest pinning (`>=` vs lockfile) and Docker image digest pinning.
6. **Phases 6–8 — Report Generators (`generate_reports.py`)**: Generates Markdown & styled 4-sheet Excel workbooks inside `Vulnerability Test Results/`:
   - `security-review.md`
   - `executive-summary.md`
   - `dependency-report.md`
   - `endpoint-inventory.xlsx`
   - `findings.xlsx`

Both Excel files include all 4 standardized sheets:
`Security Findings` | `Endpoint Inventory` | `Dependency Vulnerabilities` | `Risk Summary`

---

## Quick Start (Local Setup)

### 1. Install Security Scanner Dependencies

```powershell
python -m venv security-automation\.venv-sec
.\security-automation\.venv-sec\Scripts\python.exe -m pip install -r security-automation\requirements-security.txt
```

Optional CLIs supported automatically when installed (and enabled by default in GitHub Actions):
- `semgrep` (`pip install semgrep` on Linux/macOS/WSL)
- `trivy` (`brew install trivy` / Aqua Security installer)
- `gitleaks` (`brew install gitleaks` / binary release)

### 2. Run Full Security Review & Generate Reports

**Offline (Static + Dependency Analysis):**

```powershell
.\security-automation\.venv-sec\Scripts\python.exe security-automation\run_all.py --repo . --fail-on-critical
```

**With Running API Target (adds Phase 4 Non-Destructive Live DAST):**

```powershell
.\security-automation\.venv-sec\Scripts\python.exe security-automation\run_all.py --repo . --base-url http://127.0.0.1:8000 --fail-on-critical
```

### 3. Run All Verification & Security Tests

```powershell
# Run DevSecOps + Non-Destructive Security Verification Suite
.\backend\.venv\Scripts\python.exe -m pytest security-automation\tests\test_security_suite.py -v

# Run Backend Functional Unit Tests
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

*(Note: Ensure `openpyxl` and `pyyaml` are installed in the active pytest Python environment when running `test_security_suite.py`, or run `test_security_suite.py` via `.venv-sec`.)*

---

## GitHub Actions Setup (`.github/workflows/security-review.yml`)

- Runs automatically on **`push`**, **`pull_request`**, and **`workflow_dispatch`**.
- **Optional Live DAST Secret/Variable:** Set repository variable or secret `API_BASE_URL` (e.g. staging environment URL) or supply `api_base_url` manually via `workflow_dispatch`.
- Publishes Executive Summary directly to **`$GITHUB_STEP_SUMMARY`**.
- Uploads `Vulnerability Test Results/` and raw scan JSON outputs as downloadable artifacts (`vulnerability-test-results`).
- Fails the build **only** if **Critical** vulnerabilities (`> 0`) are detected (`--fail-on-critical`).

---

## Priority Remediation Roadmap for BioGraph AI

1. **Remove Backend Secrets from `frontend/.env` & Rotate Keys**: Keep `frontend/.env` strictly limited to `VITE_API_BASE_URL` and rotate exposed Neo4j, MongoDB, and `JWT_SECRET_KEY` credentials.
2. **Require Authentication on State-Mutating & AI Routes**: Add `Depends(get_current_user)` (and role checks where administrative) to `POST /api/graph/seed-sample`, `/api/ai/*`, and when `save_to_graph=True` on `/api/genes/*`, `/api/diseases/*`, and `/api/drugs/*`.
3. **Isolate Multi-User Search History on `/api/dashboard/stats`**: Filter `SearchHistory` queries (`get_recent_searches`, `get_recent_graphs`, `get_top_entities`) by `user_id == current_user.id`.
4. **Sanitize PDF (`Paragraph`) & CSV Exports**: Escape values with `xml.sax.saxutils.escape()` before ReportLab rendering and neutralize formula prefixes (`=`, `+`, `-`, `@`) in CSV exports.
5. **Enforce RBAC, Harden Sessions & HTTP Headers**: Remove client-supplied `role` on `/api/auth/register`, implement token `jti` revocation (`/api/auth/logout`), add HTTP security response headers, trust `X-Forwarded-For` from Nginx cleanly with auth rate-limiting, set `DEBUG=false` in production to gate `/docs` and `/api/health`, pin lockfile hashes, and run Docker containers as a non-root `USER`.
