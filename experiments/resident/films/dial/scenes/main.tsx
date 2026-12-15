import { Fill, math, now, scene, Stage } from "@tongue-core/film";
import { inter } from "../assets.ts";

const ink = "#181c1c";
const paper = "#fff6dc";
const ticks = Array.from({ length: 60 }, (_, i) => i);
const tau = 6.283185307179586;

export default scene({
  name: "main",
  duration: 240,
  render: () => {
    const f = now().frame;
    const hz = f < 30 ? 10 : f < 60 ? 15 : f < 90 ? 30 : f < 120 ? 15 : 30;
    const a = (f * tau) / 90;
    const small = { fontFamily: inter, fontSize: 30, letterSpacing: 3, fontWeight: 600, color: ink };
    const cx = 1338,
      cy = 535;
    return (
      <Stage>
        <Fill color="#ffbd38" />
        <div style={{ ...small, position: "absolute", top: 76, left: 82 }}>TONGUE / MOTION STUDY</div>
        <div
          style={{ ...small, position: "absolute", top: 292, left: 70, fontSize: 158, fontWeight: 700, letterSpacing: -10 }}
        >
          Cadence
        </div>
        <div style={{ ...small, position: "absolute", top: 504, left: 85, fontSize: 78, letterSpacing: -3 }}>{hz} fps</div>
        <div style={{ ...small, position: "absolute", left: 86, top: 650, width: 590, height: 3, background: ink }} />
        <div style={{ ...small, position: "absolute", left: 86, top: 698 }}>SOURCE TICK</div>
        <div style={{ ...small, position: "absolute", right: 1244, top: 694, fontSize: 37 }}>
          {String(f).padStart(3, "0")}
        </div>
        <div
          style={{
            position: "absolute",
            left: cx - 446,
            top: cy - 446,
            width: 892,
            height: 892,
            borderRadius: 446,
            background: ink,
          }}
        />
        {ticks.map((i) => {
          const angle = (i * tau) / 60;
          const main = i % 5 === 0;
          const radius = main ? 367 : 388;
          const h = main ? 70 : 26;
          return (
            <div
              style={{
                position: "absolute",
                left: cx + radius * math.sin(angle) - (main ? 6 : 2),
                top: cy - radius * math.cos(angle) - h / 2,
                width: main ? 12 : 4,
                height: h,
                background: main ? paper : "#adae9d",
                rotate: 6 * i,
              }}
            />
          );
        })}
        <div
          style={{
            position: "absolute",
            left: cx - 255,
            top: cy - 255,
            width: 510,
            height: 510,
            borderRadius: 255,
            border: "3px solid #717163",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: cx + 125 * math.sin(a) - 8,
            top: cy - 125 * math.cos(a) - 184,
            width: 16,
            height: 368,
            rotate: 4 * f,
            borderRadius: 8,
            background: "#ff684e",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: cx + 255 * math.sin(a) - 35,
            top: cy - 255 * math.cos(a) - 35,
            width: 70,
            height: 70,
            borderRadius: 35,
            background: "#ff684e",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: cx - 29,
            top: cy - 29,
            width: 58,
            height: 58,
            borderRadius: 29,
            background: paper,
          }}
        />
        <div style={{ position: "absolute", left: 86, top: 963, width: 1750, height: 6, background: "#dc9e22" }} />
        <div
          style={{ position: "absolute", left: 86, top: 963, width: (1750 * (f + 1)) / 180, height: 6, background: ink }}
        />
      </Stage>
    );
  },
});
