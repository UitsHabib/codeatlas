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
    <div className="rounded-card border border-line bg-surface shadow-[0_1px_2px_rgba(14,21,37,.04)]">
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2 text-sm">
        <code className="truncate text-xs">{file}{line ? `:${line}` : ""}</code>
        <button onClick={onClose} className="ml-2 text-slate-500 hover:text-slate-900">✕</button>
      </div>
      {err && <p className="p-3 text-sm text-red-600">{err}</p>}
      {src && (
        <pre className="max-h-[70vh] overflow-auto p-0 text-xs leading-5">
          {src.code.split("\n").map((l, i) => {
            const n = src.start + i;
            return (
              <div key={n} className={n === src.line ? "bg-yellow-100" : ""}>
                <span className="inline-block w-12 select-none pr-2 text-right text-slate-400">{n}</span>
                <span className="whitespace-pre">{l}</span>
              </div>
            );
          })}
        </pre>
      )}
    </div>
  );
}
