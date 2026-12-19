# Baseline / Load Testing (`load-tests/`)

Simulates **100 concurrent virtual users (VUs)** running continuously for **60 seconds (1 minute)** against the live BioGraph AI stack (`http://127.0.0.1:8000` FastAPI backend + `http://127.0.0.1:5173` frontend SPA).

## Usage

```powershell
# Run full 100-VU 60-second baseline load test and generate Excel + Markdown reports
..\backend\.venv\Scripts\python.exe baseline_load_test.py --vus 100 --duration 60

# Run unit tests for SLA gates & Excel report builder
..\backend\.venv\Scripts\python.exe -m pytest tests\test_load_suite.py -v
```

## Generated Reports
- `baseline-load-test-report.xlsx` (4 sheets: `Load Test Summary`, `Endpoint Metrics`, `Per-Second Telemetry`, `SLA Assertions`)
- `baseline-load-report.md`
- `load-results.json`
