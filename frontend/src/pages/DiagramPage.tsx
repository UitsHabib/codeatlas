import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, DiagramFull, GraphNode } from "../api";
import { DiagramViewer } from "../DiagramViewer";
import { FlowDiagramViewer } from "../FlowDiagram";
import { SourceView } from "../SourceView";
import { useToast } from "../components/Toast";
import { Button, CARD, Icon, PageHeader, Skeleton, Spinner, StatusBadge } from "../components/ui";
import { CostPanel } from "../components/CostPanel";
import { ProviderSelect, useProvider } from "../components/ProviderContext";
import { usePoll } from "../usePoll";

const BACK_LINK = "inline-flex min-h-10 w-fit items-center gap-2 rounded-control border border-line-strong bg-surface/70 px-4 text-sm font-medium text-body no-underline transition hover:border-white/10 hover:bg-white/5 hover:text-ink";

export default function DiagramPage() {
  const { id, cid } = useParams();
  const repoId = Number(id), componentId = Number(cid);
  const [d, setD] = useState<DiagramFull | null>(null);
  const [open, setOpen] = useState<{ file: string; line: number | null } | null>(null);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [renderer, setRenderer] = useState<"thoth" | "mermaid">("thoth");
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

  const openNode = useCallback((index: number) => {
    const node = d?.graph.nodes[index];
    if (!node) return;
    setSelected(node);
    setSelectedIndex(index);
    if (node.file) setOpen({ file: node.file, line: node.line });
  }, [d]);

  const onMermaidNode = useCallback((nid: string) => openNode(Number(nid.slice(1))), [openNode]);

  const c = d?.component;
  const status = d ? (d.status === "ready" && d.stale ? "stale" : d.status) : "";
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <Link to={`/repos/${repoId}`} className={BACK_LINK}><Icon name="arrowLeft" />Entry points</Link>
      <PageHeader
        title={c?.name ?? <Skeleton className="h-8 w-64" />}
        subtitle={<span className="font-mono text-xs">{c?.file}{c?.line ? `:${c.line}` : ""}</span>}
        aside={<div className="flex flex-wrap items-center gap-4">{status && <StatusBadge status={status} />}<ProviderSelect /><Button variant="secondary" onClick={regenerate} disabled={pending}>Regenerate</Button></div>}
      />
      {pending && (
        <div className="glass-surface flex items-center gap-4 border-brand-ring bg-brand-soft/60 p-4 text-sm text-st-running-fg">
          <Spinner className="h-5 w-5" />
          <div className="flex flex-col gap-1">
            <span>Tracing the code path… <span className="tabular-nums">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</span></span>
            <span className="text-xs text-muted">This usually takes 1–3 minutes. You can leave this page; the result is saved.</span>
          </div>
        </div>
      )}
      {d?.status === "failed" && <p role="alert" className="m-0 rounded-control border border-red-400/30 bg-red-500/10 px-4 py-4 text-sm text-red-300">Generation failed: {d.error}</p>}
      <CostPanel load={() => api.componentCost(componentId)} refreshKey={d?.status} title="AI usage · this diagram" />
      {d?.stale && <p className="m-0 rounded-card border border-warn-line bg-warn-bg px-4 py-4 text-sm text-warn-fg">Source files used by this diagram have changed since it was generated. Regenerate to refresh it.</p>}
      {d?.status === "ready" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
          <div className="flex min-w-0 flex-col gap-4">
            {d.summary && <p className={`${CARD} m-0 p-4 text-sm leading-6 text-body`}>{d.summary}</p>}
            <div className={`${CARD} p-4`}>
              <div className="mb-4 flex flex-wrap items-center gap-4">
                <span className="eyebrow">Renderer</span>
                <div className="inline-flex rounded-control border border-line-strong bg-page/60 p-1" role="group" aria-label="Flow diagram renderer">
                  {([["thoth", "Thoth Flow"], ["mermaid", "Mermaid"]] as const).map(([key, label]) => (
                    <button key={key} type="button" aria-pressed={renderer === key} onClick={() => setRenderer(key)}
                      className={`min-h-8 rounded-control px-4 text-xs font-semibold transition-colors ${renderer === key ? "bg-surface-raised text-ink shadow-sm" : "text-muted hover:text-ink"}`}>{label}</button>
                  ))}
                </div>
              </div>
              {renderer === "thoth"
                ? <FlowDiagramViewer graph={d.graph} selectedIndex={selectedIndex} onNodeClick={openNode} />
                : <DiagramViewer code={d.mermaid} onNodeClick={onMermaidNode} />}
              <p className="mt-4 text-xs text-subtle">Click a node to open its source. Dashed arrows are asynchronous or inferred (“?”) links. Generated with {d.cli}{d.model ? ` / ${d.model}` : ""}.</p>
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {selected && (
              <div className={`${CARD} p-4 text-sm`}>
                <div className="font-semibold">{selected.label} <span className="text-xs font-normal text-subtle">({selected.type})</span></div>
                {selected.summary && <p className="mb-0 mt-2 text-xs leading-5 text-muted">{selected.summary}</p>}
                {!selected.file && <p className="mb-0 mt-2 text-xs text-subtle">Not implemented in this repository.</p>}
              </div>
            )}
            {open && <SourceView repoId={repoId} file={open.file} line={open.line} onClose={() => setOpen(null)} />}
            {!open && (
              <ul className={`${CARD} m-0 list-none overflow-hidden p-0 text-sm`}>
                {d.graph.nodes.map((n, i) => (
                  <li key={n.id} className="border-b border-line last:border-0">
                    <button type="button" onClick={() => openNode(i)} className="flex min-h-10 w-full items-center justify-between gap-4 px-4 py-2 text-left transition-colors hover:bg-white/5">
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
