import { useCallback, useEffect, useState } from "react";
import { api, Source } from "./api";

export function SourceView({ repoId, file, line, onClose }: { repoId: number; file: string; line: number | null; onClose: () => void }) {
  const [src, setSrc] = useState<Source | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    setSrc(null);
    setErr(null);
    api.source(repoId, file, line).then(setSrc).catch((e) => setErr(e.message));
  }, [repoId, file, line]);
  useEffect(load, [load]);

  return (
    <div className="glass-surface">
      <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-4 text-sm">
        <code className="truncate text-xs">{file}{line ? `:${line}` : ""}</code>
        <button type="button" aria-label="Close source" onClick={onClose} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-subtle transition hover:bg-white/5 hover:text-ink">✕</button>
      </div>
      {err && <p className="m-0 p-4 text-sm text-red-300">{err}</p>}
      {src && (
        <pre className="m-0 max-h-[70vh] overflow-auto p-0 text-xs leading-5">
          {src.code.split("\n").map((l, i) => {
            const n = src.start + i;
            return (
              <div key={n} className={n === src.line ? "bg-amber-400/20" : ""}>
                <span className="inline-block w-12 select-none pr-2 text-right text-subtle">{n}</span>
                <span className="whitespace-pre">{l}</span>
              </div>
            );
          })}
        </pre>
      )}
    </div>
  );
}
