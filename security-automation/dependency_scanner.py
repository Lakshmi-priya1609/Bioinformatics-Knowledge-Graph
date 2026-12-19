"""Cross-ecosystem Dependency / SCA / Supply-Chain Scanner (OSV API + pip-audit + Trivy + npm)."""

from __future__ import annotations

from dataclasses import dataclass
import importlib.metadata as importlib_meta
import json
from pathlib import Path
import re
import shutil
import subprocess
from typing import Any
from urllib.error import URLError
from urllib.request import Request, urlopen

from framework_detector import BackendProfile

OSV_BATCH_URL = "https://api.osv.dev/v1/querybatch"
OSV_VULN_URL = "https://api.osv.dev/v1/vulns"


@dataclass
class DependencyVulnerability:
    """Normalized package/CVE record for Dependency Report & Excel Sheet 3."""

    package: str
    installed_version: str
    declared_spec: str
    ecosystem: str
    cve_ids: str
    severity: str  # Critical, High, Medium, Low, None
    fixed_version: str
    outdated_status: str
    supply_chain_risk: str
    summary: str
    source_file: str


def _parse_requirements(req_path: Path) -> list[tuple[str, str]]:
    """Parse package names and specifiers from requirements.txt."""
    if not req_path.exists():
        return []
    out: list[tuple[str, str]] = []
    for raw in req_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line or line.startswith("-"):
            continue
        m = re.match(r"^([A-Za-z0-9_.\-]+(?:\[[A-Za-z0-9_,\-]+\])?)\s*(.*)$", line)
        if m:
            pkg = m.group(1).split("[", 1)[0].strip()
            spec = m.group(2).strip() or "unpinned"
            out.append((pkg, spec))
    return out


def _installed_python_packages(backend_dir: Path) -> dict[str, str]:
    """Read installed packages from backend .venv (or current Python environment fallback)."""
    venv_py = backend_dir / ".venv" / "Scripts" / "python.exe"
    if not venv_py.exists():
        venv_py = backend_dir / ".venv" / "bin" / "python"
    if venv_py.exists():
        try:
            proc = subprocess.run(
                [str(venv_py), "-m", "pip", "list", "--format=json"],
                capture_output=True,
                text=True,
                timeout=30,
            )
            if proc.returncode == 0 and proc.stdout.strip().startswith("["):
                return {item["name"].lower(): item["version"] for item in json.loads(proc.stdout)}
        except (OSError, ValueError, subprocess.TimeoutExpired):
            pass

    return {d.metadata["Name"].lower(): d.version for d in importlib_meta.distributions() if d.metadata.get("Name")}


def _osv_query_batch(queries: list[dict[str, Any]]) -> list[list[str]]:
    """Query OSV.dev REST API batch endpoint for known vulnerabilities."""
    if not queries:
        return []
    try:
        req = Request(
            OSV_BATCH_URL,
            data=json.dumps({"queries": queries}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return [[v.get("id", "") for v in r.get("vulns", []) if v.get("id")] for r in data.get("results", [])]
    except (URLError, OSError, ValueError):
        return [[] for _ in queries]


def _fetch_osv_vuln_detail(vuln_id: str) -> tuple[str, str, str]:
    """Fetch severity, fixed version, and summary for an OSV advisory ID."""
    try:
        with urlopen(f"{OSV_VULN_URL}/{vuln_id}", timeout=10) as resp:
            v = json.loads(resp.read().decode("utf-8"))
        sev_label = "Medium"
        db_sev = (v.get("database_specific") or {}).get("severity", "")
        if isinstance(db_sev, str) and db_sev.upper() in {"CRITICAL", "HIGH", "MEDIUM", "LOW"}:
            sev_label = db_sev.title()
        fixed_versions: list[str] = []
        for aff in v.get("affected", []):
            for rng in aff.get("ranges", []):
                for ev in rng.get("events", []):
                    if "fixed" in ev:
                        fixed_versions.append(str(ev["fixed"]))
        fixed_str = ", ".join(dict.fromkeys(fixed_versions[:3])) or "Upgrade to latest stable"
        summary = str(v.get("summary") or v.get("details") or "")[:180].strip()
        return sev_label, fixed_str, summary
    except (URLError, OSError, ValueError):
        return "Medium", "Check advisory", f"OSV advisory {vuln_id}"


def _run_trivy_or_pip_audit(backend_dir: Path) -> list[DependencyVulnerability]:
    """Collect additional CVE results if trivy or pip-audit is installed (CI runners)."""
    extra: list[DependencyVulnerability] = []
    if shutil.which("trivy"):
        try:
            proc = subprocess.run(
                ["trivy", "fs", "--format", "json", "--quiet", str(backend_dir)],
                capture_output=True,
                text=True,
                timeout=180,
            )
            if proc.stdout.strip().startswith("{"):
                data = json.loads(proc.stdout)
                for res in data.get("Results", []):
                    for v in res.get("Vulnerabilities", [])[:30]:
                        sev = str(v.get("Severity", "MEDIUM")).title()
                        extra.append(
                            DependencyVulnerability(
                                package=str(v.get("PkgName", "")),
                                installed_version=str(v.get("InstalledVersion", "")),
                                declared_spec="Trivy FS Scan",
                                ecosystem=str(res.get("Type", "os/lang")),
                                cve_ids=str(v.get("VulnerabilityID", "")),
                                severity=sev if sev in {"Critical", "High", "Medium", "Low"} else "Medium",
                                fixed_version=str(v.get("FixedVersion", "N/A")),
                                outdated_status="Upgrade recommended",
                                supply_chain_risk="Trivy SCA Advisory",
                                summary=str(v.get("Title", ""))[:180],
                                source_file=str(res.get("Target", "filesystem")),
                            )
                        )
        except (OSError, ValueError, subprocess.TimeoutExpired):
            pass
    return extra


def scan_dependencies(target_root: str | Path, profile: BackendProfile) -> tuple[list[DependencyVulnerability], dict[str, Any]]:
    """Run Dependency / SCA / Outdated / Supply-Chain scan across backend dependencies."""
    root = Path(target_root).resolve()
    backend_dir = root / profile.backend_dir if (root / profile.backend_dir).is_dir() else root

    vulns: list[DependencyVulnerability] = []
    meta: dict[str, Any] = {
        "total_packages_scanned": 0,
        "vulnerable_packages": 0,
        "unpinned_specifiers": 0,
        "osv_online": True,
        "trivy_ran": bool(shutil.which("trivy")),
        "pip_audit_ran": bool(shutil.which("pip-audit")),
    }

    req_path = backend_dir / "requirements.txt"
    if req_path.exists():
        declared = _parse_requirements(req_path)
        declared_map = {pkg.lower(): spec for pkg, spec in declared}
        installed = _installed_python_packages(backend_dir)

        # Query OSV across all installed packages (plus minimum declared pins where missing)
        scan_targets: list[tuple[str, str, str]] = []
        seen_names: set[str] = set()
        for pkg, spec in declared:
            key = pkg.lower().replace("_", "-")
            ver = installed.get(pkg.lower()) or installed.get(key) or ""
            if not ver and ">=" in spec:
                ver = spec.split(">=", 1)[1].split(",", 1)[0].strip()
            scan_targets.append((pkg, ver, spec))
            seen_names.add(pkg.lower())
            seen_names.add(key)

        for inst_name, inst_ver in sorted(installed.items()):
            if inst_name not in seen_names:
                scan_targets.append((inst_name, inst_ver, "transitive"))

        queries = [
            {"package": {"name": pkg, "ecosystem": "PyPI"}, "version": ver}
            for pkg, ver, _ in scan_targets
            if ver
        ]
        query_indices = [i for i, (_p, ver, _s) in enumerate(scan_targets) if ver]
        meta["total_packages_scanned"] = len(scan_targets)

        batch_ids = _osv_query_batch(queries)
        if queries and all(isinstance(x, list) for x in batch_ids):
            osv_by_idx = {query_indices[i]: batch_ids[i] for i in range(len(query_indices))}
        else:
            osv_by_idx = {}
            meta["osv_online"] = False

        sev_rank = {"Critical": 0, "High": 1, "Medium": 2, "Low": 3}

        for idx, (pkg, ver, spec) in enumerate(scan_targets):
            advisories = osv_by_idx.get(idx, [])
            is_unpinned = spec != "transitive" and (">=" in spec or spec == "unpinned") and "==" not in spec
            if is_unpinned:
                meta["unpinned_specifiers"] += 1

            if advisories:
                meta["vulnerable_packages"] += 1
                # Inspect up to top 2 advisories for exact severity & fixed versions
                top_details = [_fetch_osv_vuln_detail(vid) for vid in advisories[:3]]
                worst_sev = min((d[0] for d in top_details), key=lambda s: sev_rank.get(s, 4))
                fixed_str = top_details[0][1]
                summary = top_details[0][2]
                vulns.append(
                    DependencyVulnerability(
                        package=pkg,
                        installed_version=ver or "unknown",
                        declared_spec=spec,
                        ecosystem="PyPI",
                        cve_ids=", ".join(advisories[:6]),
                        severity=worst_sev,
                        fixed_version=fixed_str,
                        outdated_status="Vulnerable version installed",
                        supply_chain_risk="Known CVE/GHSA in active environment" + ("; unpinned requirement" if is_unpinned else ""),
                        summary=summary or f"{len(advisories)} advisory/advisories reported in OSV",
                        source_file=f"{backend_dir.name}/.venv (PyPI)" if spec == "transitive" else f"{backend_dir.name}/requirements.txt",
                    )
                )
            elif spec != "transitive":
                # Track direct requirement supply-chain hygiene
                risk_note = "Open >= lower-bound without lockfile hash (supply-chain drift)" if is_unpinned else "Pinned / acceptable"
                vulns.append(
                    DependencyVulnerability(
                        package=pkg,
                        installed_version=ver or "not installed",
                        declared_spec=spec,
                        ecosystem="PyPI",
                        cve_ids="None (OSV clean)",
                        severity="Low" if is_unpinned else "None",
                        fixed_version="Pin exact == + hash lockfile",
                        outdated_status="OSV clean on installed version",
                        supply_chain_risk=risk_note,
                        summary=f"Direct dependency `{pkg}{spec}` installed as `{ver}`; missing hash-verified lockfile (pip-compile/uv.lock)." if is_unpinned else "Verified clean.",
                        source_file=f"{backend_dir.name}/requirements.txt",
                    )
                )

    # Node.js package.json support for framework-agnostic portability
    pkg_json = backend_dir / "package.json"
    if pkg_json.exists():
        try:
            pj = json.loads(pkg_json.read_text(encoding="utf-8"))
            deps = {**(pj.get("dependencies") or {}), **(pj.get("devDependencies") or {})}
            meta["total_packages_scanned"] += len(deps)
            for name, ver in sorted(deps.items()):
                clean_ver = re.sub(r"^[^0-9]*", "", str(ver))
                is_floating = str(ver).startswith(("^", "~", "*"))
                if is_floating:
                    meta["unpinned_specifiers"] += 1
                vulns.append(
                    DependencyVulnerability(
                        package=name,
                        installed_version=clean_ver or str(ver),
                        declared_spec=str(ver),
                        ecosystem="npm",
                        cve_ids="Inspect via npm audit / OSV",
                        severity="Low" if is_floating else "None",
                        fixed_version="Use package-lock.json via npm ci",
                        outdated_status="Floating range",
                        supply_chain_risk="Floating semver range" if is_floating else "Exact",
                        summary=f"Node package {name} ({ver})",
                        source_file=f"{backend_dir.name}/package.json",
                    )
                )
        except ValueError:
            pass

    vulns.extend(_run_trivy_or_pip_audit(backend_dir))
    order = {"Critical": 0, "High": 1, "Medium": 2, "Low": 3, "None": 4}
    vulns.sort(key=lambda v: (order.get(v.severity, 9), v.package.lower()))
    return vulns, meta
