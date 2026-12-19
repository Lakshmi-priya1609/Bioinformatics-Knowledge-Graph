from functools import lru_cache
from pathlib import Path
from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Application settings loaded from environment variables and .env."""

    app_name: str = "AI Knowledge Graph for Gene-Disease-Drug Networks"
    app_version: str = "0.3.0"
    environment: str = "development"
    debug: bool = False
    host: str = "127.0.0.1"
    port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    log_level: str = "INFO"

    # Neo4j connection settings (supports both NEO4J_USER and AuraDB's NEO4J_USERNAME)
    neo4j_uri: str = "bolt://127.0.0.1:7687"
    neo4j_user: str = Field(
        default="neo4j",
        validation_alias=AliasChoices("NEO4J_USER", "NEO4J_USERNAME"),
    )
    neo4j_password: str = ""
    neo4j_database: str = "neo4j"

    # PostgreSQL & MongoDB & JWT authentication settings
    database_url: str = ""
    mongodb_uri: str = ""
    mongodb_database: str = "biograph_ai"
    jwt_secret_key: str = ""
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 120

    # Optional LLM API settings (OpenAI-compatible or Gemini; leave key blank to use local evidence synthesizer)
    llm_provider: str = "none"
    llm_api_key: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_model: str = "gpt-4o-mini"

    # Security / rate limiting
    rate_limit_per_minute: int = 120
    auth_rate_limit_per_minute: int = 30

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins_list(self) -> list[str]:
        """Parse comma-separated CORS origins into a clean list."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def is_neo4j_configured(self) -> bool:
        """Return True when Neo4j URI and password are provided."""
        return bool(self.neo4j_uri.strip() and self.neo4j_password.strip())

    @property
    def is_postgres_configured(self) -> bool:
        """Return True when DATABASE_URL is configured."""
        return bool(self.database_url.strip())

    @property
    def is_mongodb_configured(self) -> bool:
        """Return True when MONGODB_URI is configured."""
        return bool(self.mongodb_uri.strip())


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
