import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Repo } from "../api";
import { Dialog } from "../components/Dialog";
import { FolderPicker } from "../components/FolderPicker";
import { Button, Icon } from "../components/ui";
import { CARD, EmptyState, FIELD, formatUsage, PageHeader, ProgressBar, Skeleton, StatusBadge } from "../components/ui";
import { useToast } from "../components/Toast";
import { usePoll } from "../usePoll";

export default function Repos() {
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [path, setPath] = useState("");
  const [adding, setAdding] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Repo | null>(null);
  const toast = useToast();
  const load = useCallback(() => api.repos().then(setRepos).catch((e) => toast(e.message, "error")), [toast]);
  useEffect(() => { load(); }, [load]);
  usePoll(load, 3000, !!repos?.some((r) => r.last_scan?.status === "running"));

  const addPath = async (rawPath: string) => {
    const target = rawPath.trim();
    if (!target) return;
    setAdding(true);
    try { await api.addRepo(target); setPath(""); toast("Repository added"); load(); } catch (e) { toast((e as Error).message, "error"); }
    setAdding(false);
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    await addPath(path);
  };

  const pickedFolder = async (picked: string) => {
    setPickerOpen(false);
    setPath(picked);
    await addPath(picked);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader title="Repositories" subtitle="Add a cloned repo, scan it, then generate diagrams only for the flows you care about."
        aside={repos && <span className="text-[13px] text-muted">{repos.length} repositories</span>} />
      <form onSubmit={add} className={`${CARD} flex flex-wrap gap-2 p-3`}>
        <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/absolute/path/to/cloned/repo"
          className={`${FIELD} min-w-0 flex-1 font-mono`} />
        <Button type="button" variant="secondary" onClick={() => setPickerOpen(true)} title="Browse for a cloned repository folder">
          <Icon name="folder" className="h-4 w-4 text-link" />Choose folder…
        </Button>
        <Button type="submit" loading={adding} disabled={!path.trim()}>Add repository</Button>
      </form>
      {pickerOpen && <FolderPicker onClose={() => setPickerOpen(false)} onPick={pickedFolder} />}
      {!repos && <div className="grid gap-3 md:grid-cols-2">{[0, 1].map((i) => <Skeleton key={i} className="h-28" />)}</div>}
      <div className="grid gap-3 md:grid-cols-2">
        {repos?.map((r) => {
          const s = r.last_scan;
          return (
            <div key={r.id}
              className={`${CARD} flex flex-col gap-2 p-4 transition-all duration-150 hover:-translate-y-px hover:border-line-strong hover:shadow-[0_10px_28px_rgba(0,0,0,0.35)]`}>
              <Link to={`/repos/${r.id}`} className="flex flex-col gap-2 text-ink no-underline">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[15px] font-semibold">{r.name}</span>
                  {s ? <StatusBadge status={s.status} /> : <span className="text-xs text-subtle">Not scanned</span>}
                </div>
                <div className="truncate font-mono text-xs text-subtle">{r.path}</div>
                {!r.exists && <div className="text-xs font-medium text-red-300">Folder not found</div>}
                {s?.status === "running" && <ProgressBar done={s.batches_done} total={s.batches_total} />}
                <div className="mt-1 flex gap-4 text-[13px] text-muted">
                  <span><b className="text-ink">{r.components}</b> entry points</span>
                  <span><b className="text-ink">{r.tables}</b> tables</span>
                  {formatUsage(r.usage) && <span className="ml-auto tabular-nums" title={r.usage?.incomplete ? "Some usage was not reported" : "AI usage"}>{formatUsage(r.usage)}</span>}
                </div>
              </Link>
              <div className="-mb-1 flex justify-end border-t border-line pt-2">
                <button type="button" aria-label={`Delete ${r.name}`} onClick={() => setToDelete(r)}
                  className="inline-flex items-center gap-1 rounded-control px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-red-500/10 hover:text-red-300">
                  <Icon name="trash" className="h-3.5 w-3.5" />Delete
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {repos?.length === 0 && <EmptyState>Add a cloned repository to begin.</EmptyState>}
      {toDelete && <DeleteRepoDialog repo={toDelete} onClose={() => setToDelete(null)}
        onDeleted={() => { setToDelete(null); load(); }} />}
    </div>
  );
}

function DeleteRepoDialog({ repo, onClose, onDeleted }: { repo: Repo; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const running = repo.last_scan?.status === "running";

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteRepo(repo.id);
      toast(`Deleted ${repo.name}`);
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog title="Delete repository?" onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm">
        <div>
          <p className="m-0 text-body">Remove <b>{repo.name}</b> from CodeAtlas?</p>
          <p className="m-0 mt-1 break-all font-mono text-xs text-subtle">{repo.path}</p>
        </div>
        <p className="m-0 text-muted">
          This deletes its catalog, scans, diagrams and AI usage history from CodeAtlas.
          The folder and its files on disk are not touched.
        </p>
        {running && (
          <p className="m-0 rounded-control border border-warn-line bg-warn-bg px-3 py-2 text-xs text-warn-fg">
            A scan is running for this repository. Wait for it to finish before deleting.
          </p>
        )}
        {error && <p role="alert" className="m-0 rounded-control border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" loading={busy} disabled={running || busy} onClick={remove}>Delete repository</Button>
        </div>
      </div>
    </Dialog>
  );
}
