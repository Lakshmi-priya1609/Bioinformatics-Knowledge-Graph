"""Single-command orchestrator for Phases 1-8 of the framework-agnostic DevSecOps pipeline."""

from __future__ import annotations

import argparse
from pathlib import Path

from common import write_json
from detect_stack import discover_backend_stack
from discover_apis import discover_apis
from generate_reports import generate_all_reports
from run_dast_checks import run_dast
from run_dependency_scan import run_dependency_scan
from run_sast_checks import run_sast


def main() -> None:
    parser = argparse.ArgumentParser(description="Run full Phases 1-8 security review & generate reports.")
    parser.add_argument("--repo", default=".", help="Path to target repository root")
    parser.add_argument("--base-url", default="", help="Optional running API URL for non-destructive DAST")
    parser.add_argument("--data-dir", default="security-automation/out", help="Intermediate JSON output folder")
    parser.add_argument("--out-dir", default="Vulnerability Test Results", help="Report output directory")
    parser.add_argument("--fail-on-critical", action="store_true", help="Exit non-zero only if Critical findings > 0")
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    data_dir = Path(args.data_dir) if Path(args.data_dir).is_absolute() else repo / args.data_dir
    out_dir = Path(args.out_dir) if Path(args.out_dir).is_absolute() else repo / args.out_dir
    data_dir.mkdir(parents=True, exist_ok=True)

    inventory = discover_backend_stack(repo)
    write_json(data_dir / "backend-inventory.json", inventory)

    endpoints = discover_apis(repo, base_api_url=args.base_url)
    write_json(data_dir / "endpoint-inventory.json", endpoints)

    sast = run_sast(repo, data_dir / "endpoint-inventory.json")
    write_json(data_dir / "sast-findings.json", sast)

    if args.base_url:
        dast = run_dast(args.base_url, endpoints)
    else:
        dast = {
            "target": "None provided",
            "reachable": False,
            "checks": [
                {
                    "check": "DAST Target Check",
                    "control_enforced": True,
                    "http_status": 0,
                    "detail": "Skipped live DAST because --base-url was not supplied.",
                }
            ],
            "findings": [],
        }
    write_json(data_dir / "dast-findings.json", dast)

    deps = run_dependency_scan(repo)
    write_json(data_dir / "dependency-findings.json", deps)

    summary = generate_all_reports(repo, out_dir, data_dir, fail_on_critical=args.fail_on_critical)
    print(
        f"[DONE] Security assessment complete. Score={summary['score']}/100 | "
        f"Total={summary['total']} | Counts={summary['counts']}"
    )


if __name__ == "__main__":
    main()
