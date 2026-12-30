from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import StaticPool

from .config import settings

url = make_url(settings.database_url)

if url.get_backend_name() == "sqlite":
    is_memory = not url.database or url.database == ":memory:"
    if not is_memory:
        Path(url.database).expanduser().parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(
        settings.database_url,
        connect_args={"check_same_thread": False},
        **({"poolclass": StaticPool} if is_memory else {}),
    )

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_conn, _record):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")  # ON DELETE CASCADE is a no-op otherwise
        cur.execute("PRAGMA busy_timeout=5000")  # wait for the background job's write instead of failing
        if not is_memory:
            cur.execute("PRAGMA journal_mode=WAL")  # readers never block the scan/diagram writer
            cur.execute("PRAGMA synchronous=NORMAL")
        cur.close()
else:
    engine = create_engine(settings.database_url, pool_pre_ping=True)

SessionLocal = sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass
