"""Headless claude/copilot/opencode CLI calls. The agent runs inside the repository with read-only tools and answers with JSON."""
import asyncio
import json
import os
import re
import shutil
import tempfile
from pathlib import Path

from . import providers, usage
from .config import settings


class LlmError(RuntimeError):
    pass


_sem: asyncio.Semaphore | None = None
CLAUDE_TOOLS = ["Read", "Grep", "Glob"]
COPILOT_TOOLS = ["shell(rg)", "shell(ls)", "shell(git log)", "shell(git show)"]

# If this backend was itself started from inside a Claude Code session, these leak into every
# spawned CLI and make it behave as a nested child of whatever account/session launched the
# backend, instead of a fresh one. Stripped before a provider's own env override is applied.
AMBIENT_CLAUDE_SESSION_VAR_PREFIXES = ("CLAUDE", "AI_AGENT")


def _base_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items()
            if not any(k.startswith(p) for p in AMBIENT_CLAUDE_SESSION_VAR_PREFIXES)}


PROMPT_PLACEHOLDER = "{prompt}"


def build_command(prompt: str, cwd: Path, provider: providers.ProviderConfig, model: str | None) -> tuple[list[str], str | None]:
    """Returns (argv, stdin_text). stdin_text is set only for a custom provider whose command has no {prompt}."""
    if provider.kind == "custom":
        uses_arg = any(PROMPT_PLACEHOLDER in part for part in provider.command)
        return [p.replace(PROMPT_PLACEHOLDER, prompt) for p in provider.command], (None if uses_arg else prompt)
    if provider.kind == "opencode":
        # A private server is required so OPENCODE_CONFIG_CONTENT (the read-only agent) is picked up. Prompt goes last.
        cmd = [*provider.command, "run", "--standalone", "--agent", providers.OPENCODE_AGENT, "--format", "json"]
        if model:
            cmd += ["--model", model]
        return [*cmd, prompt], None
    if provider.kind == "claude":
        cmd = [*provider.command, "-p", prompt, "--output-format", "json", "--allowedTools", *CLAUDE_TOOLS,
               "--permission-mode", "default"]
    elif provider.kind == "copilot":
        cmd = [*provider.command, "-p", prompt, "--output-format", "json", "--no-ask-user"]
        for t in COPILOT_TOOLS:
            cmd += ["--allow-tool", t]
        cmd += ["--deny-tool", "write"]
    else:
        raise LlmError(f"unknown provider kind {provider.kind!r}")
    if model:
        cmd += ["--model", model]
    return [*cmd, "--add-dir", str(cwd)], None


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


def extract_reply(kind: str, stdout: str) -> str:
    if kind == "custom":
        return stdout
    if kind == "claude":
        events = _events(stdout) or ([json.loads(stdout)] if stdout.strip().startswith("{") else [])
        res = next((e for e in reversed(events) if "result" in e), None)
        if res is None:
            raise LlmError(f"no result in claude output: {stdout[-500:]}")
        if res.get("is_error"):
            raise LlmError(f"claude error: {str(res.get('result'))[-1000:]}")
        return str(res["result"])
    if kind == "opencode":
        events = _events(stdout)
        last_tool = max((i for i, e in enumerate(events) if e.get("type") == "tool_use"), default=-1)
        texts, last_text = [], -1
        for i, e in enumerate(events[last_tool + 1:], start=last_tool + 1):
            part = e.get("part")
            if e.get("type") == "text" and isinstance(part, dict) and str(part.get("text") or "").strip():
                texts.append(str(part["text"]))
                last_text = i
        last_error = max((i for i, e in enumerate(events) if e.get("type") == "error"), default=-1)
        if last_error >= 0 and last_error > last_text:
            err = events[last_error].get("error")
            message = err.get("message") if isinstance(err, dict) else err
            raise LlmError(f"opencode error: {str(message or err)[:1000]}")
        if not texts:
            raise LlmError(f"opencode returned no answer: {stdout[-500:]}")
        return "\n\n".join(texts)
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


async def run_prompt(prompt: str, cwd: Path, cli: str | None = None, model: str | None = None, timeout_s: int | None = None,
                     ctx: usage.UsageCtx | None = None) -> str:
    """Runs one headless CLI call under the shared concurrency limit and returns the reply text.

    With ctx, the call's AI usage is recorded even when it fails, times out or is cancelled.
    """
    global _sem
    cli = cli or settings.cli
    model = model or settings.model
    timeout_s = timeout_s or settings.llm_timeout_s
    try:
        provider = providers.resolve(cli)
        argv, stdin_text = build_command(prompt, cwd, provider, model)
    except ValueError as exc:
        raise LlmError(str(exc)) from None
    if _sem is None:
        _sem = asyncio.Semaphore(settings.max_concurrent_llm)
    tmp = tempfile.mkdtemp(prefix="codeatlas-usage-") if ctx and provider.kind == "copilot" else None
    usage_file = Path(tmp) / "usage.json" if tmp else None
    if usage_file:
        argv = [*argv, "--usage-output-file", str(usage_file)]
    stdout, status = "", "failed"
    try:
        async with _sem:
            try:
                proc = await asyncio.create_subprocess_exec(
                    *argv, cwd=str(cwd), env={**_base_env(), **provider.env},
                    stdin=asyncio.subprocess.PIPE if stdin_text is not None else asyncio.subprocess.DEVNULL,
                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                )
            except OSError as exc:
                raise LlmError(f"could not start {cli}: {exc}") from None
            try:
                out, err = await asyncio.wait_for(proc.communicate(stdin_text.encode() if stdin_text is not None else None), timeout_s)
            except asyncio.TimeoutError:
                proc.kill()
                status = "timeout"
                raise LlmError(f"{cli} timed out after {timeout_s}s") from None
            except asyncio.CancelledError:
                proc.kill()
                status = "cancelled"
                raise
        stdout = out.decode(errors="replace")
        if proc.returncode != 0 and not out.strip():
            raise LlmError(f"{cli} exited {proc.returncode}: {err.decode(errors='replace')[-1000:]}")
        reply = extract_reply(provider.kind, stdout)
        status = "ok"
        return reply
    finally:
        if ctx:
            text = None
            if usage_file and usage_file.is_file():
                try:
                    text = usage_file.read_text()
                except OSError:
                    text = None
            usage.record(ctx, usage.extract(cli, provider.kind, stdout, model, text, abnormal=status != "ok"), status)
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)


async def ask_json(prompt: str, cwd: Path, cli: str | None = None, model: str | None = None,
                   ctx: usage.UsageCtx | None = None) -> dict:
    return extract_json(await run_prompt(prompt, cwd, cli, model, ctx=ctx))
