"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

export function AdminDialog({ label, closeLabel, onClose, busy = false, wide = false, children }: {
  label: string; closeLabel: string; onClose: () => void; busy?: boolean; wide?: boolean; children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const initial = panel.current?.querySelector<HTMLElement>("[data-dialog-autofocus]") ?? panel.current;
    initial?.focus();
    return () => { document.body.style.overflow = previousOverflow; previousFocus?.focus(); };
  }, []);

  function handleKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") { event.preventDefault(); if (!busy) onClose(); }
    if (event.key !== "Tab") return;
    const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']") ?? []);
    const first = controls[0], last = controls.at(-1);
    if (!first || !last) { event.preventDefault(); return; }
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) {
      event.preventDefault(); first.focus();
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <button type="button" tabIndex={-1} aria-hidden="true" disabled={busy} onClick={onClose} className="absolute inset-0 cursor-default bg-slate-950/60 backdrop-blur-sm" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onKeyDown={handleKeys}
        className={`relative max-h-[90dvh] w-full overflow-y-auto rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl outline-none sm:p-6 ${wide ? "max-w-2xl" : "max-w-md"}`}>
        <button type="button" aria-label={closeLabel} disabled={busy} onClick={onClose}
          className="absolute right-3 top-3 grid size-9 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 disabled:opacity-40"><X className="size-5" /></button>
        {children}
      </div>
    </div>
  );
}
