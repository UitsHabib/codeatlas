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
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-card bg-surface p-0 text-ink shadow-xl">
      <div className="flex flex-col gap-3 p-5">
        <h2 id={titleId} className="m-0 text-base font-semibold">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
