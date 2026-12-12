import { Link, Outlet } from "react-router-dom";
import { ToastProvider } from "./Toast";

export default function AppShell() {
  return (
    <ToastProvider>
      <div className="min-h-screen bg-page">
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-4 px-4 sm:h-[60px] sm:px-6">
            <Link to="/" className="flex items-center gap-2.5 text-ink no-underline">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#3a4bdb" strokeWidth="2" strokeLinejoin="round" aria-hidden>
                <path d="M12 2 22 12 12 22 2 12Z" /><path d="M12 7.5 16.5 12 12 16.5 7.5 12Z" fill="#3a4bdb" />
              </svg>
              <span className="text-[15px] font-semibold tracking-tight">CodeAtlas</span>
            </Link>
            <span className="hidden text-xs text-subtle sm:inline">On-demand architecture explorer</span>
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 pb-12 pt-6 sm:px-6 sm:pt-7">
          <Outlet />
        </main>
      </div>
    </ToastProvider>
  );
}
