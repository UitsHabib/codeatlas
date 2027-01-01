import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, Component, ErResult, Scan, TableRow } from "../api";
import { DiagramViewer } from "../DiagramViewer";
import { ErDiagramViewer } from "../ErDiagram";
import { useToast } from "../components/Toast";
import { Button, CARD, EmptyState, FIELD, formatUsage, HEADING, Icon, KindChip, MultiSelect, PageHeader, ProgressBar, Skeleton, StatusBadge } from "../components/ui";
import { CostPanel } from "../components/CostPanel";
import { ProviderSelect, useProvider } from "../components/ProviderContext";
import { usePoll } from "../usePoll";

const KINDS = ["api", "worker", "consumer", "scheduler", "other"];
type Tab = "entry" | "db" | "scans";

const BACK_LINK = "inline-flex min-h-10 w-fit items-center gap-2 rounded-control border border-line-strong bg-surface/70 px-4 text-sm font-medium text-body no-underline transition hover:border-white/10 hover:bg-white/5 hover:text-ink";

export default function RepoPage() {
  const id = Number(useParams().id);
  const [repo, setRepo] = useState<Awaited<ReturnType<typeof api.repo>> | null>(null);
  const [scans, setScans] = useState<Scan[]>([]);
  const [tab, setTab] = useState<Tab>("entry");
  const [starting, setStarting] = useState(false);
  const toast = useToast();
  const { cli } = useProvider();

  const loadScans = useCallback(() => {
    api.scans(id).then(setScans).catch((e) => toast(e.message, "error"));
    api.repo(id).then(setRepo).catch((e) => toast(e.message, "error"));
  }, [id, toast]);
  useEffect(loadScans, [loadScans]);
  const running = scans[0]?.status === "running";
  usePoll(loadScans, 2000, running);

  const scan = async (mode: "full" | "incremental") => {
    setStarting(true);
    try { await api.scan(id, mode, cli); toast("Scan started"); loadScans(); } catch (e) { toast((e as Error).message, "error"); }
    setStarting(false);
  };
  const last = scans[0];
  const entryCount = repo ? Object.values(repo.kinds).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <Link to="/" className={BACK_LINK}><Icon name="arrowLeft" />Repositories</Link>
      <PageHeader
        title={repo?.name ?? <Skeleton className="h-8 w-48" />}
        subtitle={<span className="font-mono text-xs">{repo?.path}</span>}
        aside={
          <div className="flex flex-wrap items-center gap-4">
            <ProviderSelect />
            <Button loading={starting || running} onClick={() => scan("incremental")}>{running ? "Scanning…" : last ? "Rescan changes" : "Scan repository"}</Button>
            <Button variant="secondary" disabled={running || starting} onClick={() => scan("full")}>Full rescan</Button>
          </div>
        }
      />
      {running && last && (
        <div className="glass-surface flex flex-col gap-4 border-brand-ring bg-brand-soft/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
            <StatusBadge status="running" />
            <span className="text-muted">{last.batches_done}/{last.batches_total} batches · {last.components_found} entry points · {last.tables_found} tables</span>
          </div>
          <ProgressBar done={last.batches_done} total={last.batches_total} />
        </div>
      )}
      <div role="tablist" aria-label="Repository sections" className="glass-panel flex gap-2 overflow-x-auto p-2">
        {([
          ["entry", `Entry points${repo ? ` · ${entryCount}` : ""}`],
          ["db", `Database${repo ? ` · ${repo.tables}` : ""}`],
          ["scans", `Scans · ${scans.length}`],
        ] as [Tab, string][]).map(([t, label]) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`inline-flex min-h-10 shrink-0 items-center rounded-control px-4 text-sm transition ${
              tab === t
                ? "bg-brand font-semibold text-brand-ink shadow-[0_8px_24px_-12px_rgba(227,176,75,0.5)]"
                : "text-muted hover:bg-white/5 hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "entry" && <EntryPoints repoId={id} refreshKey={last?.status ?? ""} />}
      {tab === "db" && <Database repoId={id} refreshKey={last?.status ?? ""} />}
      {tab === "scans" && <ScanList scans={scans} />}
      <CostPanel load={() => api.repoCost(id)} refreshKey={`${last?.status}${last?.batches_done}`} title="AI usage · this repository" />
    </div>
  );
}

function DiagramBadge({ c }: { c: Component }) {
  const d = c.diagram;
  if (!d) return <span className="text-xs text-subtle">Not generated</span>;
  if (d.status === "ready" && d.stale) return <StatusBadge status="stale" />;
  return <span title={d.error ?? ""}><StatusBadge status={d.status} /></span>;
}

function EntryPoints({ repoId, refreshKey }: { repoId: number; refreshKey: string }) {
  const [q, setQ] = useState("");
  const [kinds, setKinds] = useState<string[]>([]);
  const [diagram, setDiagram] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ total: number; items: Component[] }>({ total: 0, items: [] });
  const [loaded, setLoaded] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const toast = useToast();
  const { cli } = useProvider();
  const limit = 100;

  const load = useCallback(() => {
    api.components(repoId, { q, kind: kinds, diagram, limit, offset: page * limit }).then((d) => { setData(d); setLoaded(true); }).catch((e) => toast(e.message, "error"));
  }, [repoId, q, kinds, diagram, page, toast]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load, refreshKey]);
  useEffect(() => setPage(0), [q, kinds, diagram]);
  usePoll(load, 2500, data.items.some((c) => c.diagram?.status === "pending"));

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const generate = async (ids: number[]) => {
    try { await api.generateMany(repoId, ids, cli); setSel(new Set()); toast(`Generating ${ids.length} diagram${ids.length > 1 ? "s" : ""}…`); load(); } catch (e) { toast((e as Error).message, "error"); }
  };
  const allOnPage = data.items.length > 0 && data.items.every((c) => sel.has(c.id));
  const states = [["none", "Not generated"], ["ready", "Generated"], ["pending", "Generating"], ["failed", "Failed"]];

  return (
    <div className="flex flex-col gap-4">
      <div className="glass-panel relative z-30 flex flex-col gap-4 p-4">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, route, file, handler…" aria-label="Search entry points" className={`${FIELD} w-full`} />
        <div className="flex flex-wrap items-center gap-4">
          <MultiSelect label="Kind" options={KINDS.map((k) => ({ value: k, label: k }))} selected={kinds} onChange={setKinds} />
          <MultiSelect label="Diagram" options={states.map(([value, label]) => ({ value, label }))} selected={diagram ? [diagram] : []} onChange={(v) => setDiagram(v[v.length - 1] ?? "")} />
          {(kinds.length > 0 || diagram) && (
            <button type="button" onClick={() => { setKinds([]); setDiagram(""); }} className="min-h-10 px-4 text-sm font-medium text-brand transition hover:bg-brand/10 rounded-control">
              Clear filters
            </button>
          )}
          <ProviderSelect className="ml-auto" />
          <Button disabled={!sel.size} onClick={() => generate([...sel])}>Generate diagrams{sel.size ? ` (${sel.size})` : ""}</Button>
        </div>
      </div>
      {!loaded ? <Skeleton className="h-64" /> : data.items.length === 0 ? (
        <EmptyState>{data.total === 0 && !q && !kinds.length && !diagram ? "No entry points yet. Run a scan." : "No entry points match your filters."}</EmptyState>
      ) : (
        <div className={`${CARD} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className={`${HEADING} bg-page/60 text-left`}>
              <tr>
                <th className="w-16 px-4 py-4"><input type="checkbox" aria-label="Select all" checked={allOnPage} onChange={() => setSel(allOnPage ? new Set() : new Set(data.items.map((c) => c.id)))} /></th>
                <th className="px-4 py-4">Kind</th>
                <th className="px-4 py-4">Entry point</th>
                <th className="px-4 py-4">Location</th>
                <th className="px-4 py-4">Diagram</th>
                <th className="w-32 px-4 py-4" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((c) => (
                <tr key={c.id} className={`border-t border-line align-top transition-colors hover:bg-white/5 ${sel.has(c.id) ? "bg-link-soft/60" : ""}`}>
                  <td className="px-4 py-4"><input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} /></td>
                  <td className="px-4 py-4"><KindChip kind={c.kind} /></td>
                  <td className="px-4 py-4">
                    <div className="font-medium text-ink">{c.name}</div>
                    {c.description && <div className="mt-1 text-xs leading-4 text-muted">{c.description}</div>}
                  </td>
                  <td className="px-4 py-4 font-mono text-xs text-subtle">{c.file}{c.line ? `:${c.line}` : ""}</td>
                  <td className="px-4 py-4"><DiagramBadge c={c} /></td>
                  <td className="px-4 py-4 text-right">
                    {c.diagram?.status === "ready" || c.diagram?.status === "pending" ? (
                      <Link to={`/repos/${repoId}/components/${c.id}`} className="text-sm font-semibold text-link no-underline hover:text-link-hover hover:underline">View</Link>
                    ) : (
                      <button type="button" onClick={() => generate([c.id])} className="text-sm font-semibold text-link hover:text-link-hover hover:underline">{c.diagram ? "Retry" : "Generate"}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-4 px-4 py-2 text-xs text-muted">
        <span>{data.total} entry points</span>
        <span className="flex items-center gap-2">
          <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Prev</Button>
          <span className="px-2 tabular-nums">Page {page + 1} / {Math.max(1, Math.ceil(data.total / limit))}</span>
          <Button size="sm" variant="secondary" disabled={(page + 1) * limit >= data.total} onClick={() => setPage(page + 1)}>Next</Button>
        </span>
      </div>
    </div>
  );
}

function Database({ repoId, refreshKey }: { repoId: number; refreshKey: string }) {
  const [tables, setTables] = useState<TableRow[]>([]);
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState<string[]>([]);
  const [depth, setDepth] = useState(1);
  const [columns, setColumns] = useState(true);
  const [renderer, setRenderer] = useState<"thoth" | "mermaid">("thoth");
  const [er, setEr] = useState<ErResult | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => { api.tables(repoId, q).then(setTables).catch((e) => toast(e.message, "error")); }, [repoId, q, refreshKey, toast]);

  const show = () => {
    setBusy(true);
    api.er(repoId, focus, depth, columns).then(setEr).catch((e) => { setEr(null); toast(e.message, "error"); }).finally(() => setBusy(false));
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="flex flex-col gap-4">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tables…" aria-label="Search tables" className={`${FIELD} w-full`} />
        <div className="glass-panel max-h-[55vh] overflow-auto">
          {tables.map((t) => (
            <label key={t.name} className={`flex cursor-pointer items-center gap-4 border-b border-line px-4 py-4 text-sm last:border-0 hover:bg-white/5 ${focus.includes(t.name) ? "bg-link-soft" : ""}`}>
              <input type="checkbox" checked={focus.includes(t.name)} onChange={() => setFocus((f) => (f.includes(t.name) ? f.filter((x) => x !== t.name) : [...f, t.name]))} />
              <span className="flex-1 truncate font-medium">{t.name}</span>
              <span className="text-xs text-subtle">{t.columns} cols · {t.relations} rel</span>
            </label>
          ))}
          {!tables.length && <p className="m-0 p-4 text-sm text-muted">No tables discovered.</p>}
        </div>
        <div className="glass-panel flex flex-col gap-4 p-4">
          <label className="flex items-center justify-between gap-4 text-sm">Neighbour depth
            <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} className={`${FIELD} min-w-24`}>{[0, 1, 2, 3].map((d) => <option key={d}>{d}</option>)}</select>
          </label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={columns} onChange={(e) => setColumns(e.target.checked)} /> Show columns</label>
          <Button loading={busy} onClick={show} disabled={!tables.length}>{focus.length ? `Show ${focus.length} table(s) + neighbours` : "Show entire database"}</Button>
        </div>
      </div>
      <div className={`${CARD} min-h-64 p-4`}>
        {er?.truncated && <p className="mb-4 rounded-control border border-warn-line bg-warn-bg px-4 py-4 text-xs text-warn-fg">Showing the {er.tables.length} most-connected of {er.total_tables} tables. Select tables to focus.</p>}
        {er ? (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-4">
              <span className="eyebrow">Renderer</span>
              <div className="inline-flex rounded-control border border-line-strong bg-page/60 p-1" role="group" aria-label="ER diagram renderer">
                {([["thoth", "Thoth Flow"], ["mermaid", "Mermaid"]] as const).map(([key, label]) => (
                  <button key={key} type="button" aria-pressed={renderer === key} onClick={() => setRenderer(key)}
                    className={`min-h-8 rounded-control px-4 text-xs font-semibold transition-colors ${renderer === key ? "bg-surface-raised text-ink shadow-sm" : "text-muted hover:text-ink"}`}>{label}</button>
                ))}
              </div>
            </div>
            {renderer === "thoth"
              ? <ErDiagramViewer tables={er.table_defs} relationships={er.relationships} showColumns={columns} />
              : <DiagramViewer code={er.mermaid} />}
          </>
        ) : <EmptyState>Pick tables (or none for everything) and press the button.</EmptyState>}
      </div>
    </div>
  );
}

function ScanList({ scans }: { scans: Scan[] }) {
  if (!scans.length) return <EmptyState>No scans yet.</EmptyState>;
  return (
    <div className="flex flex-col gap-4">
      {scans.map((s) => (
        <div key={s.id} className="glass-panel flex flex-col gap-2 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <b className="text-base font-semibold">#{s.id} · {s.mode}</b>
            <span className="flex items-center gap-4">{formatUsage(s.usage) && <span className="text-xs tabular-nums text-muted">{formatUsage(s.usage)}</span>}<StatusBadge status={s.status} /></span>
          </div>
          <div className="text-xs leading-5 text-muted">
            {new Date(s.started_at).toLocaleString()} · {s.commit_sha?.slice(0, 8) ?? "no git"} · {s.files_changed} files analysed of {s.files_candidate} candidates ({s.files_total} total) · {s.batches_done}/{s.batches_total} batches
          </div>
          {s.errors.map((e, i) => <div key={i} className="text-xs text-red-300">batch {e.batch ?? "-"}: {e.error}</div>)}
        </div>
      ))}
    </div>
  );
}
