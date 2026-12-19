# Baseline / Load Testing Report (100 Concurrent Virtual Users)

- **Executed At (UTC):** `2026-12-19T08:21:34.987Z`
- **Virtual Users:** `100` concurrent VUs running continuously for `60.72s`
- **Total Requests:** `11,885` (`11,885` passed, `0` failed — `0%` error rate)
- **Requests Per Second (RPS):** **`195.75 req/sec`**
- **Response Time:** **Average `126.86 ms`** | **Min `0.61 ms`** | **P50 `41.82 ms`** | **P95 `447.08 ms`** | **P99 `970.71 ms`** | **Max `2289.11 ms`**
- **SLA Verification Result:** **`12 / 12` (`100.00%`) PASS**

## Endpoint Breakdown

| Method | Endpoint | Requests | RPS | Min (ms) | Avg (ms) | P95 (ms) | Max (ms) | Errors |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `GET` | `/api/auth/profile` | 2,670 | 43.98 | 0.96 | 93.44 | 210.29 | 1894.31 | 0 |
| `GET` | `/api/info` | 2,167 | 35.69 | 0.61 | 58.65 | 134.96 | 1706.67 | 0 |
| `GET` | `/api/reports` | 2,141 | 35.26 | 2.41 | 248.05 | 533.43 | 2289.11 | 0 |
| `GET` | `/` | 1,439 | 23.7 | 1.8 | 7.96 | 12.56 | 289.94 | 0 |
| `GET` | `/api/graph/stats` | 1,219 | 20.08 | 1.33 | 156.85 | 361.17 | 1843.35 | 0 |
| `GET` | `/api/graph/search?q=EGFR&limit=10` | 890 | 14.66 | 1.52 | 161.87 | 384.71 | 1433.99 | 0 |
| `POST` | `/api/ai/ask` | 473 | 7.79 | 4.03 | 234.69 | 508.51 | 2166.31 | 0 |
| `GET` | `/api/graph/overview?limit=20` | 461 | 7.59 | 1.7 | 161.06 | 361.95 | 2042.66 | 0 |
| `GET` | `/api/dashboard/stats` | 425 | 7 | 4.84 | 160.28 | 368.09 | 1265.25 | 0 |

## SLA Gates

| ID | Category | Assertion | Threshold | Observed | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `LT-001` | Concurrency | Concurrent Virtual Users Reached | `>= 100 VUs` | `100 VUs` | **PASS** |
| `LT-002` | Duration | Continuous Load Execution Duration | `>= 59.0s` | `60.72s` | **PASS** |
| `LT-003` | Volume | Total Requests Sent Under Load | `>= 2,950 requests` | `11,885 requests` | **PASS** |
| `LT-004` | Throughput | Sustained Requests Per Second (RPS) | `>= 100.0 req/sec` | `195.75 req/sec` | **PASS** |
| `LT-005` | Reliability | Zero Request Failures / Error Rate | `<= 0.50% errors (0 failed)` | `0.00% (0 failed)` | **PASS** |
| `LT-006` | Latency | Average Response Time Under Load | `<= 500.0 ms` | `126.86 ms` | **PASS** |
| `LT-007` | Latency | Fastest (Min) Response Time | `<= 50.0 ms` | `0.61 ms` | **PASS** |
| `LT-008` | Latency | Median (P50) Response Time | `<= 400.0 ms` | `41.82 ms` | **PASS** |
| `LT-009` | Latency | 95th Percentile (P95) Response Time | `<= 1200.0 ms` | `447.08 ms` | **PASS** |
| `LT-010` | Latency | Slowest (Max) Response Time | `<= 3000.0 ms` | `2289.11 ms` | **PASS** |
| `LT-011` | Coverage | Full-Stack Frontend & Authenticated API Mix | `>= 8 endpoints exercised` | `9 endpoints` | **PASS** |
| `LT-012` | Stability | Steady Per-Second Availability Across Window | `Zero outage intervals` | `60/60 active sec` | **PASS** |
