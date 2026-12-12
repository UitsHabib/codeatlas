import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import flows, mermaid, scan as scanner_run, scanner
from .config import settings
from .db import SessionLocal
from .models import Component, DbTable, Diagram, Repository, Scan, now


@asynccontextmanager
async def lifespan(_app: FastAPI):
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


@app.get("/api/health")
def health():
    return {"ok": True, "cli": settings.cli, "model": settings.model}


# ---- repositories ---------------------------------------------------------------------------------------------------

@app.get("/api/repos")
def list_repos(s: Session = Depends(db)):
    out = []
    for r in s.scalars(select(Repository).order_by(Repository.name)):
        last = s.scalar(select(Scan).where(Scan.repo_id == r.id).order_by(Scan.id.desc()).limit(1))
        out.append({"id": r.id, "name": r.name, "path": r.path, "exists": Path(r.path).is_dir(),
                    "components": s.scalar(select(func.count()).select_from(Component).where(Component.repo_id == r.id)),
                    "tables": s.scalar(select(func.count()).select_from(DbTable).where(DbTable.repo_id == r.id)),
                    "last_scan": _scan_out(last) if last else None})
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
    return [_scan_out(x) for x in s.scalars(select(Scan).where(Scan.repo_id == repo_id).order_by(Scan.id.desc()).limit(30))]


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
