import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Mermaid } from "./Mermaid";

const MIN = 0.2, MAX = 6;
const clamp = (v: number) => Math.min(MAX, Math.max(MIN, v));

/** Mermaid diagram with zoom (buttons, Ctrl/⌘ + wheel), drag-to-pan and full screen. */
export function DiagramViewer({ code, onNodeClick, footer }: { code: string; onNodeClick?: (id: string) => void; footer?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [t, setT] = useState({ s: 1, x: 0, y: 0 });
  const [full, setFull] = useState(false);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    setT((p) => {
      const s = clamp(p.s * factor);
      const r = view.current?.getBoundingClientRect();
      const px = cx !== undefined && r ? cx - r.left : (r?.width ?? 0) / 2;
      const py = cy !== undefined && r ? cy - r.top : (r?.height ?? 0) / 2;
      // keep the point under the cursor fixed
      return { s, x: px - ((px - p.x) / p.s) * s, y: py - ((py - p.y) / p.s) * s };
    });
  }, []);

  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return; // plain wheel keeps scrolling the page
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen());
  const reset = () => setT({ s: 1, x: 0, y: 0 });

  const btn = "inline-flex min-h-8 min-w-8 items-center justify-center rounded-control border border-line-strong bg-surface px-2.5 text-[13px] font-semibold text-body transition-colors hover:bg-slate-50";
  return (
    <div ref={box} className={full ? "flex h-screen flex-col bg-white p-3" : ""}>
      <div className="mb-2 flex items-center gap-1">
        <button className={btn} onClick={() => zoomAt(1 / 1.25)} title="Zoom out">−</button>
        <span className="w-14 text-center text-xs text-slate-500">{Math.round(t.s * 100)}%</span>
        <button className={btn} onClick={() => zoomAt(1.25)} title="Zoom in">+</button>
        <button className={btn} onClick={reset} title="Reset zoom and position">Reset</button>
        <button className={`${btn} ml-auto`} onClick={toggleFull}>{full ? "Exit full screen" : "Full screen"}</button>
      </div>
      <div
        ref={view}
        className={`relative overflow-hidden rounded-card border border-line bg-[radial-gradient(circle,#e3e6ec_1px,transparent_1px)] [background-size:18px_18px] bg-surface ${full ? "flex-1" : "h-[70vh]"} ${drag.current ? "cursor-grabbing" : "cursor-grab"}`}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, ox: t.x, oy: t.y, moved: false }; }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !(e.buttons & 1)) return;
          const dx = e.clientX - d.x, dy = e.clientY - d.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
          if (d.moved) setT((p) => ({ ...p, x: d.ox + dx, y: d.oy + dy }));
        }}
        onPointerUp={() => { setTimeout(() => { drag.current = null; }, 0); }}
        onPointerLeave={() => { drag.current = null; }}
        onClickCapture={(e) => { if (drag.current?.moved) { e.stopPropagation(); e.preventDefault(); } }}
      >
        <div style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transformOrigin: "0 0" }} className="w-full select-none">
          <Mermaid code={code} onNodeClick={onNodeClick} />
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-400">Drag to pan · Ctrl/⌘ + scroll or +/− to zoom.{footer}</p>
    </div>
  );
}
