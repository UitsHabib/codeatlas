import os
import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import Literal
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import flows, llm, mermaid, providers, scan as scanner_run, scanner, usage
from .migrate import run_migrations
from .config import settings
from .db import SessionLocal
from .models import AIProvider, AIUsage, Component, DbTable, Diagram, Repository, Scan, now


@asynccontextmanager
async def lifespan(_app: FastAPI):
    run_migrations()
    scanner_run.mark_interrupted()
    flows.mark_interrupted()
    yield


app = FastAPI(title="CodeAtlas", lifespan=lifespan)


def db():
    with SessionLocal() as s:
        yield s


class RepoIn(BaseModel):
    path: str
    name: str | None = None


class ScanIn(BaseModel):
    mode: str = "incremental"  # full | incremental
    cli: str | None = None
    model: str | None = None


class DiagramIn(BaseModel):
    regenerate: bool = False
    cli: str | None = None
    model: str | None = None


class DiagramsIn(DiagramIn):
    component_ids: list[int]


class ProviderIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    kind: Literal["claude", "copilot", "opencode", "custom"]
    command: str = Field(min_length=1, max_length=2000)
    env: dict[str, str] = Field(default_factory=dict)


def _check_cli(cli: str | None) -> None:
    if cli and not providers.exists(cli):
        raise HTTPException(422, f"unknown AI provider: {cli}")


def _check_command(command: str) -> None:
    try:
        ok = bool(providers.split_command(command))
    except ValueError:
        ok = False
    if not ok:
        raise HTTPException(422, "command could not be parsed")


def _provider_row(s: Session, key: str) -> AIProvider:
    row = s.scalar(select(AIProvider).where(AIProvider.key == key))
    if row is None:
        raise HTTPException(404, "AI provider not found")
    return row


def _unique_key(s: Session, name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:34] or "provider"
    key, n = base, 1
    while key in providers.BUILTIN_KEYS or s.scalar(select(AIProvider.id).where(AIProvider.key == key)):
        n += 1
        key = f"{base}-{n}"
    return key


def _repo(s: Session, repo_id: int) -> Repository:
    repo = s.get(Repository, repo_id)
    if repo is None:
        raise HTTPException(404, "repository not found")
    return repo


def _scan_out(sc: Scan) -> dict:
    return {c.name: getattr(sc, c.name) for c in Scan.__table__.columns}


def _diagram_state(comp: Component, root: Path) -> dict | None:
    d = comp.diagram
    if d is None:
        return None
    status = "pending" if d.status == "pending" and flows.is_running(comp.id) else d.status
    return {"id": d.id, "status": status, "stale": flows.is_stale(d, root), "error": d.error,
            "updated_at": d.updated_at, "commit_sha": d.commit_sha}


def _component_out(comp: Component, root: Path) -> dict:
    return {"id": comp.id, "kind": comp.kind, "name": comp.name, "method": comp.method, "route": comp.route,
            "file": comp.file, "line": comp.line, "handler": comp.handler, "description": comp.description,
            "diagram": _diagram_state(comp, root)}


@app.get("/api/ai-providers")
def list_ai_providers():
    return {"default": settings.cli, "providers": providers.list_providers()}


@app.post("/api/ai-providers", status_code=201)
def create_ai_provider(body: ProviderIn, s: Session = Depends(db)):
    _check_command(body.command)
    row = AIProvider(key=_unique_key(s, body.name), name=body.name, kind=body.kind, command=body.command, env=body.env)
    s.add(row)
    s.commit()
    return providers.row_entry(row)


@app.put("/api/ai-providers/{key}")
def update_ai_provider(key: str, body: ProviderIn, s: Session = Depends(db)):
    _check_command(body.command)
    row = _provider_row(s, key)
    row.name, row.kind, row.command, row.env = body.name, body.kind, body.command, body.env
    s.commit()
    return providers.row_entry(row)


@app.delete("/api/ai-providers/{key}", status_code=204)
def delete_ai_provider(key: str, s: Session = Depends(db)):
    s.delete(_provider_row(s, key))
    s.commit()


@app.post("/api/ai-providers/{key}/test")
async def test_ai_provider(key: str, s: Session = Depends(db)):
    if key not in providers.BUILTIN_KEYS:
        _provider_row(s, key)
    try:
        reply = await llm.run_prompt("Reply with the single word OK.", Path.cwd(), key, None, timeout_s=90)
    except Exception as exc:
        return {"ok": False, "output": None, "error": str(exc)[:500]}
    return {"ok": True, "output": reply.strip()[:500], "error": None}


@app.get("/api/health")
def health():
    return {"ok": True, "cli": settings.cli, "model": settings.model}


@app.get("/api/fs/dirs")
def list_dirs(path: str | None = None):
    """List subfolders for the in-app folder browser. Paths are on the machine running the backend."""
    target = Path(os.path.expanduser(path)).expanduser() if path else Path.home()
    try:
        target = target.resolve()
        if not target.is_dir():
            raise HTTPException(422, f"{target} is not a directory")
        entries = list(target.iterdir())
    except PermissionError:
        raise HTTPException(403, f"permission denied: {target}")
    except OSError as exc:
        raise HTTPException(422, str(exc)[:500])
    dirs = []
    for child in entries:
        if child.name.startswith("."):
            continue
        try:
            if child.is_dir():
                dirs.append({"name": child.name, "path": str(child), "git": (child / ".git").exists()})
        except OSError:
            continue
    dirs.sort(key=lambda d: d["name"].lower())
    return {"path": str(target), "parent": str(target.parent) if target.parent != target else None,
            "home": str(Path.home()), "is_git": (target / ".git").exists(), "dirs": dirs}


# ---- repositories ---------------------------------------------------------------------------------------------------

@app.get("/api/repos")
def list_repos(s: Session = Depends(db)):
    out = []
    repos = s.scalars(select(Repository).order_by(Repository.name)).all()
    spend = usage.summaries(AIUsage.repo_id, [r.id for r in repos])
    for r in repos:
        last = s.scalar(select(Scan).where(Scan.repo_id == r.id).order_by(Scan.id.desc()).limit(1))
        out.append({"id": r.id, "name": r.name, "path": r.path, "exists": Path(r.path).is_dir(),
                    "components": s.scalar(select(func.count()).select_from(Component).where(Component.repo_id == r.id)),
                    "tables": s.scalar(select(func.count()).select_from(DbTable).where(DbTable.repo_id == r.id)),
                    "last_scan": _scan_out(last) if last else None, "usage": spend.get(r.id)})
    return out


@app.post("/api/repos", status_code=201)
def add_repo(body: RepoIn, s: Session = Depends(db)):
    path = Path(os.path.expanduser(body.path.strip())).resolve()
    if not path.is_dir():
        raise HTTPException(422, f"{path} is not a directory")
    if s.scalar(select(Repository).where(Repository.path == str(path))):
        raise HTTPException(409, "repository already added")
    repo = Repository(name=(body.name or path.name).strip() or path.name, path=str(path))
    s.add(repo)
    s.commit()
    return {"id": repo.id, "name": repo.name, "path": repo.path}


@app.get("/api/repos/{repo_id}")
def get_repo(repo_id: int, s: Session = Depends(db)):
    r = _repo(s, repo_id)
    counts = dict(s.execute(select(Component.kind, func.count()).where(Component.repo_id == r.id).group_by(Component.kind)).all())
    return {"id": r.id, "name": r.name, "path": r.path, "exists": Path(r.path).is_dir(), "kinds": counts,
            "tables": s.scalar(select(func.count()).select_from(DbTable).where(DbTable.repo_id == r.id)),
            "head": scanner.head_commit(Path(r.path))}


@app.delete("/api/repos/{repo_id}", status_code=204)
def delete_repo(repo_id: int, s: Session = Depends(db)):
    r = _repo(s, repo_id)
    if s.scalar(select(Scan).where(Scan.repo_id == r.id, Scan.status == "running")):
        raise HTTPException(409, "a scan is running")
    for comp in s.scalars(select(Component).where(Component.repo_id == r.id)):
        s.delete(comp)
    s.flush()
    s.delete(r)
    s.commit()


# ---- scans ----------------------------------------------------------------------------------------------------------

# async: these start asyncio tasks, which needs the running event loop (sync endpoints run in a thread pool)
@app.post("/api/repos/{repo_id}/scans", status_code=202)
async def start_scan(repo_id: int, body: ScanIn, s: Session = Depends(db)):
    r = _repo(s, repo_id)
    _check_cli(body.cli)
    if body.mode not in ("full", "incremental"):
        raise HTTPException(422, "mode must be full or incremental")
    if not Path(r.path).is_dir():
        raise HTTPException(422, f"{r.path} no longer exists")
    if s.scalar(select(Scan).where(Scan.repo_id == r.id, Scan.status == "running")):
        raise HTTPException(409, "a scan is already running")
    sc = Scan(repo_id=r.id, mode=body.mode, cli=body.cli or settings.cli, model=body.model or settings.model)
    s.add(sc)
    s.commit()
    scanner_run.start(sc.id)
    return _scan_out(sc)


@app.get("/api/repos/{repo_id}/scans")
def list_scans(repo_id: int, s: Session = Depends(db)):
    _repo(s, repo_id)
    scans = s.scalars(select(Scan).where(Scan.repo_id == repo_id).order_by(Scan.id.desc()).limit(30)).all()
    spend = usage.summaries(AIUsage.scan_id, [x.id for x in scans])
    return [{**_scan_out(x), "usage": spend.get(x.id)} for x in scans]


@app.get("/api/repos/{repo_id}/cost")
def repo_cost(repo_id: int, s: Session = Depends(db)):
    _repo(s, repo_id)
    return usage.cost(repo_id=repo_id)


@app.get("/api/components/{component_id}/cost")
def component_cost(component_id: int, s: Session = Depends(db)):
    if s.get(Component, component_id) is None:
        raise HTTPException(404, "entry point not found")
    return usage.cost(component_id=component_id)


@app.get("/api/scans/{scan_id}")
def get_scan(scan_id: int, s: Session = Depends(db)):
    sc = s.get(Scan, scan_id)
    if sc is None:
        raise HTTPException(404, "scan not found")
    return _scan_out(sc)


# ---- entry points + flow diagrams -----------------------------------------------------------------------------------

@app.get("/api/repos/{repo_id}/components")
def list_components(repo_id: int, q: str = "", kind: list[str] = Query(default=[]), diagram: str = "",
                    limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0), s: Session = Depends(db)):
    r = _repo(s, repo_id)
    root = Path(r.path)
    stmt = select(Component).where(Component.repo_id == repo_id)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(func.lower(Component.name + " " + func.coalesce(Component.route, "") + " " + Component.file
                                     + " " + func.coalesce(Component.handler, "")).like(like))
    if kind:
        stmt = stmt.where(Component.kind.in_(kind))
    if diagram == "none":
        stmt = stmt.where(~select(Diagram.id).where(Diagram.component_id == Component.id).exists())
    elif diagram in ("pending", "ready", "failed"):
        stmt = stmt.where(select(Diagram.id).where(Diagram.component_id == Component.id, Diagram.status == diagram).exists())
    elif diagram:
        raise HTTPException(422, "diagram must be none, pending, ready or failed")
    total = s.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = s.scalars(stmt.order_by(Component.kind, Component.file, Component.line, Component.id).limit(limit).offset(offset)).all()
    return {"total": total, "items": [_component_out(c, root) for c in rows]}


def _component(s: Session, component_id: int) -> tuple[Component, Path]:
    c = s.get(Component, component_id)
    if c is None:
        raise HTTPException(404, "entry point not found")
    return c, Path(s.get(Repository, c.repo_id).path)


@app.post("/api/components/{component_id}/diagram", status_code=202)
async def generate_diagram(component_id: int, body: DiagramIn, s: Session = Depends(db)):
    comp, root = _component(s, component_id)
    _check_cli(body.cli)
    if flows.is_running(comp.id):
        return _diagram_state(comp, root)
    if flows.request(s, comp, body.regenerate) is None:
        return _diagram_state(comp, root)
    s.commit()
    flows.start(comp.id, body.cli, body.model)
    s.refresh(comp)
    return _diagram_state(comp, root)


@app.post("/api/repos/{repo_id}/diagrams", status_code=202)
async def generate_diagrams(repo_id: int, body: DiagramsIn, s: Session = Depends(db)):
    _repo(s, repo_id)
    _check_cli(body.cli)
    started = []
    for cid in dict.fromkeys(body.component_ids):
        comp = s.get(Component, cid)
        if comp is None or comp.repo_id != repo_id or flows.is_running(cid):
            continue
        if flows.request(s, comp, body.regenerate) is not None:
            s.commit()
            flows.start(cid, body.cli, body.model)
            started.append(cid)
    return {"started": started}


@app.get("/api/components/{component_id}/diagram")
def get_diagram(component_id: int, s: Session = Depends(db)):
    comp, root = _component(s, component_id)
    d = comp.diagram
    if d is None:
        raise HTTPException(404, "no diagram requested for this entry point yet")
    return {"component": _component_out(comp, root), "summary": d.summary, "graph": d.graph, "mermaid": d.mermaid,
            "cli": d.cli, "model": d.model, **(_diagram_state(comp, root) or {})}


@app.get("/api/repos/{repo_id}/source")
def source(repo_id: int, file: str, line: int | None = None, context: int = Query(30, ge=0, le=300), s: Session = Depends(db)):
    root = Path(_repo(s, repo_id).path).resolve()
    path = (root / file).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(404, "file not found in repository")
    lines = path.read_text(errors="replace").splitlines()
    if line:
        start, end = max(1, line - context), min(len(lines), line + context)
    else:
        start, end = 1, min(len(lines), 2 * context + 1)
    return {"file": file, "start": start, "end": end, "line": line, "total_lines": len(lines),
            "code": "\n".join(lines[start - 1:end])}


# ---- database -------------------------------------------------------------------------------------------------------

def _tables(s: Session, repo_id: int) -> list[dict]:
    return [mermaid.merged_table(t) for t in s.scalars(select(DbTable).where(DbTable.repo_id == repo_id).order_by(DbTable.name))]


@app.get("/api/repos/{repo_id}/tables")
def list_tables(repo_id: int, q: str = "", s: Session = Depends(db)):
    _repo(s, repo_id)
    tables = _tables(s, repo_id)
    degree: dict[str, int] = {}
    for r in mermaid.relationships(tables):
        for n in (r["child"], r["parent"]):
            degree[n] = degree.get(n, 0) + 1
    return [{"name": t["name"], "columns": len(t["columns"]), "relations": degree.get(t["name"], 0), "files": t["files"],
             "description": t["description"]} for t in tables if q.lower() in t["name"].lower()]


@app.get("/api/repos/{repo_id}/er")
def er(repo_id: int, tables: list[str] = Query(default=[]), depth: int = Query(1, ge=0, le=5), columns: bool = True,
       s: Session = Depends(db)):
    _repo(s, repo_id)
    every = _tables(s, repo_id)
    if not every:
        raise HTTPException(404, "no tables discovered yet; run a scan")
    chosen, truncated = every, False
    if tables:
        chosen = mermaid.select_tables(every, tables, depth)
        if not chosen:
            raise HTTPException(404, "none of the requested tables exist")
    elif len(every) > settings.max_er_tables:
        by_degree: dict[str, int] = {}
        for r in mermaid.relationships(every):
            for n in (r["child"], r["parent"]):
                by_degree[n] = by_degree.get(n, 0) + 1
        keep = {n for n, _ in sorted(by_degree.items(), key=lambda kv: -kv[1])[: settings.max_er_tables]}
        chosen, truncated = [t for t in every if t["name"] in keep], True
    return {"mermaid": mermaid.er_diagram(chosen, columns), "tables": [t["name"] for t in chosen],
            "table_defs": [{"name": t["name"], "description": t["description"], "columns": t["columns"]} for t in chosen],
            "total_tables": len(every), "truncated": truncated,
            "relationships": mermaid.relationships(chosen)}


@app.get("/api/repos/{repo_id}/tables/{name}")
def get_table(repo_id: int, name: str, s: Session = Depends(db)):
    _repo(s, repo_id)
    tables = _tables(s, repo_id)
    t = next((t for t in tables if t["name"].lower() == name.lower()), None)
    if t is None:
        raise HTTPException(404, "table not found")
    return {**t, "relationships": [r for r in mermaid.relationships(tables) if name.lower() in (r["child"].lower(), r["parent"].lower())]}


# ---- packaged frontend (Electron passes CA_STATIC_DIR; dev uses the Vite server) -------------------------------------

def _mount_static() -> None:
    static = os.environ.get("CA_STATIC_DIR")
    if not static:
        return
    dist = Path(static).resolve()
    if not (dist / "index.html").is_file():
        return
    assets = dist / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(404, "Not found")
        candidate = (dist / full_path).resolve()
        if candidate.is_relative_to(dist) and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(dist / "index.html")


_mount_static()
