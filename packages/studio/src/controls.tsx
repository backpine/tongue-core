/** @jsxImportSource react */
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function Tool({ label, shortcut, onClick, children, pressed, className = "", disabled }: {
  label: string; shortcut?: string; onClick: () => void; children: ReactNode;
  pressed?: boolean; className?: string; disabled?: boolean;
}) {
  return <button type="button" className={`tool ${className}`} aria-label={label} aria-pressed={pressed}
    title={shortcut ? `${label} (${shortcut})` : label} disabled={disabled} onClick={onClick}>{children}</button>;
}

export function Dialog({ title, close, children, busy }: {
  title: string; close: () => void; children: ReactNode; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    el?.querySelector("textarea")?.focus();
    return () => el?.close();
  }, []);
  return <dialog aria-label={title} ref={ref} onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <div className="heading"><h2>{title}</h2><Tool label="Cancel" disabled={busy} onClick={close}><X /></Tool></div>
    {children}
  </dialog>;
}
