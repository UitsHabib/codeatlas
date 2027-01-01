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
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader
        title="Repositories"
        subtitle="Add a cloned repo, scan it, then generate diagrams only for the flows you care about."
        aside={
          repos && (
            <div className="glass-panel flex items-center gap-4 px-4 py-4">
              <div className="flex flex-col gap-2">
                <span className="eyebrow">Repositories</span>
                <span className="text-2xl font-semibold leading-none tabular-nums text-ink">{repos.length}</span>
              </div>
            </div>
          )
        }
      />
      <form onSubmit={add} className="glass-surface flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Icon name="folder" className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
          <input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="/absolute/path/to/cloned/repo"
            aria-label="Repository path"
            className={`${FIELD} w-full pl-12 font-mono sm:min-h-12`}
          />
        </div>
        <Button type="button" variant="secondary" onClick={() => setPickerOpen(true)} title="Browse for a cloned repository folder">
          <Icon name="folder" className="h-4 w-4 text-link" />Choose folder…
        </Button>
        <Button type="submit" loading={adding} disabled={!path.trim()}>Add repository</Button>
      </form>
      {pickerOpen && <FolderPicker onClose={() => setPickerOpen(false)} onPick={pickedFolder} />}
      {!repos && (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1].map((i) => <Skeleton key={i} className="h-44" />)}
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {repos?.map((r) => {
          const s = r.last_scan;
          return (
            <div
              key={r.id}
              className={`${CARD} flex flex-col gap-4 p-4 transition duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[0_28px_72px_-32px_rgba(0,0,0,0.85)] sm:p-6`}
            >
              <Link to={`/repos/${r.id}`} className="flex flex-col gap-4 text-ink no-underline">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 flex-col gap-2">
                    <span className="truncate text-lg font-semibold leading-6 tracking-tight">{r.name}</span>
                    <span className="truncate font-mono text-xs text-subtle">{r.path}</span>
                  </div>
                  {s ? <StatusBadge status={s.status} /> : <span className="text-xs text-subtle">Not scanned</span>}
                </div>
                {!r.exists && <div className="text-sm font-medium text-red-300">Folder not found</div>}
                {s?.status === "running" && <ProgressBar done={s.batches_done} total={s.batches_total} />}
                <div className="grid grid-cols-3 gap-4 border-t border-line/70 pt-4">
                  <div className="flex flex-col gap-1">
                    <span className="eyebrow">Entry points</span>
                    <span className="text-lg font-semibold tabular-nums text-ink">{r.components}</span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="eyebrow">Tables</span>
                    <span className="text-lg font-semibold tabular-nums text-ink">{r.tables}</span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="eyebrow">AI usage</span>
                    <span
                      className="text-sm font-medium tabular-nums text-body"
                      title={r.usage?.incomplete ? "Some usage was not reported" : "AI usage"}
                    >
                      {formatUsage(r.usage) ?? "—"}
                    </span>
                  </div>
                </div>
              </Link>
              <div className="flex justify-end border-t border-line/70 pt-4">
                <button
                  type="button"
                  aria-label={`Delete ${r.name}`}
                  onClick={() => setToDelete(r)}
                  className="inline-flex min-h-8 items-center gap-2 rounded-control px-4 py-1 text-xs font-medium text-muted transition-colors hover:bg-red-500/10 hover:text-red-300"
                >
                  <Icon name="trash" className="h-4 w-4" />Delete
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {repos?.length === 0 && <EmptyState>Add a cloned repository to begin.</EmptyState>}
      {toDelete && (
        <DeleteRepoDialog
          repo={toDelete}
          onClose={() => setToDelete(null)}
          onDeleted={() => { setToDelete(null); load(); }}
        />
      )}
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
      <div className="flex flex-col gap-4 text-sm">
        <div className="flex flex-col gap-2">
          <p className="m-0 text-body">Remove <b className="text-ink">{repo.name}</b> from CodeAtlas?</p>
          <p className="m-0 break-all font-mono text-xs text-subtle">{repo.path}</p>
        </div>
        <p className="m-0 leading-6 text-muted">
          This deletes its catalog, scans, diagrams and AI usage history from CodeAtlas.
          The folder and its files on disk are not touched.
        </p>
        {running && (
          <p className="m-0 rounded-control border border-warn-line bg-warn-bg px-4 py-4 text-xs text-warn-fg">
            A scan is running for this repository. Wait for it to finish before deleting.
          </p>
        )}
        {error && <p role="alert" className="m-0 rounded-control border border-red-400/30 bg-red-500/10 px-4 py-4 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-4 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" loading={busy} disabled={running || busy} onClick={remove}>Delete repository</Button>
        </div>
      </div>
    </Dialog>
  );
}
