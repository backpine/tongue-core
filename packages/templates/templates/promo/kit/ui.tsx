import { type FontAsset, type Style } from "@tongue-core/film";

// Pieces the scenes share.

export const full: Style = { position: "absolute", left: 0, top: 0, width: "100%", height: "100%" };

/** A small uppercase label. */
export function Kicker(p: { readonly text: string; readonly font: FontAsset; readonly color: string; readonly size?: number }) {
  const size = p.size ?? 26;
  return <div style={{ fontFamily: p.font, fontSize: size, fontWeight: 700, letterSpacing: size * 0.22, color: p.color, whiteSpace: "nowrap" }}>{p.text.toUpperCase()}</div>;
}
