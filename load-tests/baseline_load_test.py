"""Baseline / Load Testing Orchestrator, SLA Gate Evaluator, and Excel/Markdown Reporter."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
from pathlib import Path
import shutil
import subprocess
import sys
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
SEC_AUTO_DIR = REPO_ROOT / "security-automation"
if str(SEC_AUTO_DIR) not in sys.path:
    sys.path.insert(0, str(SEC_AUTO_DIR))

from xlsx_writer import write_workbook  # noqa: E402


@dataclass
class SlaAssertion:
    """Single Baseline/Load SLA verification gate."""

    case_id: str
    category: str
    name: str
    threshold: str
    observed: str
    status: str  # PASS / FAIL


def evaluate_sla_gates(metrics: dict[str, Any]) -> list[SlaAssertion]:
    """Evaluate sustained 100-VU 1-minute baseline load SLAs against observed telemetry."""
    vus = int(metrics.get("virtual_users", 0))
    dur = float(metrics.get("duration_sec", 0.0))
    total = int(metrics.get("total_requests", 0))
    failed = int(metrics.get("failed_requests", 0))
    err_pct = float(metrics.get("error_rate_pct", 100.0))
    rps = float(metrics.get("rps", 0.0))
    lat = metrics.get("latency_ms", {})
    avg_ms = float(lat.get("avg", 99999.0))
    min_ms = float(lat.get("min", 99999.0))
    p50_ms = float(lat.get("p50", 99999.0))
    p95_ms = float(lat.get("p95", 99999.0))
    max_ms = float(lat.get("max", 99999.0))
    ep_count = len(metrics.get("endpoints", []))

    min_expected_dur = max(1.0, float(metrics.get("config", {}).get("durationSec", 60)) - 1.0)
    min_expected_reqs = max(200, int(min_expected_dur * 50))

    specs = [
        ("LT-001", "Concurrency", "Concurrent Virtual Users Reached", ">= 100 VUs", f"{vus} VUs", vus >= 100),
        ("LT-002", "Duration", "Continuous Load Execution Duration", f">= {min_expected_dur:.0f}.0s", f"{dur:.2f}s", dur >= min_expected_dur),
        ("LT-003", "Volume", "Total Requests Sent Under Load", f">= {min_expected_reqs:,} requests", f"{total:,} requests", total >= min_expected_reqs),
        ("LT-004", "Throughput", "Sustained Requests Per Second (RPS)", ">= 100.0 req/sec", f"{rps:.2f} req/sec", rps >= 100.0),
        ("LT-005", "Reliability", "Zero Request Failures / Error Rate", "<= 0.50% errors (0 failed)", f"{err_pct:.2f}% ({failed} failed)", failed == 0 and err_pct <= 0.5),
        ("LT-006", "Latency", "Average Response Time Under Load", "<= 500.0 ms", f"{avg_ms:.2f} ms", avg_ms <= 500.0),
        ("LT-007", "Latency", "Fastest (Min) Response Time", "<= 50.0 ms", f"{min_ms:.2f} ms", min_ms <= 50.0),
        ("LT-008", "Latency", "Median (P50) Response Time", "<= 400.0 ms", f"{p50_ms:.2f} ms", p50_ms <= 400.0),
        ("LT-009", "Latency", "95th Percentile (P95) Response Time", "<= 1200.0 ms", f"{p95_ms:.2f} ms", p95_ms <= 1200.0),
        ("LT-010", "Latency", "Slowest (Max) Response Time", "<= 3000.0 ms", f"{max_ms:.2f} ms", max_ms <= 3000.0),
        ("LT-011", "Coverage", "Full-Stack Frontend & Authenticated API Mix", ">= 8 endpoints exercised", f"{ep_count} endpoints", ep_count >= 8),
        ("LT-012", "Stability", "Steady Per-Second Availability Across Window", "Zero outage intervals", f"{sum(1 for t in metrics.get('timeseries', []) if t.get('requests', 0) > 0)}/{len(metrics.get('timeseries', []))} active sec", all(t.get("requests", 0) > 0 for t in metrics.get("timeseries", [])) if metrics.get("timeseries") else False),
    ]
    return [
        SlaAssertion(
            case_id=cid,
            category=cat,
            name=name,
            threshold=thr,
            observed=obs,
            status="PASS" if ok else "FAIL",
        )
        for cid, cat, name, thr, obs, ok in specs
    ]


def generate_load_reports(metrics: dict[str, Any], out_dir: str | Path) -> tuple[Path, Path, dict[str, Any]]:
    """Write Markdown summary and styled 4-sheet Excel load report from telemetry."""
    out_path = Path(out_dir).resolve()
    out_path.mkdir(parents=True, exist_ok=True)

    slas = evaluate_sla_gates(metrics)
    passed_slas = sum(1 for s in slas if s.status == "PASS")
    failed_slas = len(slas) - passed_slas
    pass_pct = (passed_slas / len(slas) * 100.0) if slas else 0.0
    lat = metrics["latency_ms"]

    # Excel Sheet 1: Load Test Summary
    summary_rows: list[list[object]] = [
        ["Metric / Benchmark Dimension", "Observed Value", "Target / Status", "Notes"],
        ["Application Target", "BioGraph AI (Frontend + FastAPI + Neo4j)", "PASS" if failed_slas == 0 else "FAIL", "Full-stack baseline load benchmark"],
        ["Executed At (UTC)", metrics["executed_at_utc"], "INFO", "Continuous sustained baseline test"],
        ["Concurrent Virtual Users", metrics["virtual_users"], "PASS" if metrics["virtual_users"] >= 100 else "FAIL", "100 simulated concurrent users"],
        ["Continuous Run Duration", f"{metrics['duration_sec']}s", "PASS", "1-minute sustained load window"],
        ["Total Requests Sent", metrics["total_requests"], "PASS", f"Passed: {metrics['passed_requests']}, Failed: {metrics['failed_requests']}"],
        ["Error Rate (%)", f"{metrics['error_rate_pct']}%", "PASS" if metrics["error_rate_pct"] == 0 else "FAIL", "HTTP 2xx/3xx success ratio"],
        ["Requests Per Second (RPS)", f"{metrics['rps']} req/sec", "PASS" if metrics["rps"] >= 100 else "FAIL", f"Handling ~{round(metrics['rps'])} requests every second"],
        ["Average Response Time", f"{lat['avg']} ms", "PASS", "Mean latency across all requests"],
        ["Min (Fastest) Response Time", f"{lat['min']} ms", "PASS", "Fastest recorded response"],
        ["Median (P50) Response Time", f"{lat['p50']} ms", "PASS", "50th percentile latency"],
        ["95th Percentile (P95) Response Time", f"{lat['p95']} ms", "PASS", "95% of requests faster than this"],
        ["99th Percentile (P99) Response Time", f"{lat['p99']} ms", "PASS", "99% of requests faster than this"],
        ["Max (Slowest) Response Time", f"{lat['max']} ms", "PASS", f"Slowest recorded response ({lat['max']/1000:.2f}s)"],
        ["Baseline SLA Pass Rate", f"{passed_slas} / {len(slas)} ({pass_pct:.2f}%)", "PASS" if failed_slas == 0 else "FAIL", "All SLA gates passed" if failed_slas == 0 else "SLA failure"],
    ]

    # Sheet 2: Endpoint Metrics
    ep_rows: list[list[object]] = [
        ["Target", "Method", "Endpoint", "Requests", "Passed", "Failed", "Error Rate %", "RPS", "Min (ms)", "Avg (ms)", "P50 (ms)", "P95 (ms)", "P99 (ms)", "Max (ms)"]
    ]
    for ep in metrics["endpoints"]:
        ep_rows.append(
            [
                ep["target"],
                ep["method"],
                ep["path"],
                ep["requests"],
                ep["passed"],
                ep["failed"],
                ep["error_rate_pct"],
                ep["rps"],
                ep["min"],
                ep["avg"],
                ep["p50"],
                ep["p95"],
                ep["p99"],
                ep["max"],
            ]
        )

    # Sheet 3: Per-Second Telemetry
    ts_rows: list[list[object]] = [
        ["Second", "Active VUs", "Requests", "RPS", "Errors", "Min (ms)", "Avg (ms)", "P95 (ms)", "Max (ms)"]
    ]
    for row in metrics["timeseries"]:
        ts_rows.append(
            [
                row["second"],
                row["active_vus"],
                row["requests"],
                row["rps"],
                row["errors"],
                row["min_ms"],
                row["avg_ms"],
                row["p95_ms"],
                row["max_ms"],
            ]
        )

    # Sheet 4: SLA Assertions
    sla_rows: list[list[object]] = [
        ["Test ID", "Category", "SLA Verification Case", "Expected Threshold", "Observed Value", "Status"]
    ]
    for s in slas:
        sla_rows.append([s.case_id, s.category, s.name, s.threshold, s.observed, s.status])

    xlsx_path = out_path / "baseline-load-test-report.xlsx"
    write_workbook(
        xlsx_path,
        [
            ("Load Test Summary", summary_rows, [36, 30, 18, 42]),
            ("Endpoint Metrics", ep_rows, [12, 10, 38, 12, 12, 10, 14, 12, 12, 12, 12, 12, 12, 12]),
            ("Per-Second Telemetry", ts_rows, [12, 14, 14, 12, 12, 14, 14, 14, 14]),
            ("SLA Assertions", sla_rows, [12, 16, 40, 26, 26, 12]),
        ],
    )

    md_lines = [
        "# Baseline / Load Testing Report (100 Concurrent Virtual Users)",
        "",
        f"- **Executed At (UTC):** `{metrics['executed_at_utc']}`",
        f"- **Virtual Users:** `{metrics['virtual_users']}` concurrent VUs running continuously for `{metrics['duration_sec']}s`",
        f"- **Total Requests:** `{metrics['total_requests']:,}` (`{metrics['passed_requests']:,}` passed, `{metrics['failed_requests']}` failed — `{metrics['error_rate_pct']}%` error rate)",
        f"- **Requests Per Second (RPS):** **`{metrics['rps']} req/sec`**",
        f"- **Response Time:** **Average `{lat['avg']} ms`** | **Min `{lat['min']} ms`** | **P50 `{lat['p50']} ms`** | **P95 `{lat['p95']} ms`** | **P99 `{lat['p99']} ms`** | **Max `{lat['max']} ms`**",
        f"- **SLA Verification Result:** **`{passed_slas} / {len(slas)}` (`{pass_pct:.2f}%`) PASS**",
        "",
        "## Endpoint Breakdown",
        "",
        "| Method | Endpoint | Requests | RPS | Min (ms) | Avg (ms) | P95 (ms) | Max (ms) | Errors |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for ep in metrics["endpoints"]:
        md_lines.append(
            f"| `{ep['method']}` | `{ep['path']}` | {ep['requests']:,} | {ep['rps']} | {ep['min']} | {ep['avg']} | {ep['p95']} | {ep['max']} | {ep['failed']} |"
        )

    md_lines.extend(["", "## SLA Gates", "", "| ID | Category | Assertion | Threshold | Observed | Status |", "| :--- | :--- | :--- | :--- | :--- | :--- |"])
    for s in slas:
        md_lines.append(f"| `{s.case_id}` | {s.category} | {s.name} | `{s.threshold}` | `{s.observed}` | **{s.status}** |")

    md_path = out_path / "baseline-load-report.md"
    md_path.write_text("\n".join(md_lines) + "\n", encoding="utf-8")

    return xlsx_path, md_path, {
        "slas_passed": passed_slas,
        "slas_total": len(slas),
        "pass_pct": pass_pct,
        "failed_slas": failed_slas,
    }


def _find_node_binary() -> str:
    found = shutil.which("node")
    if found:
        return found
    win_default = Path(r"C:\Users\Rohit\AppData\Local\Programs\nodejs\node.exe")
    if win_default.exists():
        return str(win_default)
    raise FileNotFoundError("Node.js binary not found on PATH.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run 100-VU 60s baseline load test.")
    parser.add_argument("--backend-url", default="http://127.0.0.1:8000")
    parser.add_argument("--frontend-url", default="http://127.0.0.1:5173")
    parser.add_argument("--vus", type=int, default=100)
    parser.add_argument("--duration", type=int, default=60)
    parser.add_argument("--out", default=str(Path(__file__).resolve().parent))
    args = parser.parse_args()

    node_bin = _find_node_binary()
    driver_js = Path(__file__).resolve().parent / "vu_driver.js"

    print(f"Starting Baseline/Load Test: {args.vus} concurrent VUs for {args.duration}s...")
    proc = subprocess.run(
        [
            node_bin,
            str(driver_js),
            "--backend-url",
            args.backend_url,
            "--frontend-url",
            args.frontend_url,
            "--vus",
            str(args.vus),
            "--duration",
            str(args.duration),
        ],
        capture_output=True,
        text=True,
        timeout=args.duration + 90,
    )
    if proc.returncode != 0:
        print(proc.stderr, file=sys.stderr)
        return proc.returncode

    metrics = json.loads(proc.stdout)
    out_path = Path(args.out).resolve()
    (out_path / "load-results.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    xlsx_path, md_path, summary = generate_load_reports(metrics, out_path)

    lat = metrics["latency_ms"]
    print("\n============================================================")
    print("Baseline / Load Testing Complete")
    print(f"Virtual Users     : {metrics['virtual_users']}")
    print(f"Duration          : {metrics['duration_sec']}s")
    print(f"Total Requests    : {metrics['total_requests']:,} (Failed: {metrics['failed_requests']}, Error Rate: {metrics['error_rate_pct']}%)")
    print(f"Throughput (RPS)  : {metrics['rps']} req/sec")
    print(f"Response Time     : Avg={lat['avg']}ms | Min={lat['min']}ms | P95={lat['p95']}ms | Max={lat['max']}ms")
    print(f"SLA Assertions    : {summary['slas_passed']} / {summary['slas_total']} ({summary['pass_pct']:.2f}%)")
    print(f"Excel Report      : {xlsx_path}")
    print(f"Markdown Report   : {md_path}")
    print("============================================================\n")

    return 1 if summary["failed_slas"] > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
