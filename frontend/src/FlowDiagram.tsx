import dagre from "@dagrejs/dagre";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  parseColor,
  type EdgeRenderer,
  type EdgeRenderers,
  type FlowEdge,
  type FlowInstance,
  type FlowNode,
  type FontSpec,
  type NodeRenderer,
  type NodeRenderers,
  type Painter,
} from "thoth-flow";
import { ThothFlow } from "thoth-flow/react";
import type { DiagramFull, GraphNode } from "./api";
import { Button, Icon } from "./components/ui";

const SANS = "Inter Variable, ui-sans-serif, system-ui, sans-serif";
const MONO = "JetBrains Mono Variable, ui-monospace, SFMono-Regular, Menlo, monospace";

const INK = parseColor("#0e1525");
const SUBTLE = parseColor("#5b6475");
const BRAND = parseColor("#3a4bdb");
const LINE_STRONG = parseColor("#d5dae1");
const LOD = parseColor("#c7d2fe");

type FlowGraph = DiagramFull["graph"];
type EdgeKind = "sync" | "async" | "db" | "http";

type NodeStyle = { fill: string; accent: string; radius: number };

// Mirrors the Mermaid class colours in backend/app/mermaid.py so both renderers read the same.
const NODE_STYLES: Record<string, NodeStyle> = {
  entrypoint: { fill: "#eff6ff", accent: "#2563eb", radius: 16 },
  controller: { fill: "#eef2ff", accent: "#4f46e5", radius: 10 },
  service: { fill: "#f0fdf4", accent: "#16a34a", radius: 10 },
  repository: { fill: "#fefce8", accent: "#ca8a04", radius: 10 },
  database: { fill: "#fffbeb", accent: "#b45309", radius: 10 },
  cache: { fill: "#fff7ed", accent: "#ea580c", radius: 10 },
  queue: { fill: "#fdf2f8", accent: "#db2777", radius: 10 },
  external: { fill: "#f3f4f6", accent: "#4b5563", radius: 10 },
  worker: { fill: "#f0fdfa", accent: "#0d9488", radius: 10 },
  other: { fill: "#f9fafb", accent: "#6b7280", radius: 10 },
};

const EDGE_STYLES: Record<EdgeKind, { color: string; label: string }> = {
  sync: { color: "#64748b", label: "sync" },
  async: { color: "#db2777", label: "async" },
  db: { color: "#b45309", label: "db" },
  http: { color: "#2563eb", label: "http" },
};

const NODE_H = 62;

type FlowNodeData = { label: string; kind: string; file: string | null; line: number | null };

const font = (family: string, size: number, weight?: number | string): FontSpec => ({ family, size, weight });

function styleOf(kind: string): NodeStyle {
  return NODE_STYLES[kind] ?? NODE_STYLES.other;
}

function dataOf(node: FlowNode): FlowNodeData {
  return node.data as unknown as FlowNodeData;
}

function nodeSize(data: FlowNodeData) {
  const labelWidth = data.label.length * 7.4;
  const fileWidth = data.file ? (data.file.length + (data.line ? 5 : 0)) * 6.1 : 0;
  return { width: Math.min(240, Math.max(150, 30 + Math.max(labelWidth, fileWidth))), height: NODE_H };
}

const nodeRenderer: NodeRenderer = {
  measure(node) {
    return nodeSize(dataOf(node));
  },
  lodColor() {
    return LOD;
  },
  draw(node, p: Painter, state) {
    const data = dataOf(node);
    const { width: w } = nodeSize(data);
    const st = styleOf(data.kind);
    const fill = parseColor(st.fill);
    const accent = parseColor(st.accent);
    p.rect(0, 0, w, NODE_H, { fill, stroke: state.selected ? BRAND : LINE_STRONG, strokeWidth: state.selected ? 2 : 1, radius: st.radius });
    p.rect(0, 0, 4, NODE_H, { fill: accent, radius: [st.radius, 0, 0, st.radius] });
    p.text(data.kind.toUpperCase(), 16, 15, { font: font(MONO, 9, 700), color: accent, maxWidth: w - 30, background: fill });
    p.text(data.label, 16, 32, { font: font(SANS, 13, 600), color: INK, maxWidth: w - 30, background: fill });
    if (data.file) {
      const loc = `${data.file}${data.line ? `:${data.line}` : ""}`;
      p.text(loc, 16, 49, { font: font(MONO, 9.5, 400), color: SUBTLE, maxWidth: w - 30, background: fill });
    }
  },
  handle(node, _handleId, kind) {
    const { width: w } = nodeSize(dataOf(node));
    const source = kind === "source";
    return { x: source ? w : 0, y: NODE_H / 2, side: source ? "right" : "left" };
  },
};

const NODE_TYPES: NodeRenderers = Object.fromEntries(
  Object.keys(NODE_STYLES).map((k) => [k, nodeRenderer as NodeRenderer<never>]),
);

const edgeRenderer: EdgeRenderer = {
  path: "smoothstep",
  borderRadius: 14,
  offset: 22,
  style(edge, state) {
    const data = edge.data as { kind?: EdgeKind; inferred?: boolean } | undefined;
    const kind: EdgeKind = data?.kind && data.kind in EDGE_STYLES ? data.kind : "sync";
    const color = state.selected ? BRAND : parseColor(EDGE_STYLES[kind].color);
    const dashed = kind === "async" || Boolean(data?.inferred);
    return {
      color,
      width: state.selected ? 2 : 1.6,
      ...(dashed ? { strokeDasharray: [6, 4] as const } : {}),
    };
  },
};

const EDGE_TYPES: EdgeRenderers = { flow: edgeRenderer as EdgeRenderer<never> };

type Layout = { nodes: FlowNode[]; edges: FlowEdge[]; signature: string };

const LABEL_MAX_CHARS = 46;
const LABEL_H = 16;
// Approximate Inter 11px advance + Thoth's label box padding; used only to reserve layout space.
const labelWidth = (label: string) => Math.ceil(label.length * 6 * 1.02 + 12);

function buildLayout(graph: FlowGraph): Layout {
  const ids = new Map(graph.nodes.map((n, i) => [n.id, `n${i}`]));
  const datas: FlowNodeData[] = graph.nodes.map((n: GraphNode) => ({
    label: n.label, kind: n.type, file: n.file, line: n.line,
  }));
  const sizes = datas.map((d) => nodeSize(d));
  const validEdges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target);

  type PreparedEdge = { id: string; source: string; target: string; label: string; kind: EdgeKind; inferred: boolean };
  const prepared: PreparedEdge[] = validEdges.map((e, i) => {
    const inferred = e.confidence === "inferred";
    const raw = `${e.label ?? ""}${inferred ? " ?" : ""}`.trim();
    const label = raw.length > LABEL_MAX_CHARS ? `${raw.slice(0, LABEL_MAX_CHARS - 1)}…` : raw;
    return {
      id: `e${i}:${e.source}->${e.target}`,
      source: ids.get(e.source)!,
      target: ids.get(e.target)!,
      label,
      kind: e.kind in EDGE_STYLES ? (e.kind as EdgeKind) : "sync",
      inferred,
    };
  });

  // Dagre does the layout and reserves room for edge labels when an edge carries width/height
  // (it inserts a label node between ranks). Thoth only draws labels at the edge midpoint, so
  // without this the label sits on top of the neighbouring node. One layout edge per node pair.
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 38, ranksep: 26, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  datas.forEach((_, i) => g.setNode(`n${i}`, sizes[i]));
  const layoutPairs = new Map<string, PreparedEdge>();
  for (const e of prepared) {
    const key = `${e.source}\0${e.target}`;
    const prev = layoutPairs.get(key);
    if (!prev || e.label.length > prev.label.length) layoutPairs.set(key, e);
  }
  for (const [key, e] of layoutPairs) {
    const [source, target] = key.split("\0");
    g.setEdge(source, target, e.label ? { width: labelWidth(e.label), height: LABEL_H, labelpos: "c" } : {});
  }
  dagre.layout(g);

  let minX = Infinity, minY = Infinity;
  const positions = datas.map((_, i) => {
    const pos = g.node(`n${i}`);
    const { width, height } = sizes[i];
    const x = (pos?.x ?? width / 2) - width / 2;
    const y = (pos?.y ?? height / 2) - height / 2;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    return { x, y };
  });

  const nodes: FlowNode[] = datas.map((data, i) => ({
    id: `n${i}`,
    type: data.kind in NODE_STYLES ? data.kind : "other",
    position: { x: positions[i].x - minX + 24, y: positions[i].y - minY + 24 },
    data: { ...data },
  }));

  const edges: FlowEdge[] = prepared.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    type: "flow",
    data: { kind: e.kind, inferred: e.inferred },
    markerEnd: { type: "arrowclosed", width: 11, height: 11 },
    ...(e.label ? {
      label: e.label,
      labelStyle: { font: { family: SANS, size: 11 }, color: SUBTLE },
      labelBgStyle: { fill: "#ffffff", stroke: "#e3e6ec", strokeWidth: 1 },
      labelBgPadding: [5, 3] as const,
      labelBgBorderRadius: 4,
    } : {}),
  }));

  const signature = JSON.stringify([
    datas.map((d) => [d.label, d.kind, d.file, d.line]),
    validEdges.map((e) => [e.source, e.target, e.label, e.kind, e.confidence]),
  ]);
  return { nodes, edges, signature };
}

/** End-to-end request-flow diagram rendered with Thoth Flow (GPU canvas). */
export function FlowDiagramViewer({ graph, selectedIndex, onNodeClick }: {
  graph: FlowGraph; selectedIndex?: number | null; onNodeClick?: (index: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const flow = useRef<FlowInstance>(null);
  const [full, setFull] = useState(false);
  const layout = useMemo(() => buildLayout(graph), [graph]);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  useEffect(() => {
    const inst = flow.current;
    if (!inst || selectedIndex === undefined) return;
    layout.nodes.forEach((n, i) => inst.updateNode(n.id, { selected: i === selectedIndex }));
  }, [selectedIndex, layout]);

  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen());
  const btn = "inline-flex min-h-8 min-w-8 items-center justify-center rounded-control border border-line-strong bg-surface px-2.5 text-[13px] font-semibold text-body transition-colors hover:bg-slate-50";

  return (
    <div ref={box} className={full ? "flex h-screen flex-col bg-white p-3" : ""}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => flow.current?.fitView({ padding: 0.15, duration: 250 })}>Fit view</Button>
        <span className="text-xs text-muted">{layout.nodes.length} node{layout.nodes.length === 1 ? "" : "s"} · {layout.edges.length} edge{layout.edges.length === 1 ? "" : "s"}</span>
        <button className={`${btn} ml-auto`} onClick={toggleFull}>
          <Icon name={full ? "shrink" : "expand"} className="h-4 w-4" />
          <span className="ml-1.5">{full ? "Exit full screen" : "Full screen"}</span>
        </button>
      </div>
      <div className={`relative overflow-hidden rounded-card border border-line bg-surface ${full ? "min-h-0 flex-1" : "h-[70vh]"}`}>
        <ThothFlow
          key={layout.signature}
          ref={flow}
          defaultNodes={layout.nodes}
          defaultEdges={layout.edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          fitView
          minZoom={0.05}
          maxZoom={2.5}
          nodesDraggable
          nodesConnectable={false}
          elementsSelectable
          deleteKeyCode={null}
          edgeLabelMinZoom={0.5}
          background={{ variant: "dots", gap: 18, size: 1, color: "#d5dae1", bgColor: "#ffffff" }}
          controls
          minimap
          onNodeClick={(_event, node) => onNodeClick?.(Number(node.id.slice(1)))}
          style={{ width: "100%", height: "100%" }}
        />
      </div>
      <p className="mt-2 text-xs text-slate-400">Drag nodes to rearrange · Scroll or use the controls to zoom · Drag the canvas to pan.</p>
    </div>
  );
}
