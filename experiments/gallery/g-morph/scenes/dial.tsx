import { math, scene, Stage, t } from "@tongue-core/film";

const brass = "#c89855";
export default scene({
  name: "dial",
  props: { watch: t.boolean(), length: t.number() },
  duration: ({ length }) => length,
  keys: ["band", "case", "face", "hands"],
  render: ({ watch }) => {
    const d = watch ? 475 : 760;
    const cx = watch ? 612 : 487;
    const cy = watch ? 540 : 511;
    return (
      <Stage style={{ background: watch ? "#23352f" : "#e1cba9" }}>
        <div
          morph="band"
          style={{
            position: "absolute",
            left: cx - (watch ? 125 : 42),
            top: watch ? -35 : cy - 100,
            width: watch ? 250 : 84,
            height: watch ? 1150 : 200,
            borderRadius: 35,
            background: "#a3603e",
            border: "10px solid #754831",
          }}
        >
          <div
            style={{
              position: "absolute",
              left: "8%",
              top: 0,
              height: "100%",
              width: 4,
              background: "#d29663",
            }}
          />
          <div
            style={{
              position: "absolute",
              right: "8%",
              top: 0,
              height: "100%",
              width: 4,
              background: "#d29663",
            }}
          />
        </div>
        <div
          morph="case"
          style={{
            position: "absolute",
            left: cx - d / 2 - 18,
            top: cy - d / 2 - 18,
            width: d + 36,
            height: d + 36,
            borderRadius: (d + 36) / 2,
            background: brass,
            boxShadow: "0px 15px 30px rgba(34,26,19,0.24)",
          }}
        />
        <div
          morph="face"
          style={{
            position: "absolute",
            left: cx - d / 2,
            top: cy - d / 2,
            width: d,
            height: d,
            borderRadius: d / 2,
            background: "#f9edcf",
          }}
        >
          <svg viewBox="0 0 500 500" style={{ width: d, height: d }}>
            {Array.from({ length: 60 }, (_, i) => {
              const a = (i * math.PI) / 30;
              const r = i % 5 === 0 ? 183 : 206;
              return (
                <path
                  d={`M${250 + r * math.sin(a)} ${250 - r * math.cos(a)} L${250 + 215 * math.sin(a)} ${250 - 215 * math.cos(a)}`}
                  stroke="#35372f"
                  strokeWidth={i % 5 === 0 ? 6 : 2}
                />
              );
            })}
          </svg>
        </div>
        <div
          morph="hands"
          style={{ position: "absolute", left: cx - d / 2, top: cy - d / 2, width: d, height: d }}
        >
          <svg viewBox="0 0 500 500" style={{ width: d, height: d }}>
            <path
              d="M167 183 L250 250 L365 144"
              stroke="#32352e"
              fill="none"
              strokeWidth={13}
              strokeCap="round"
            />
            <path d="M230 202 L300 380" stroke="#c45233" strokeWidth={4} />
            <path d="M239 250a11 11 0 1 0 22 0a11 11 0 1 0 -22 0Z" fill="#bd8b48" />
          </svg>
        </div>
      </Stage>
    );
  },
});
