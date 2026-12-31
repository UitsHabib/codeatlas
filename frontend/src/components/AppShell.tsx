import { useState } from "react";
import { Link, Outlet } from "react-router-dom";
import { AiProvidersDialog } from "./AiProvidersDialog";
import { ProviderProvider, useProvider } from "./ProviderContext";
import { ToastProvider } from "./Toast";

function ProviderControls() {
  const { providers, cli, setCli, refresh } = useProvider();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center gap-2">
      {providers.length > 0 && (
        <div className="hidden sm:block">
          <select aria-label="AI provider" value={cli} onChange={(e) => setCli(e.target.value)}
            className="min-h-8 rounded-control border border-line-strong bg-page px-2 text-[13px] text-ink">
            {providers.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </select>
        </div>
      )}
      <button type="button" onClick={() => setOpen(true)}
        className="min-h-8 rounded-control border border-line-strong bg-surface/70 px-3 text-[13px] font-semibold text-body hover:bg-white/5 hover:text-ink">
        AI providers
      </button>
      {open && <AiProvidersDialog onClose={() => setOpen(false)} onChanged={refresh} />}
    </div>
  );
}

export default function AppShell() {
  return (
    <ToastProvider>
      <ProviderProvider>
        <div className="min-h-screen">
          <header className="sticky top-0 z-30 border-b border-line bg-surface/65 backdrop-blur-xl">
            <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-4 px-4 sm:h-[60px] sm:px-6">
              <Link to="/" className="flex items-center gap-2.5 text-ink no-underline">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden className="text-brand">
                  <path d="M12 2 22 12 12 22 2 12Z" /><path d="M12 7.5 16.5 12 12 16.5 7.5 12Z" fill="currentColor" />
                </svg>
                <span className="text-[15px] font-semibold tracking-tight">CodeAtlas</span>
              </Link>
              <ProviderControls />
            </div>
          </header>
          <main className="mx-auto max-w-[1400px] px-4 pb-12 pt-6 sm:px-6 sm:pt-7">
            <Outlet />
          </main>
        </div>
      </ProviderProvider>
    </ToastProvider>
  );
}
