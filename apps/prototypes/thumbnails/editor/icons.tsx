import type { ReactNode } from "react";

const paths = {
  mark: <><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M8 15l3-5 2 3 2-2 2 4M15 8h.01"/></>,
  layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></>,
  text: <path d="M4 7V4h16v3M12 4v16m-4 0h8"/>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9" r="1"/><path d="m4 16 5-4 3 3 3-4 5 5"/></>,
  shape: <rect x="4" y="4" width="16" height="16" rx="3"/>,
  eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
  eyeOff: <><path d="m3 3 18 18M9.5 6.3A11 11 0 0 1 12 6c6.5 0 10 6 10 6a15.4 15.4 0 0 1-2.2 2.5M6.1 7.9A17 17 0 0 0 2 12s3.5 6 10 6c1.6 0 3-.4 4.3-1"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  minus: <path d="M5 12h14"/>,
  up: <path d="m6 14 6-6 6 6"/>,
  down: <path d="m6 10 6 6 6-6"/>,
  undo: <path d="M4 11h10a5 5 0 0 1 0 10M4 11l5-5m-5 5 5 5" transform="translate(0 -3)"/>,
  redo: <path d="M20 11H10a5 5 0 0 0 0 10m10-10-5-5m5 5-5 5" transform="translate(0 -3)"/>,
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>,
  folder: <path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>,
  fit: <path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
  trash: <path d="M4 7h16m-14 0 1 13h10l1-13M9 7V4h6v3m-5 4v5m4-5v5"/>,
  frame: <path d="M8 3 6 21M17 3l-2 18M4 8h17M3 16h17"/>,
  sliders: <><path d="M5 4v4m0 4v8m7-16v10m0 4v2m7-16v3m0 4v9"/><path d="M3 8h4m3 10h4m3-11h4"/></>,
  cursor: <path d="m5 3 14 9-6 1-3 6L5 3Z"/>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

export function IconButton({ icon, label, onClick, disabled = false, className = "" }: {
  icon: IconName; label: string; onClick: () => void; disabled?: boolean; className?: string;
}) {
  return <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} onClick={onClick} disabled={disabled}><Icon name={icon}/></button>;
}

export const layerIcon = { text: "text", image: "image", rect: "shape" } satisfies Record<string, IconName>;
