import { Fill, now, Pointer, scene, Stage } from "@tongue-core/film";
import { lookKit } from "../kit/look.ts";
import { SCENE } from "../lib/timing.ts";

// Vector drawing: filled shapes (one even-odd), strokes with every cap and join, a curve drawn
// along its length with `trim`, and a pointer that travels between buttons and clicks (with sound).

const STAR = "M100 10 L123 75 L190 75 L135 115 L157 180 L100 140 L43 180 L65 115 L10 75 L77 75 Z";
const RING = "M100 20 A80 80 0 1 1 99.9 20 Z M100 60 A40 40 0 1 0 100.1 60 Z";

export default scene({
  name: "paths",
  kit: lookKit,
  duration: SCENE,
  render: (_, kit) => {
    const drawn = now().progress(10, 110, "glide");
    const button = (id: string, color: string) => (
      <div id={id} style={{ width: 240, height: 80, borderRadius: 40, background: color, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: kit.fonts.body, fontSize: 30, fontWeight: 700, color: kit.colors.deep }}>
        {id}
      </div>
    );
    return (
      <Stage>
        <Fill color="#10142c" />
        <div style={{ position: "absolute", left: 100, top: 100, display: "flex", gap: 60 }}>
          <svg viewBox="0 0 200 200" style={{ width: 300, height: 300 }}>
            <path d={STAR} fill={kit.colors.warm} />
          </svg>
          <svg viewBox="0 0 200 200" style={{ width: 300, height: 300 }}>
            <path d={RING} fill={kit.colors.accent} fillRule="evenodd" />
          </svg>
          <svg viewBox="0 0 200 200" style={{ width: 300, height: 300 }}>
            <path d="M20 160 L60 40 L100 160 L140 40 L180 160" stroke={kit.colors.paper} strokeWidth={14} strokeJoin="round" strokeCap="round" />
          </svg>
          <svg viewBox="0 0 200 200" style={{ width: 300, height: 300 }}>
            <path d="M20 160 L60 40 L100 160 L140 40 L180 160" stroke={kit.colors.warm} strokeWidth={14} strokeJoin="bevel" strokeCap="square" />
          </svg>
        </div>
        <svg viewBox="0 0 1720 300" style={{ position: "absolute", left: 100, top: 470, width: 1720, height: 300 }}>
          <path d="M0 250 C300 0 500 300 860 150 S1400 0 1720 120" stroke={kit.colors.accent} strokeWidth={10} strokeCap="butt" trim={drawn} />
          <path d="M0 280 C400 100 900 300 1720 260" stroke={kit.colors.paper} strokeWidth={4} strokeJoin="miter" trim={[0.5 - drawn / 2, 0.5 + drawn / 2]} />
        </svg>
        <div style={{ position: "absolute", left: 300, top: 820, display: "flex", gap: 120 }}>
          {button("start", kit.colors.accent)}
          {button("render", kit.colors.warm)}
          {button("share", kit.colors.paper)}
        </div>
        <Pointer from={[1700, 1000]}>
          <Pointer.Move to="#start" at={10} frames={24} />
          <Pointer.Click at={38} />
          <Pointer.Move to="#render" at={50} frames={20} arc={0.2} />
          <Pointer.Click at={74} />
          <Pointer.Move to="#share" at={90} frames={20} />
          <Pointer.Click at={114} />
        </Pointer>
      </Stage>
    );
  },
});
