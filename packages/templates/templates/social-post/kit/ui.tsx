import { enter, Show, type FontAsset, type Style } from "@tongue-core/film";

// Pieces the scenes share: the safe area, headlines that land a word at a time, and the pill.

/** Vertical video keeps clear of what the apps draw on top: the account bar at the top, the
 *  caption and buttons at the bottom, the like and share column on the right. */
export const SAFE = { top: 230, bottom: 430, side: 72, right: 150 };

export const full: Style = { position: "absolute", left: 0, top: 0, width: "100%", height: "100%" };

const wordIn = enter({ from: { y: 46, opacity: 0, blur: 8 }, spring: { stiffness: 300, damping: 22 } });

const bare = (word: string) => word.replace(/[.,!?:;]+$/, "").toLowerCase();

/** Lines of big type, each word landing on its own beat; `highlight` words take the accent. */
export function Words(p: {
  readonly lines: ReadonlyArray<string>;
  readonly from: number;
  readonly size: number;
  readonly font: FontAsset;
  readonly color: string;
  readonly accent: string;
  readonly highlight?: string;
}) {
  const lit = p.highlight === undefined ? "" : bare(p.highlight);
  let n = 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: p.size * 0.08 }}>
      {p.lines.map((line) => (
        <div style={{ display: "flex", gap: p.size * 0.26, height: p.size * 1.12, alignItems: "center" }}>
          {line.split(" ").map((word) => (
            <Show from={p.from + 4 * n++} enter={wordIn}>
              <div style={{ fontFamily: p.font, fontSize: p.size, fontWeight: 700, letterSpacing: -p.size * 0.02, color: bare(word) === lit ? p.accent : p.color, whiteSpace: "nowrap" }}>{word}</div>
            </Show>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A small rounded label. */
export function Pill(p: { readonly text: string; readonly font: FontAsset; readonly color: string; readonly background: string; readonly size?: number }) {
  const size = p.size ?? 30;
  return (
    <div style={{ padding: `${size * 0.45}px ${size * 0.9}px`, borderRadius: size, background: p.background, color: p.color, fontFamily: p.font, fontSize: size, fontWeight: 700, whiteSpace: "nowrap" }}>{p.text}</div>
  );
}
