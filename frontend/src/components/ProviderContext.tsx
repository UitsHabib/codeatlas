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
