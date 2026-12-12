"""LLM discovery of entry points and database schema for a batch of files, plus validation of the reply."""
import hashlib
import re
from dataclasses import dataclass, field

KINDS = {"api", "worker", "consumer", "scheduler", "other"}

PROMPT = """You are cataloguing the architecture of the code repository in your current working directory.
Read ONLY the files listed below (open each with your file tools; other files only if strictly needed to resolve a
route prefix, a base path or a table name) and extract:

1. entry_points: every place where execution can start from outside the code's own call stack:
   - "api": HTTP/REST/GraphQL/gRPC/WebSocket endpoint. Give the full route incl. any router/controller prefix you can
     see, and the HTTP method (GRAPHQL/GRPC/WS for those).
   - "worker": background job processor (Celery/Sidekiq/Bull/queue worker, Temporal/Airflow task, goroutine loop...).
   - "consumer": message/event consumer (Kafka, RabbitMQ, SQS, Pub/Sub, NATS, webhooks-from-queue...). route = topic/queue.
   - "scheduler": cron / scheduled job. route = the schedule expression if visible.
   - "other": CLI commands or other triggers worth knowing.
2. tables: every database table/collection defined or altered here (ORM models, migrations, DDL, schema files), with
   its columns, primary keys and foreign keys. Use the real table name, not the class name, when you can tell.

Rules: report only what is actually in these files; do not invent. Prefer the exact line of the declaration. Skip
tests, mocks and commented-out code. One entry per endpoint/handler. If nothing is found return empty lists.

Reply with ONLY one JSON object, no prose:
{{"entry_points": [{{"kind": "api", "method": "POST", "route": "/api/orders", "name": "create order",
   "handler": "OrderController.create", "file": "src/orders/controller.ts", "line": 42,
   "description": "one short sentence"}}],
  "tables": [{{"name": "orders", "file": "db/migrations/001.sql", "line": 10, "description": "optional",
   "columns": [{{"name": "id", "type": "bigint", "pk": true, "nullable": false, "unique": false,
                "fk": null}}, {{"name": "user_id", "type": "bigint", "pk": false, "fk": {{"table": "users", "column": "id"}}}}],
   "relations": [{{"from_column": "user_id", "to_table": "users", "to_column": "id", "cardinality": "many-to-one",
                  "inferred": false}}]}}]}}
"relations" is only for relationships that are NOT a foreign-key column above (ORM associations, join tables, logical
references without a constraint); mark those inferred=true when the code does not state them outright.

Files (paths relative to the repository root):
{files}
"""


@dataclass
class Found:
    components: list[dict] = field(default_factory=list)
    tables: list[dict] = field(default_factory=list)


def build_prompt(paths: list[str]) -> str:
    return PROMPT.format(files="\n".join(f"- {p}" for p in paths))


def component_key(kind: str, method: str | None, route: str | None, name: str, file: str) -> str:
    ident = f"{method or ''} {route}" if route else name
    return hashlib.sha1(f"{kind}|{ident.strip().lower()}|{file}".encode()).hexdigest()


def _s(v, limit: int = 500) -> str | None:
    if v is None:
        return None
    v = str(v).strip()
    return v[:limit] or None


def _line(v) -> int | None:
    try:
        n = int(v)
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def parse(reply: dict, allowed_files: set[str]) -> Found:
    """Validate an LLM reply. Entries pointing at files outside the batch are dropped: the model must not
    attribute things to files it was not asked about (it would make incremental re-indexing unsound)."""
    found = Found()
    seen: set[str] = set()
    for e in reply.get("entry_points") or []:
        if not isinstance(e, dict) or e.get("file") not in allowed_files:
            continue
        kind = str(e.get("kind") or "other").lower()
        kind = kind if kind in KINDS else "other"
        method = _s(e.get("method"), 20)
        method = method.upper() if method else None
        route = _s(e.get("route"), 1000)
        name = _s(e.get("name")) or _s(e.get("handler")) or route
        if not name:
            continue
        if kind == "api":
            name = f"{method or '*'} {route}" if route else name
        key = component_key(kind, method, route, name, e["file"])
        if key in seen:
            continue
        seen.add(key)
        found.components.append({
            "key": key, "kind": kind, "name": name, "method": method, "route": route, "file": e["file"],
            "line": _line(e.get("line")), "handler": _s(e.get("handler")), "description": _s(e.get("description"), 1000),
        })
    for t in reply.get("tables") or []:
        if not isinstance(t, dict) or t.get("file") not in allowed_files:
            continue
        name = _s(t.get("name"), 300)
        if not name:
            continue
        cols = []
        for c in t.get("columns") or []:
            if not isinstance(c, dict) or not _s(c.get("name"), 200):
                continue
            fk = c.get("fk")
            fk = {"table": _s(fk.get("table"), 300), "column": _s(fk.get("column"), 200)} \
                if isinstance(fk, dict) and _s(fk.get("table"), 300) else None
            cols.append({"name": _s(c["name"], 200), "type": _s(c.get("type"), 80), "pk": bool(c.get("pk")),
                         "nullable": c.get("nullable") if isinstance(c.get("nullable"), bool) else None,
                         "unique": bool(c.get("unique")), "fk": fk})
        rels = []
        for r in t.get("relations") or []:
            if isinstance(r, dict) and _s(r.get("to_table"), 300):
                rels.append({"from_column": _s(r.get("from_column"), 200), "to_table": _s(r["to_table"], 300),
                             "to_column": _s(r.get("to_column"), 200) or "id",
                             "cardinality": _s(r.get("cardinality"), 20) or "many-to-one",
                             "inferred": bool(r.get("inferred"))})
        found.tables.append({"name": name, "file": t["file"], "line": _line(t.get("line")), "columns": cols,
                             "relations": rels, "description": _s(t.get("description"), 1000)})
    return found


def table_key(name: str) -> str:
    return re.sub(r"[`\"\[\]]", "", name).strip().lower()
