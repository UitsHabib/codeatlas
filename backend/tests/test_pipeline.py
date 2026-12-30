import json
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import flows, llm, main, mermaid, providers, scan, usage

CONTROLLER = "src/orders/controller.ts"
MIGRATION = "db/001.sql"

DISCOVERY = {
    "entry_points": [
        {"kind": "api", "method": "post", "route": "/api/orders", "file": CONTROLLER, "line": 3, "handler": "create"},
        {"kind": "api", "method": "GET", "route": "/api/orders/:id", "file": CONTROLLER, "line": 9},
        {"kind": "scheduler", "name": "invoice cron", "route": "0 * * * *", "file": CONTROLLER},
        {"kind": "api", "method": "GET", "route": "/ghost", "file": "not/in/batch.ts"},  # dropped
    ],
    "tables": [
        {"name": "users", "file": MIGRATION, "columns": [{"name": "id", "type": "bigint", "pk": True}]},
        {"name": "orders", "file": MIGRATION, "columns": [
            {"name": "id", "type": "bigint", "pk": True},
            {"name": "user_id", "type": "bigint", "fk": {"table": "users", "column": "id"}}]},
    ],
}
FLOW = {
    "summary": "creates an order",
    "nodes": [{"id": "a", "label": "POST /api/orders", "type": "entrypoint", "file": CONTROLLER, "line": 3},
              {"id": "b", "label": "orders", "type": "database", "file": "missing.sql"}],
    "edges": [{"source": "a", "target": "b", "label": "insert", "kind": "db"}, {"source": "a", "target": "zzz"}],
}


@pytest.fixture
def repo(tmp_path):
    (tmp_path / "src/orders").mkdir(parents=True)
    (tmp_path / "db").mkdir()
    (tmp_path / "node_modules/x").mkdir(parents=True)
    (tmp_path / CONTROLLER).write_text("// router\nrouter.post('/api/orders', create)\n")
    (tmp_path / MIGRATION).write_text("CREATE TABLE users (id bigint primary key);\n")
    (tmp_path / "src/util.ts").write_text("export const x = 1\n")
    (tmp_path / "node_modules/x/route.js").write_text("router.get('/dep')\n")
    subprocess.run(["git", "init", "-q"], cwd=tmp_path, check=True)
    return tmp_path


@pytest.fixture
def api(monkeypatch):
    calls = []

    async def fake(prompt, cwd, cli=None, model=None, ctx=None):
        calls.append(prompt)
        return FLOW if "tracing one entry point" in prompt else DISCOVERY

    monkeypatch.setattr(llm, "ask_json", fake)
    with TestClient(main.app) as c:
        c.calls = calls
        yield c


async def wait_scan(api, scan_id):
    import asyncio
    while scan.is_running(scan_id):
        await asyncio.sleep(0.01)
    return api.get(f"/api/scans/{scan_id}").json()


async def test_scan_catalog_diagram_er_and_incremental(api, repo):
    rid = api.post("/api/repos", json={"path": str(repo)}).json()["id"]
    sc = await wait_scan(api, api.post(f"/api/repos/{rid}/scans", json={}).json()["id"])
    assert sc["status"] == "completed", sc
    assert sc["files_candidate"] == 2  # util.ts and node_modules are not sent to the LLM
    items = api.get(f"/api/repos/{rid}/components").json()["items"]
    assert sorted(i["name"] for i in items) == ["GET /api/orders/:id", "POST /api/orders", "invoice cron"]
    assert api.get(f"/api/repos/{rid}/components", params={"q": "cron"}).json()["total"] == 1
    assert api.get(f"/api/repos/{rid}/components", params={"diagram": "none"}).json()["total"] == 3

    # diagram on demand
    cid = next(i["id"] for i in items if i["name"] == "POST /api/orders")
    api.post(f"/api/components/{cid}/diagram", json={})
    while flows.is_running(cid):
        import asyncio
        await asyncio.sleep(0.01)
    d = api.get(f"/api/components/{cid}/diagram").json()
    assert d["status"] == "ready" and not d["stale"]
    assert len(d["graph"]["edges"]) == 1 and d["graph"]["nodes"][1]["file"] is None
    assert d["mermaid"].startswith("flowchart LR") and "n0 -->|\"insert\"| n1" in d["mermaid"]
    assert api.get(f"/api/repos/{rid}/components", params={"diagram": "ready"}).json()["total"] == 1

    # changing a file the diagram was built from marks it stale
    (repo / CONTROLLER).write_text("// router\nrouter.post('/api/orders', create2)\n")
    assert api.get(f"/api/components/{cid}/diagram").json()["stale"] is True

    # ER
    er = api.get(f"/api/repos/{rid}/er").json()
    assert 'users ||--o{ orders : "user_id"' in er["mermaid"]
    assert er["table_defs"][-1]["columns"], er["table_defs"]
    focus = api.get(f"/api/repos/{rid}/er", params={"tables": "users", "depth": 0}).json()
    assert focus["tables"] == ["users"] and focus["table_defs"][0]["name"] == "users"

    # incremental: only the changed controller is re-analysed, the other file is not
    n = len(api.calls)
    sc2 = await wait_scan(api, api.post(f"/api/repos/{rid}/scans", json={}).json()["id"])
    assert sc2["files_changed"] == 1 and len(api.calls) == n + 1
    assert api.get(f"/api/components/{cid}/diagram").json()["status"] == "ready"  # same key, diagram kept


def test_source_endpoint_blocks_traversal(api, repo):
    rid = api.post("/api/repos", json={"path": str(repo)}).json()["id"]
    assert api.get(f"/api/repos/{rid}/source", params={"file": CONTROLLER, "line": 2}).json()["code"].startswith("// router")
    assert api.get(f"/api/repos/{rid}/source", params={"file": "../../etc/passwd"}).status_code == 404


def test_graph_validation_and_mermaid_escaping():
    g = mermaid.validate_graph({"nodes": [{"id": "a", "label": 'say "hi" <b>', "type": "weird"}, {"id": "a", "label": "dup"}],
                                "edges": [{"source": "a", "target": "a"}]}, 10)
    assert len(g["nodes"]) == 1 and g["nodes"][0]["type"] == "other" and g["edges"] == []
    assert '"' not in mermaid.flowchart(g).split('n0["')[1].split('"]')[0]
    with pytest.raises(ValueError):
        mermaid.validate_graph({"nodes": []}, 10)


def test_extract_json_from_prose_and_fence():
    assert llm.extract_json('Sure!\n```json\n{"a": 1}\n```\nDone') == {"a": 1}
    assert llm.extract_json('here {"a": {"b": 2}} ok') == {"a": {"b": 2}}
    with pytest.raises(llm.LlmError):
        llm.extract_json("nothing")


def test_custom_provider_crud_and_run(tmp_path):
    client = TestClient(main.app)
    made = client.post("/api/ai-providers", json={
        "name": "Echo CLI", "kind": "custom", "env": {"X": "1"},
        "command": "python3 -c \"import sys; print('{\\\"ok\\\": 1}')\" {prompt}"}).json()
    assert made["key"] == "echo-cli" and made["available"]
    assert client.post("/api/ai-providers/echo-cli/test").json()["ok"]
    assert [p["key"] for p in client.get("/api/ai-providers").json()["providers"]] == ["claude", "copilot", "opencode", "echo-cli"]
    assert client.post("/api/repos/1/scans", json={"cli": "nope"}).status_code in (404, 422)
    import asyncio
    assert asyncio.run(llm.ask_json("hi", tmp_path, "echo-cli")) == {"ok": 1}
    assert client.delete("/api/ai-providers/echo-cli").status_code == 204
    assert client.put("/api/ai-providers/echo-cli", json={"name": "x", "kind": "custom", "command": "x"}).status_code == 404


def test_opencode_builtin_provider(tmp_path):
    p = providers.resolve("opencode")
    assert p.kind == "opencode" and p.command == ["opencode"]
    assert p.env["OPENCODE_DISABLE_PROJECT_CONFIG"] == "1"
    config = json.loads(p.env["OPENCODE_CONFIG_CONTENT"])
    assert providers.OPENCODE_AGENT in config["agents"]
    assert {"action": "*", "resource": "*", "effect": "deny"} in config["permissions"]
    argv, stdin = llm.build_command("trace this", tmp_path, p, "provider/model#variant")
    assert argv == ["opencode", "run", "--standalone", "--agent", providers.OPENCODE_AGENT, "--format", "json",
                    "--model", "provider/model#variant", "trace this"]
    assert stdin is None

    events = "\n".join(json.dumps(e) for e in [
        {"type": "step_start"},
        {"type": "tool_use", "part": {"type": "tool", "tool": "read"}},
        {"type": "step_finish", "part": {"cost": 0.25, "tokens": {"input": 100, "output": 10, "cache": {"read": 50, "write": 5}}}},
        {"type": "text", "part": {"type": "text", "text": "early prose"}},
        {"type": "tool_use", "part": {"type": "tool", "tool": "grep"}},
        {"type": "text", "part": {"type": "text", "text": '{"ok": true}'}},
        {"type": "step_finish", "part": {"cost": 0.5, "tokens": {"input": 20, "output": 5, "cache": {"read": 10, "write": 0}}}},
    ])
    assert llm.extract_reply("opencode", events) == '{"ok": true}'
    u = usage.extract("opencode", "opencode", events, "requested/model")
    assert (u.cost_usd, u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_write_tokens) == (0.75, 120, 15, 60, 5)
    assert u.usage_source == "native" and u.model == "requested/model"

    err = json.dumps({"type": "error", "error": {"type": "provider.no-route", "message": "Model unavailable: x/y"}})
    with pytest.raises(llm.LlmError, match="Model unavailable"):
        llm.extract_reply("opencode", err)
    with pytest.raises(llm.LlmError, match="no answer"):
        llm.extract_reply("opencode", json.dumps({"type": "step_start"}))
