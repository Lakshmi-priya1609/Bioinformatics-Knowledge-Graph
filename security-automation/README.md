# Automated Backend Security Assessment Toolkit

Framework-agnostic DevSecOps security assessment suite supporting **FastAPI, Django, Flask, Express.js, NestJS, Java Spring Boot, Go (Gin/Echo/Fiber), Laravel, Ruby on Rails, and ASP.NET Core**.

## Deliverables Included

- `framework_detector.py` — Phase 1 & 2 backend stack discovery and AST/route/OpenAPI endpoint inventory extractor.
- `sast_scanner.py` — Phase 3 multi-language static application security & secret scanner (integrates automatically with `semgrep`, `bandit`, and `gitleaks` when installed).
- `dependency_scanner.py` — Phase 5 dependency, lockfile, outdated & CVE scanner using the live OSV vulnerability API (and `trivy` / `pip-audit` when installed).
- `dast_scanner.py` — Phase 4 detection-only, non-destructive live API verifier (JWT `alg=none`/signature/expiry checks, missing auth, read-only injection checks, CORS, and HTTP security header audit).
- `generate_reports.py` & `xlsx_writer.py` — Phase 6–8 Markdown and multi-sheet `.xlsx` report generators with zero external dependencies.
- `run_security_assessment.py` — Master CLI orchestrator with `--fail-on-critical` CI gate support.

## Quick Local Usage

Run from `security-automation/` (using standard Python 3.10+):

```powershell
# Static discovery + SAST + OSV Dependency scan (without live server):
python run_security_assessment.py --target .. --out "../Vulnerability Test Results"

# Full assessment including live non-destructive DAST against running backend:
python run_security_assessment.py --target .. --api-url http://127.0.0.1:8000 --out "../Vulnerability Test Results"

# CI mode: fail ONLY if Critical findings > 0:
python run_security_assessment.py --target .. --api-url http://127.0.0.1:8000 --out "../Vulnerability Test Results" --fail-on-critical
```

## Outputs (`Vulnerability Test Results/`)

1. `security-review.md` — Complete Phases 1–7 engineering assessment report.
2. `executive-summary.md` — Executive summary, top 3 critical risks, and score `/100`.
3. `dependency-report.md` — Detailed CVE & supply-chain dependency review.
4. `endpoint-inventory.xlsx` — Styled 4-sheet Excel workbook (`Security Findings`, `Endpoint Inventory`, `Dependency Vulnerabilities`, `Risk Summary`).
5. `findings.xlsx` — Styled 4-sheet Excel workbook (`Security Findings`, `Endpoint Inventory`, `Dependency Vulnerabilities`, `Risk Summary`).
