import { Fill, math, now, scene, Stage } from "@tongue-core/film";
import { inter } from "../assets.ts";
const red = "#fc5126",
  ink = "#211f1d",
  paper = "#f6f2e6";
const bars = Array.from({ length: 73 }, (_, i) => i);
const steps = Array.from({ length: 16 }, (_, i) => i);
export default scene({
  name: "main",
  duration: 240,
  render: () => {
    const f = now().frame,
      beat = Math.floor(f / 15),
      pulse = 1 - (f % 15) / 15;
    const label = { fontFamily: inter, fontWeight: 600, fontSize: 28, color: ink, letterSpacing: 3 };
    return (
      <Stage>
        <Fill color={paper} />
        <div style={{ position: "absolute", top: 68, left: 82, ...label }}>STEREO SEQUENCE</div>
        <div style={{ position: "absolute", top: 68, right: 82, ...label }}>02 / 04</div>
        <div
          style={{ position: "absolute", top: 114, left: 68, ...label, fontWeight: 700, fontSize: 158, letterSpacing: -9 }}
        >
          Signal
        </div>
        <div
          style={{ position: "absolute", left: 1628, top: 157, width: 128, height: 128, borderRadius: 64, background: ink }}
        />
        <div
          style={{
            position: "absolute",
            left: 1704,
            top: 157,
            width: 128,
            height: 128,
            borderRadius: 64,
            background: red,
            scale: 0.84 + 0.16 * pulse * pulse,
          }}
        />
        {bars.map((i) => {
          const p = i / 72;
          const wave = math.sin(i * 0.124 - f * 0.081) * math.sin(i * 0.26 + f * 0.042);
          const h = 22 + math.sin(3.14159265 * p) * (82 + 314 * wave * wave + 138 * pulse * pulse);
          return (
            <div
              style={{
                position: "absolute",
                left: 86 + i * 24,
                top: 566 - h / 2,
                width: 16,
                height: h,
                borderRadius: 8,
                background: p <= f / 239 ? red : ink,
              }}
            />
          );
        })}
        <div style={{ position: "absolute", left: 86, top: 881, ...label }}>120 BPM</div>
        <div style={{ position: "absolute", right: 86, top: 881, ...label }}>BEAT {beat + 1} / 16</div>
        {steps.map((i) => (
          <div
            style={{
              position: "absolute",
              top: 954,
              left: 86 + i * 110,
              width: 98,
              height: 28,
              background: beat === i ? red : beat > i ? ink : "#d6d2c7",
            }}
          />
        ))}
      </Stage>
    );
  },
});
