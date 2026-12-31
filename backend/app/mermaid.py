"""Deterministic Mermaid rendering of structured graphs. Nothing here calls an LLM."""
import re
from collections import deque

from . import discovery

NODE_TYPES = ["entrypoint", "controller", "service", "repository", "database", "cache", "queue", "external", "worker", "other"]
EDGE_KINDS = ["sync", "async", "db", "http"]


def _label(text: str, limit: int = 70) -> str:
    text = re.sub(r"\s+", " ", str(text)).strip()
    text = text.replace('"', "'").replace("<", "‹").replace(">", "›").replace("`", "'")
    return (text[: limit - 1] + "…") if len(text) > limit else text


def _shape(node_id: str, label: str, typ: str) -> str:
    l = f'"{label}"'
    return {
        "entrypoint": f"{node_id}([{l}])", "database": f"{node_id}[({l})]", "cache": f"{node_id}[({l})]",
        "queue": f"{node_id}[/{l}/]", "external": f"{node_id}{{{{{l}}}}}",
    }.get(typ, f"{node_id}[{l}]")


STYLES = {
    "entrypoint": "fill:#182737,stroke:#7ea7e6,color:#e8ebe5", "controller": "fill:#1e2338,stroke:#8c9bf0,color:#e8ebe5",
    "service": "fill:#172a20,stroke:#7fbf92,color:#e8ebe5", "repository": "fill:#2a2718,stroke:#d7b45a,color:#e8ebe5",
    "database": "fill:#2e2417,stroke:#e0a35a,color:#e8ebe5", "cache": "fill:#2d2018,stroke:#de8b5a,color:#e8ebe5",
    "queue": "fill:#2d1b25,stroke:#d887aa,color:#e8ebe5", "external": "fill:#1e2422,stroke:#98a49d,color:#e8ebe5",
    "worker": "fill:#162a28,stroke:#6fc0b5,color:#e8ebe5", "other": "fill:#1c2320,stroke:#8e9a92,color:#e8ebe5",
}


def validate_graph(raw: dict, max_nodes: int, allowed_files: set[str] | None = None) -> dict:
    """Normalise an LLM graph: unique ids, known types, no dangling edges, bounded size. Raises ValueError if unusable."""
    nodes, ids = [], {}
    for n in (raw.get("nodes") or [])[:max_nodes]:
        if not isinstance(n, dict) or not str(n.get("id") or "").strip() or not str(n.get("label") or "").strip():
            continue
        nid = str(n["id"]).strip()
        if nid in ids:
            continue
        typ = str(n.get("type") or "other").lower()
        file = n.get("file") if isinstance(n.get("file"), str) else None
        try:
            line = int(n["line"]) if n.get("line") else None
        except (TypeError, ValueError):
            line = None
        ids[nid] = len(nodes)
        nodes.append({"id": nid, "label": _label(n["label"]), "type": typ if typ in NODE_TYPES else "other",
                      "file": file, "line": line if line and line > 0 else None,
                      "summary": str(n["summary"])[:400] if n.get("summary") else None})
    if not nodes:
        raise ValueError("graph has no nodes")
    edges, seen = [], set()
    for e in raw.get("edges") or []:
        if not isinstance(e, dict):
            continue
        s, t = str(e.get("source", "")).strip(), str(e.get("target", "")).strip()
        if s not in ids or t not in ids or s == t or (s, t, e.get("label")) in seen:
            continue
        seen.add((s, t, e.get("label")))
        kind = str(e.get("kind") or "sync").lower()
        edges.append({"source": s, "target": t, "label": _label(e["label"], 50) if e.get("label") else None,
                      "kind": kind if kind in EDGE_KINDS else "sync",
                      "confidence": "inferred" if str(e.get("confidence")).lower() == "inferred" else "confirmed"})
    return {"nodes": nodes, "edges": edges}


def flowchart(graph: dict) -> str:
    """Node i is rendered as `n{i}`; the UI maps clicks on these ids back to graph['nodes'][i]."""
    idx = {n["id"]: f"n{i}" for i, n in enumerate(graph["nodes"])}
    lines = ["flowchart LR"]
    lines += [f"    {_shape(idx[n['id']], n['label'], n['type'])}" for n in graph["nodes"]]
    for e in graph["edges"]:
        label = (e["label"] or "") + (" ?" if e["confidence"] == "inferred" else "")
        label = f'|"{label.strip()}"|' if label.strip() else ""
        arrow = "-.->" if e["kind"] == "async" or e["confidence"] == "inferred" else "-->"
        lines.append(f"    {idx[e['source']]} {arrow}{label} {idx[e['target']]}")
    used = {n["type"] for n in graph["nodes"]}
    lines += [f"    classDef {t} {STYLES[t]}" for t in sorted(used)]
    for t in sorted(used):
        members = ",".join(idx[n["id"]] for n in graph["nodes"] if n["type"] == t)
        lines.append(f"    class {members} {t}")
    return "\n".join(lines)


# ---- ER --------------------------------------------------------------------------------------------------------------

def merged_table(row) -> dict:
    """Combine the per-file definitions of a table into columns + relations (first definition of a column wins,
    but a later one may add pk/fk/type information that the first lacked)."""
    cols: dict[str, dict] = {}
    rels: list[dict] = []
    for file, d in sorted((row.definitions or {}).items()):
        for c in d.get("columns", []):
            cur = cols.get(c["name"].lower())
            if cur is None:
                cols[c["name"].lower()] = dict(c)
            else:
                cur["type"] = cur.get("type") or c.get("type")
                cur["pk"] = cur["pk"] or c["pk"]
                cur["unique"] = cur.get("unique") or c.get("unique")
                cur["fk"] = cur.get("fk") or c.get("fk")
        rels += [{**r, "file": file} for r in d.get("relations", [])]
    files = sorted((row.definitions or {}))
    first = (row.definitions or {}).get(files[0], {}) if files else {}
    return {"name": row.name, "description": row.description, "columns": list(cols.values()), "relations": rels,
            "files": [{"file": f, "line": (row.definitions[f] or {}).get("line")} for f in files], "line": first.get("line")}


def relationships(tables: list[dict]) -> list[dict]:
    """FK columns and explicit relations, deduplicated. Each: child (holds the reference), parent, cardinality."""
    known = {discovery.table_key(t["name"]): t["name"] for t in tables}
    out: dict[tuple, dict] = {}
    for t in tables:
        for c in t["columns"]:
            fk = c.get("fk")
            if fk and discovery.table_key(fk["table"]) in known:
                parent = known[discovery.table_key(fk["table"])]
                out[(t["name"], c["name"], parent)] = {
                    "child": t["name"], "column": c["name"], "parent": parent, "parent_column": fk.get("column") or "id",
                    "cardinality": "one-to-one" if c.get("unique") or c.get("pk") else "many-to-one", "inferred": False}
        for r in t["relations"]:
            if discovery.table_key(r["to_table"]) in known:
                parent = known[discovery.table_key(r["to_table"])]
                out.setdefault((t["name"], r.get("from_column") or "", parent), {
                    "child": t["name"], "column": r.get("from_column") or "", "parent": parent,
                    "parent_column": r.get("to_column") or "id", "cardinality": r.get("cardinality") or "many-to-one",
                    "inferred": bool(r.get("inferred"))})
    return list(out.values())


def select_tables(tables: list[dict], focus: list[str], depth: int) -> list[dict]:
    """Focused tables plus everything within `depth` relationship hops (both directions)."""
    rels = relationships(tables)
    adj: dict[str, set[str]] = {}
    for r in rels:
        adj.setdefault(r["child"], set()).add(r["parent"])
        adj.setdefault(r["parent"], set()).add(r["child"])
    names = {discovery.table_key(t["name"]): t["name"] for t in tables}
    start = [names[discovery.table_key(f)] for f in focus if discovery.table_key(f) in names]
    seen, queue = set(start), deque((s, 0) for s in start)
    while queue:
        cur, d = queue.popleft()
        if d >= depth:
            continue
        for n in adj.get(cur, ()):
            if n not in seen:
                seen.add(n)
                queue.append((n, d + 1))
    return [t for t in tables if t["name"] in seen]


def _ident(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9_]", "_", name.split(".")[-1] if "." in name else name) or "_"


def er_diagram(tables: list[dict], columns: bool = True) -> str:
    ids = {t["name"]: _ident(t["name"]) for t in tables}
    names = set(ids)
    lines = ["erDiagram"]
    for r in relationships(tables):
        if r["child"] in names and r["parent"] in names:
            card = "||--o|" if r["cardinality"] == "one-to-one" else "||--o{"
            label = _label(r["column"] or "ref", 40).replace('"', "") + (" (inferred)" if r["inferred"] else "")
            lines.append(f'    {ids[r["parent"]]} {card} {ids[r["child"]]} : "{label}"')
    for t in tables:
        if not columns:
            lines.append(f"    {ids[t['name']]}")
            continue
        lines.append(f"    {ids[t['name']]} {{")
        for c in t["columns"]:
            typ = re.sub(r"[^A-Za-z0-9_\[\]\(\),]", "_", c.get("type") or "unknown") or "unknown"
            keys = ", ".join(k for k, on in (("PK", c["pk"]), ("FK", bool(c.get("fk"))), ("UK", c.get("unique") and not c["pk"])) if on)
            col = re.sub(r"[^A-Za-z0-9_]", "_", c["name"]) or "_"
            lines.append(f"        {typ} {col}{' ' + keys if keys else ''}")
        lines.append("    }")
    return "\n".join(lines)
