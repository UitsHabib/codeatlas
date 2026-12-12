"""Scan orchestration: walk the repo, send changed candidate files to the LLM in batches, persist the catalog.

Re-scans are incremental by default: a file is re-analysed only when its content hash differs from the hash that was
last analysed successfully. Whatever a file contributed before (entry points, table definitions) is replaced by what
it contributes now, so removed endpoints disappear while the diagrams of unchanged ones are kept."""
import asyncio
import logging
from pathlib import Path

from sqlalchemy import delete, select

from . import discovery, llm, scanner, usage
from .config import settings
from .db import SessionLocal
from .models import Component, DbTable, Repository, Scan, SourceFile, now

log = logging.getLogger(__name__)
_tasks: dict[int, asyncio.Task] = {}


def start(scan_id: int) -> None:
    task = asyncio.create_task(run_scan(scan_id))
    _tasks[scan_id] = task
    task.add_done_callback(lambda _t: _tasks.pop(scan_id, None))


def is_running(scan_id: int) -> bool:
    return scan_id in _tasks


def mark_interrupted() -> None:
    """Startup: scans left 'running' by a previous process cannot be resumed from memory."""
    with SessionLocal() as s:
        for scan in s.scalars(select(Scan).where(Scan.status == "running")):
            scan.status, scan.finished_at = "interrupted", now()
        s.commit()


def _apply(s, repo_id: int, scan_id: int, files: list[str], found: discovery.Found) -> tuple[int, int]:
    """Replace what `files` contribute with `found`. Returns (components, tables) seen."""
    keys = {c["key"] for c in found.components}
    existing = {c.key: c for c in s.scalars(select(Component).where(Component.repo_id == repo_id))}
    for key, comp in existing.items():
        if comp.file in files and key not in keys:
            s.delete(comp)
    for c in found.components:
        row = existing.get(c["key"])
        if row is None:
            row = Component(repo_id=repo_id, first_scan_id=scan_id, **{k: v for k, v in c.items()})
            s.add(row)
        else:
            for k, v in c.items():
                setattr(row, k, v)
        row.last_scan_id = scan_id

    tables = {discovery.table_key(t.name): t for t in s.scalars(select(DbTable).where(DbTable.repo_id == repo_id))}
    touched: set[str] = set()
    for t in found.tables:
        k = discovery.table_key(t["name"])
        row = tables.get(k)
        if row is None:
            row = DbTable(repo_id=repo_id, name=t["name"], definitions={})
            s.add(row)
            tables[k] = row
        defs = dict(row.definitions or {})
        defs[t["file"]] = {"line": t["line"], "columns": t["columns"], "relations": t["relations"]}
        row.definitions = defs
        row.description = row.description or t["description"]
        touched.add(k)
    for k, row in list(tables.items()):
        if k in touched:
            continue
        defs = {f: d for f, d in (row.definitions or {}).items() if f not in files}
        if defs != (row.definitions or {}):
            if defs:
                row.definitions = defs
            else:
                s.delete(row)
    return len(found.components), len(found.tables)


async def _analyse_batch(repo: Path, batch: list[scanner.FileInfo], cli: str | None, model: str | None,
                         ctx: usage.UsageCtx | None = None) -> discovery.Found:
    paths = [f.path for f in batch]
    last: Exception | None = None
    for attempt in range(1, 3):
        try:
            reply = await llm.ask_json(discovery.build_prompt(paths), repo, cli, model, ctx=ctx and ctx.at(f"{ctx.step} · try {attempt}"))
            return discovery.parse(reply, set(paths))
        except llm.LlmError as e:
            last = e
    raise last  # type: ignore[misc]


async def run_scan(scan_id: int) -> None:
    try:
        await _run(scan_id)
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001 - a scan must always end in a terminal state
        log.exception("scan %s failed", scan_id)
        with SessionLocal() as s:
            scan = s.get(Scan, scan_id)
            scan.status, scan.finished_at = "failed", now()
            scan.errors = [*scan.errors, {"batch": None, "error": str(e)[:1000]}]
            s.commit()


async def _run(scan_id: int) -> None:
    with SessionLocal() as s:
        scan = s.get(Scan, scan_id)
        repo = s.get(Repository, scan.repo_id)
        root, repo_id, mode, cli, model = Path(repo.path), repo.id, scan.mode, scan.cli, scan.model
        scan.commit_sha = scanner.head_commit(root)
        s.commit()

    infos = await asyncio.to_thread(scanner.analyse, root)
    by_path = {f.path: f for f in infos}

    with SessionLocal() as s:
        rows = {r.path: r for r in s.scalars(select(SourceFile).where(SourceFile.repo_id == repo_id))}
        gone = [p for p in rows if p not in by_path]
        for f in infos:
            r = rows.get(f.path)
            if r is None:
                r = SourceFile(repo_id=repo_id, path=f.path, language=f.language, size=f.size, sha1=f.sha1,
                               candidate=f.candidate)
                s.add(r)
            else:
                r.language, r.size, r.sha1, r.candidate = f.language, f.size, f.sha1, f.candidate
        if gone:  # files that disappeared (or stopped being candidates) take their entry points and tables with them
            _apply(s, repo_id, scan_id, set(gone), discovery.Found())
            s.execute(delete(SourceFile).where(SourceFile.repo_id == repo_id, SourceFile.path.in_(gone)))
        stale = [p for p, f in by_path.items() if not f.candidate and rows.get(p) and rows[p].indexed_sha1]
        if stale:
            _apply(s, repo_id, scan_id, set(stale), discovery.Found())
            for p in stale:
                rows[p].indexed_sha1 = None
        todo = [f for f in infos if f.candidate and (mode == "full" or rows.get(f.path) is None
                                                      or rows[f.path].indexed_sha1 != f.sha1)]
        batch_list = scanner.batches(todo)
        scan = s.get(Scan, scan_id)
        scan.files_total, scan.files_candidate = len(infos), sum(f.candidate for f in infos)
        scan.files_changed, scan.batches_total = len(todo), len(batch_list)
        s.commit()

    lock = asyncio.Lock()

    async def one(i: int, batch: list[scanner.FileInfo]) -> None:
        paths = [f.path for f in batch]
        try:
            found = await _analyse_batch(root, batch, cli, model, usage.UsageCtx(repo_id, f"Scan #{scan_id}", scan_id=scan_id).at(f"batch {i + 1}"))
            err = None
        except llm.LlmError as e:
            found, err = None, str(e)[:1000]
        async with lock:
            with SessionLocal() as s:
                scan = s.get(Scan, scan_id)
                if found is not None:
                    n_c, n_t = _apply(s, repo_id, scan_id, set(paths), found)
                    scan.components_found += n_c
                    scan.tables_found += n_t
                    for r in s.scalars(select(SourceFile).where(SourceFile.repo_id == repo_id,
                                                                SourceFile.path.in_(paths))):
                        r.indexed_sha1 = r.sha1
                else:
                    scan.errors = [*scan.errors, {"batch": i, "files": paths, "error": err}]
                scan.batches_done += 1
                s.commit()

    await asyncio.gather(*(one(i, b) for i, b in enumerate(batch_list)))

    with SessionLocal() as s:
        scan = s.get(Scan, scan_id)
        scan.status = "completed_with_errors" if scan.errors else "completed"
        scan.finished_at = now()
        s.commit()
