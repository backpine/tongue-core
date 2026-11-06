import { Fill, Mask, math, MotionBlur, now, scene, Stage, type BlendMode } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { SCENE } from "../lib/timing.ts";

// Compositing: blur that grows, the colour filters (brightness, saturate, contrast, hue), every
// blend mode over a photo, a mask through text and an inverted one, and motion blur on a spinner.

const BLENDS: ReadonlyArray<BlendMode> = ["multiply", "screen", "overlay", "soft-light", "color-dodge"];

export default scene({
  name: "effects",
  kit: lookKit,
  duration: SCENE,
  render: (_, kit) => {
    const k = now().progress(0, SCENE, "linear");
    const [photo, , texture] = kit.photos;
    return (
      <Stage>
        <Fill color="#090b18" />
        {photo ? <img src={photo} style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, objectFit: "cover", opacity: 0.35 }} /> : null}
        <div style={{ position: "absolute", left: 80, top: 80, display: "flex", gap: 24 }}>
          {[0, 1, 2, 3].map((i) => (
            <div style={{ width: 180, height: 180, borderRadius: 90, background: kit.colors.accent, blur: 4 + 26 * k * (i + 1) / 4 }} />
          ))}
        </div>
        <div style={{ position: "absolute", left: 80, top: 320, display: "flex", gap: 24 }}>
          {[
            { brightness: 0.6 + k },
            { saturate: 2.5 * k },
            { contrast: 0.5 + 1.5 * k },
            { hueRotate: 360 * k },
          ].map((filter) => (
            <div style={{ width: 220, height: 160, borderRadius: 16, overflow: "hidden", ...filter }}>
              {photo ? <img src={photo} style={{ width: 220, height: 160, objectFit: "cover" }} /> : null}
            </div>
          ))}
        </div>
        <div style={{ position: "absolute", left: 80, top: 540, display: "flex", gap: 24 }}>
          {BLENDS.map((blend, i) => (
            <div style={{ width: 170, height: 170, position: "relative" }}>
              {texture ? <img src={texture} style={{ position: "absolute", width: 170, height: 170, objectFit: "cover" }} /> : null}
              <div style={{ position: "absolute", left: 20, top: 20, width: 130, height: 130, borderRadius: 30, background: i % 2 === 0 ? kit.colors.warm : kit.colors.accent, blend }} />
            </div>
          ))}
        </div>
        <Mask style={{ position: "absolute", left: 1000, top: 80, width: 860, height: 420 }} by={<div style={{ fontFamily: kit.fonts.display, fontSize: 250, fontWeight: 900, color: "#fff", lineHeight: 1 }}>MASK</div>}>
          {texture ? <img src={texture} style={{ width: 860, height: 420, objectFit: "cover", x: -200 * k }} /> : null}
        </Mask>
        <Mask invert style={{ position: "absolute", left: 1080, top: 560, width: 360, height: 360 }} by={<div style={{ margin: 80, width: 200, height: 200, borderRadius: 100, background: "#fff" }} />}>
          <Fill color={kit.colors.warm} />
        </Mask>
        <MotionBlur
          samples={12}
          shutter={270}
          style={{ position: "absolute", left: 1500, top: 560, width: 360, height: 360 }}
          render={() => (
            <div style={{ position: "absolute", left: 30, top: 165, width: 300, height: 30, borderRadius: 15, background: kit.colors.paper, rotate: now().frame * 24 + 10 * math.sin(now().frame / 7) }} />
          )}
        />
      </Stage>
    );
  },
});
