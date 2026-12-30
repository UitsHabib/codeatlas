import sys
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def default_database_path() -> Path:
    """Per-user data directory. The app bundle is read-only (and signed), so the DB lives here."""
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "CodeAtlas" / "codeatlas.db"
    return Path.home() / ".local" / "share" / "codeatlas" / "codeatlas.db"


def default_database_url() -> str:
    return f"sqlite+pysqlite:///{default_database_path()}"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CA_", env_file=".env")

    database_url: str = Field(default_factory=default_database_url)
    cli: str = "copilot"  # CA_CLI: claude | copilot | opencode
    model: str | None = None  # CA_MODEL: passed as --model; unset = the CLI's default
    claude_bin: str = "claude"
    copilot_bin: str = "copilot"
    opencode_bin: str = "opencode"
    llm_timeout_s: int = 900
    max_concurrent_llm: int = 3
    batch_max_files: int = 10
    batch_max_bytes: int = 80_000  # sum of file sizes per discovery batch
    max_file_bytes: int = 300_000  # larger files are never sent to the LLM
    max_graph_nodes: int = 60
    max_er_tables: int = 120  # whole-database ER diagrams are capped; use a focused table + depth beyond this


settings = Settings()
