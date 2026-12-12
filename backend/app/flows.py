"""On-demand request-flow generation for one component."""
import asyncio
import logging
from pathlib import Path

from sqlalchemy import select

from . import llm, mermaid, scanner, usage
from .config import settings
from .db import SessionLocal
from .models import Component, Diagram, Repository, now

log = logging.getLogger(__name__)
_tasks: dict[int, asyncio.Task] = {}

PROMPT = """You are tracing one entry point of the code repository in your current working directory.

Entry point:
- kind: {kind}
- name: {name}
- route/topic/schedule: {route}
- declared in: {file}{line}
- handler: {handler}
- note: {description}

Follow the real execution path by reading the code: resolve the handler, follow calls into controllers, services,
repositories/DAOs, injected dependencies and helpers; record database tables read or written (name the table and the
operation), caches, outgoing HTTP/gRPC calls to other services or third parties, messages/events published to a queue
or topic, and jobs enqueued. For asynchronous hops (publish/enqueue) continue into the consumer only if you can find
it in this repository, marking the edge kind "async".

Keep the graph readable: at most {max_nodes} nodes; collapse trivial helpers (loggers, DTO mapping, validation
boilerplate) into the node that uses them. Every node should point to the file and line where it is implemented
whenever it is in this repository (paths relative to the repository root, exactly as they exist). Do not invent
anything you did not see; when a link is probable but cannot be confirmed (dynamic dispatch, reflection, runtime
injection) include it with "confidence": "inferred".

Reply with ONLY one JSON object, no prose:
{{"summary": "2-4 sentences: what the flow does, in order",
  "nodes": [{{"id": "n1", "label": "OrderController.create", "type": "entrypoint|controller|service|repository|database|cache|queue|external|worker|other",
              "file": "src/orders/controller.ts", "line": 42, "summary": "one short sentence"}}],
  "edges": [{{"source": "n1", "target": "n2", "label": "validates + creates", "kind": "sync|async|db|http",
              "confidence": "confirmed|inferred"}}]}}
The first node must be the entry point itself.
"""


def start(component_id: int, cli: str | None, model: str | None) -> None:
    task = asyncio.create_task(generate(component_id, cli, model))
    _tasks[component_id] = task
    task.add_done_callback(lambda _t: _tasks.pop(component_id, None))


def is_running(component_id: int) -> bool:
    return component_id in _tasks


def mark_interrupted() -> None:
    with SessionLocal() as s:
        for d in s.scalars(select(Diagram).where(Diagram.status == "pending")):
            d.status, d.error = "failed", "interrupted by a restart; generate again"
        s.commit()


def request(s, comp: Component, regenerate: bool) -> Diagram | None:
    """Create/reset the diagram row. Returns None when a ready diagram is reused."""
    d = comp.diagram
    if d is not None and d.status == "ready" and not regenerate:
        return None
    if d is None:
        d = Diagram(component_id=comp.id)
        s.add(d)
    d.status, d.error = "pending", None
    return d


async def generate(component_id: int, cli: str | None, model: str | None) -> None:
    with SessionLocal() as s:
        comp = s.get(Component, component_id)
        root = Path(s.get(Repository, comp.repo_id).path)
        repo_id, label = comp.repo_id, f"Diagram: {comp.name}"[:200]
        prompt = PROMPT.format(
            kind=comp.kind, name=comp.name, route=comp.route or "-", file=comp.file,
            line=f":{comp.line}" if comp.line else "", handler=comp.handler or "unknown",
            description=comp.description or "-", max_nodes=settings.max_graph_nodes)
        commit_sha, comp_file = scanner.head_commit(root), comp.file
    try:
        reply = await llm.ask_json(prompt, root, cli, model, ctx=usage.UsageCtx(repo_id, label, "diagram", component_id=component_id))
        graph = mermaid.validate_graph(reply, settings.max_graph_nodes)
        for n in graph["nodes"]:  # a file the model cites but that does not exist is not a source reference
            if n["file"] and not (root / n["file"]).is_file():
                n["file"] = n["line"] = None
        files = {comp_file, *(n["file"] for n in graph["nodes"] if n["file"])}
        hashes = {f: scanner.file_hash(root, f) for f in files}
        diagram = dict(status="ready", summary=str(reply.get("summary") or "")[:2000] or None, graph=graph,
                       mermaid=mermaid.flowchart(graph), file_hashes=hashes, commit_sha=commit_sha, error=None)
    except (llm.LlmError, ValueError) as e:
        diagram = dict(status="failed", error=str(e)[:1500])
    with SessionLocal() as s:
        d = s.scalar(select(Diagram).where(Diagram.component_id == component_id))
        for k, v in diagram.items():
            setattr(d, k, v)
        d.cli, d.model, d.updated_at = cli or settings.cli, model or settings.model, now()
        s.commit()


def is_stale(d: Diagram, root: Path) -> bool:
    """A ready diagram is stale when any file it was built from changed or vanished since."""
    if d.status != "ready" or not d.file_hashes:
        return False
    return any(scanner.file_hash(root, f) != h for f, h in d.file_hashes.items())
