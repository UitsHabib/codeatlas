import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, DiagramFull, GraphNode } from "../api";
import { DiagramViewer } from "../DiagramViewer";
import { SourceView } from "../SourceView";
import { useToast } from "../components/Toast";
import { Button, CARD, Icon, PageHeader, Skeleton, Spinner, StatusBadge } from "../components/ui";
import { CostPanel } from "../components/CostPanel";
import { ProviderSelect, useProvider } from "../components/ProviderContext";
import { usePoll } from "../usePoll";

export default function DiagramPage() {
  const { id, cid } = useParams();
  const repoId = Number(id), componentId = Number(cid);
  const [d, setD] = useState<DiagramFull | null>(null);
  const [open, setOpen] = useState<{ file: string; line: number | null } | null>(null);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const toast = useToast();
  const { cli } = useProvider();

  const load = useCallback(() => api.diagram(componentId).then(setD).catch((e) => toast(e.message, "error")), [componentId, toast]);
  useEffect(() => { load(); }, [load]);
  usePoll(load, 2000, d?.status === "pending");

  const pending = d?.status === "pending";
  useEffect(() => {
    if (!pending) return;
    setElapsed(0);
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [pending]);

  const regenerate = async () => { try { await api.generate(componentId, true, cli); toast("Regenerating…"); load(); } catch (e) { toast((e as Error).message, "error"); } };

  const onNode = useCallback((nid: string) => {
    const node = d?.graph.nodes[Number(nid.slice(1))];
    if (!node) return;
    setSelected(node);
    if (node.file) setOpen({ file: node.file, line: node.line });
  }, [d]);

  const c = d?.component;
  const status = d ? (d.status === "ready" && d.stale ? "stale" : d.status) : "";
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Link to={`/repos/${repoId}`} className="inline-flex w-fit items-center gap-1.5 text-sm text-muted no-underline hover:text-ink"><Icon name="arrowLeft" />Entry points</Link>
      <PageHeader title={c?.name ?? <Skeleton className="h-8 w-64" />}
        subtitle={<span className="font-mono text-xs">{c?.file}{c?.line ? `:${c.line}` : ""}</span>}
        aside={<div className="flex items-center gap-3">{status && <StatusBadge status={status} />}<ProviderSelect /><Button variant="secondary" onClick={regenerate} disabled={pending}>Regenerate</Button></div>} />
      {pending && (
        <div className={`${CARD} flex items-center gap-3 border-brand-ring bg-brand-soft p-4 text-sm text-st-running-fg`}>
          <Spinner className="h-5 w-5" />
          <div>Tracing the code path… <span className="tabular-nums">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</span>
            <div className="text-xs text-muted">This usually takes 1–3 minutes. You can leave this page; the result is saved.</div></div>
        </div>
      )}
      {d?.status === "failed" && <p role="alert" className="rounded-control border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">Generation failed: {d.error}</p>}
      <CostPanel load={() => api.componentCost(componentId)} refreshKey={d?.status} title="AI usage · this diagram" />
      {d?.stale && <p className="rounded-control border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn-fg">Source files used by this diagram have changed since it was generated. Regenerate to refresh it.</p>}
      {d?.status === "ready" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
          <div className="flex min-w-0 flex-col gap-3">
            {d.summary && <p className={`${CARD} m-0 p-4 text-sm leading-relaxed text-body`}>{d.summary}</p>}
            <div className={`${CARD} p-3`}>
              <DiagramViewer code={d.mermaid} onNodeClick={onNode}
                footer={` Click a node to open its source. Dashed arrows are asynchronous or inferred (“?”) links. Generated with ${d.cli}${d.model ? ` / ${d.model}` : ""}.`} />
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            {selected && (
              <div className={`${CARD} p-4 text-sm`}>
                <div className="font-semibold">{selected.label} <span className="text-xs font-normal text-subtle">({selected.type})</span></div>
                {selected.summary && <p className="mb-0 mt-1 text-xs text-muted">{selected.summary}</p>}
                {!selected.file && <p className="mb-0 mt-1 text-xs text-subtle">Not implemented in this repository.</p>}
              </div>
            )}
            {open && <SourceView repoId={repoId} file={open.file} line={open.line} onClose={() => setOpen(null)} />}
            {!open && (
              <ul className={`${CARD} m-0 list-none overflow-hidden p-0 text-sm`}>
                {d.graph.nodes.map((n, i) => (
                  <li key={n.id} className="border-b border-line last:border-0">
                    <button onClick={() => onNode(`n${i}`)} className="flex w-full justify-between gap-2 px-4 py-2 text-left transition-colors hover:bg-slate-50">
                      <span className="truncate">{n.label}</span><span className="text-xs text-subtle">{n.type}</span>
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
