import type { FontAsset } from "@tongue-core/film";

/** Big type, used by more than one scene. */
export function Headline(p: { readonly text: string; readonly font: FontAsset; readonly color: string }) {
  return <div morph="headline" style={{ fontFamily: p.font, fontSize: 56, fontWeight: 700, color: p.color }}>{p.text}</div>;
}
