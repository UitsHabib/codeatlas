import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, Component, ErResult, Scan, TableRow } from "../api";
import { DiagramViewer } from "../DiagramViewer";
import { usePoll } from "../usePoll";

const KINDS = ["api", "worker", "consumer", "scheduler", "other"];
type Tab = "entry" | "db" | "scans";

export default function RepoPage() {
  const id = Number(useParams().id);
  const [repo, setRepo] = useState<Awaited<ReturnType<typeof api.repo>> | null>(null);
  const [scans, setScans] = useState<Scan[]>([]);
  const [tab, setTab] = useState<Tab>("entry");
  const [err, setErr] = useState<string | null>(null);

  const loadScans = useCallback(() => {
    api.scans(id).then(setScans).catch((e) => setErr(e.message));
    api.repo(id).then(setRepo).catch((e) => setErr(e.message));
  }, [id]);
  useEffect(loadScans, [loadScans]);
  const running = scans[0]?.status === "running";
  usePoll(loadScans, 2000, running);

  const scan = async (mode: "full" | "incremental") => {
    setErr(null);
    try { await api.scan(id, mode); loadScans(); } catch (e) { setErr((e as Error).message); }
  };
  const last = scans[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link to="/" className="text-sm text-slate-500 hover:underline">← repositories</Link>
          <h1 className="text-xl font-semibold">{repo?.name}</h1>
          <div className="font-mono text-xs text-slate-500">{repo?.path}</div>
        </div>
        <div className="flex gap-2">
          <button disabled={running} onClick={() => scan("incremental")} className="rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-40">
            {last ? "Rescan changes" : "Scan repository"}
          </button>
          <button disabled={running} onClick={() => scan("full")} className="rounded border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-40">Full rescan</button>
        </div>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {running && last && (
        <div className="rounded bg-blue-50 p-3 text-sm text-blue-900">
          Scanning… {last.batches_done}/{last.batches_total} batches · {last.components_found} entry points · {last.tables_found} tables
          <div className="mt-2 h-1.5 rounded bg-blue-200"><div className="h-1.5 rounded bg-blue-600" style={{ width: `${last.batches_total ? (100 * last.batches_done) / last.batches_total : 5}%` }} /></div>
        </div>
      )}
      <nav className="flex gap-4 border-b border-slate-200 text-sm">
        {([["entry", `Entry points${repo ? ` (${Object.values(repo.kinds).reduce((a, b) => a + b, 0)})` : ""}`], ["db", `Database${repo ? ` (${repo.tables})` : ""}`], ["scans", "Scans"]] as [Tab, string][]).map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)} className={`-mb-px border-b-2 px-1 pb-2 ${tab === t ? "border-slate-900 font-medium" : "border-transparent text-slate-500"}`}>{label}</button>
        ))}
      </nav>
      {tab === "entry" && <EntryPoints repoId={id} refreshKey={last?.status ?? ""} />}
      {tab === "db" && <Database repoId={id} refreshKey={last?.status ?? ""} />}
      {tab === "scans" && <ScanList scans={scans} />}
    </div>
  );
}

function DiagramBadge({ c }: { c: Component }) {
  const d = c.diagram;
  if (!d) return <span className="text-slate-400">—</span>;
  if (d.status === "pending") return <span className="text-blue-600">generating…</span>;
  if (d.status === "failed") return <span className="text-red-600" title={d.error ?? ""}>failed</span>;
  return d.stale ? <span className="text-amber-600">stale</span> : <span className="text-green-700">ready</span>;
}

function EntryPoints({ repoId, refreshKey }: { repoId: number; refreshKey: string }) {
  const [q, setQ] = useState("");
  const [kinds, setKinds] = useState<string[]>([]);
  const [diagram, setDiagram] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ total: number; items: Component[] }>({ total: 0, items: [] });
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const limit = 100;

  const load = useCallback(() => {
    api.components(repoId, { q, kind: kinds, diagram, limit, offset: page * limit }).then(setData).catch((e) => setErr(e.message));
  }, [repoId, q, kinds, diagram, page]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load, refreshKey]);
  useEffect(() => setPage(0), [q, kinds, diagram]);
  usePoll(load, 2500, data.items.some((c) => c.diagram?.status === "pending"));

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const generate = async (ids: number[]) => {
    setErr(null);
    try { await api.generateMany(repoId, ids); setSel(new Set()); load(); } catch (e) { setErr((e as Error).message); }
  };
  const allOnPage = data.items.length > 0 && data.items.every((c) => sel.has(c.id));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, route, file, handler…" className="w-72 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm" />
        {KINDS.map((k) => (
          <button key={k} onClick={() => setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k]))}
            className={`rounded-full border px-3 py-1 text-xs ${kinds.includes(k) ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white"}`}>{k}</button>
        ))}
        <select value={diagram} onChange={(e) => setDiagram(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm">
          <option value="">any diagram state</option><option value="none">not generated</option><option value="ready">generated</option>
          <option value="pending">generating</option><option value="failed">failed</option>
        </select>
        <button disabled={!sel.size} onClick={() => generate([...sel])} className="ml-auto rounded bg-indigo-600 px-3 py-1.5 text-sm text-white disabled:opacity-40">
          Generate diagrams for {sel.size} selected
        </button>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="overflow-hidden rounded border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-left text-xs uppercase text-slate-500">
            <tr>
              <th className="w-8 p-2"><input type="checkbox" checked={allOnPage} onChange={() => setSel(allOnPage ? new Set() : new Set(data.items.map((c) => c.id)))} /></th>
              <th className="p-2">Kind</th><th className="p-2">Entry point</th><th className="p-2">Location</th><th className="p-2">Diagram</th><th className="w-40 p-2" />
            </tr>
          </thead>
          <tbody>
            {data.items.map((c) => (
              <tr key={c.id} className="border-t border-slate-100 align-top">
                <td className="p-2"><input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} /></td>
                <td className="p-2"><span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{c.kind}</span></td>
                <td className="p-2">
                  <div className="font-medium">{c.name}</div>
                  {c.description && <div className="text-xs text-slate-500">{c.description}</div>}
                </td>
                <td className="p-2 font-mono text-xs text-slate-500">{c.file}{c.line ? `:${c.line}` : ""}</td>
                <td className="p-2 text-xs"><DiagramBadge c={c} /></td>
                <td className="p-2 text-right text-xs">
                  {c.diagram?.status === "ready" || c.diagram?.status === "pending" ? (
                    <Link to={`/repos/${repoId}/components/${c.id}`} className="text-indigo-600 hover:underline">view</Link>
                  ) : (
                    <button onClick={() => generate([c.id])} className="text-indigo-600 hover:underline">{c.diagram ? "retry" : "generate"}</button>
                  )}
                </td>
              </tr>
            ))}
            {!data.items.length && <tr><td colSpan={6} className="p-6 text-center text-slate-500">No entry points{data.total === 0 ? " yet. Run a scan." : " match."}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>{data.total} entry points</span>
        <span className="space-x-2">
          <button disabled={page === 0} onClick={() => setPage(page - 1)} className="disabled:opacity-30">‹ prev</button>
          <span>page {page + 1} / {Math.max(1, Math.ceil(data.total / limit))}</span>
          <button disabled={(page + 1) * limit >= data.total} onClick={() => setPage(page + 1)} className="disabled:opacity-30">next ›</button>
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
  const [er, setEr] = useState<ErResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { api.tables(repoId, q).then(setTables).catch((e) => setErr(e.message)); }, [repoId, q, refreshKey]);

  const show = () => {
    setErr(null);
    api.er(repoId, focus, depth, columns).then(setEr).catch((e) => { setEr(null); setErr(e.message); });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <div className="space-y-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tables…" className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm" />
        <div className="max-h-[60vh] overflow-auto rounded border border-slate-200 bg-white">
          {tables.map((t) => (
            <label key={t.name} className="flex cursor-pointer items-center gap-2 border-b border-slate-100 px-3 py-1.5 text-sm hover:bg-slate-50">
              <input type="checkbox" checked={focus.includes(t.name)} onChange={() => setFocus((f) => (f.includes(t.name) ? f.filter((x) => x !== t.name) : [...f, t.name]))} />
              <span className="flex-1 truncate">{t.name}</span>
              <span className="text-xs text-slate-400">{t.columns} cols · {t.relations} rel</span>
            </label>
          ))}
          {!tables.length && <p className="p-4 text-sm text-slate-500">No tables discovered.</p>}
        </div>
        <label className="flex items-center gap-2 text-sm">Neighbour depth
          <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} className="rounded border border-slate-300 bg-white px-1">{[0, 1, 2, 3].map((d) => <option key={d}>{d}</option>)}</select>
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={columns} onChange={(e) => setColumns(e.target.checked)} /> Show columns</label>
        <button onClick={show} disabled={!tables.length} className="w-full rounded bg-indigo-600 px-3 py-2 text-sm text-white disabled:opacity-40">
          {focus.length ? `Show ${focus.length} table(s) + neighbours` : "Show entire database"}
        </button>
      </div>
      <div className="min-h-64 rounded border border-slate-200 bg-white p-3">
        {err && <p className="text-sm text-red-600">{err}</p>}
        {er?.truncated && <p className="mb-2 rounded bg-amber-50 p-2 text-xs text-amber-800">Showing the {er.tables.length} most-connected of {er.total_tables} tables. Select tables to focus.</p>}
        {er ? <DiagramViewer code={er.mermaid} /> : <p className="text-sm text-slate-500">Pick tables (or none for everything) and press the button.</p>}
      </div>
    </div>
  );
}

function ScanList({ scans }: { scans: Scan[] }) {
  return (
    <div className="space-y-2">
      {scans.map((s) => (
        <div key={s.id} className="rounded border border-slate-200 bg-white p-3 text-sm">
          <div className="flex justify-between"><b>#{s.id} {s.mode}</b><span>{s.status}</span></div>
          <div className="text-xs text-slate-500">
            {new Date(s.started_at).toLocaleString()} · {s.commit_sha?.slice(0, 8) ?? "no git"} · {s.files_changed} files analysed of {s.files_candidate} candidates ({s.files_total} total) · {s.batches_done}/{s.batches_total} batches
          </div>
          {s.errors.map((e, i) => <div key={i} className="mt-1 text-xs text-red-600">batch {e.batch ?? "-"}: {e.error}</div>)}
        </div>
      ))}
    </div>
  );
}
