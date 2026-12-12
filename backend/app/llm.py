"""Headless claude/copilot CLI calls. The agent runs inside the repository with read-only tools and answers with JSON."""
import asyncio
import json
import re
from pathlib import Path

from .config import settings


class LlmError(RuntimeError):
    pass


_sem: asyncio.Semaphore | None = None
CLAUDE_TOOLS = ["Read", "Grep", "Glob"]
COPILOT_TOOLS = ["shell(rg)", "shell(ls)", "shell(git log)", "shell(git show)"]


def build_command(prompt: str, cwd: Path, cli: str, model: str | None) -> list[str]:
    if cli == "claude":
        cmd = [settings.claude_bin, "-p", prompt, "--output-format", "json", "--allowedTools", *CLAUDE_TOOLS,
               "--permission-mode", "default"]
    elif cli == "copilot":
        cmd = [settings.copilot_bin, "-p", prompt, "--output-format", "json", "--no-ask-user"]
        for t in COPILOT_TOOLS:
            cmd += ["--allow-tool", t]
        cmd += ["--deny-tool", "write"]
    else:
        raise LlmError(f"unknown CLI {cli!r}; use claude or copilot")
    if model:
        cmd += ["--model", model]
    return [*cmd, "--add-dir", str(cwd)]


def _events(text: str) -> list[dict]:
    out = []
    for line in text.splitlines():
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(ev, dict):
            out.append(ev)
    return out


def extract_reply(cli: str, stdout: str) -> str:
    if cli == "claude":
        events = _events(stdout) or ([json.loads(stdout)] if stdout.strip().startswith("{") else [])
        res = next((e for e in reversed(events) if "result" in e), None)
        if res is None:
            raise LlmError(f"no result in claude output: {stdout[-500:]}")
        if res.get("is_error"):
            raise LlmError(f"claude error: {str(res.get('result'))[-1000:]}")
        return str(res["result"])
    msgs = [e.get("data") or {} for e in _events(stdout) if e.get("type") == "assistant.message"]
    last_tool = max((i for i, d in enumerate(msgs) if d.get("toolRequests")), default=-1)
    texts = [str(d.get("content")) for d in msgs[last_tool + 1:] if str(d.get("content") or "").strip()]
    if not texts:
        err = next((e for e in reversed(_events(stdout)) if e.get("type") == "session.error"), None)
        raise LlmError(f"copilot returned no answer: {json.dumps((err or {}).get('data'))[-1000:]}")
    return "\n\n".join(texts)


def extract_json(text: str) -> dict:
    """The outermost JSON object of a reply that may contain prose or code fences."""
    for candidate in [*re.findall(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S), text[text.find("{"): text.rfind("}") + 1]]:
        try:
            data = json.loads(candidate)
        except (json.JSONDecodeError, ValueError):
            continue
        if isinstance(data, dict):
            return data
    raise LlmError(f"no JSON object in reply: {text[:300]!r}")


async def ask_json(prompt: str, cwd: Path, cli: str | None = None, model: str | None = None) -> dict:
    global _sem
    cli = cli or settings.cli
    model = model or settings.model
    if _sem is None:
        _sem = asyncio.Semaphore(settings.max_concurrent_llm)
    async with _sem:
        proc = await asyncio.create_subprocess_exec(
            *build_command(prompt, cwd, cli, model), cwd=str(cwd), stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        try:
            out, err = await asyncio.wait_for(proc.communicate(), settings.llm_timeout_s)
        except asyncio.TimeoutError:
            proc.kill()
            raise LlmError(f"{cli} timed out after {settings.llm_timeout_s}s") from None
        except asyncio.CancelledError:
            proc.kill()
            raise
    if proc.returncode != 0 and not out.strip():
        raise LlmError(f"{cli} exited {proc.returncode}: {err.decode(errors='replace')[-1000:]}")
    return extract_json(extract_reply(cli, out.decode(errors="replace")))
