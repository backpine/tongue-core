import { Fill, now, scene, Stage, type Style } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { SCENE } from "../lib/timing.ts";

// Images: a JPEG, a PNG with transparency and a WebP, fitted every way (cover, contain, positioned),
// a slow push in, and one drawn far smaller than its pixels.

export default scene({
  name: "pictures",
  kit: lookKit,
  duration: SCENE,
  render: (_, kit) => {
    const push = now().progress(0, SCENE, "linear");
    const [photo, cutout, texture] = kit.photos;
    const frame: Style = { width: 520, height: 400, borderRadius: 18, overflow: "hidden", border: "2px solid rgba(255,255,255,0.2)" };
    return (
      <Stage>
        <Fill color="#0b0d1c" />
        <div style={{ position: "absolute", left: 100, top: 120, display: "flex", gap: 50 }}>
          <div style={frame}>{photo ? <img src={photo} style={{ width: 520, height: 400, objectFit: "cover", scale: 1 + 0.25 * push }} /> : null}</div>
          <div style={{ ...frame, background: "linear-gradient(45deg, #1d2240 0%, #3a2d55 100%)" }}>
            {cutout ? <img src={cutout} style={{ width: 520, height: 400, objectFit: "contain" }} /> : null}
          </div>
          <div style={frame}>{texture ? <img src={texture} style={{ width: 520, height: 400, objectFit: "cover", objectPosition: [push, 0.5] }} /> : null}</div>
        </div>
        <div style={{ position: "absolute", left: 100, top: 620, display: "flex", gap: 30, alignItems: "flex-end" }}>
          {[60, 120, 180, 240, 300].map((size) => (photo ? <img src={photo} style={{ width: size, height: size, borderRadius: size / 6, objectFit: "cover" }} /> : null))}
        </div>
      </Stage>
    );
  },
});
