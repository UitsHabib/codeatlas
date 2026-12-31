import mermaid from "mermaid";
import { useEffect, useId, useRef, useState } from "react";

mermaid.initialize({
  startOnLoad: false,
  securityLevel: "strict",
  theme: "base",
  themeVariables: {
    darkMode: "true",
    background: "#141b17",
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif",
    fontSize: "14px",
    primaryColor: "#1c2620",
    primaryTextColor: "#e8ebe5",
    primaryBorderColor: "#3d4a42",
    lineColor: "#7f8c84",
    secondaryColor: "#202a24",
    secondaryTextColor: "#c7d0c8",
    secondaryBorderColor: "#3a463f",
    tertiaryColor: "#18201b",
    tertiaryTextColor: "#c7d0c8",
    tertiaryBorderColor: "#2d3832",
    mainBkg: "#1c2620",
    nodeBorder: "#3d4a42",
    nodeTextColor: "#e8ebe5",
    textColor: "#c7d0c8",
    titleColor: "#e8ebe5",
    clusterBkg: "#18201b",
    clusterBorder: "#2d3832",
    edgeLabelBackground: "#1a221d",
    actorBkg: "#1c2620",
    actorBorder: "#3d4a42",
    actorTextColor: "#e8ebe5",
    actorLineColor: "#3d4a42",
    signalColor: "#7f8c84",
    signalTextColor: "#c7d0c8",
    labelBoxBkgColor: "#1a221d",
    labelBoxBorderColor: "#2e3933",
    labelTextColor: "#c7d0c8",
    loopTextColor: "#c7d0c8",
    noteBkgColor: "#2a2718",
    noteBorderColor: "#4a3d22",
    noteTextColor: "#e4bd72",
    activationBkgColor: "#202a24",
    activationBorderColor: "#3a463f",
    sequenceNumberColor: "#151a16",
    attributeBackgroundColorOdd: "#151c18",
    attributeBackgroundColorEven: "#1a231e",
  },
  maxTextSize: 500000,
  maxEdges: 2000,
});


// Stored diagrams (and older classDef output) embed light-theme Mermaid inline fills; map them to the dark palette.
const LIGHT_TO_DARK: Record<string, string> = {
  "#dbeafe": "#182737", "#2563eb": "#7ea7e6",
  "#e0e7ff": "#1e2338", "#4f46e5": "#8c9bf0",
  "#dcfce7": "#172a20", "#16a34a": "#7fbf92",
  "#fef9c3": "#2a2718", "#ca8a04": "#d7b45a",
  "#fde68a": "#2e2417", "#b45309": "#e0a35a",
  "#fed7aa": "#2d2018", "#ea580c": "#de8b5a",
  "#fbcfe8": "#2d1b25", "#db2777": "#d887aa",
  "#e5e7eb": "#1e2422", "#4b5563": "#98a49d",
  "#ccfbf1": "#162a28", "#0d9488": "#6fc0b5",
  "#f3f4f6": "#1c2320", "#6b7280": "#8e9a92",
};
function recolor(root: HTMLElement) {
  root.querySelectorAll<HTMLElement | SVGElement>("[style]").forEach((el) => {
    const cur = el.getAttribute("style");
    if (!cur) return;
    let next = cur;
    for (const [light, dark] of Object.entries(LIGHT_TO_DARK)) {
      next = next.replace(new RegExp(light, "gi"), dark);
    }
    if (next !== cur) el.setAttribute("style", next);
  });
}

/** Renders Mermaid text. `onNodeClick` receives the mermaid node id (e.g. "n3" for flowcharts). */
export function Mermaid({ code, onNodeClick }: { code: string; onNodeClick?: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const uid = "m" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mermaid
      .render(uid, code)
      .then(({ svg }) => {
        if (cancelled || !ref.current) return;
        ref.current.innerHTML = svg;
        recolor(ref.current);
        setError(null);
        if (onNodeClick) {
          ref.current.querySelectorAll<SVGGElement>("g.node").forEach((g) => {
            const m = /(?:^|-)flowchart-(n\d+)-/.exec(g.id);
            if (!m) return;
            g.style.cursor = "pointer";
            g.addEventListener("click", () => onNodeClick(m[1]));
          });
        }
      })
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => { cancelled = true; };
  }, [code, uid, onNodeClick]);

  return (
    <>
      {error && <pre className="whitespace-pre-wrap rounded bg-red-500/10 p-3 text-xs text-red-300">{error}</pre>}
      <div ref={ref} className="mermaid-output overflow-auto [&_svg]:mx-auto [&_svg]:h-auto" />
    </>
  );
}
