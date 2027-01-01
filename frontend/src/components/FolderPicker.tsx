import { useCallback, useEffect, useState } from "react";
import { api, FsListing } from "../api";
import { Dialog } from "./Dialog";
import { Button, Icon, Spinner } from "./ui";

/** In-app folder browser: clicking a folder opens it; the current folder is chosen explicitly. */
export function FolderPicker({ onClose, onPick }: { onClose: () => void; onPick: (path: string) => void }) {
  const [listing, setListing] = useState<FsListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((path?: string) => {
    setLoading(true);
    setError(null);
    api.listDirs(path)
      .then(setListing)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <Dialog title="Choose a repository folder" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          <Button size="sm" variant="secondary" onClick={() => listing?.parent && load(listing.parent)}
            disabled={!listing?.parent || loading} title="Parent folder">
            <Icon name="arrowLeft" className="h-4 w-4" />Up
          </Button>
          <Button size="sm" variant="secondary" onClick={() => load()} disabled={loading} title="Go to home folder">Home</Button>
          <div className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={listing?.path ?? ""}>
            {listing?.path ?? "Loading…"}
          </div>
        </div>
        <div className="glass-panel h-[min(50vh,340px)] overflow-auto">
          {loading ? (
            <div className="flex h-full items-center justify-center"><Spinner className="h-5 w-5" /></div>
          ) : error ? (
            <p className="m-0 p-4 text-sm text-st-attention-fg">{error}</p>
          ) : listing?.dirs.length ? (
            listing.dirs.map((d) => (
              <button key={d.path} type="button" onClick={() => load(d.path)}
                className="flex min-h-10 w-full items-center gap-4 border-b border-line px-4 py-4 text-left text-sm transition-colors last:border-0 hover:bg-white/5">
                <Icon name="folder" className="h-4 w-4 shrink-0 text-link" />
                <span className="truncate">{d.name}</span>
                {d.git && <span className="ml-auto shrink-0 rounded-full border border-link-ring/40 bg-link-soft px-4 py-1 text-xs font-semibold text-link">git</span>}
              </button>
            ))
          ) : (
            <p className="m-0 p-4 text-center text-sm text-muted">No subfolders.</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <span className="min-w-0 flex-1 text-xs leading-5 text-muted">
            {listing?.is_git ? "This folder is a git repository." : "Open folders to look inside, then select the folder to add."}
          </span>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!listing || loading} onClick={() => listing && onPick(listing.path)}>Select this folder</Button>
        </div>
      </div>
    </Dialog>
  );
}
