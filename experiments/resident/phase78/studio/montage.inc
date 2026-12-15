const windowed = (key: string, x: number, w: number) => {
  if (w < 1) return;
  layers.push(
    <div style={{ position: "absolute", left: x, top: 0, width: w, height: 1080, overflow: "hidden" }}>
      <video src={sources[key]!} style={{ position: "absolute", left: -x, top: 0, width: 1920, height: 1080 }} />
    </div>,
  );
};
if (mode === "split") {
  movie("orbit", 0, 0, 1920, 1080);
  const x = 960 + 590 * sin(t);
  windowed("signal", 0, x);
  box(x - 4, 0, 8, 1080, snow);
  disc(x, 540, 55, snow);
  stroke(x - 33, 540, 23, 6, ink, -42);
  stroke(x - 33, 540, 23, 6, ink, 42);
  stroke(x + 33, 540, 23, 6, ink, 138);
  stroke(x + 33, 540, 23, 6, ink, 222);
} else if (mode === "lens") {
  movie("orbit", 0, 0, 1920, 1080);
  box(0, 0, 1920, 1080, ink, { opacity: 0.26 });
  const x = 960 + 255 * sin(t),
    r = 478 + 42 * cos(t * 2);
  movie("iris", x - r, 540 - r, r * 2, r * 2);
  ring(x, 540, r - 3, mint, 3);
  several(64, (i) => {
    const a = (i * tau) / 64 + t * 0.125;
    stroke(x + (r + 10) * cos(a), 540 + (r + 10) * sin(a), i % 8 ? 9 : 26, 3, mint, (a * 360) / tau);
  });
  label("OPTICS   /   02", 72, 66, snow);
  label("ƒ   2.8", 72, 981, mint);
} else if (mode === "switch") {
  const feeds = ["signal", "orbit", "dial"],
    active = Math.floor(f / 60);
  bg(ink);
  stamp("CONTROL ROOM", "STUDIO   /   03", snow);
  several(3, (i) => {
    const z = (i + active) % 3,
      x = i ? 1320 : 76,
      y = i === 2 ? 608 : 202,
      w = i ? 524 : 1200,
      h = i ? 295 : 675;
    movie(feeds[z]!, x, y, w, h);
    disc(x + 12, y - 39, 10, i ? mint : red);
    label((i ? "CAM " : "LIVE    /    CAM ") + two(z + 1), x + 38, y - 55, snow);
  });
  box(76, 978, 1768, 7, "#464960");
  box(76, 978, 1768 * (((f % 60) + 1) / 60), 7, red);
} else if (mode === "curtain") {
  movie("signal", 0, 0, 1920, 1080);
  const w = 960 * (1 - unit((u - 0.1) / 0.8)),
    edge = w * (0.5 - 0.5 * cos((3.141593 * w) / 960));
  windowed("orbit", 0, edge);
  windowed("orbit", 1920 - edge, edge);
  several(14, (i) => {
    const a = Math.min(edge / 15, 8),
      c = i % 2 ? "#ab2533" : "#ee5644";
    box(edge - (i + 1) * a, 0, a, 1080, c);
    box(1920 - edge + i * a, 0, a, 1080, c);
  });
} else if (mode === "double") {
  movie("orbit", 0, 0, 1920, 1080);
  const strength = 0.48 - 0.37 * cos(t * 2);
  movie("dial", 0, 0, 1920, 1080, { opacity: strength });
  box(0, 0, 736, 925, ink);
  label("MIXER   /   05", 75, 75, lemon);
  title("Double", 70, 282, 132, snow);
  title("exposure", 70, 413, 124, snow);
  box(72, 626, 474, 2, "#595b64");
  title(two(Math.round(strength * 100)) + "%", 70, 659, 108, lemon);
  label("CHANNEL   B", 74, 816, snow);
  box(0, 918, 1920, 162, ink);
  label("A   /   ORBIT", 78, 981, snow);
  label("B   /   DIAL", 1655, 981, snow);
  box(392, 997, 1136, 4, snow);
  disc(392 + 1136 * strength, 999, 21, lemon);
}
