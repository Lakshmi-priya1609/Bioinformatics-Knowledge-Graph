"""Shared utilities, constants, and models for the framework-agnostic DevSecOps scanner."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

SEVERITY_ORDER: dict[str, int] = {
    "Critical": 0,
    "High": 1,
    "Medium": 2,
    "Low": 3,
}

SEVERITY_WEIGHTS: dict[str, float] = {
    "Critical": 20.0,
    "High": 5.0,
    "Medium": 2.0,
    "Low": 0.5,
}

SKIP_DIR_NAMES: set[str] = {
    ".git",
    ".hg",
    ".svn",
    ".venv",
    "venv",
    ".sec_venv",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    "dist",
    "build",
    "target",
    ".next",
    "coverage",
    "Vulnerability Test Results",
    "security-automation",
    "selenium-tests",
    "appium-tests",
}


def iter_project_files(
    repo_root: Path,
    extensions: set[str] | None = None,
    include_security_automation: bool = False,
) -> list[Path]:
    """Walk repo_root while skipping build/vendor/virtualenv/report directories."""
    results: list[Path] = []
    skip_dirs = set(SKIP_DIR_NAMES)
    if include_security_automation:
        skip_dirs.discard("security-automation")

    for current_root, dirs, files in os.walk(repo_root):
        dirs[:] = sorted(d for d in dirs if d not in skip_dirs and not d.startswith(".venv"))
        for fname in sorted(files):
            fpath = Path(current_root) / fname
            if extensions is None or fpath.suffix.lower() in extensions:
                results.append(fpath)
    return results


def read_text_safe(path: Path) -> str:
    """Read UTF-8 text safely without crashing on binary or malformed encodings."""
    try:
        return path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return ""


def rel_path(path: Path, repo_root: Path) -> str:
    """Return a normalized POSIX-style relative path from repo_root."""
    try:
        return path.resolve().relative_to(repo_root.resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def write_json(path: Path, data: Any) -> None:
    """Write formatted JSON to path, creating parent directories as needed."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def read_json(path: Path, default: Any = None) -> Any:
    """Load JSON file if present, returning default otherwise."""
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def normalize_severity(value: str | None) -> str:
    """Normalize arbitrary scanner severity strings into Critical/High/Medium/Low."""
    if not value:
        return "Medium"
    norm = str(value).strip().upper()
    mapping = {
        "CRITICAL": "Critical",
        "ERROR": "High",
        "HIGH": "High",
        "MEDIUM": "Medium",
        "MODERATE": "Medium",
        "WARNING": "Medium",
        "LOW": "Low",
        "INFO": "Low",
        "INFORMATIONAL": "Low",
    }
    return mapping.get(norm, "Medium")


def http_request(
    url: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    json_body: Any = None,
    timeout: float = 10.0,
) -> tuple[int, dict[str, str], str]:
    """Perform a non-destructive HTTP request using stdlib urllib (never throws on 4xx/5xx)."""
    req_headers = {"User-Agent": "DevSecOps-Security-Scanner/1.0"}
    if headers:
        req_headers.update(headers)

    data_bytes: bytes | None = None
    if json_body is not None:
        data_bytes = json.dumps(json_body).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")

    req = urllib.request.Request(url, data=data_bytes, headers=req_headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            body = resp.read().decode("utf-8", errors="ignore")
            return resp.status, resp_headers, body
    except urllib.error.HTTPError as err:
        resp_headers = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        body = err.read().decode("utf-8", errors="ignore") if err.fp else ""
        return err.code, resp_headers, body
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        return 0, {}, str(err)


def calculate_security_score(findings: list[dict[str, Any]], dep_vulns: list[dict[str, Any]]) -> int:
    """Compute a calibrated 0-100 security posture score from deduplicated findings."""
    penalty = 0.0
    crit_count = 0
    for item in findings:
        sev = normalize_severity(item.get("severity"))
        if sev == "Critical":
            crit_count += 1
        penalty += SEVERITY_WEIGHTS.get(sev, 1.0)
    for dep in dep_vulns:
        status = str(dep.get("status", "")).upper()
        if status == "VULNERABLE":
            sev = normalize_severity(dep.get("severity"))
            if sev == "Critical":
                crit_count += 1
            penalty += SEVERITY_WEIGHTS.get(sev, 1.0)
    raw_score = max(0, min(100, round(100 - penalty)))
    return min(raw_score, 39) if crit_count > 0 else raw_score
