"""Phase 1: Framework-agnostic backend stack & architecture discovery."""

from __future__ import annotations

import argparse
import re
from pathlib import Path
from typing import Any

from common import iter_project_files, read_text_safe, rel_path, write_json

FRAMEWORK_SIGNATURES: list[tuple[str, str, str, tuple[str, ...]]] = [
    ("FastAPI", "Python", "REST / OpenAPI", (r"\bfastapi\b", r"FastAPI\s*\(")),
    ("Django / DRF", "Python", "MVC / REST", (r"\bdjango\b", r"rest_framework", r"urlpatterns")),
    ("Flask", "Python", "REST / WSGI", (r"\bflask\b", r"Flask\s*\(")),
    ("NestJS", "TypeScript / Node.js", "Modular REST / DI", (r"@nestjs/core", r"@Controller\s*\(", r"@Module\s*\(")),
    ("Express.js", "JavaScript / Node.js", "REST API", (r"[\"']express[\"']", r"\bexpress\s*\(")),
    ("Spring Boot", "Java / Kotlin", "REST / MVC", (r"spring-boot-starter", r"@SpringBootApplication", r"@RestController")),
    ("Laravel", "PHP", "MVC / REST", (r"laravel/framework", r"Route::(get|post|put|delete|patch)")),
    ("ASP.NET Core", "C# / .NET", "REST / MVC", (r"Microsoft\.AspNetCore", r"\[ApiController\]", r"app\.Map(Get|Post)")),
    ("Go (Gin/Echo/Fiber/net-http)", "Go", "REST API", (r"github\.com/gin-gonic/gin", r"labstack/echo", r"gofiber/fiber", r"http\.HandleFunc")),
    ("Ruby on Rails", "Ruby", "MVC / REST", (r"gem ['\"]rails['\"]", r"ApplicationController", r"Rails\.application\.routes")),
]

DATABASE_SIGNATURES: dict[str, tuple[str, ...]] = {
    "PostgreSQL": (r"psycopg", r"asyncpg", r"postgresql", r"postgres", r"pg\b", r"npgsql"),
    "SQLite": (r"sqlite", r"\.db\b"),
    "MySQL / MariaDB": (r"pymysql", r"mysqlclient", r"mysql2", r"mysql://"),
    "MongoDB": (r"pymongo", r"mongoose", r"mongodb(\+srv)?://", r"motor\b"),
    "Neo4j": (r"\bneo4j\b", r"bolt://", r"neo4j\+s://"),
    "Redis": (r"\bredis\b", r"ioredis"),
}

ORM_SIGNATURES: dict[str, tuple[str, ...]] = {
    "SQLAlchemy ORM": (r"sqlalchemy", r"mapped_column", r"Session"),
    "PyMongo Driver": (r"pymongo", r"MongoClient"),
    "Neo4j Official Driver": (r"AsyncGraphDatabase", r"GraphDatabase\.driver"),
    "Django ORM": (r"models\.Model", r"objects\.filter"),
    "Prisma": (r"@prisma/client", r"PrismaClient"),
    "TypeORM": (r"typeorm", r"@Entity\("),
    "Sequelize": (r"sequelize",),
    "Mongoose": (r"mongoose\.Schema", r"mongoose\.model"),
    "Spring Data JPA / Hibernate": (r"JpaRepository", r"@Entity", r"hibernate"),
    "GORM": (r"gorm\.io/gorm",),
    "Entity Framework Core": (r"DbContext", r"Microsoft\.EntityFrameworkCore"),
    "Eloquent": (r"Illuminate\\Database\\Eloquent",),
    "ActiveRecord": (r"ActiveRecord::Base", r"ApplicationRecord"),
}


def _extract_matches(corpus: str, signatures: dict[str, tuple[str, ...]]) -> list[str]:
    found: list[str] = []
    for label, patterns in signatures.items():
        if any(re.search(pat, corpus, re.IGNORECASE) for pat in patterns):
            found.append(label)
    return found


def discover_backend_stack(repo_root: Path) -> dict[str, Any]:
    """Inspect manifests and source files to generate a backend technology inventory."""
    repo_root = repo_root.resolve()
    backend_dir = repo_root / "backend"
    scan_root = backend_dir if backend_dir.is_dir() else repo_root

    manifest_names = {
        "requirements.txt", "pyproject.toml", "pipfile", "package.json",
        "pom.xml", "build.gradle", "build.gradle.kts", "go.mod",
        "composer.json", "gemfile", "dockerfile", "docker-compose.yml",
        ".env.example", ".env",
    }
    code_exts = {".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".kt", ".go", ".php", ".cs", ".rb", ".txt", ".json", ".toml", ".xml", ".gradle", ".yml", ".yaml", ".env", ".example"}

    files = iter_project_files(scan_root, extensions=code_exts)
    # Include root compose/docker/env files if scan_root is backend/
    if scan_root != repo_root:
        for extra in repo_root.iterdir():
            if extra.is_file() and extra.name.lower() in manifest_names:
                files.append(extra)
    frontend_env = repo_root / "frontend" / ".env"
    if frontend_env.is_file():
        files.append(frontend_env)

    corpus_parts: list[str] = []
    manifests: list[str] = []
    external_urls: set[str] = set()
    file_upload_hits: list[str] = []
    doc_endpoints: set[str] = set()
    middlewares: set[str] = set()

    for fpath in files:
        rpath = rel_path(fpath, repo_root)
        fname_lower = fpath.name.lower()
        if fname_lower in manifest_names or fname_lower.endswith(".csproj"):
            manifests.append(rpath)

        content = read_text_safe(fpath)
        corpus_parts.append(content)

        # Third-party HTTP integrations (ignore localhost / w3.org / xml / test domains)
        for url in re.findall(r"https?://[A-Za-z0-9.\-_:/%]+", content):
            lower = url.lower()
            if not any(h in lower for h in ("127.0.0.1", "localhost", "example.", "w3.org", "schemas.", "cwe.mitre", "shields.io")):
                external_urls.add(url.rstrip(".,;'\")"))

        # Upload checks
        if re.search(r"\b(UploadFile|multer|MultipartFile|IFormFile|multipart/form-data|request\.files)\b", content):
            file_upload_hits.append(rpath)

        # Docs / OpenAPI / local GraphQL server endpoints (avoid matching third-party client URLs)
        for doc_pat in ("/docs", "/redoc", "/openapi.json", "/swagger-ui", "swagger.json"):
            if doc_pat in content:
                doc_endpoints.add(doc_pat)
        if re.search(r"(GraphQLRouter|strawberry|ariadne|graphene|graphqlHTTP|@(?:app|router)\.(?:route|get|post)\([\"']/graphql)", content):
            doc_endpoints.add("/graphql")

        # Middleware clues
        if "CORSMiddleware" in content or "cors(" in content or "EnableCors" in content:
            middlewares.add("CORS Middleware")
        if re.search(r"RateLimit|slowapi|express-rate-limit|RateLimiter", content):
            middlewares.add("Rate Limiting Middleware")
        if re.search(r"helmet\(|SecurityHeaders|X-Frame-Options|X-Content-Type-Options|Content-Security-Policy", content):
            middlewares.add("HTTP Security Headers Middleware")
        if "exception_handler" in content or "@ControllerAdvice" in content or "UseExceptionHandler" in content:
            middlewares.add("Global Exception Handler")

    corpus = "\n".join(corpus_parts)

    # Detect framework/language
    detected_frameworks: list[dict[str, str]] = []
    for fw_name, lang, arch, patterns in FRAMEWORK_SIGNATURES:
        if any(re.search(pat, corpus, re.IGNORECASE) for pat in patterns):
            detected_frameworks.append({"framework": fw_name, "language": lang, "api_architecture": arch})

    if not detected_frameworks:
        detected_frameworks.append({"framework": "Generic REST API", "language": "Unknown", "api_architecture": "HTTP / REST"})

    primary = detected_frameworks[0]
    if "FastAPI" in [f["framework"] for f in detected_frameworks]:
        doc_endpoints.update(["/docs", "/redoc", "/openapi.json"])

    # Auth mechanisms
    auth_mechs: list[str] = []
    if re.search(r"\b(pyjwt|jsonwebtoken|JWT|HTTPBearer|Bearer\s)\b", corpus, re.IGNORECASE):
        auth_mechs.append("Stateless Bearer JWT")
    if re.search(r"\b(bcrypt|argon2|passlib|scrypt)\b", corpus, re.IGNORECASE):
        auth_mechs.append("Password Hashing (bcrypt/argon2)")
    if re.search(r"\b(oauth2|oidc|OpenID)\b", corpus, re.IGNORECASE):
        auth_mechs.append("OAuth2 / OIDC")
    if re.search(r"\b(express-session|CookieAuthentication|SessionMiddleware)\b", corpus, re.IGNORECASE):
        auth_mechs.append("Server/Cookie Session")
    if not auth_mechs:
        auth_mechs.append("None or Custom Authentication Detected")

    # Authorization model
    has_rbac_check = bool(re.search(r"(require_role|has_role|@PreAuthorize|\[Authorize\(Roles|current_user\.role\s*(==|in|!=))", corpus))
    has_role_attr = bool(re.search(r"\brole\b", corpus))
    if has_rbac_check:
        authz_model = "Role-Based Access Control (RBAC Enforced)"
    elif has_role_attr:
        authz_model = "Binary Auth (User Identity Checked; Role Field Stored Without Route-Level RBAC Enforcement)"
    else:
        authz_model = "Binary Authentication / Ownership Checks Only"

    # Session handling
    frontend_files = iter_project_files(repo_root / "frontend" / "src", extensions={".js", ".jsx", ".ts", ".tsx"}) if (repo_root / "frontend" / "src").is_dir() else []
    fe_corpus = "\n".join(read_text_safe(f) for f in frontend_files)
    if "localStorage" in fe_corpus and "Authorization" in fe_corpus:
        session_handling = "Stateless JWT (client-side localStorage + Authorization Bearer header; no server revocation list)"
    elif "HttpOnly" in corpus:
        session_handling = "HttpOnly Session/Token Cookie"
    elif "Stateless Bearer JWT" in auth_mechs:
        session_handling = "Stateless Bearer JWT (client-managed lifecycle)"
    else:
        session_handling = "Stateless / Not Explicitly Configured"

    # Third-party integrations summary
    third_party = sorted(u for u in external_urls if any(k in u.lower() for k in ("mygene", "opentargets", "chembl", "uniprot", "openai", "generativelanguage", "ncbi", "pubmed", "stripe", "twilio", "auth0")))
    if not third_party:
        third_party = sorted(external_urls)[:15]

    return {
        "repository": repo_root.name,
        "scan_root": rel_path(scan_root, repo_root) or ".",
        "primary_language": primary["language"],
        "primary_framework": primary["framework"],
        "detected_frameworks": detected_frameworks,
        "api_architecture": primary["api_architecture"],
        "authentication_mechanisms": auth_mechs,
        "authorization_model": authz_model,
        "databases": _extract_matches(corpus, DATABASE_SIGNATURES) or ["None Detected"],
        "orms_and_drivers": _extract_matches(corpus, ORM_SIGNATURES) or ["None Detected"],
        "api_documentation": sorted(doc_endpoints) or ["None Detected"],
        "middleware": sorted(middlewares) or ["Default Framework Middleware Only"],
        "file_upload_functionality": (
            f"Detected in: {', '.join(sorted(set(file_upload_hits)))}"
            if file_upload_hits
            else "None detected (server-side curated datasets only; no multipart/file upload endpoints)"
        ),
        "session_handling": session_handling,
        "third_party_integrations": third_party,
        "manifests_detected": sorted(set(manifests)),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Auto-detect backend technology stack and architecture.")
    parser.add_argument("--repo", default=".", help="Path to repository root")
    parser.add_argument("--out", default="security-automation/out/backend-inventory.json", help="Output JSON path")
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    inventory = discover_backend_stack(repo)
    write_json(Path(args.out), inventory)
    print(f"[Phase 1] Detected {inventory['primary_framework']} ({inventory['primary_language']}) -> {args.out}")


if __name__ == "__main__":
    main()
