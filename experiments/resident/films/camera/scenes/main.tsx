import { now, scene, Stage } from "@tongue-core/film";
import { inter } from "../assets.ts";
import { camera, CUT_FRAMES } from "../lib/cut.ts";
import transcript from "../lib/transcript.json";
const words = transcript.words;
const groups = [words.slice(0, 5), words.slice(5, 9), words.slice(9, 11), words.slice(11, 15), words.slice(15)];
export default scene({
  name: "main",
  duration: CUT_FRAMES,
  render: () => {
    const f = now().frame,
      t = f / 30;
    const line = groups.find((group) => group.some((word) => word.start <= t && word.end > t));
    const label = { fontFamily: inter, fontWeight: 600, fontSize: 27, color: "#fff", letterSpacing: 3 };
    return (
      <Stage>
        <video src={camera} style={{ position: "absolute", width: 1920, height: 1080, left: 0, top: 0 }} />
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: 1920,
            height: 248,
            background: "linear-gradient(180deg, rgba(8,9,17,0.6) 0%, transparent 100%)",
          }}
        />
        <div
          style={{ position: "absolute", left: 82, top: 78, width: 18, height: 18, background: "#d6ff66", borderRadius: 9 }}
        />
        <div style={{ position: "absolute", left: 120, top: 68, ...label }}>ONE COHERENT THOUGHT</div>
        <div style={{ position: "absolute", right: 82, top: 68, ...label }}>03 / 04</div>
        {line ? (
          <div
            style={{
              position: "absolute",
              top: 846,
              left: 0,
              width: 1920,
              height: 130,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 17,
                height: 112,
                paddingLeft: 36,
                paddingRight: 36,
                background: "rgba(13,16,22,0.92)",
                borderRadius: 20,
              }}
            >
              {line.map((word) => (
                <div
                  style={{
                    fontFamily: inter,
                    fontSize: 60,
                    fontWeight: 600,
                    letterSpacing: -1,
                    color: word.start <= t && word.end > t ? "#d6ff66" : "#fff",
                  }}
                >
                  {word.text}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </Stage>
    );
  },
});
