import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Repo } from "../api";
import { usePoll } from "../usePoll";

export default function Repos() {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [path, setPath] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api.repos().then(setRepos).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  usePoll(load, 3000, repos.some((r) => r.last_scan?.status === "running"));

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    try { await api.addRepo(path); setPath(""); load(); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={add} className="flex gap-2">
        <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/absolute/path/to/cloned/repo"
          className="flex-1 rounded border border-slate-300 bg-white px-3 py-2 font-mono text-sm" />
        <button disabled={!path.trim()} className="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-40">Add repository</button>
      </form>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {repos.map((r) => (
          <Link key={r.id} to={`/repos/${r.id}`} className="rounded border border-slate-200 bg-white p-4 hover:border-slate-400">
            <div className="font-medium">{r.name}</div>
            <div className="truncate font-mono text-xs text-slate-500">{r.path}</div>
            {!r.exists && <div className="text-xs text-red-600">folder not found</div>}
            <div className="mt-2 text-sm text-slate-600">
              {r.components} entry points · {r.tables} tables ·{" "}
              {r.last_scan ? `scan ${r.last_scan.status}${r.last_scan.status === "running" ? ` ${r.last_scan.batches_done}/${r.last_scan.batches_total}` : ""}` : "not scanned"}
            </div>
          </Link>
        ))}
        {!repos.length && <p className="text-sm text-slate-500">Add a cloned repository to begin.</p>}
      </div>
    </div>
  );
}
