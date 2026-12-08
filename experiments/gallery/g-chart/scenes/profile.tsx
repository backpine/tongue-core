import { now, scene, Stage, t } from "@tongue-core/film";
import { face } from "../assets.ts";
export default scene({
  name: "profile",
  props: { samples: t.list(t.number(), { minLength: 2 }) },
  duration: 108,
  render: ({ samples }) => {
    const time = now();
    const last = samples.length - 1;
    const position = last * (time.progress(4, 85, "linear") - time.progress(93, 107, "glide"));
    const i = Math.min(last - 1, Math.floor(position));
    const altitude = samples[i]! + (samples[i + 1]! - samples[i]!) * (position - i);
    const min = Math.min(...samples),
      max = Math.max(...samples);
    const y = (m: number) => 829 - (453 * (m - min)) / Math.max(1, max - min);
    const x = (k: number) => 76 + (928 * k) / last;
    const points = samples.map((m, j) => `${j === 0 ? "M" : "L"}${x(j)} ${y(m)}`);
    const past = points.slice(0, i + 1).join(" ") + ` L${x(position)} ${y(altitude)}`;
    return (
      <Stage style={{ background: "#163c39" }}>
        <div
          style={{
            position: "absolute",
            left: 67,
            top: 95,
            fontFamily: face,
            fontSize: 156,
            lineHeight: 1,
            letterSpacing: -5,
            color: "#f4edcd",
          }}
        >
          {Math.round(altitude)} m
        </div>
        <svg viewBox="0 0 1080 1080" style={{ width: 1080, height: 1080, position: "absolute" }}>
          {[0, 1, 2, 3].map((j) => (
            <path d={`M76 ${377 + j * 165}H1004`} stroke="#39605a" strokeWidth={2} />
          ))}
          <path d={points.join(" ") + " L1004 873H76Z"} fill="#335f56" />
          <path d={past + ` V873H76Z`} fill="#73957a" />
          <path d={points.join(" ")} fill="none" stroke="#93ad8c" strokeWidth={6} strokeJoin="round" />
          <path d={past} fill="none" stroke="#fcc06d" strokeWidth={8} strokeJoin="round" />
          <path
            d={`M${x(position) - 13} ${y(altitude)}a13 13 0 1 0 26 0a13 13 0 1 0 -26 0Z`}
            fill="#ffd080"
            stroke="#163c39"
            strokeWidth={4}
          />
        </svg>
      </Stage>
    );
  },
});
