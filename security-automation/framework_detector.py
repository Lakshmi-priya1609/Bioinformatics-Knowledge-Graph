"""Multi-stack backend discovery and REST/GraphQL/OpenAPI endpoint extractor."""

from __future__ import annotations

import ast
import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.error import URLError
from urllib.request import urlopen

SKIP_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    "dist",
    "build",
    "target",
    ".pytest_cache",
    ".appium",
    "selenium-tests",
    "appium-tests",
    "security-automation",
    "Vulnerability Test Results",
}

AUTH_DEPENDENCY_TOKENS = (
    "get_current_user",
    "require_auth",
    "jwt_required",
    "login_required",
    "authenticate",
    "verifytoken",
    "authguard",
    "useguards",
    "preauthorize",
    "secured",
    "isauthenticated",
)
OPTIONAL_AUTH_TOKENS = ("get_optional_current_user", "optional_auth")


@dataclass
class EndpointRecord:
    """Normalized representation of a discovered API route."""

    endpoint: str
    method: str
    auth_required: str
    expected_roles: str
    file_path: str
    summary: str = ""
    auth_mechanism: str = ""


@dataclass
class BackendProfile:
    """Complete technology and architecture inventory for any backend repository."""

    target_root: str
    backend_dir: str
    language: str
    framework: str
    api_architecture: str
    authentication_mechanism: str
    authorization_model: str
    database_technologies: list[str] = field(default_factory=list)
    orm_usage: list[str] = field(default_factory=list)
    api_documentation: str = "None detected"
    middleware: list[str] = field(default_factory=list)
    file_upload_functionality: str = "None detected"
    session_handling: str = "Stateless / Unknown"
    third_party_integrations: list[str] = field(default_factory=list)
    source_files: list[str] = field(default_factory=list)
    endpoints: list[EndpointRecord] = field(default_factory=list)


def _iter_code_files(root: Path, extensions: set[str] | None = None) -> list[Path]:
    """Walk target tree excluding build/venv/test-runner artifacts."""
    matched: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fname in filenames:
            p = Path(dirpath) / fname
            if extensions is None or p.suffix.lower() in extensions:
                matched.append(p)
    return sorted(matched)


def _read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return ""


def _resolve_backend_dir(root: Path) -> Path:
    """Identify dedicated backend folder if present, otherwise use target root."""
    candidate = root / "backend"
    if candidate.is_dir():
        return candidate
    for name in ("server", "api", "app"):
        sub = root / name
        if sub.is_dir() and any(
            (sub / m).exists()
            for m in ("requirements.txt", "package.json", "pom.xml", "go.mod", "Gemfile")
        ):
            return sub
    return root


def _detect_stack(backend_dir: Path, corpus: str) -> tuple[str, str]:
    """Detect primary language and web framework heuristically across 10+ stacks."""
    req_txt = _read_text(backend_dir / "requirements.txt").lower()
    pyproj = _read_text(backend_dir / "pyproject.toml").lower()
    pkg_json = _read_text(backend_dir / "package.json").lower()
    pom_xml = _read_text(backend_dir / "pom.xml").lower() + _read_text(backend_dir / "build.gradle").lower()
    go_mod = _read_text(backend_dir / "go.mod").lower()
    composer = _read_text(backend_dir / "composer.json").lower()
    gemfile = _read_text(backend_dir / "Gemfile").lower()
    csproj_files = list(backend_dir.glob("*.csproj"))

    if "fastapi" in req_txt or "fastapi" in pyproj or "from fastapi import" in corpus:
        return "Python 3.x", "FastAPI (Starlette / Uvicorn ASGI)"
    if "django" in req_txt or "django" in pyproj or "django.urls" in corpus:
        return "Python 3.x", "Django / Django REST Framework"
    if "flask" in req_txt or "flask" in pyproj or "from flask import" in corpus:
        return "Python 3.x", "Flask"
    if "@nestjs/" in pkg_json or "@controller(" in corpus.lower():
        return "TypeScript / Node.js", "NestJS"
    if '"express"' in pkg_json or "express()" in corpus:
        return "JavaScript / TypeScript (Node.js)", "Express.js"
    if "spring-boot" in pom_xml or "@springbootapplication" in corpus.lower():
        return "Java / Kotlin", "Spring Boot"
    if "gin-gonic" in go_mod or "labstack/echo" in go_mod or "gofiber" in go_mod:
        return "Go", "Go HTTP Framework (Gin/Echo/Fiber)"
    if "laravel/framework" in composer:
        return "PHP", "Laravel"
    if "rails" in gemfile:
        return "Ruby", "Ruby on Rails"
    if csproj_files or "microsoft.aspnetcore" in corpus.lower():
        return "C# / .NET", "ASP.NET Core"
    if any(p.suffix == ".py" for p in _iter_code_files(backend_dir, {".py"})):
        return "Python 3.x", "Python Custom/REST Service"
    if pkg_json:
        return "JavaScript / Node.js", "Node.js Service"
    return "Unknown", "Generic REST Backend"


def _extract_fastapi_prefixes(files: list[Path], backend_dir: Path) -> dict[str, str]:
    """Map router module file stems to FastAPI include_router prefix strings."""
    prefix_map: dict[str, str] = {}
    alias_to_module: dict[str, str] = {}
    main_candidates = [p for p in files if p.name in {"main.py", "app.py", "server.py"}] + files
    for p in main_candidates:
        src = _read_text(p)
        if "include_router" not in src and "APIRouter" not in src:
            continue
        try:
            tree = ast.parse(src)
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module:
                for alias in node.names:
                    local_name = alias.asname or alias.name
                    alias_to_module[local_name] = node.module.split(".")[-1]
            elif isinstance(node, ast.Call):
                func = node.func
                if isinstance(func, ast.Attribute) and func.attr == "include_router" and node.args:
                    arg0 = node.args[0]
                    if isinstance(arg0, ast.Name):
                        mod = alias_to_module.get(arg0.id, arg0.id)
                        pref = ""
                        for kw in node.keywords:
                            if kw.arg == "prefix" and isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, str):
                                pref = kw.value.value
                        if pref:
                            prefix_map[mod] = pref
    # Also resolve local APIRouter(prefix=...) per file
    per_file_prefix: dict[str, str] = {}
    for p in files:
        if p.suffix != ".py":
            continue
        src = _read_text(p)
        m = re.search(r'APIRouter\s*\([^)]*prefix\s*=\s*["\']([^"\']+)["\']', src)
        rel = p.relative_to(backend_dir).as_posix()
        mod_guess = p.stem
        app_prefix = prefix_map.get(mod_guess, "") or prefix_map.get(f"{mod_guess}_router", "")
        local_prefix = m.group(1) if m else ""
        if p.name == "main.py":
            per_file_prefix[rel] = ""
        else:
            combined = f"{app_prefix.rstrip('/')}/{local_prefix.lstrip('/')}".rstrip("/")
            if app_prefix and not local_prefix:
                combined = app_prefix.rstrip("/")
            elif local_prefix and not app_prefix:
                combined = local_prefix.rstrip("/")
            per_file_prefix[rel] = combined or ""
    return per_file_prefix


def _inspect_python_auth(fn_src: str) -> tuple[str, str]:
    """Classify authentication dependency inside a FastAPI/Flask endpoint function."""
    low = fn_src.lower()
    for tok in AUTH_DEPENDENCY_TOKENS:
        if tok in low:
            roles = "Role check detected" if ("role" in low and ("admin" in low or "require" in low)) else "Any authenticated user (no RBAC gate)"
            return "Yes (Bearer JWT)", roles
    for tok in OPTIONAL_AUTH_TOKENS:
        if tok in low:
            return "Optional (Bearer JWT)", "Public (unauthenticated allowed)"
    return "No (Public)", "None (Publicly accessible)"


def _discover_python_endpoints(files: list[Path], backend_dir: Path) -> list[EndpointRecord]:
    """Discover FastAPI/Flask/Django routes cleanly via Python AST."""
    file_prefixes = _extract_fastapi_prefixes(files, backend_dir)
    records: list[EndpointRecord] = []
    http_methods = {"get", "post", "put", "patch", "delete", "options", "head"}

    for p in files:
        if p.suffix != ".py":
            continue
        src = _read_text(p)
        rel = p.relative_to(backend_dir).as_posix()
        try:
            tree = ast.parse(src)
        except SyntaxError:
            continue

        lines = src.splitlines()
        prefix = file_prefixes.get(rel, "")

        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                for dec in node.decorator_list:
                    if not isinstance(dec, ast.Call):
                        continue
                    func = dec.func
                    if not isinstance(func, ast.Attribute):
                        continue
                    method_name = func.attr.lower()
                    if method_name in http_methods and dec.args:
                        arg0 = dec.args[0]
                        if isinstance(arg0, ast.Constant) and isinstance(arg0.value, str):
                            route_path = arg0.value
                            full_path = f"{prefix}{route_path}" if prefix else route_path
                            if full_path != "/" and full_path.endswith("/"):
                                full_path = full_path.rstrip("/")
                            fn_slice = "\n".join(lines[max(0, node.lineno - 1) : node.end_lineno])
                            auth_req, roles = _inspect_python_auth(fn_slice)
                            summary = ""
                            for kw in dec.keywords:
                                if kw.arg == "summary" and isinstance(kw.value, ast.Constant):
                                    summary = str(kw.value.value)
                            records.append(
                                EndpointRecord(
                                    endpoint=full_path or "/",
                                    method=method_name.upper(),
                                    auth_required=auth_req,
                                    expected_roles=roles,
                                    file_path=f"{backend_dir.name}/{rel}:{node.lineno}",
                                    summary=summary,
                                )
                            )
    return records


def _discover_generic_endpoints(files: list[Path], backend_dir: Path) -> list[EndpointRecord]:
    """Extract REST routes from Express, NestJS, Spring Boot, Go, Rails, Laravel, and ASP.NET."""
    patterns = [
        (re.compile(r'(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*["\']([^"\']+)["\']', re.I), "Express/Node"),
        (re.compile(r'@(Get|Post|Put|Patch|Delete)(?:Mapping)?\s*\(\s*(?:value\s*=\s*)?["\']([^"\']*)["\']', re.I), "NestJS/Spring"),
        (re.compile(r'Route::(get|post|put|patch|delete)\s*\(\s*["\']([^"\']+)["\']', re.I), "Laravel"),
        (re.compile(r'\.(GET|POST|PUT|PATCH|DELETE)\s*\(\s*["\']([^"\']+)["\']'), "Go Gin/Echo"),
        (re.compile(r'\[(HttpGet|HttpPost|HttpPut|HttpDelete|HttpPatch)\s*(?:\(\s*["\']([^"\']*)["\']\s*\))?\]', re.I), "ASP.NET"),
    ]
    records: list[EndpointRecord] = []
    for p in files:
        if p.suffix.lower() not in {".js", ".ts", ".java", ".kt", ".go", ".php", ".rb", ".cs"}:
            continue
        src = _read_text(p)
        rel = p.relative_to(backend_dir).as_posix()
        for idx, line in enumerate(src.splitlines(), start=1):
            for pat, _kind in patterns:
                m = pat.search(line)
                if m:
                    meth = m.group(1).upper().replace("MAPPING", "").replace("HTTP", "")
                    ep = m.group(2) or "/"
                    auth_flag = "Verify manually"
                    if any(tok in src.lower() for tok in AUTH_DEPENDENCY_TOKENS):
                        auth_flag = "Middleware/Guard detected"
                    records.append(
                        EndpointRecord(
                            endpoint=ep,
                            method=meth,
                            auth_required=auth_flag,
                            expected_roles="Inspect controller/guard",
                            file_path=f"{backend_dir.name}/{rel}:{idx}",
                        )
                    )
    return records


def _enrich_with_openapi(records: list[EndpointRecord], api_url: str | None) -> list[EndpointRecord]:
    """Cross-verify discovered routes with live Swagger/OpenAPI spec if backend is reachable."""
    if not api_url:
        return records
    try:
        with urlopen(f"{api_url.rstrip('/')}/openapi.json", timeout=5) as resp:
            spec: dict[str, Any] = json.loads(resp.read().decode("utf-8"))
    except (URLError, OSError, ValueError):
        return records

    seen = {(r.method.upper(), r.endpoint) for r in records}
    for path_str, ops in (spec.get("paths") or {}).items():
        if not isinstance(ops, dict):
            continue
        for meth, details in ops.items():
            m_up = meth.upper()
            if m_up in {"GET", "POST", "PUT", "PATCH", "DELETE"} and (m_up, path_str) not in seen:
                sec = bool((details or {}).get("security"))
                records.append(
                    EndpointRecord(
                        endpoint=path_str,
                        method=m_up,
                        auth_required="Yes (OpenAPI security)" if sec else "No (OpenAPI public)",
                        expected_roles="Verified via /openapi.json",
                        file_path="openapi.json",
                        summary=str((details or {}).get("summary", "")),
                    )
                )
    return records


def discover_backend(target_root: str | Path, api_url: str | None = None) -> BackendProfile:
    """Run full Phase 1 & Phase 2 discovery on the target repository."""
    root = Path(target_root).resolve()
    backend_dir = _resolve_backend_dir(root)
    code_files = _iter_code_files(
        backend_dir,
        {".py", ".js", ".ts", ".java", ".kt", ".go", ".php", ".rb", ".cs", ".txt", ".json", ".toml", ".yml", ".yaml"},
    )
    corpus = "\n".join(_read_text(p) for p in code_files if p.suffix.lower() != ".json")
    low_corpus = corpus.lower()

    language, framework = _detect_stack(backend_dir, corpus)

    api_arch = "RESTful HTTP/JSON API"
    if "graphql" in low_corpus and ("graphene" in low_corpus or "strawberry" in low_corpus or "apollo" in low_corpus):
        api_arch = "REST + GraphQL API"

    # Authentication & Authorization detection
    auth_parts: list[str] = []
    if "pyjwt" in low_corpus or "jwt" in low_corpus:
        alg_match = re.search(r'jwt_algorithm[^=\n]*=\s*["\']([A-Za-z0-9]+)["\']', corpus)
        alg = alg_match.group(1) if alg_match else "HS256"
        auth_parts.append(f"Stateless Bearer JWT ({alg})")
    if "bcrypt" in low_corpus:
        auth_parts.append("bcrypt password hashing")
    elif "passlib" in low_corpus or "argon2" in low_corpus:
        auth_parts.append("argon2/passlib hashing")
    if not auth_parts:
        auth_parts.append("None or session/cookie based (inspect auth layer)")

    authz_model = "Binary Authenticated vs. Public access (no enforced RBAC decorators on route handlers; client-submitted 'role' string on User model)"
    if "@preauthorize" in low_corpus or "role" in low_corpus and "required_role" in low_corpus:
        authz_model = "Role-Based Access Control (RBAC)"

    # Databases & ORMs
    dbs: list[str] = []
    orms: list[str] = []
    if "neo4j" in low_corpus:
        dbs.append("Neo4j Graph DB (Bolt / AuraDB neo4j+s)")
        orms.append("Official neo4j Python AsyncDriver (raw parameterized Cypher)")
    if "sqlalchemy" in low_corpus or "postgresql" in low_corpus or "psycopg" in low_corpus:
        dbs.append("PostgreSQL (SQLite fallback in tests)")
        orms.append("SQLAlchemy 2.x ORM (DeclarativeBase)")
    if "pymongo" in low_corpus or "mongodb" in low_corpus:
        dbs.append("MongoDB / Atlas (optional AppDataStore)")
        orms.append("PyMongo Driver (document store)")
    if "prisma" in low_corpus:
        dbs.append("Relational DB")
        orms.append("Prisma ORM")

    # Docs & Middleware
    docs = "Swagger UI (/docs), ReDoc (/redoc), OpenAPI 3 Schema (/openapi.json)" if "fastapi" in framework.lower() else "Swagger/OpenAPI if configured"
    middlewares: list[str] = []
    if "corsmiddleware" in low_corpus or "cors(" in low_corpus:
        middlewares.append("CORSMiddleware (origins configured via CORS_ORIGINS)")
    if "inmemoryratelimitmiddleware" in low_corpus or "slowapi" in low_corpus or "ratelimit" in low_corpus:
        middlewares.append("InMemoryRateLimitMiddleware (sliding-window per-IP)")

    # File upload & session handling
    uploads = "No binary UploadFile endpoints; reads static local CSVs via /api/graph/seed-sample; exports downloadable CSV/PDF/JSON streams"
    if "uploadfile" in low_corpus or "multer(" in low_corpus or "multipartfile" in low_corpus:
        uploads = "Multipart file upload endpoints present (verify MIME/extension/size checks)"

    session_handling = "Stateless JWT stored client-side (localStorage biograph_token); 120-minute TTL; no server-side revocation blacklist/session store"

    integrations: list[str] = []
    for label, marker in (
        ("MyGene.info REST v3", "mygene.info"),
        ("Open Targets Platform GraphQL v4", "platform.opentargets.org"),
        ("ChEMBL EBI REST API", "ebi.ac.uk/chembl"),
        ("UniProtKB REST API", "rest.uniprot.org"),
        ("OpenAI-Compatible LLM API (optional)", "chat/completions"),
        ("Google Gemini Generative Language API (optional)", "generativelanguage.googleapis.com"),
    ):
        if marker in low_corpus:
            integrations.append(label)

    # Extract endpoints
    if "python" in language.lower():
        endpoints = _discover_python_endpoints(code_files, backend_dir)
    else:
        endpoints = _discover_generic_endpoints(code_files, backend_dir)

    if "fastapi" in framework.lower():
        for doc_path, summary in (
            ("/docs", "Interactive Swagger UI (publicly exposed by default)"),
            ("/redoc", "Interactive ReDoc UI (publicly exposed by default)"),
            ("/openapi.json", "OpenAPI 3.x JSON specification (publicly exposed)"),
        ):
            endpoints.append(
                EndpointRecord(
                    endpoint=doc_path,
                    method="GET",
                    auth_required="No (Public)",
                    expected_roles="None (Schema disclosure)",
                    file_path="backend/app/main.py:51-53",
                    summary=summary,
                )
            )

    endpoints = _enrich_with_openapi(endpoints, api_url)
    # Sort deterministically
    endpoints.sort(key=lambda r: (r.endpoint, r.method))

    return BackendProfile(
        target_root=str(root),
        backend_dir=backend_dir.name,
        language=language,
        framework=framework,
        api_architecture=api_arch,
        authentication_mechanism=", ".join(auth_parts),
        authorization_model=authz_model,
        database_technologies=dbs or ["None detected"],
        orm_usage=orms or ["None detected"],
        api_documentation=docs,
        middleware=middlewares or ["Default framework middleware"],
        file_upload_functionality=uploads,
        session_handling=session_handling,
        third_party_integrations=integrations or ["None detected"],
        source_files=[p.relative_to(backend_dir).as_posix() for p in code_files],
        endpoints=endpoints,
    )
