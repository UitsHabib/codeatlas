import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, DiagramFull, GraphNode } from "../api";
import { Mermaid } from "../Mermaid";
import { SourceView } from "../SourceView";
import { usePoll } from "../usePoll";

export default function DiagramPage() {
  const { id, cid } = useParams();
  const repoId = Number(id), componentId = Number(cid);
  const [d, setD] = useState<DiagramFull | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<{ file: string; line: number | null } | null>(null);
  const [selected, setSelected] = useState<GraphNode | null>(null);

  const load = useCallback(() => api.diagram(componentId).then(setD).catch((e) => setErr(e.message)), [componentId]);
  useEffect(() => { load(); }, [load]);
  usePoll(load, 2000, d?.status === "pending");

  const regenerate = async () => { setErr(null); try { await api.generate(componentId, true); load(); } catch (e) { setErr((e as Error).message); } };

  const onNode = useCallback((nid: string) => {
    const node = d?.graph.nodes[Number(nid.slice(1))];
    if (!node) return;
    setSelected(node);
    if (node.file) setOpen({ file: node.file, line: node.line });
  }, [d]);

  const c = d?.component;
  return (
    <div className="space-y-4">
      <Link to={`/repos/${repoId}`} className="text-sm text-slate-500 hover:underline">← entry points</Link>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{c?.name}</h1>
          <div className="font-mono text-xs text-slate-500">{c?.file}{c?.line ? `:${c.line}` : ""}</div>
        </div>
        <button onClick={regenerate} disabled={d?.status === "pending"} className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm disabled:opacity-40">Regenerate</button>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {d?.status === "pending" && <p className="rounded bg-blue-50 p-3 text-sm text-blue-900">Tracing the code path… this can take a few minutes.</p>}
      {d?.status === "failed" && <p className="rounded bg-red-50 p-3 text-sm text-red-700">Generation failed: {d.error}</p>}
      {d?.stale && <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">Source files used by this diagram have changed since it was generated. Regenerate to refresh it.</p>}
      {d?.status === "ready" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
          <div className="space-y-3">
            {d.summary && <p className="rounded border border-slate-200 bg-white p-3 text-sm">{d.summary}</p>}
            <div className="rounded border border-slate-200 bg-white p-3">
              <Mermaid code={d.mermaid} onNodeClick={onNode} />
              <p className="mt-2 text-xs text-slate-400">Click a node to open its source. Dashed arrows are asynchronous or inferred (“?”) links. Generated with {d.cli}{d.model ? ` / ${d.model}` : ""}.</p>
            </div>
          </div>
          <div className="space-y-3">
            {selected && (
              <div className="rounded border border-slate-200 bg-white p-3 text-sm">
                <div className="font-medium">{selected.label} <span className="text-xs text-slate-500">({selected.type})</span></div>
                {selected.summary && <p className="text-xs text-slate-600">{selected.summary}</p>}
                {!selected.file && <p className="text-xs text-slate-400">Not implemented in this repository.</p>}
              </div>
            )}
            {open && <SourceView repoId={repoId} file={open.file} line={open.line} onClose={() => setOpen(null)} />}
            {!open && (
              <ul className="rounded border border-slate-200 bg-white text-sm">
                {d.graph.nodes.map((n, i) => (
                  <li key={n.id} className="border-b border-slate-100 last:border-0">
                    <button onClick={() => onNode(`n${i}`)} className="flex w-full justify-between gap-2 px-3 py-1.5 text-left hover:bg-slate-50">
                      <span className="truncate">{n.label}</span><span className="text-xs text-slate-400">{n.type}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
