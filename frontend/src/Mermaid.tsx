import mermaid from "mermaid";
import { useEffect, useId, useRef, useState } from "react";

mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "default", maxTextSize: 500000, maxEdges: 2000 });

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
      {error && <pre className="whitespace-pre-wrap rounded bg-red-50 p-3 text-xs text-red-700">{error}</pre>}
      <div ref={ref} className="overflow-auto [&_svg]:mx-auto [&_svg]:h-auto" />
    </>
  );
}
