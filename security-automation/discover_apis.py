"""Phase 2: Framework-agnostic API endpoint discovery (OpenAPI, GraphQL, and static code)."""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

from common import http_request, iter_project_files, read_text_safe, rel_path, write_json

HTTP_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD")


def _join_paths(*parts: str) -> str:
    cleaned = [p.strip("/") for p in parts if p and p.strip("/")]
    return "/" + "/".join(cleaned) if cleaned else "/"


def _extract_balanced_parens(text: str, open_idx: int, max_chars: int = 2500) -> tuple[str, int]:
    """Extract content inside balanced parentheses starting at open_idx + 1."""
    depth = 1
    pos = open_idx + 1
    limit = min(len(text), pos + max_chars)
    while pos < limit and depth > 0:
        ch = text[pos]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        pos += 1
    return text[open_idx + 1 : max(open_idx + 1, pos - 1)], pos


def _infer_auth_from_snippet(fn_params: str, decorator_args: str = "") -> tuple[str, str, str]:
    """Return (auth_required, expected_roles, exposure) from handler signature and explicit route guards."""
    params_lower = fn_params.lower()
    # Ignore human-readable OpenAPI strings like summary="Authenticate user..." inside decorator_args
    dec_no_strings = re.sub(r"[\"'][^\"']*[\"']", " ", decorator_args).lower()
    combined = f"{dec_no_strings}\n{params_lower}"

    role_match = re.search(r"(?:require_role|has_role|@preauthorize|roles?\s*=)\s*\(?['\"]([^'\")]+)", combined, re.IGNORECASE)
    roles = role_match.group(1) if role_match else ""

    if re.search(r"get_optional_current_user|optional_current_user|allowanonymous", combined):
        return "Optional", roles or "Anonymous or Authenticated User", "Hybrid (Optional Auth)"
    if re.search(
        r"get_current_user|depends\s*\(\s*(?:verify_token|auth|require_auth|current_user)|authenticate_?(?:jwt|user|request|token)|authguard|useguards|@login_required|@permission_classes|\[authorize|@preauthorize|jwt_required|auth_middleware|middleware\(['\"]auth",
        combined,
    ):
        return "Required", roles or "Any Authenticated User (no RBAC role filter)", "Private"
    return "Public (None)", "None (Unauthenticated)", "Public"


def _discover_fastapi_router_mounts(files: list[Path], repo_root: Path) -> dict[str, str]:
    """Map router variable/module names to mount prefixes from include_router calls."""
    mounts: dict[str, str] = {}
    import_aliases: dict[str, str] = {}

    for fpath in files:
        if fpath.suffix != ".py":
            continue
        text = read_text_safe(fpath)
        # Track: from app.routes import auth, graph ... or from app.routes.auth import router as auth_router
        for m in re.finditer(r"from\s+[\w.]*routes\.([\w]+)\s+import\s+router(?:\s+as\s+([\w]+))?", text):
            mod, alias = m.group(1), m.group(2) or "router"
            import_aliases[alias] = mod
        for m in re.finditer(r"from\s+[\w.]*routes\s+import\s+([^\n]+)", text):
            for name in [x.strip() for x in m.group(1).split(",") if x.strip()]:
                if " as " in name:
                    orig, alias = [p.strip() for p in name.split(" as ", 1)]
                    import_aliases[alias] = orig
                else:
                    import_aliases[name] = name

        # Find include_router calls
        for m in re.finditer(r"\.include_router\s*\(\s*([\w.]+)\s*(?:,\s*prefix\s*=\s*[\"']([^\"']*)[\"'])?", text):
            target, prefix = m.group(1), m.group(2) or ""
            mod_name = target.split(".")[0]
            resolved_mod = import_aliases.get(mod_name, mod_name)
            mounts[resolved_mod] = prefix
    return mounts


def _discover_python_routes(files: list[Path], repo_root: Path) -> list[dict[str, Any]]:
    mounts = _discover_fastapi_router_mounts(files, repo_root)
    endpoints: list[dict[str, Any]] = []

    for fpath in files:
        if fpath.suffix != ".py" or "tests" in fpath.parts:
            continue
        text = read_text_safe(fpath)
        rpath = rel_path(fpath, repo_root)
        mod_stem = fpath.stem

        # Router local prefix: APIRouter(prefix="/genes", ...) or Blueprint(..., url_prefix="/...")
        router_prefix_match = re.search(r"APIRouter\s*\([^)]*prefix\s*=\s*[\"']([^\"']*)[\"']", text, re.DOTALL)
        bp_prefix_match = re.search(r"Blueprint\s*\([^)]*url_prefix\s*=\s*[\"']([^\"']*)[\"']", text, re.DOTALL)
        local_prefix = (router_prefix_match or bp_prefix_match).group(1) if (router_prefix_match or bp_prefix_match) else ""
        mount_prefix = mounts.get(mod_stem, "")

        # FastAPI / Flask decorators (balanced parenthesis extraction)
        dec_pattern = re.compile(
            r"@\s*(?:app|router|bp|\w+_router)\.(get|post|put|patch|delete|options|head|route)\s*\(",
            re.IGNORECASE,
        )
        for m in dec_pattern.finditer(text):
            kind = m.group(1).upper()
            args_str, after_dec = _extract_balanced_parens(text, m.end() - 1, max_chars=800)
            path_m = re.search(r"[\"'](/[^\"']*|/?)[\"']", args_str)
            route_path = path_m.group(1) if path_m else ""
            if kind == "ROUTE":
                methods_m = re.search(r"methods\s*=\s*\[([^\]]+)\]", args_str)
                methods = re.findall(r"[\"'](\w+)[\"']", methods_m.group(1)) if methods_m else ["GET"]
            else:
                methods = [kind]

            # Parse balanced function signature following decorator(s)
            after = text[after_dec : after_dec + 2500]
            def_m = re.search(r"(?:async\s+)?def\s+\w+\s*\(", after)
            if def_m:
                fn_params, _ = _extract_balanced_parens(after, def_m.end() - 1, max_chars=2000)
            else:
                fn_params = after[:400]
            sig_text = fn_params
            auth_req, roles, exposure = _infer_auth_from_snippet(sig_text, args_str)

            is_app_level = fpath.stem in {"main", "app", "server"} and not local_prefix
            full_path = _join_paths("" if is_app_level else mount_prefix, local_prefix, route_path)

            for method in methods:
                endpoints.append(
                    {
                        "endpoint": full_path,
                        "http_method": method.upper(),
                        "authentication_required": auth_req,
                        "expected_roles": roles,
                        "controller_file_path": rpath,
                        "exposure": exposure,
                        "source": "Static AST/Decorator Scan",
                    }
                )

        # Django path("api/items/", view)
        for m in re.finditer(r"(?:re_)?path\s*\(\s*[r]?[\"']([^\"']+)[\"']\s*,\s*([^,\n)]+)", text):
            raw_p = "/" + m.group(1).lstrip("^/")
            endpoints.append(
                {
                    "endpoint": raw_p,
                    "http_method": "GET/POST (Django View)",
                    "authentication_required": "Review Required",
                    "expected_roles": "Check View Permissions",
                    "controller_file_path": rpath,
                    "exposure": "Unknown",
                    "source": "Django URLConf Scan",
                }
            )
    return endpoints


def _discover_js_ts_routes(files: list[Path], repo_root: Path) -> list[dict[str, Any]]:
    endpoints: list[dict[str, Any]] = []
    for fpath in files:
        if fpath.suffix.lower() not in {".js", ".ts", ".mjs", ".cjs"} or "test" in fpath.stem.lower():
            continue
        text = read_text_safe(fpath)
        rpath = rel_path(fpath, repo_root)

        # Express: app.get('/api/...', authMiddleware, handler)
        for m in re.finditer(r"\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*[\"']([^\"']+)[\"']\s*,\s*([^\n)]+)", text):
            method, path, rest = m.group(1).upper(), m.group(2), m.group(3)
            auth_req, roles, exposure = _infer_auth_from_snippet(rest)
            endpoints.append(
                {
                    "endpoint": _join_paths(path),
                    "http_method": method,
                    "authentication_required": auth_req,
                    "expected_roles": roles,
                    "controller_file_path": rpath,
                    "exposure": exposure,
                    "source": "Express Route Scan",
                }
            )

        # NestJS: @Controller('users') + @Get(':id')
        ctrl_m = re.search(r"@Controller\s*\(\s*[\"']([^\"']*)[\"']\s*\)", text)
        if ctrl_m:
            base = ctrl_m.group(1)
            for m in re.finditer(r"@(Get|Post|Put|Patch|Delete)\s*\(\s*(?:[\"']([^\"']*)[\"'])?\s*\)", text):
                window = text[max(0, m.start() - 250) : m.end() + 200]
                auth_req, roles, exposure = _infer_auth_from_snippet(window)
                endpoints.append(
                    {
                        "endpoint": _join_paths(base, m.group(2) or ""),
                        "http_method": m.group(1).upper(),
                        "authentication_required": auth_req,
                        "expected_roles": roles,
                        "controller_file_path": rpath,
                        "exposure": exposure,
                        "source": "NestJS Decorator Scan",
                    }
                )
    return endpoints


def _discover_jvm_dotnet_php_go_ruby_routes(files: list[Path], repo_root: Path) -> list[dict[str, Any]]:
    endpoints: list[dict[str, Any]] = []
    for fpath in files:
        ext = fpath.suffix.lower()
        if ext not in {".java", ".kt", ".cs", ".php", ".go", ".rb"}:
            continue
        text = read_text_safe(fpath)
        rpath = rel_path(fpath, repo_root)

        if ext in {".java", ".kt"}:
            base_m = re.search(r"@RequestMapping\s*\([^)]*[\"']([^\"']+)[\"']", text)
            base = base_m.group(1) if base_m else ""
            for m in re.finditer(r"@(Get|Post|Put|Patch|Delete)Mapping\s*\(\s*(?:[\"']([^\"']*)[\"'])?", text):
                window = text[max(0, m.start() - 200) : m.end() + 200]
                auth_req, roles, exposure = _infer_auth_from_snippet(window)
                endpoints.append(
                    {
                        "endpoint": _join_paths(base, m.group(2) or ""),
                        "http_method": m.group(1).upper(),
                        "authentication_required": auth_req,
                        "expected_roles": roles,
                        "controller_file_path": rpath,
                        "exposure": exposure,
                        "source": "Spring MVC Scan",
                    }
                )

        elif ext == ".cs":
            ctrl_m = re.search(r"\[Route\s*\(\s*[\"']([^\"']+)[\"']\s*\)\]", text)
            base = ctrl_m.group(1).replace("[controller]", fpath.stem.replace("Controller", "").lower()) if ctrl_m else ""
            for m in re.finditer(r"\[(HttpGet|HttpPost|HttpPut|HttpPatch|HttpDelete)(?:\(\s*[\"']([^\"']*)[\"']\s*\))?\]", text):
                method = m.group(1).replace("Http", "").upper()
                window = text[max(0, m.start() - 200) : m.end() + 200]
                auth_req, roles, exposure = _infer_auth_from_snippet(window)
                endpoints.append(
                    {
                        "endpoint": _join_paths(base, m.group(2) or ""),
                        "http_method": method,
                        "authentication_required": auth_req,
                        "expected_roles": roles,
                        "controller_file_path": rpath,
                        "exposure": exposure,
                        "source": "ASP.NET Attribute Scan",
                    }
                )

        elif ext == ".php":
            for m in re.finditer(r"Route::(get|post|put|patch|delete)\s*\(\s*[\"']([^\"']+)[\"']\s*,\s*([^\n;]+)", text):
                auth_req, roles, exposure = _infer_auth_from_snippet(m.group(3))
                endpoints.append(
                    {
                        "endpoint": _join_paths(m.group(2)),
                        "http_method": m.group(1).upper(),
                        "authentication_required": auth_req,
                        "expected_roles": roles,
                        "controller_file_path": rpath,
                        "exposure": exposure,
                        "source": "Laravel Route Scan",
                    }
                )

        elif ext == ".go":
            for m in re.finditer(r"\.(GET|POST|PUT|PATCH|DELETE)\s*\(\s*[\"']([^\"']+)[\"']\s*,\s*([^\n)]+)", text):
                auth_req, roles, exposure = _infer_auth_from_snippet(m.group(3))
                endpoints.append(
                    {
                        "endpoint": _join_paths(m.group(2)),
                        "http_method": m.group(1).upper(),
                        "authentication_required": auth_req,
                        "expected_roles": roles,
                        "controller_file_path": rpath,
                        "exposure": exposure,
                        "source": "Go Router Scan",
                    }
                )

        elif ext == ".rb" and "routes" in fpath.stem.lower():
            for m in re.finditer(r"^\s*(get|post|put|patch|delete)\s+[\"']([^\"']+)[\"']", text, re.MULTILINE):
                endpoints.append(
                    {
                        "endpoint": _join_paths(m.group(2)),
                        "http_method": m.group(1).upper(),
                        "authentication_required": "Review Required",
                        "expected_roles": "Check before_action",
                        "controller_file_path": rpath,
                        "exposure": "Unknown",
                        "source": "Rails Routes Scan",
                    }
                )
    return endpoints


def _discover_graphql_schemas(files: list[Path], repo_root: Path) -> list[dict[str, Any]]:
    endpoints: list[dict[str, Any]] = []
    for fpath in files:
        if fpath.suffix.lower() not in {".graphql", ".gql"}:
            continue
        text = read_text_safe(fpath)
        rpath = rel_path(fpath, repo_root)
        for op_type in ("Query", "Mutation", "Subscription"):
            block_m = re.search(rf"type\s+{op_type}\s*\{{([^}}]+)\}}", text)
            if not block_m:
                continue
            for line in block_m.group(1).splitlines():
                field_m = re.match(r"^\s*([A-Za-z_]\w*)\s*(\([^)]*\))?\s*:", line)
                if field_m:
                    endpoints.append(
                        {
                            "endpoint": f"/graphql ({op_type}.{field_m.group(1)})",
                            "http_method": "POST (GraphQL)",
                            "authentication_required": "Review Schema Directives",
                            "expected_roles": "Resolver Dependent",
                            "controller_file_path": rpath,
                            "exposure": "GraphQL Field",
                            "source": "GraphQL SDL Scan",
                        }
                    )
    return endpoints


def _merge_openapi(endpoints: list[dict[str, Any]], openapi_doc: dict[str, Any]) -> list[dict[str, Any]]:
    """Enrich static endpoint discoveries with any OpenAPI paths found statically or live."""
    by_key: dict[tuple[str, str], dict[str, Any]] = {
        (e["endpoint"], e["http_method"]): e for e in endpoints
    }
    for path, path_item in (openapi_doc.get("paths") or {}).items():
        if not isinstance(path_item, dict):
            continue
        for method, op in path_item.items():
            m_upper = method.upper()
            if m_upper not in HTTP_METHODS or not isinstance(op, dict):
                continue
            key = (path, m_upper)
            has_sec = bool(op.get("security") or openapi_doc.get("security"))
            if key in by_key:
                by_key[key]["source"] = f"{by_key[key]['source']} + OpenAPI"
                if has_sec and by_key[key]["authentication_required"] == "Public (None)":
                    by_key[key]["authentication_required"] = "Required"
                    by_key[key]["exposure"] = "Private"
            else:
                by_key[key] = {
                    "endpoint": path,
                    "http_method": m_upper,
                    "authentication_required": "Required" if has_sec else "Public (None)",
                    "expected_roles": "Authenticated" if has_sec else "None (Unauthenticated)",
                    "controller_file_path": "OpenAPI Specification",
                    "exposure": "Private" if has_sec else "Public",
                    "source": "OpenAPI Specification",
                }
    return sorted(by_key.values(), key=lambda x: (x["endpoint"], x["http_method"]))


def discover_apis(repo_root: Path, base_api_url: str = "") -> list[dict[str, Any]]:
    """Run multi-framework API discovery plus optional OpenAPI spec enrichment."""
    repo_root = repo_root.resolve()
    scan_root = repo_root / "backend" if (repo_root / "backend").is_dir() else repo_root
    files = iter_project_files(scan_root)

    endpoints: list[dict[str, Any]] = []
    endpoints.extend(_discover_python_routes(files, repo_root))
    endpoints.extend(_discover_js_ts_routes(files, repo_root))
    endpoints.extend(_discover_jvm_dotnet_php_go_ruby_routes(files, repo_root))
    endpoints.extend(_discover_graphql_schemas(files, repo_root))

    # Deduplicate static findings
    deduped: dict[tuple[str, str], dict[str, Any]] = {}
    for ep in endpoints:
        deduped[(ep["endpoint"], ep["http_method"])] = ep
    merged = sorted(deduped.values(), key=lambda x: (x["endpoint"], x["http_method"]))

    # Static OpenAPI files (pruned traversal via iter_project_files)
    for candidate in iter_project_files(repo_root, extensions={".json"}):
        if candidate.name.lower() in {"openapi.json", "swagger.json"}:
            try:
                doc = json.loads(read_text_safe(candidate))
                if "paths" in doc:
                    merged = _merge_openapi(merged, doc)
            except json.JSONDecodeError:
                pass

    # Optional live OpenAPI check
    if base_api_url:
        for spec_path in ("/openapi.json", "/swagger/v1/swagger.json", "/v3/api-docs"):
            status_code, _, body = http_request(base_api_url.rstrip("/") + spec_path)
            if status_code == 200:
                try:
                    doc = json.loads(body)
                    if "paths" in doc:
                        merged = _merge_openapi(merged, doc)
                        break
                except json.JSONDecodeError:
                    pass

    return merged


def main() -> None:
    parser = argparse.ArgumentParser(description="Framework-agnostic REST & GraphQL API discovery.")
    parser.add_argument("--repo", default=".", help="Path to repository root")
    parser.add_argument("--base-url", default="", help="Optional running API base URL to merge OpenAPI")
    parser.add_argument("--out", default="security-automation/out/endpoint-inventory.json", help="Output JSON path")
    args = parser.parse_args()

    endpoints = discover_apis(Path(args.repo).resolve(), args.base_url)
    write_json(Path(args.out), endpoints)
    print(f"[Phase 2] Discovered {len(endpoints)} API endpoint(s) -> {args.out}")


if __name__ == "__main__":
    main()
