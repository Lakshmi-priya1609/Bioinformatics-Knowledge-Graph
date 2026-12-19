"""CLI entrypoint orchestrating Phases 1-8 across any backend technology stack."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

from dast_scanner import run_dast_scan
from dependency_scanner import scan_dependencies
from framework_detector import discover_backend
from generate_reports import write_all_reports
from sast_scanner import run_sast_scan


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Automated Backend Security Assessment (Discovery, API Inventory, SAST, SCA, DAST & Reports)"
    )
    parser.add_argument("--target", default="..", help="Repository root directory")
    parser.add_argument("--out", default="../Vulnerability Test Results", help="Output folder for deliverables")
    parser.add_argument("--api-url", default="", help="Optional running API base URL for non-destructive DAST (e.g. http://127.0.0.1:8000)")
    parser.add_argument("--github-summary", default="", help="Optional path to append GitHub Action step summary Markdown")
    parser.add_argument("--json-out", default="", help="Optional path to write machine-readable summary JSON")
    parser.add_argument(
        "--fail-on-critical",
        action="store_true",
        help="Exit non-zero ONLY when Critical severity vulnerabilities > 0",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    target_root = Path(args.target).resolve()
    api_url = args.api_url.strip() or None

    print(f"[Phase 1 & 2] Discovering backend technology & endpoints in: {target_root}")
    profile = discover_backend(target_root, api_url=api_url)
    print(f"  -> Detected: {profile.language} / {profile.framework} ({len(profile.endpoints)} endpoints)")

    print("[Phase 3] Running multi-layer SAST & secret analysis...")
    findings = run_sast_scan(target_root, profile)
    print(f"  -> SAST findings detected: {len(findings)}")

    print("[Phase 5] Running dependency & supply-chain CVE scan...")
    dep_vulns, dep_meta = scan_dependencies(target_root, profile)
    vuln_cves = sum(1 for d in dep_vulns if not d.cve_ids.startswith("None"))
    print(f"  -> Packages audited: {dep_meta.get('total_packages_scanned', 0)}, CVEs matched: {vuln_cves}")

    dast_checks = []
    if api_url:
        print(f"[Phase 4] Running non-destructive detection-only DAST probes against {api_url}...")
        dast_checks, dast_findings = run_dast_scan(api_url, profile)
        findings.extend(dast_findings)
        order = {"Critical": 0, "High": 1, "Medium": 2, "Low": 3}
        findings.sort(key=lambda f: (order.get(f.severity, 9), f.finding_id))
        print(f"  -> DAST checks executed: {len(dast_checks)}, DAST findings added: {len(dast_findings)}")
    else:
        print("[Phase 4] No --api-url provided; skipping live DAST probes cleanly.")

    print(f"[Phase 6-8] Generating Markdown & 4-sheet Excel reports in: {args.out}")
    summary = write_all_reports(
        out_dir=args.out,
        profile=profile,
        findings=findings,
        dep_vulns=dep_vulns,
        dep_meta=dep_meta,
        dast_checks=dast_checks,
    )

    if args.github_summary:
        summary_file = Path(args.github_summary)
        summary_file.parent.mkdir(parents=True, exist_ok=True)
        with summary_file.open("a", encoding="utf-8") as fh:
            fh.write(summary["executive_summary_md"])
            fh.write("\n")

    if args.json_out:
        Path(args.json_out).write_text(
            json.dumps({k: v for k, v in summary.items() if k != "executive_summary_md"}, indent=2),
            encoding="utf-8",
        )

    counts = summary["counts"]
    print("\n============================================================")
    print("Security Assessment Summary")
    print(f"Framework       : {profile.framework} ({profile.language})")
    print(f"Total Findings  : {summary['total_findings']} (Critical={counts['Critical']}, High={counts['High']}, Medium={counts['Medium']}, Low={counts['Low']})")
    print(f"Security Score  : {summary['security_score']}/100")
    print(f"Reports Folder  : {summary['out_dir']}")
    print("============================================================\n")

    if args.fail_on_critical and counts["Critical"] > 0:
        print(f"Failing gate as requested: {counts['Critical']} Critical vulnerability(ies) found.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
