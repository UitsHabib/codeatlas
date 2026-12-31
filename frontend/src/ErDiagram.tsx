import dagre from "@dagrejs/dagre";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  parseColor,
  type EdgeGeometry,
  type EdgeRenderer,
  type EdgeRenderers,
  type FlowEdge,
  type FlowInstance,
  type FlowNode,
  type FontSpec,
  type NodeRenderer,
  type NodeRenderers,
  type Painter,
  type RGBA,
} from "thoth-flow";
import { ThothFlow } from "thoth-flow/react";
import type { ErColumn, ErRelationship, ErTable } from "./api";
import { Button, Icon } from "./components/ui";

const SANS = "Geist Variable, ui-sans-serif, system-ui, sans-serif";
const MONO = "Geist Mono Variable, ui-monospace, SFMono-Regular, Menlo, monospace";

const INK = parseColor("#e8ebe5");
const BODY = parseColor("#c7d0c8");
const MUTED = parseColor("#97a39a");
const SUBTLE = parseColor("#748078");
const SURFACE = parseColor("#18201b");
const LINE = parseColor("#29332d");
const LINE_STRONG = parseColor("#3a463f");
const BRAND = parseColor("#e3b04b");
const BRAND_SOFT = parseColor("#212c25");
const PK = parseColor("#e3b04b");
const FK = parseColor("#8faee8");
const EDGE = parseColor("#7f8c84");
const EDGE_INFERRED = parseColor("#5f6d64");
const LOD = parseColor("#33443a");

const TABLE_WIDTH = 320;
const HEADER_H = 36;
const ROW_H = 24;
const ROW_TOP = 4;
const ROW_BOTTOM = 6;
const NAME_ONLY_H = 40;
const EDGE_LABEL_MAX_CHARS = 46;
const EDGE_LABEL_H = 16;

// Approximate Inter 11px advance + Thoth's label box padding; used to reserve layout space.
const edgeLabelWidth = (label: string) => Math.ceil(label.length * 6 * 1.02 + 12);
const relationshipLabel = (r: ErRelationship) => {
  const raw = `${r.column || "ref"}${r.inferred ? " (inferred)" : ""}`;
  return raw.length > EDGE_LABEL_MAX_CHARS ? `${raw.slice(0, EDGE_LABEL_MAX_CHARS - 1)}…` : raw;
};

type TableData = { name: string; description: string | null; columns: ErColumn[]; showColumns: boolean };

const font = (family: string, size: number, weight?: number | string): FontSpec => ({ family, size, weight });

function tableSize(data: TableData) {
  if (!data.showColumns) {
    return { width: Math.min(280, Math.max(150, 36 + data.name.length * 8)), height: NAME_ONLY_H };
  }
  return { width: TABLE_WIDTH, height: HEADER_H + ROW_TOP + data.columns.length * ROW_H + ROW_BOTTOM };
}

function dataOf(node: FlowNode): TableData {
  return node.data as unknown as TableData;
}

function columnCenterY(index: number) {
  return HEADER_H + ROW_TOP + index * ROW_H + ROW_H / 2;
}

function columnKeys(c: ErColumn) {
  return [c.pk ? "PK" : null, c.fk ? "FK" : null, c.unique && !c.pk ? "UK" : null].filter(Boolean).join("/");
}

const tableRenderer: NodeRenderer = {
  measure(node) {
    return tableSize(dataOf(node));
  },
  lodColor() {
    return LOD;
  },
  draw(node, p: Painter, state) {
    const data = dataOf(node);
    const { width: w, height: h } = tableSize(data);
    if (!data.showColumns) {
      p.rect(0, 0, w, h, { fill: BRAND_SOFT, stroke: state.selected ? BRAND : LINE_STRONG, strokeWidth: state.selected ? 2 : 1, radius: 8 });
      p.text(data.name, 12, h / 2, { font: font(SANS, 13, 600), color: INK, maxWidth: w - 24, background: BRAND_SOFT });
      return;
    }
    p.rect(0, 0, w, h, { fill: SURFACE, radius: 8 });
    p.rect(0, 0, w, HEADER_H, { fill: BRAND_SOFT, radius: [8, 8, 0, 0] });
    p.rect(0, HEADER_H - 1, w, 1, { fill: LINE });
    p.rect(0.5, 0.5, w - 1, h - 1, { stroke: state.selected ? BRAND : LINE_STRONG, strokeWidth: state.selected ? 2 : 1, radius: 8 });
    p.text(data.name, 12, HEADER_H / 2, { font: font(SANS, 13, 600), color: INK, maxWidth: w - 24, background: BRAND_SOFT });
    data.columns.forEach((c, i) => {
      const cy = columnCenterY(i);
      const keys = columnKeys(c);
      if (keys) {
        p.text(keys, 10, cy, { font: font(MONO, 8, 700), color: c.pk ? PK : FK, maxWidth: 34, background: SURFACE });
      }
      p.text(c.name, 48, cy, { font: font(MONO, 11, 500), color: BODY, maxWidth: w - 48 - 118, background: SURFACE });
      if (c.type) {
        p.text(c.type, w - 12, cy, { font: font(MONO, 10, 400), color: SUBTLE, align: "right", maxWidth: 104, background: SURFACE });
      }
    });
  },
  handle(node, handleId, kind) {
    const data = dataOf(node);
    const { width: w, height: h } = tableSize(data);
    const source = kind === "source";
    let y = h / 2;
    if (data.showColumns && handleId?.startsWith("col:")) {
      const name = handleId.slice(4).toLowerCase();
      const index = data.columns.findIndex((c) => c.name.toLowerCase() === name);
      if (index >= 0) y = columnCenterY(index);
    }
    return { x: source ? w : 0, y, side: source ? "right" : "left" };
  },
};

function badgePoint(px: number, py: number, qx: number, qy: number) {
  const dx = qx - px, dy = qy - py;
  const len = Math.hypot(dx, dy) || 1;
  const off = Math.min(16, len / 2);
  return { x: px + (dx / len) * off, y: py + (dy / len) * off };
}

function drawBadge(p: Painter, x: number, y: number, label: string, color: RGBA) {
  const w = 18, h = 14;
  p.rect(x - w / 2, y - h / 2, w, h, { fill: SURFACE, stroke: LINE_STRONG, strokeWidth: 1, radius: 4 });
  p.text(label, x, y, { font: font(SANS, 9, 700), color, align: "center", background: SURFACE });
}

function cardinalityBadges(edge: FlowEdge, geometry: EdgeGeometry, p: Painter) {
  const pts = geometry.points;
  const n = pts.length;
  if (n < 4) return;
  const start = badgePoint(pts[0], pts[1], pts[2], pts[3]);
  const end = badgePoint(pts[n - 2], pts[n - 1], pts[n - 4], pts[n - 3]);
  const data = edge.data as { cardinality?: string } | undefined;
  drawBadge(p, start.x, start.y, "1", MUTED);
  drawBadge(p, end.x, end.y, data?.cardinality === "one-to-one" ? "1" : "N", MUTED);
}

const edgeRenderer: EdgeRenderer = {
  path: "smoothstep",
  borderRadius: 10,
  offset: 18,
  style(edge, state) {
    const inferred = Boolean((edge.data as { inferred?: boolean } | undefined)?.inferred);
    const color = state.selected ? BRAND : inferred ? EDGE_INFERRED : EDGE;
    return { color, width: state.selected ? 2 : 1.5, ...(inferred ? { strokeDasharray: [5, 4] as const } : {}) };
  },
  decorate(edge, geometry, p) {
    cardinalityBadges(edge, geometry, p);
  },
};

const NODE_TYPES: NodeRenderers = { table: tableRenderer as NodeRenderer<never> };
const EDGE_TYPES: EdgeRenderers = { er: edgeRenderer as EdgeRenderer<never> };

type Layout = { nodes: FlowNode[]; edges: FlowEdge[]; signature: string };

function buildLayout(tables: ErTable[], relationships: ErRelationship[], showColumns: boolean): Layout {
  const datas: TableData[] = tables.map((t) => ({ name: t.name, description: t.description, columns: t.columns, showColumns }));
  const sizes = new Map<string, { width: number; height: number }>();
  const nodeId = (name: string) => `t:${name}`;
  for (const d of datas) sizes.set(d.name, tableSize(d));
  const names = new Set(datas.map((d) => d.name));
  const rels = relationships.filter((r) => names.has(r.parent) && names.has(r.child));

  const centers = new Map<string, { x: number; y: number }>();
  if (datas.length > 300) {
    // Very large schemas: a cheap grid keeps layout responsive instead of running dagre for minutes.
    const cols = Math.ceil(Math.sqrt(datas.length));
    let x = 24, y = 24, rowH = 0;
    datas.forEach((d, i) => {
      const { width, height } = sizes.get(d.name)!;
      if (i > 0 && i % cols === 0) { x = 24; y += rowH + 40; rowH = 0; }
      centers.set(d.name, { x: x + width / 2, y: y + height / 2 });
      x += width + 40;
      rowH = Math.max(rowH, height);
    });
  } else if (datas.length) {
    // Lay out each connected component with dagre, then shelf-pack the components into a balanced rectangle.
    const adj = new Map<string, Set<string>>();
    for (const d of datas) adj.set(d.name, new Set());
    for (const r of rels) { adj.get(r.parent)?.add(r.child); adj.get(r.child)?.add(r.parent); }
    const visited = new Set<string>();
    type Placement = { name: string; x: number; y: number };
    const components: { w: number; h: number; placements: Placement[] }[] = [];
    for (const d of datas) {
      if (visited.has(d.name)) continue;
      const names: string[] = [];
      const queue = [d.name];
      visited.add(d.name);
      while (queue.length) {
        const cur = queue.pop()!;
        names.push(cur);
        for (const next of adj.get(cur) ?? []) {
          if (!visited.has(next)) { visited.add(next); queue.push(next); }
        }
      }
      if (names.length === 1) {
        const { width, height } = sizes.get(names[0])!;
        components.push({ w: width, h: height, placements: [{ name: names[0], x: width / 2, y: height / 2 }] });
        continue;
      }
      const inComp = new Set(names);
      const compMaxLabel = Math.max(0, ...rels
        .filter((r) => inComp.has(r.parent) && inComp.has(r.child) && r.parent !== r.child)
        .map((r) => edgeLabelWidth(relationshipLabel(r))));
      const gridGapX = Math.min(200, Math.max(70, compMaxLabel + 24));
      if (names.length > 40) {
        // Hub-heavy or very large schemas make dagre put hundreds of tables in one rank (a thin tower).
        // A BFS-ordered grid keeps related tables close and the overview balanced.
        const start = names.reduce((best, n) => ((adj.get(n)?.size ?? 0) > (adj.get(best)?.size ?? 0) ? n : best), names[0]);
        const ordered: string[] = [];
        const queued = new Set([start]);
        const queue = [start];
        for (let qi = 0; qi < queue.length; qi++) {
          const cur = queue[qi];
          ordered.push(cur);
          const next = [...(adj.get(cur) ?? [])].filter((n) => inComp.has(n) && !queued.has(n));
          next.sort((a, b) => (adj.get(b)?.size ?? 0) - (adj.get(a)?.size ?? 0));
          for (const n of next) { queued.add(n); queue.push(n); }
        }
        for (const n of names) if (!queued.has(n)) ordered.push(n);
        const gapX = gridGapX, gapY = 60;
        const avgH = ordered.reduce((sum, n) => sum + sizes.get(n)!.height + gapY, 0) / ordered.length;
        const avgW = ordered.reduce((sum, n) => sum + sizes.get(n)!.width + gapX, 0) / ordered.length;
        const cols = Math.max(2, Math.ceil(Math.sqrt(ordered.length * (avgH / avgW) * 1.6)));
        let gx = 0, gy = 0, rowH = 0, maxRight = 0, maxBottom = 0;
        const placements: Placement[] = [];
        ordered.forEach((name, i) => {
          if (i > 0 && i % cols === 0) { gx = 0; gy += rowH + gapY; rowH = 0; }
          const { width, height } = sizes.get(name)!;
          placements.push({ name, x: gx + width / 2, y: gy + height / 2 });
          gx += width + gapX;
          rowH = Math.max(rowH, height);
          maxRight = Math.max(maxRight, gx - 40);
          maxBottom = Math.max(maxBottom, gy + rowH);
        });
        components.push({ w: maxRight, h: maxBottom, placements });
        continue;
      }
      const g = new dagre.graphlib.Graph();
      g.setGraph({ rankdir: "LR", nodesep: 38, ranksep: 26, marginx: 0, marginy: 0 });
      g.setDefaultEdgeLabel(() => ({}));
      for (const name of names) g.setNode(name, sizes.get(name)!);
      // Layout one edge per table pair, carrying its label size so dagre inserts a label slot
      // between ranks (Thoth draws labels at the edge midpoint and does not reserve space itself).
      const seenEdges = new Map<string, { parent: string; child: string; label: string }>();
      for (const r of rels) {
        if (!inComp.has(r.parent) || !inComp.has(r.child) || r.parent === r.child) continue;
        const key = `${r.parent}\0${r.child}`;
        const label = relationshipLabel(r);
        const prev = seenEdges.get(key);
        if (!prev || label.length > prev.label.length) seenEdges.set(key, { parent: r.parent, child: r.child, label });
      }
      for (const e of seenEdges.values()) {
        g.setEdge(e.parent, e.child, e.label ? { width: edgeLabelWidth(e.label), height: EDGE_LABEL_H, labelpos: "c" } : {});
      }
      dagre.layout(g);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const boxes = names.map((name) => {
        const pos = g.node(name);
        const { width, height } = sizes.get(name)!;
        const x = (pos?.x ?? width / 2) - width / 2;
        const y = (pos?.y ?? height / 2) - height / 2;
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x + width); maxY = Math.max(maxY, y + height);
        return { name, x, y, width, height };
      });
      components.push({
        w: maxX - minX, h: maxY - minY,
        placements: boxes.map((b) => ({ name: b.name, x: b.x - minX + b.width / 2, y: b.y - minY + b.height / 2 })),
      });
    }
    const gapX = 50, gapY = 50;
    const totalArea = components.reduce((a, c) => a + (c.w + gapX) * (c.h + gapY), 0);
    const targetW = Math.max(1200, Math.sqrt(totalArea * 1.6));
    components.sort((a, b) => b.h - a.h || b.w - a.w);
    let x = 24, y = 24, rowH = 0;
    for (const comp of components) {
      if (x > 24 && x + comp.w > 24 + targetW) { x = 24; y += rowH + gapY; rowH = 0; }
      for (const p of comp.placements) centers.set(p.name, { x: x + p.x, y: y + p.y });
      x += comp.w + gapX;
      rowH = Math.max(rowH, comp.h);
    }
  }

  const nodes: FlowNode[] = datas.map((data) => {
    const { width, height } = sizes.get(data.name)!;
    const c = centers.get(data.name) ?? { x: width / 2, y: height / 2 };
    return { id: nodeId(data.name), type: "table", position: { x: c.x - width / 2, y: c.y - height / 2 }, data: { ...data } };
  });
  const edges: FlowEdge[] = rels.map((r, i) => {
    const label = relationshipLabel(r);
    return {
      id: `rel:${i}:${r.parent}->${r.child}`,
      source: nodeId(r.parent),
      target: nodeId(r.child),
      type: "er",
      sourceHandle: `col:${r.parent_column || "id"}`,
      targetHandle: `col:${r.column || ""}`,
      data: { inferred: r.inferred, cardinality: r.cardinality },
      label,
      labelStyle: { font: { family: SANS, size: 11 }, color: MUTED },
      labelBgStyle: { fill: "#1a221d", stroke: "#2f3a34", strokeWidth: 1 },
      labelBgPadding: [5, 3] as const,
      labelBgBorderRadius: 4,
    };
  });
  const signature = JSON.stringify([showColumns, datas.map((d) => [d.name, d.columns.length]), rels]);
  return { nodes, edges, signature };
}

/** Database ER diagram rendered with Thoth Flow (GPU canvas). */
export function ErDiagramViewer({ tables, relationships, showColumns }: {
  tables: ErTable[]; relationships: ErRelationship[]; showColumns: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const flow = useRef<FlowInstance>(null);
  const [full, setFull] = useState(false);
  const layout = useMemo(() => buildLayout(tables, relationships, showColumns), [tables, relationships, showColumns]);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen());
  const btn = "inline-flex min-h-8 min-w-8 items-center justify-center rounded-control border border-line-strong bg-surface px-2.5 text-[13px] font-semibold text-body transition-colors hover:bg-white/5";

  return (
    <div ref={box} className={full ? "flex h-screen flex-col bg-page p-3" : ""}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => flow.current?.fitView({ padding: 0.15, duration: 250 })}>Fit view</Button>
        <span className="text-xs text-muted">{tables.length} table{tables.length === 1 ? "" : "s"} · {relationships.length} relationship{relationships.length === 1 ? "" : "s"}</span>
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
          background={{ variant: "dots", gap: 18, size: 1, color: "#26322b", bgColor: "#141b17" }}
          controls={{ backgroundColor: "#1f2923", color: "#c7d0c8" }}
          minimap={{ backgroundColor: "#141b17", nodeColor: "#3a493f", maskColor: "rgba(6,10,8,0.65)", maskStrokeColor: "#e3b04b", borderColor: "#2e3933" }}
          style={{ width: "100%", height: "100%" }}
        />
      </div>
      <p className="mt-2 text-xs text-subtle">Drag tables to rearrange · Scroll or use the controls to zoom · Drag the canvas to pan.</p>
    </div>
  );
}
