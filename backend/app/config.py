from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CA_", env_file=".env")

    database_url: str = "postgresql+psycopg://ca:ca@127.0.0.1:5434/ca"
    cli: str = "copilot"  # CA_CLI: claude | copilot
    model: str | None = None  # CA_MODEL: passed as --model; unset = the CLI's default
    claude_bin: str = "claude"
    copilot_bin: str = "copilot"
    llm_timeout_s: int = 900
    max_concurrent_llm: int = 3
    batch_max_files: int = 10
    batch_max_bytes: int = 80_000  # sum of file sizes per discovery batch
    max_file_bytes: int = 300_000  # larger files are never sent to the LLM
    max_graph_nodes: int = 60
    max_er_tables: int = 120  # whole-database ER diagrams are capped; use a focused table + depth beyond this


settings = Settings()
