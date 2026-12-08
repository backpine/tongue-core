import { now, scene, Stage } from "@tongue-core/film";
import { face } from "../assets.ts";

const suits = [
  "M170 184 C124 128 47 158 57 224 C64 263 121 302 170 347 C221 300 278 257 283 218 C290 151 217 136 170 184Z",
  "M170 145 L269 242 L170 347 L70 242Z",
  "M170 143 C144 184 69 212 66 259 C63 316 126 328 158 280 Q159 316 133 341 H208 Q181 315 182 282 C217 324 277 310 274 260 C272 211 201 182 170 143Z",
];
export default scene({
  name: "hand",
  props: {},
  duration: 108,
  render: () => {
    const time = now();
    const fan = time.progress(5, 39, "glide") - time.progress(78, 105, "glide");
    return (
      <Stage style={{ background: "#193f37" }}>
        <div style={{ position: "absolute", inset: 0, perspective: 1450, scale: 1.18 }}>
          {suits.map((suit, i) => {
            const flip =
              time.progress(24 + i * 5, 51 + i * 5, "glide") - time.progress(70 + i * 3, 95 + i * 3, "glide");
            const angle = 165 * (1 - flip);
            const red = i < 2 ? "#bd4333" : "#273530";
            return (
              <div
                style={{
                  position: "absolute",
                  left: 362 + (i - 1) * (16 + 181 * fan),
                  top: 268 + (i === 1 ? -45 * fan : 17 * fan) - i * 3,
                  width: 352,
                  height: 504,
                  rotate: (i - 1) * (5 + 16 * fan),
                  tilt: -7 - 9 * fan,
                  turn: angle,
                  perspective: 1450,
                  borderRadius: 26,
                  background: "#fff2d7",
                  border: "5px solid #172c25",
                  boxShadow: "0px 14px 19px rgba(5,23,16,0.3)",
                  overflow: "hidden",
                }}
              >
                {angle > 90 ? (
                  <svg viewBox="0 0 340 490" style={{ width: 340, height: 490 }}>
                    <path d="M16 16H324V474H16Z" fill="#b84935" />
                    {Array.from({ length: 18 }, (_, j) => (
                      <path
                        d={`M16 ${22 + j * 26} Q170 ${177 - j * 5} 324 ${22 + j * 26} M16 ${22 + j * 26} Q170 ${300 + j * 5} 324 ${22 + j * 26}`}
                        fill="none"
                        stroke="#edc894"
                        strokeWidth={2.4}
                      />
                    ))}
                  </svg>
                ) : (
                  <>
                    <div
                      style={{
                        position: "absolute",
                        left: 22,
                        top: 9,
                        fontFamily: face,
                        fontSize: 82,
                        lineHeight: 1,
                        color: red,
                      }}
                    >
                      A
                    </div>
                    <div
                      style={{
                        position: "absolute",
                        right: 22,
                        bottom: 9,
                        rotate: 180,
                        fontFamily: face,
                        fontSize: 82,
                        lineHeight: 1,
                        color: red,
                      }}
                    >
                      A
                    </div>
                    <svg viewBox="0 0 340 490" style={{ width: 340, height: 490 }}>
                      <path d={suit} fill={red} />
                    </svg>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </Stage>
    );
  },
});
