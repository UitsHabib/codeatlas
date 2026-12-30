from datetime import datetime, timezone

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import TypeDecorator

from .db import Base


class UTCDateTime(TypeDecorator):
    """Timestamps are UTC. SQLite stores them naive (no tz), so normalise both ways to stay tz-aware in Python."""
    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is not None and dialect.name == "sqlite" and value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return value

    def process_result_value(self, value, dialect):
        if value is not None and dialect.name == "sqlite" and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value


def now() -> datetime:
    return datetime.now(timezone.utc)


class AIProvider(Base):
    """A user-defined way of launching an AI CLI: an extra account of a built-in kind, or any other CLI."""
    __tablename__ = "ai_providers"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(100))
    kind: Mapped[str] = mapped_column(String(16))  # claude | copilot | opencode | custom
    command: Mapped[str] = mapped_column(Text)
    env: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now)


class AIUsage(Base):
    """AI usage of one CLI call in the CLI's native units (claude/opencode: USD; copilot: AIC and premium requests).

    NULL means "not reported", never zero. A call belongs to a scan batch (scan_id) or a diagram (component_id).
    """
    __tablename__ = "ai_usage"
    id: Mapped[int] = mapped_column(primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repositories.id", ondelete="CASCADE"), index=True)
    scan_id: Mapped[int | None] = mapped_column(ForeignKey("scans.id", ondelete="SET NULL"), index=True)
    component_id: Mapped[int | None] = mapped_column(ForeignKey("components.id", ondelete="SET NULL"), index=True)
    session_label: Mapped[str] = mapped_column(String(200))
    step: Mapped[str | None] = mapped_column(String(48))
    cli: Mapped[str] = mapped_column(String(48))
    model: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16))  # ok | failed | timeout | cancelled
    cost_usd: Mapped[float | None] = mapped_column(Numeric(12, 6, asdecimal=False))
    aic: Mapped[float | None] = mapped_column(Numeric(14, 4, asdecimal=False))
    premium_requests: Mapped[float | None] = mapped_column(Numeric(asdecimal=False))
    input_tokens: Mapped[int | None] = mapped_column(BigInteger)
    output_tokens: Mapped[int | None] = mapped_column(BigInteger)
    cache_read_tokens: Mapped[int | None] = mapped_column(BigInteger)
    cache_write_tokens: Mapped[int | None] = mapped_column(BigInteger)
    usage_source: Mapped[str] = mapped_column(String(16))  # native | partial | unavailable
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now)


class Repository(Base):
    __tablename__ = "repositories"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    path: Mapped[str] = mapped_column(String(1000), unique=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now)


class Scan(Base):
    """One indexing run. status: running | completed | completed_with_errors | failed | interrupted."""
    __tablename__ = "scans"
    id: Mapped[int] = mapped_column(primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repositories.id", ondelete="CASCADE"), index=True)
    mode: Mapped[str] = mapped_column(String(20))  # full | incremental
    status: Mapped[str] = mapped_column(String(30), default="running")
    commit_sha: Mapped[str | None] = mapped_column(String(64))
    cli: Mapped[str | None] = mapped_column(String(40))
    model: Mapped[str | None] = mapped_column(String(100))
    files_total: Mapped[int] = mapped_column(Integer, default=0)
    files_candidate: Mapped[int] = mapped_column(Integer, default=0)
    files_changed: Mapped[int] = mapped_column(Integer, default=0)
    batches_total: Mapped[int] = mapped_column(Integer, default=0)
    batches_done: Mapped[int] = mapped_column(Integer, default=0)
    components_found: Mapped[int] = mapped_column(Integer, default=0)
    tables_found: Mapped[int] = mapped_column(Integer, default=0)
    errors: Mapped[list] = mapped_column(JSON, default=list)
    started_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class SourceFile(Base):
    """`sha1` is the current content hash; `indexed_sha1` is the hash that was last analysed successfully."""
    __tablename__ = "source_files"
    __table_args__ = (UniqueConstraint("repo_id", "path"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repositories.id", ondelete="CASCADE"), index=True)
    path: Mapped[str] = mapped_column(String(1000))
    language: Mapped[str] = mapped_column(String(40))
    size: Mapped[int] = mapped_column(Integer)
    sha1: Mapped[str] = mapped_column(String(40))
    candidate: Mapped[bool] = mapped_column(Boolean, default=False)
    indexed_sha1: Mapped[str | None] = mapped_column(String(40))


class Component(Base):
    """An entry point: api | worker | consumer | scheduler | other."""
    __tablename__ = "components"
    __table_args__ = (UniqueConstraint("repo_id", "key"), Index("ix_components_repo_kind", "repo_id", "kind"))
    id: Mapped[int] = mapped_column(primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repositories.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(20))
    name: Mapped[str] = mapped_column(String(500))
    method: Mapped[str | None] = mapped_column(String(20))
    route: Mapped[str | None] = mapped_column(String(1000))  # URL path, topic, queue or cron expression
    file: Mapped[str] = mapped_column(String(1000))
    line: Mapped[int | None] = mapped_column(Integer)
    handler: Mapped[str | None] = mapped_column(String(500))
    description: Mapped[str | None] = mapped_column(Text)
    first_scan_id: Mapped[int | None] = mapped_column(Integer)
    last_scan_id: Mapped[int | None] = mapped_column(Integer)
    diagram: Mapped["Diagram | None"] = relationship(back_populates="component", cascade="all, delete-orphan", uselist=False)


class Diagram(Base):
    """Request-flow diagram of one component. `graph` is the source of truth; `mermaid` is derived from it.
    `file_hashes` records the content hash of every file the diagram was built from, to detect staleness."""
    __tablename__ = "diagrams"
    id: Mapped[int] = mapped_column(primary_key=True)
    component_id: Mapped[int] = mapped_column(ForeignKey("components.id", ondelete="CASCADE"), unique=True)
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending | ready | failed
    summary: Mapped[str | None] = mapped_column(Text)
    graph: Mapped[dict | None] = mapped_column(JSON)
    mermaid: Mapped[str | None] = mapped_column(Text)
    file_hashes: Mapped[dict | None] = mapped_column(JSON)
    commit_sha: Mapped[str | None] = mapped_column(String(64))
    cli: Mapped[str | None] = mapped_column(String(40))
    model: Mapped[str | None] = mapped_column(String(100))
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now, onupdate=now)
    component: Mapped[Component] = relationship(back_populates="diagram")


class DbTable(Base):
    """`definitions` maps a source file to what that file says about the table, so a changed file can be re-analysed
    without losing what other files (e.g. a migration vs. an ORM model) contribute:
    {file: {"line": int, "columns": [...], "relations": [...]}}."""
    __tablename__ = "db_tables"
    __table_args__ = (UniqueConstraint("repo_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repositories.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(300))
    description: Mapped[str | None] = mapped_column(Text)
    definitions: Mapped[dict] = mapped_column(JSON, default=dict)
