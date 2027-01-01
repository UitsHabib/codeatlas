import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Icon } from "./ui";

type Toast = { id: number; text: string; kind: "success" | "error" };
type AddToast = (text: string, kind?: Toast["kind"]) => void;

const ToastContext = createContext<AddToast>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const dismiss = useCallback((id: number) => setToasts((x) => x.filter((t) => t.id !== id)), []);

  const addToast = useCallback<AddToast>((text, kind = "success") => {
    const id = nextId.current++;
    setToasts((x) => [...x, { id, text, kind }]);
    if (kind === "success") {
      const h = setTimeout(() => { timers.current.delete(h); dismiss(id); }, 4000);
      timers.current.add(h);
    }
  }, [dismiss]);

  useEffect(() => {
    const set = timers.current;
    return () => { set.forEach(clearTimeout); set.clear(); };
  }, []);

  return (
    <ToastContext.Provider value={addToast}>
      {children}
      <div className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-center gap-4 sm:inset-x-auto sm:right-4 sm:items-end">
        {toasts.map((t) => (
          <div key={t.id} role={t.kind === "error" ? "alert" : "status"}
            className={`glass-panel pointer-events-auto flex max-w-full items-start gap-2 px-4 py-4 text-sm shadow-2xl sm:max-w-sm ${
              t.kind === "error" ? "border-red-400/30 text-st-attention-fg" : "border-st-done-dot/30 text-st-done-fg"
            }`}>
            <Icon name={t.kind === "error" ? "x" : "check"} className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words text-body">{t.text}</span>
            {t.kind === "error" && (
              <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="ml-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-control transition hover:bg-white/10">
                <Icon name="x" className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
