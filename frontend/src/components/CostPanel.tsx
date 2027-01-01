import { useEffect, useState } from "react";
import { api, CostCall, CostData } from "../api";
import { CARD, formatAic, formatTokens, formatUsd, HEADING } from "./ui";

const dash = (title: string) => <span title={title} className="text-subtle">—</span>;

function Row({ c }: { c: CostCall }) {
  const claude = c.cli.startsWith("claude");
  const copilot = c.cli.startsWith("copilot");
  const opencode = c.cli.startsWith("opencode");
  return (
    <tr className="border-t border-line">
      <td className="px-2 py-2">{c.step ?? `call ${c.n}`}</td>
      <td className="px-2 py-2 text-muted">{c.cli} · {c.model}</td>
      <td className="px-2 py-2 text-right tabular-nums">{c.cost_usd != null ? formatUsd(c.cost_usd) : dash(copilot ? "n/a for Copilot" : "not reported")}</td>
      <td className="px-2 py-2 text-right tabular-nums">{c.aic != null ? formatAic(c.aic) : dash(claude ? "n/a for Claude" : opencode ? "n/a for OpenCode" : "not reported")}</td>
      <td className="px-2 py-2 text-right tabular-nums">{formatTokens(c.input_tokens)}</td>
      <td className="px-2 py-2 text-right tabular-nums">{formatTokens(c.output_tokens)}</td>
      <td className="px-2 py-2">{c.status !== "ok" && <span className="rounded-full border border-red-400/30 bg-red-500/10 px-2 py-1 text-xs text-red-300">{c.status}</span>}</td>
    </tr>
  );
}

/** Collapsible AI usage: Claude and OpenCode in USD, Copilot in AIC and premium requests (never combined), per session and per call. */
export function CostPanel({ load, refreshKey, title = "AI usage" }: { load: () => Promise<CostData>; refreshKey?: unknown; title?: string }) {
  const [data, setData] = useState<CostData | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { load().then(setData).catch(() => setData(null)); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data?.has_rows) return null;
  const { claude, copilot, opencode } = data.totals;
  const summary = [
    claude.calls ? `Claude ${claude.cost_usd != null ? formatUsd(claude.cost_usd) : "—"}` : null,
    copilot.calls ? `Copilot ${copilot.aic != null ? formatAic(copilot.aic) : "—"}` : null,
    opencode.calls ? `OpenCode ${opencode.cost_usd != null ? formatUsd(opencode.cost_usd) : "—"}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <section className={`${CARD} text-sm`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-10 w-full items-center justify-between gap-4 bg-transparent p-4 text-left">
        <span className={HEADING}>{title}</span>
        <span className="flex items-center gap-4 text-ink">
          {data.incomplete && <span title="Some usage was not reported" className="rounded-full border border-warn-line bg-warn-bg px-4 py-1 text-xs text-warn-fg">incomplete</span>}
          <span className="tabular-nums">{summary}</span>
          <span className="text-subtle">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-4 border-t border-line p-4">
          {claude.calls > 0 && <div>Claude: <b>{claude.cost_usd != null ? formatUsd(claude.cost_usd) : "—"}</b> · in {formatTokens(claude.input_tokens)} / out {formatTokens(claude.output_tokens)} tokens · cache read {formatTokens(claude.cache_read_tokens)} / write {formatTokens(claude.cache_write_tokens)}</div>}
          {copilot.calls > 0 && <div>Copilot: <b>{copilot.aic != null ? formatAic(copilot.aic) : "—"}</b> · {copilot.premium_requests ?? "—"} premium requests · out {formatTokens(copilot.output_tokens)} tokens</div>}
          {opencode.calls > 0 && <div>OpenCode: <b>{opencode.cost_usd != null ? formatUsd(opencode.cost_usd) : "—"}</b> · in {formatTokens(opencode.input_tokens)} / out {formatTokens(opencode.output_tokens)} tokens · cache read {formatTokens(opencode.cache_read_tokens)} / write {formatTokens(opencode.cache_write_tokens)}</div>}
          {data.by_model.length > 1 && <div className="text-xs text-muted">{data.by_model.map((m) => `${m.model}: ${m.cli.startsWith("copilot") ? (m.aic != null ? formatAic(m.aic) : "—") : (m.cost_usd != null ? formatUsd(m.cost_usd) : "—")} (${m.calls})`).join(" · ")}</div>}
          <div className="overflow-x-auto">
            {data.by_session.map((s, i) => (
              <div key={i} className="mb-4 last:mb-0">
                <div className="mb-2 text-xs font-semibold text-muted">{s.label} · {s.calls.length} call{s.calls.length === 1 ? "" : "s"}</div>
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-subtle"><th className="px-2 py-2">Step</th><th className="px-2 py-2">Model</th><th className="px-2 py-2 text-right">USD</th><th className="px-2 py-2 text-right">AIC</th><th className="px-2 py-2 text-right">In tokens</th><th className="px-2 py-2 text-right">Out tokens</th><th /></tr></thead>
                  <tbody>{s.calls.map((c) => <Row key={c.n} c={c} />)}</tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
