"""Run Alembic migrations in-process so a packaged app can upgrade its database on launch."""
import logging
import os
from pathlib import Path

from .config import settings

log = logging.getLogger(__name__)


def migrations_dir() -> Path:
    env = os.environ.get("CA_MIGRATIONS_DIR")
    if env:
        return Path(env)
    return Path(__file__).resolve().parent.parent / "migrations"


def run_migrations() -> None:
    url = settings.database_url
    # In-memory test databases are created from the models directly; Alembic opens its own connection.
    if url.startswith("sqlite") and (":memory:" in url or url.rstrip("/") == "sqlite+pysqlite:"):
        return
    directory = migrations_dir()
    if not directory.is_dir():
        log.warning("migrations directory not found at %s; skipping migrations", directory)
        return
    from alembic import command
    from alembic.config import Config

    cfg = Config()
    cfg.set_main_option("script_location", str(directory))
    cfg.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    command.upgrade(cfg, "head")
