import { figtree } from "../assets.ts";
import { heysegmentPaths } from "./logos.ts";
import { heysegment } from "./theme.ts";

/** The Heysegment mark and the word "sites", set as one lockup. */
export function Lockup({ height }: { readonly height: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: height * 0.16 }}>
      <svg viewBox="228.8 190.9 1604.3 1604.3" style={{ width: height * 1.02, height: height * 1.02, y: -height * 0.035 }}>
        {heysegmentPaths.map((d) => <path d={d} fill={heysegment.gold} />)}
      </svg>
      <div style={{ fontFamily: figtree, fontWeight: 800, fontSize: height * 1.08, lineHeight: 1, letterSpacing: -height * 0.028, color: heysegment.gold, y: -height * 0.06 }}>sites</div>
    </div>
  );
}
