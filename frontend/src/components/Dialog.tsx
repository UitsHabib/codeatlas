import { ReactNode, useEffect, useId, useRef } from "react";

/** Modal on native <dialog>: showModal() traps focus, Esc closes, focus returns to the opener. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const returnTo = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    return () => {
      if (el.open) el.close();
      returnTo?.focus?.();
    };
  }, []);

  return (
    <dialog ref={ref} aria-modal="true" aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className="glass-surface m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-xl overflow-auto p-0 text-ink shadow-2xl">
      <div className="flex flex-col gap-4 p-6">
        <h2 id={titleId} className="section-title m-0">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
