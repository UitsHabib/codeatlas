import { useState } from "react";
import { Link, Outlet } from "react-router-dom";
import { AiProvidersDialog } from "./AiProvidersDialog";
import { LogoMark } from "./Logo";
import { ProviderProvider, useProvider } from "./ProviderContext";
import { ToastProvider } from "./Toast";

function ProviderControls() {
  const { providers, cli, setCli, refresh } = useProvider();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center gap-4">
      {providers.length > 0 && (
        <div className="hidden sm:block">
          <select
            aria-label="AI provider"
            value={cli}
            onChange={(e) => setCli(e.target.value)}
            className="min-h-10 rounded-control border border-line-strong bg-page/60 px-4 text-sm text-ink"
          >
            {providers.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </select>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-line-strong bg-surface/70 px-4 text-sm font-medium text-body transition hover:border-white/10 hover:bg-white/5 hover:text-ink"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4" />
        </svg>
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
          <header className="sticky top-0 z-30 border-b border-line/80 bg-page/70 backdrop-blur-2xl">
            <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-8">
              <Link to="/" className="flex items-center gap-4 text-ink no-underline">
                <LogoMark className="h-8 w-8 drop-shadow-[0_4px_12px_rgba(227,176,75,0.25)]" />
                <div className="min-w-0">
                  <div className="text-lg font-semibold leading-6 tracking-tight">CodeAtlas</div>
                  <div className="hidden text-xs leading-4 text-muted sm:block">Architecture explorer</div>
                </div>
              </Link>
              <ProviderControls />
            </div>
          </header>
          <main className="mx-auto max-w-[1600px] px-4 pb-16 pt-8 sm:px-8">
            <Outlet />
          </main>
        </div>
      </ProviderProvider>
    </ToastProvider>
  );
}
