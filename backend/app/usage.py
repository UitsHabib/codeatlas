"""AI usage of each CLI call, in the CLI's native units: Claude reports USD, Copilot reports AIC and premium requests,
OpenCode reports USD and tokens.

The units are never combined. NULL means "not reported", never zero.
"""
import json
import logging
from dataclasses import dataclass, field
from decimal import Decimal

from sqlalchemy import case, func, select

from . import models as m
from .db import SessionLocal

log = logging.getLogger(__name__)


@dataclass
class Usage:
    cli: str
    model: str | None = None
    cost_usd: float | None = None
    aic: float | None = None
    premium_requests: float | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    cache_read_tokens: int | None = None
    cache_write_tokens: int | None = None
    usage_source: str = "unavailable"  # native | partial | unavailable


@dataclass
class UsageCtx:
    """What a call belongs to: a scan batch (scan_id) or one diagram (component_id)."""
    repo_id: int
    session_label: str
    step: str | None = None
    scan_id: int | None = None
    component_id: int | None = None

    def at(self, step: str) -> "UsageCtx":
        return UsageCtx(self.repo_id, self.session_label, step, self.scan_id, self.component_id)


def _num(v) -> float | None:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _int(v) -> int | None:
    n = _num(v)
    return int(n) if n is not None else None


def _sum(values: list):
    known = [v for v in values if v is not None]
    return sum(known) if known else None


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


def extract_claude(key: str, stdout: str, req_model: str | None) -> Usage:
    events = _events(stdout) or _events(stdout.replace("\n", " "))
    result = next((e for e in reversed(events) if e.get("type") == "result" or ("result" in e and "type" not in e)), None)
    u = Usage(cli=key, model=req_model or "default")
    if result is None:
        return u
    mu = result.get("modelUsage") if isinstance(result.get("modelUsage"), dict) else {}
    per_model = [
        {"model": name, "cost_usd": _num(v.get("costUSD")), "input_tokens": _int(v.get("inputTokens")),
         "output_tokens": _int(v.get("outputTokens")), "cache_read_tokens": _int(v.get("cacheReadInputTokens")),
         "cache_write_tokens": _int(v.get("cacheCreationInputTokens"))}
        for name, v in mu.items() if isinstance(v, dict)
    ]
    top = result.get("usage") if isinstance(result.get("usage"), dict) else {}
    u.cost_usd = _num(result.get("total_cost_usd"))
    if u.cost_usd is None:
        u.cost_usd = _sum([x["cost_usd"] for x in per_model])
    for attr, top_key in (("input_tokens", "input_tokens"), ("output_tokens", "output_tokens"),
                          ("cache_read_tokens", "cache_read_input_tokens"), ("cache_write_tokens", "cache_creation_input_tokens")):
        v = _sum([x[attr] for x in per_model])
        setattr(u, attr, v if v is not None else _int(top.get(top_key)))
    if per_model:
        best = max(per_model, key=lambda x: x["cost_usd"] or 0)
        u.model = (best if (best["cost_usd"] or 0) > 0 else per_model[0])["model"]
    required = (u.cost_usd, u.input_tokens, u.output_tokens)
    u.usage_source = "native" if all(v is not None for v in required) else (
        "partial" if any(v is not None for v in (*required, u.cache_read_tokens, u.cache_write_tokens)) else "unavailable")
    return u


def extract_copilot(key: str, stdout: str, usage_file_text: str | None, req_model: str | None, abnormal: bool) -> Usage:
    """From `--usage-output-file`, falling back to the JSONL events when the file was not written."""
    events = _events(stdout)
    messages = [e.get("data") or {} for e in events if e.get("type") == "assistant.message"]
    reported = next((d.get("model") for d in reversed(messages) if isinstance(d.get("model"), str)), None)
    checkpoint = next((e.get("data") or {} for e in reversed(events) if e.get("type") == "session.usage_checkpoint"), None)
    u = Usage(cli=key, model=reported or req_model or "default")
    data = None
    if usage_file_text:
        try:
            data = json.loads(usage_file_text)
        except json.JSONDecodeError:
            data = None
    if isinstance(data, dict):
        nano = _num(data.get("totalNanoAiu"))
        u.aic = nano / 1e9 if nano is not None else None
        u.premium_requests = _num(data.get("totalPremiumRequestCost"))
        td = data.get("tokenDetails") if isinstance(data.get("tokenDetails"), dict) else {}

        def tok(name: str) -> int | None:
            d = td.get(name)
            return _int(d.get("tokenCount")) if isinstance(d, dict) else None

        u.input_tokens, u.output_tokens = tok("input"), tok("output")
        u.cache_read_tokens, u.cache_write_tokens = tok("cache_read"), tok("cache_write")
        metrics = data.get("modelMetrics") if isinstance(data.get("modelMetrics"), dict) else {}
        models = [{"model": k, "aic": (_num(v.get("totalNanoAiu")) or 0) / 1e9} for k, v in metrics.items() if isinstance(v, dict)]
        if models and not reported:
            u.model = max(models, key=lambda x: x["aic"])["model"]
        seen_final = bool(metrics) or checkpoint is not None
        complete = data.get("aiCreditsStatus") in (None, "complete")
    elif checkpoint is not None:
        nano = _num(checkpoint.get("totalNanoAiu"))
        u.aic = nano / 1e9 if nano is not None else None
        u.premium_requests = _num(checkpoint.get("totalPremiumRequests"))
        u.output_tokens = _sum([_int(d.get("outputTokens")) for d in messages])
        seen_final, complete = True, True
    else:
        u.output_tokens = _sum([_int(d.get("outputTokens")) for d in messages])
        seen_final, complete = False, True
    required = (u.aic, u.premium_requests)
    if not any(v is not None for v in (*required, u.output_tokens, u.input_tokens)):
        u.usage_source = "unavailable"
    elif all(v is not None for v in required) and complete and (seen_final or not abnormal):
        u.usage_source = "native"
    else:
        u.usage_source = "partial"
    return u


def extract_opencode(key: str, stdout: str, req_model: str | None) -> Usage:
    """From `opencode run --format json`: sum the cost and tokens of every step-finish event."""
    steps = [e["part"] for e in _events(stdout) if e.get("type") == "step_finish" and isinstance(e.get("part"), dict)]
    u = Usage(cli=key, model=req_model or "default")
    if not steps:
        return u
    u.cost_usd = _sum([_num(p.get("cost")) for p in steps])
    tokens = [p.get("tokens") if isinstance(p.get("tokens"), dict) else {} for p in steps]

    def cached(t: dict, name: str) -> int | None:
        cache = t.get("cache")
        return _int(cache.get(name)) if isinstance(cache, dict) else None

    u.input_tokens = _sum([_int(t.get("input")) for t in tokens])
    u.output_tokens = _sum([_int(t.get("output")) for t in tokens])
    u.cache_read_tokens = _sum([cached(t, "read") for t in tokens])
    u.cache_write_tokens = _sum([cached(t, "write") for t in tokens])
    required = (u.cost_usd, u.input_tokens, u.output_tokens)
    if all(v is not None for v in required):
        u.usage_source = "native"
    elif any(v is not None for v in (*required, u.cache_read_tokens, u.cache_write_tokens)):
        u.usage_source = "partial"
    return u


def extract(key: str, kind: str, stdout: str, req_model: str | None, usage_file_text: str | None = None, abnormal: bool = False) -> Usage:
    """Never raises: a failure, or a custom provider, yields an unavailable Usage."""
    try:
        if kind == "claude":
            return extract_claude(key, stdout, req_model)
        if kind == "copilot":
            return extract_copilot(key, stdout, usage_file_text, req_model, abnormal)
        if kind == "opencode":
            return extract_opencode(key, stdout, req_model)
    except Exception as e:  # noqa: BLE001
        log.warning("usage extraction failed for %s: %s", key, e)
    return Usage(cli=key, model=req_model or "default")


def _dec(v: float | None) -> Decimal | None:
    return None if v is None else Decimal(str(v))


def record(ctx: UsageCtx, usage: Usage, status: str) -> None:
    """Best-effort: one row per CLI call. Never raises, since it runs in a finally block."""
    try:
        with SessionLocal() as s:
            s.add(m.AIUsage(
                repo_id=ctx.repo_id, scan_id=ctx.scan_id, component_id=ctx.component_id,
                session_label=ctx.session_label[:200], step=ctx.step, cli=usage.cli[:48], model=(usage.model or "default")[:64],
                status=status, cost_usd=_dec(usage.cost_usd), aic=_dec(usage.aic), premium_requests=_dec(usage.premium_requests),
                input_tokens=usage.input_tokens, output_tokens=usage.output_tokens, cache_read_tokens=usage.cache_read_tokens,
                cache_write_tokens=usage.cache_write_tokens, usage_source=usage.usage_source))
            s.commit()
    except Exception as e:  # noqa: BLE001
        log.warning("could not record AI usage: %s", e)


def _f(v) -> float | None:
    return None if v is None else float(v)


def _total(values: list):
    known = [v for v in values if v is not None]
    return sum(known) if known else None


def cost(*, repo_id: int | None = None, component_id: int | None = None) -> dict:
    """Usage of a repository or one entry point in native units. A total is null when every value is NULL."""
    q = select(m.AIUsage).order_by(m.AIUsage.created_at, m.AIUsage.id)
    q = q.where(m.AIUsage.component_id == component_id) if component_id is not None else q.where(m.AIUsage.repo_id == repo_id)
    with SessionLocal() as s:
        rows = s.scalars(q).all()

    kinds = _kinds()
    claude_rows = [r for r in rows if kinds.get(r.cli) == "claude"]
    copilot_rows = [r for r in rows if kinds.get(r.cli) == "copilot"]
    opencode_rows = [r for r in rows if kinds.get(r.cli) == "opencode"]

    def totals(rs, *cols):
        out = {col: _total([_f(getattr(r, col)) for r in rs]) for col in cols}
        for k in ("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"):
            if out.get(k) is not None:
                out[k] = int(out[k])
        return {**out, "calls": len(rs)}

    sessions: dict[tuple, list] = {}
    for r in rows:
        sessions.setdefault(("scan", r.scan_id) if r.scan_id else ("diagram", r.component_id), []).append(r)
    by_session = [
        {"label": rs[0].session_label, "calls": [
            {"n": i, "step": r.step, "attempt": 1, "cli": r.cli, "model": r.model, "cost_usd": _f(r.cost_usd), "aic": _f(r.aic),
             "premium_requests": _f(r.premium_requests), "input_tokens": r.input_tokens, "output_tokens": r.output_tokens,
             "status": r.status, "usage_source": r.usage_source, "created_at": r.created_at.isoformat()}
            for i, r in enumerate(rs, 1)]}
        for rs in sessions.values()
    ]
    models: dict[tuple[str, str], list] = {}
    for r in rows:
        models.setdefault((r.cli, r.model), []).append(r)
    by_model = [
        {"cli": cli, "model": model, "cost_usd": _total([_f(r.cost_usd) for r in rs]), "aic": _total([_f(r.aic) for r in rs]),
         "premium_requests": _total([_f(r.premium_requests) for r in rs]),
         "input_tokens": _total([r.input_tokens for r in rs]), "output_tokens": _total([r.output_tokens for r in rs]),
         "calls": len(rs), "incomplete": any(r.usage_source != "native" for r in rs)}
        for (cli, model), rs in models.items()
    ]
    return {
        "totals": {
            "claude": totals(claude_rows, "cost_usd", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"),
            "copilot": totals(copilot_rows, "aic", "premium_requests", "output_tokens"),
            "opencode": totals(opencode_rows, "cost_usd", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"),
        },
        "by_session": list(reversed(by_session)), "by_model": by_model,
        "incomplete": any(r.usage_source != "native" for r in rows), "has_rows": bool(rows),
    }


def _kinds() -> dict[str, str]:
    from . import providers
    return {p["key"]: p["kind"] for p in providers.list_providers()}


def summaries(column, ids: list[int]) -> dict[int, dict]:
    """Usage summary per repo or scan from ONE grouped query; ids without rows are absent."""
    if not ids:
        return {}
    c = m.AIUsage
    with SessionLocal() as s:
        rows = s.execute(
            select(column, c.cost_usd.label("usd"), c.aic, c.premium_requests, c.output_tokens,
                   case((c.usage_source != "native", 1), else_=0)).where(column.in_(ids))
        ).all()
    out: dict[int, dict] = {}
    for key, usd, aic, prem, out_tok, incomplete in rows:
        d = out.setdefault(key, {"usd": None, "aic": None, "premium_requests": None, "output_tokens": None,
                                 "has_rows": True, "incomplete": False})
        for k, v in (("usd", usd), ("aic", aic), ("premium_requests", prem), ("output_tokens", out_tok)):
            if v is not None:
                d[k] = (d[k] or 0) + float(v)
        d["incomplete"] = d["incomplete"] or bool(incomplete)
    for d in out.values():
        if d["output_tokens"] is not None:
            d["output_tokens"] = int(d["output_tokens"])
    return out
