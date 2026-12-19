"""Unit tests for the baseline/load test SLA evaluator and Excel report generator."""

from __future__ import annotations

from pathlib import Path
import sys
import zipfile

LOAD_DIR = Path(__file__).resolve().parent.parent
if str(LOAD_DIR) not in sys.path:
    sys.path.insert(0, str(LOAD_DIR))

from baseline_load_test import evaluate_sla_gates, generate_load_reports


def test_sla_gates_pass_on_healthy_100_vu_baseline() -> None:
    metrics = {
        "config": {"durationSec": 60},
        "executed_at_utc": "2026-12-19T08:00:00Z",
        "virtual_users": 100,
        "duration_sec": 60.15,
        "total_requests": 8400,
        "passed_requests": 8400,
        "failed_requests": 0,
        "error_rate_pct": 0.0,
        "rps": 139.65,
        "latency_ms": {"min": 14.2, "avg": 245.5, "p50": 195.0, "p95": 680.0, "p99": 980.0, "max": 1450.0},
        "endpoints": [{"target": "backend", "method": "GET", "path": f"/ep{i}", "requests": 1050, "passed": 1050, "failed": 0, "error_rate_pct": 0.0, "rps": 17.4, "min": 14.0, "avg": 200.0, "p50": 180.0, "p95": 600.0, "p99": 900.0, "max": 1200.0} for i in range(8)],
        "timeseries": [{"second": s + 1, "active_vus": 100, "requests": 140, "rps": 140, "errors": 0, "min_ms": 14.0, "avg_ms": 245.0, "p95_ms": 680.0, "max_ms": 1450.0} for s in range(60)],
    }
    slas = evaluate_sla_gates(metrics)
    assert len(slas) == 12
    assert all(s.status == "PASS" for s in slas)


def test_load_report_writes_4_sheet_excel_and_markdown(tmp_path: Path) -> None:
    metrics = {
        "config": {"durationSec": 60},
        "executed_at_utc": "2026-12-19T08:00:00Z",
        "virtual_users": 100,
        "duration_sec": 60.15,
        "total_requests": 8400,
        "passed_requests": 8400,
        "failed_requests": 0,
        "error_rate_pct": 0.0,
        "rps": 139.65,
        "latency_ms": {"min": 14.2, "avg": 245.5, "p50": 195.0, "p95": 680.0, "p99": 980.0, "max": 1450.0},
        "endpoints": [{"target": "backend", "method": "GET", "path": f"/ep{i}", "requests": 1050, "passed": 1050, "failed": 0, "error_rate_pct": 0.0, "rps": 17.4, "min": 14.0, "avg": 200.0, "p50": 180.0, "p95": 600.0, "p99": 900.0, "max": 1200.0} for i in range(8)],
        "timeseries": [{"second": s + 1, "active_vus": 100, "requests": 140, "rps": 140, "errors": 0, "min_ms": 14.0, "avg_ms": 245.0, "p95_ms": 680.0, "max_ms": 1450.0} for s in range(60)],
    }
    xlsx_path, md_path, summary = generate_load_reports(metrics, tmp_path)
    assert xlsx_path.exists()
    assert md_path.exists()
    assert summary["slas_passed"] == summary["slas_total"]
    with zipfile.ZipFile(xlsx_path, "r") as zf:
        wb_xml = zf.read("xl/workbook.xml").decode("utf-8")
        for sheet in ("Load Test Summary", "Endpoint Metrics", "Per-Second Telemetry", "SLA Assertions"):
            assert sheet in wb_xml
