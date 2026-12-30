"""One-off copy of every CodeAtlas row from Postgres into the SQLite database, preserving ids.

Usage (from backend/):
    CA_SOURCE_DATABASE_URL=postgresql+psycopg://ca:ca@127.0.0.1:5436/ca uv run python scripts/migrate_from_postgres.py

Target is whatever CA_DATABASE_URL resolves to (default: the SQLite DB in the per-user data dir),
which must already be migrated to the current schema (`uv run alembic upgrade head`).
"""
import os
import sys
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import create_engine, func, select

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import models  # noqa: F401,E402  (populates Base.metadata)
from app.config import settings  # noqa: E402
from app.db import Base  # noqa: E402

SOURCE_URL = os.environ.get("CA_SOURCE_DATABASE_URL", "postgresql+psycopg://ca:ca@127.0.0.1:5436/ca")


def normalise(value):
    """Repr-stable value for cross-engine comparison."""
    if isinstance(value, datetime):
        if value.tzinfo is None:  # SQLite target stored naive UTC
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat(timespec="microseconds")
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {k: normalise(v) for k, v in value.items()}
    if isinstance(value, list):
        return [normalise(v) for v in value]
    return value


def fetch(engine, table):
    with engine.connect() as conn:
        rows = conn.execute(select(table).order_by(table.c.id)).mappings().all()
    return [dict(row) for row in rows]


def snapshot(engine, table):
    """Normalised rows for cross-engine comparison."""
    return [{c.name: normalise(row[c.name]) for c in table.columns} for row in fetch(engine, table)]


def main() -> None:
    src = create_engine(SOURCE_URL)
    dst = create_engine(settings.database_url)
    if dst.dialect.name != "sqlite":
        sys.exit(f"target must be SQLite, got {settings.database_url}")

    with dst.connect() as conn:
        existing = {t.name: conn.execute(select(func.count()).select_from(t)).scalar() for t in Base.metadata.sorted_tables}
    non_empty = {name: n for name, n in existing.items() if n}
    if non_empty:
        sys.exit(f"target database is not empty: {non_empty}")

    total = 0
    with dst.begin() as conn:
        for table in Base.metadata.sorted_tables:
            rows = fetch(src, table)
            if rows:
                conn.execute(table.insert(), rows)
            total += len(rows)
            print(f"{table.name}: {len(rows)} rows")

    # verify every row of every table survived unchanged
    for table in Base.metadata.sorted_tables:
        assert snapshot(src, table) == snapshot(dst, table), f"mismatch in {table.name}"
    print(f"OK: {total} rows copied and verified identical")


if __name__ == "__main__":
    main()
