import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { AiProvider, api } from "../api";

type Ctx = { providers: AiProvider[]; cli: string | undefined; setCli: (k: string) => void; refresh: () => void };
const ProviderContext = createContext<Ctx>({ providers: [], cli: undefined, setCli: () => {}, refresh: () => {} });
export const useProvider = () => useContext(ProviderContext);

const STORAGE_KEY = "codeatlas.cli";

/** The AI provider used for scans and diagram generation. Persisted in the browser; unset follows the server default. */
export function ProviderProvider({ children }: { children: ReactNode }) {
  const [providers, setProviders] = useState<AiProvider[]>([]);
  const [serverDefault, setServerDefault] = useState<string>();
  const [chosen, setChosen] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY));

  const refresh = useCallback(() => {
    api.aiProviders().then((r) => { setProviders(r.providers); setServerDefault(r.default); }).catch(() => {});
  }, []);
  useEffect(refresh, [refresh]);

  const setCli = useCallback((k: string) => { localStorage.setItem(STORAGE_KEY, k); setChosen(k); }, []);
  const cli = chosen && providers.some((p) => p.key === chosen) ? chosen : serverDefault;
  const value = useMemo(() => ({ providers, cli, setCli, refresh }), [providers, cli, setCli, refresh]);
  return <ProviderContext.Provider value={value}>{children}</ProviderContext.Provider>;
}

export function ProviderSelect({ className = "" }: { className?: string }) {
  const { providers, cli, setCli } = useProvider();
  if (!providers.length) return null;
  return (
    <label className={`flex items-center gap-1.5 text-xs text-subtle ${className}`}>AI
      <select aria-label="AI provider" value={cli} onChange={(e) => setCli(e.target.value)}
        className="min-h-10 rounded-control border border-line-strong bg-surface px-2 text-sm text-ink">
        {providers.map((p) => <option key={p.key} value={p.key}>{p.name}{p.available ? "" : " (not found)"}</option>)}
      </select>
    </label>
  );
}
