import { ButtonHTMLAttributes, ReactNode, useEffect, useRef } from "react";

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const VARIANTS = {
  primary: "bg-gradient-to-b from-[#f0c472] via-[#e3b04b] to-[#d39a3e] text-brand-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:brightness-110 disabled:opacity-45",
  secondary: "bg-surface/80 text-body border border-line-strong hover:bg-white/[0.06] hover:text-ink",
  danger: "bg-red-600 text-white hover:bg-red-500 disabled:bg-red-600/45",
  dark: "bg-ink text-page hover:bg-ink/90 disabled:bg-ink/45",
} as const;

export function Button({ loading = false, variant = "primary", size = "md", className = "", disabled, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; variant?: keyof typeof VARIANTS; size?: "sm" | "md" }) {
  const sz = size === "sm" ? "min-h-8 px-3 py-1 text-[13px]" : "min-h-10 px-4 py-2 text-sm";
  return (
    <button type="button" {...rest} disabled={disabled || loading} aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${sz} ${VARIANTS[variant]} ${className}`}>
      {loading && <Spinner />}
      {children}
    </button>
  );
}

const ICONS = {
  check: "M5 13l4 4L19 7",
  x: "M6 6l12 12M18 6L6 18",
  arrowLeft: "M19 12H5m6-6l-6 6 6 6",
  chevronDown: "M6 9l6 6 6-6",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  expand: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  shrink: "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z",
  trash: "M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14M10 11v6M14 11v6",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, className = "h-4 w-4" }: { name: IconName; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-line ${className}`} />;
}

const STATUS: Record<string, { label: string; cls: string; dot: string; pulse?: boolean }> = {
  running: { label: "Scanning", cls: "bg-st-running-bg text-st-running-fg", dot: "bg-st-running-dot", pulse: true },
  pending: { label: "Generating", cls: "bg-st-running-bg text-st-running-fg", dot: "bg-st-running-dot", pulse: true },
  completed: { label: "Scanned", cls: "bg-st-done-bg text-st-done-fg", dot: "bg-st-done-dot" },
  ready: { label: "Ready", cls: "bg-st-done-bg text-st-done-fg", dot: "bg-st-done-dot" },
  completed_with_errors: { label: "Scanned with errors", cls: "bg-st-waiting-bg text-st-waiting-fg", dot: "bg-st-waiting-dot" },
  stale: { label: "Stale", cls: "bg-st-waiting-bg text-st-waiting-fg", dot: "bg-st-waiting-dot" },
  failed: { label: "Failed", cls: "bg-st-attention-bg text-st-attention-fg", dot: "bg-st-attention-dot" },
  interrupted: { label: "Interrupted", cls: "bg-st-stopped-bg text-st-stopped-fg", dot: "bg-st-stopped-dot" },
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const s = STATUS[status];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${s?.cls ?? "bg-white/5 text-muted"}`}>
      <span aria-hidden className={`h-[7px] w-[7px] rounded-full ${s?.dot ?? "bg-subtle"} ${s?.pulse ? "animate-soft-pulse" : ""}`} />
      {label ?? s?.label ?? status}
    </span>
  );
}

const KIND: Record<string, string> = {
  api: "bg-link-soft text-link", worker: "bg-emerald-500/15 text-emerald-300", consumer: "bg-pink-500/15 text-pink-300",
  scheduler: "bg-brand-soft text-brand", other: "bg-slate-500/15 text-slate-300",
};
export const KindChip = ({ kind }: { kind: string }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${KIND[kind] ?? KIND.other}`}>{kind}</span>
);

export const FIELD = "min-h-10 rounded-control border border-line-strong bg-page/70 px-3 text-sm text-ink placeholder:text-subtle transition-colors focus:border-link/70";
export const CARD = "rounded-card border border-line bg-surface/75 shadow-[0_1px_2px_rgba(0,0,0,0.3)] backdrop-blur-md";
export const HEADING = "text-xs font-semibold uppercase tracking-[0.08em] text-muted";

export function PageHeader({ title, subtitle, aside }: { title: ReactNode; subtitle?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="m-0 text-[28px] font-bold leading-tight tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {aside}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="flex flex-col items-center gap-3 rounded-card border-2 border-dashed border-line-strong p-10 text-center text-sm text-muted">{children}</div>;
}

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.max(4, (100 * done) / total) : 4;
  return (
    <div className="h-1.5 overflow-hidden rounded-[3px] bg-line" role="progressbar" aria-valuenow={done} aria-valuemax={total}>
      <div className="h-full rounded-[3px] bg-brand transition-all duration-500" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function MultiSelect({ label, options, selected, onChange }: {
  label: string; options: { value: string; label: string }[]; selected: string[]; onChange: (v: string[]) => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  return (
    <details ref={ref} className="relative min-w-0">
      <summary className={`flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-control border px-3 text-sm transition-colors ${selected.length ? "border-link/50 bg-link-soft text-link" : "border-line-strong bg-surface/80 text-body hover:border-line-strong hover:text-ink"}`}>
        {label}{selected.length > 0 && <span className="font-semibold">· {selected.length}</span>}
        <Icon name="chevronDown" className="h-3.5 w-3.5" />
      </summary>
      <div className="absolute left-0 z-20 mt-1 max-h-72 w-56 overflow-auto rounded-control border border-line bg-surface p-1.5 shadow-lg">
        {options.map((o) => (
          <label key={o.value} className="flex min-h-8 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-white/5">
            <input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} />
            <span className="min-w-0 break-words">{o.label}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

export const formatUsd = (v: number) => (v > 0 && v < 0.01 ? "<$0.01" : `$${v.toFixed(2)}`);
export const formatAic = (v: number) => `${v.toLocaleString(undefined, { maximumFractionDigits: 1 })} AIC`;
export const formatTokens = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString());

/** "$1.20 · 34 AIC", prefixed "~" when some calls did not report usage; null when nothing was recorded. */
export function formatUsage(u: { usd: number | null; aic: number | null; has_rows: boolean; incomplete: boolean } | null | undefined): string | null {
  if (!u || !u.has_rows) return null;
  const parts = [u.usd != null ? formatUsd(u.usd) : null, u.aic != null ? formatAic(u.aic) : null].filter(Boolean);
  if (!parts.length) return "—";
  return `${u.incomplete ? "~ " : ""}${parts.join(" · ")}`;
}
