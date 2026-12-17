import { Fill, math, now, scene, Stage } from "@tongue-core/film";
import { inter } from "../assets.ts";
const colors = ["#d5fb77", "#70f4ce", "#59c4ff", "#9274ff", "#f66bc9", "#ff9064"];
export default scene({
  name: "Prism",
  duration: 240,
  render: () => {
    const f = now().frame,
      t = (f * 6.283185) / 240,
      beat = Math.floor(f / 15);
    const impact = (1 - (f % 15) / 15) ** 4;
    const label = { fontFamily: inter, fontWeight: 600, fontSize: 30, color: "#f1fcff", letterSpacing: 4 };
    return (
      <Stage>
        <Fill color="#0c0920" />
        {Array.from({ length: 48 }, (_, i) => {
          const r = 82 + 12 * i + 40 * impact,
            phase = t * 2 - i * 0.092;
          return (
            <div
              style={{
                position: "absolute",
                width: r * 2,
                height: r * 2,
                left: 960 - r + 300 * math.sin(phase),
                top: 540 - r + 180 * math.cos(phase * 2),
                borderRadius: r * 0.45,
                border: "6px solid " + colors[(Math.floor(i / 8) + Math.floor(beat / 4)) % 6],
                opacity: 0.84 - i * 0.012,
                rotate: i * 5 + f * 1.5,
                turn: 45 * math.sin(phase),
                perspective: 2500,
              }}
            />
          );
        })}
        <div style={{ position: "absolute", left: 64, top: 52, ...label }}>PRISM</div>
        <div style={{ position: "absolute", right: 64, top: 52, ...label }}>120 BPM</div>
        {Array.from({ length: 16 }, (_, i) => (
          <div
            style={{
              position: "absolute",
              left: 64 + i * 113,
              top: 1000,
              width: 98,
              height: 10,
              background: i === beat ? "#fff" : colors[i % 6],
              opacity: i === beat ? 1 : 0.35,
            }}
          />
        ))}
      </Stage>
    );
  },
});
