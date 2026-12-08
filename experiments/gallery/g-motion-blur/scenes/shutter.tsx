import { math, MotionBlur, now, scene, Stage } from "@tongue-core/film";

function rim(radius: number) {
  return `M540 ${540 - radius} a${radius} ${radius} 0 1 0 .01 0Z`;
}
function rotor() {
  const f = now().frame;
  // Integrate a smooth rise and fall in angular velocity; the rotor makes eight turns.
  const p = f / 108;
  const angle = 8 * (360 * p - (180 / math.PI) * math.sin(2 * math.PI * p));
  return (
    <div style={{ position: "absolute", inset: 0, rotate: angle }}>
      <svg viewBox="0 0 1080 1080" style={{ width: 1080, height: 1080 }}>
        <path d={rim(370)} fill="#e7b43b" stroke="#302d28" strokeWidth={22} />
        <path d={rim(332)} fill="#202f38" />
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i * math.PI) / 4;
          const point = (r: number, b: number) => `${540 + r * math.cos(a + b)} ${540 + r * math.sin(a + b)}`;
          return (
            <path
              d={`M${point(64, 0)} Q${point(206, 0.35)} ${point(321, 0.12)} L${point(321, 0.35)} Q${point(197, 0.64)} ${point(64, 0.58)}Z`}
              fill={i === 0 ? "#ff704d" : "#eee1be"}
            />
          );
        })}
        <path d={rim(57)} fill="#e8b03e" stroke="#182e38" strokeWidth={10} />
      </svg>
    </div>
  );
}
export default scene({
  name: "shutter",
  props: {},
  duration: 108,
  render: () => (
    <Stage style={{ background: "#edddba" }}>
      <MotionBlur samples={12} shutter={340} render={rotor} />
      <svg viewBox="0 0 1080 1080" style={{ position: "absolute", width: 1080, height: 1080 }}>
        <path d={rim(24)} fill="#2e342f" />
        <path d="M525 541H555" stroke="#b7ab8b" strokeWidth={5} />
      </svg>
    </Stage>
  ),
});
