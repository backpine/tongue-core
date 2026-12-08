import { Camera, math, now, scene, Shot, Stage } from "@tongue-core/film";

function contour(x: number, y: number, r: number, phase: number) {
  const points = Array.from({ length: 91 }, (_, i) => {
    const a = (2 * math.PI * i) / 90;
    const radial =
      r *
      (1 +
        0.11 * math.sin(3 * a + phase) +
        0.09 * math.cos(2 * a - 0.5) +
        0.046 * math.cos(6 * a + r * 0.002));
    return `${i === 0 ? "M" : "L"}${(x + radial * math.cos(a)).toFixed(1)} ${(y + 0.78 * radial * math.sin(a)).toFixed(1)}`;
  });
  return points.join(" ") + "Z";
}
const hills = [
  { x: 748, y: 339, n: 17 },
  { x: 40, y: 904, n: 12 },
  { x: 41, y: -108, n: 9 },
];
const trail =
  "M52 991 C116 942 233 920 262 846 S336 771 409 740 L499 710 Q523 700 490 681 L435 654 Q420 643 451 633 L570 599 Q610 589 585 568 L548 546 Q531 530 560 515 L676 467 Q713 452 673 431 L641 411 Q632 399 658 390 L747 339";
export default scene({
  name: "summit",
  props: {},
  duration: 108,
  render: () => {
    const time = now();
    return (
      <Stage style={{ background: "#dedfc4" }}>
        <Camera ease="glide">
          <Shot at={0} />
          <Shot at={9} focus="#pass" zoom={1.85} frames={33} />
          <Shot at={43} focus="#summit" zoom={2.72} frames={30} />
          <Shot at={79} zoom={1} frames={28} />
        </Camera>
        <svg viewBox="0 0 1080 1080" style={{ width: 1080, height: 1080 }}>
          {hills.map((hill, j) =>
            Array.from({ length: hill.n }, (_, i) => (
              <path
                d={contour(hill.x, hill.y, 31 + i * 27, j * 0.7)}
                fill="none"
                stroke={i % 4 === 0 ? "#6b876c" : "#a0ac87"}
                strokeWidth={i % 4 === 0 ? 3 : 1.8}
              />
            )),
          )}
          <path
            d="M-34 578 Q101 497 205 545 T400 482 Q449 448 471 395 T576 288 Q602 242 622 178 T757 -28"
            fill="none"
            stroke="#8bb4b0"
            strokeWidth={13}
          />
          <path d={trail} fill="none" stroke="#f3ecd3" strokeWidth={19} strokeJoin="round" />
          <path
            d={trail}
            fill="none"
            stroke="#b24a32"
            strokeWidth={9}
            trim={0.16 + 0.84 * time.progress(0, 69, "glide")}
            strokeCap="round"
            strokeJoin="round"
          />
          <path d="M747 321 L764 350 H730Z" fill="#b24a32" stroke="#f8ecd5" strokeWidth={3} />
        </svg>
        <div id="pass" style={{ position: "absolute", left: 540, top: 541, width: 5, height: 5 }} />
        <div id="summit" style={{ position: "absolute", left: 745, top: 338, width: 5, height: 5 }} />
      </Stage>
    );
  },
});
