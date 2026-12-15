if (mode === "record") {
  bg("#ff744d");
  several(14, (i) => box(78, 70 + i * 72, 572, 3, "#3b1721"));
  box(64, 213, 612, 450, "#ff744d");
  title("Side", 51, 154, 239, ink);
  title("A", 64, 368, 245, ink);
  const x = 1243,
    y = 542;
  disc(x + 14, y + 18, 496, "#aa3e30");
  disc(x, y, 496, "#1b1621");
  several(35, (i) => ring(x, y, 171 + i * 9, "#605268", 2, { opacity: 0.6 + 0.25 * sin(i * 0.41 + t * 3) }));
  disc(x, y, 167, "#ffd967");
  disc(x, y, 28, "#181626");
  disc(x + 109 * cos(t * 3), y + 109 * sin(t * 3), 28, red);
  const a = 129 + 4 * sin(t);
  stroke(1782, 133, 582, 25, "#f3ebdb", a, { borderRadius: 11 });
  disc(1782, 133, 72, ink);
  disc(1782, 133, 53, "#a8acba");
  const end = (a * tau) / 360;
  box(1782 + 582 * cos(end) - 47, 133 + 582 * sin(end) - 21, 105, 57, "#f4d884", { rotate: a, borderRadius: 9 });
  label("33    /    STEREO", 76, 960, ink);
} else if (mode === "rack") {
  bg("#e9dfc8");
  stamp("PATCH BAY", "MIX    /    08", ink);
  box(72, 185, 1776, 826, "#26242a", { borderRadius: 27 });
  several(8, (i) => {
    const x = 202 + i * 217,
      v = unit(0.49 + 0.25 * sin(t * 2 + i * 4) + pulse * 0.23);
    title(two(i + 1), x - 34, 237, 45, snow);
    box(x - 7, 356, 14, 430, "#111015", { borderRadius: 10 });
    several(15, (j) => box(x - 59, 368 + j * 29, j % 2 ? 12 : 24, 3, "#bdaea2"));
    several(15, (j) =>
      box(x + 44, 772 - j * 29, 33, 20, j < 15 * v ? (j < 10 ? mint : j < 13 ? lemon : red) : "#4d4952", {
        borderRadius: 4,
      }),
    );
    box(x - 39, 764 - 410 * v, 78, 51, snow, { borderRadius: 8 });
    box(x - 39, 788 - 410 * v, 78, 5, red);
    disc(x, 898, 41, hue[i % 7]!);
    stroke(x, 898, 32, 6, ink, v * 270 + 120);
  });
} else if (mode === "bass") {
  bg("#231927");
  label("BASS    /    REFLEX", 83, 65, pink);
  label("L      +      R", 1643, 65, snow);
  [497, 1423].forEach((x, i) => {
    const impact = b % 2 === 0 ? pulse : 0.15 * pulse;
    box(x - 434, 159, 868, 853, "#423847", { borderRadius: 72 });
    disc(x, 580, 396, ink);
    ring(x, 580, 373, "#98859e", 5);
    disc(x, 580, 340, "radial-gradient(circle at 50% 50%, #110f15 0%, #292333 69%, #7c6a83 86%, #1c1722 100%)");
    ring(x, 580, 240 + impact * 64, i ? pink : mint, 15);
    disc(x, 580, 178 + impact * 44, "radial-gradient(circle at 42% 30%, #7b647e 0%, #352939 56%, #100e17 93%)");
    disc(x + 352, 249, 19, b % 2 && pulse > 0.12 ? lemon : "#211925");
    title(i ? "R" : "L", x - 34, 526, 83, snow);
  });
} else if (mode === "notes") {
  bg("#181432");
  stamp("KEYS", "120 BPM", pink);
  const melody = [0, 2, 4, 1, 5, 3, 2, 6, 4, 2, 7, 0, 5, 4, 1, 3],
    note = (k: number) => melody[(k + 84) % 16]!;
  const n = f / 7.5;
  several(8, (i) => {
    const x = 119 + i * 212,
      hit = note(Math.floor(n)) === i && !(Math.floor(n) % 2 && (Math.floor(n) + 28) % 3 === 0);
    box(x, 155, 2, 827, "#443e64");
    box(x, 748, 201, 246, hit ? hue[i % 7]! : snow, { borderRadius: 16 });
    title(String(i + 1), x + 76, 901, 48, ink);
  });
  [1, 2, 4, 5, 6].forEach((i) => box(61 + i * 212, 743, 103, 143, "#29213b", { borderRadius: 12 }));
  several(24, (k) => {
    if (k % 2 && (k + 28) % 3 === 0) return;
    const i = note(k),
      y = 663 - 101 * (k - n);
    if (y > 124 && y < 740) box(133 + i * 212, y, 172, 78, hue[i % 7]!, { borderRadius: 21 });
  });
  box(105, 740, 1700, 7, pink);
} else if (mode === "wave") {
  bg("#08271f");
  grid("#6cffb2", 60, 0.17);
  label("OSCILLOSCOPE", 73, 66, mint);
  label("STEREO", 1650, 66, mint);
  for (const k of [1, 0]) {
    const wave = (i: number) =>
      546 +
      (k ? 94 : 0) +
      (237 + 41 * pulse) * sin(i * 0.078 - 3 * t - k * 0.69) * cos(i * 0.0305 + t) +
      57 * cos(i * 0.245 - t * 4);
    several(184, (i) => {
      const y = wave(i),
        dy = wave(i + 1) - y;
      stroke(
        43 + 10 * i,
        y,
        Math.sqrt(100 + dy * dy) + 2,
        k ? 4 : 7,
        k ? "#2b987e" : mint,
        (Math.atan2(dy, 10) * 360) / tau,
      );
    });
  }
  box(70 + 1780 * ((phase * 0.5) % 1), 130, 3, 807, snow, { opacity: 0.6 });
  label("CH   01   /   02", 75, 956, snow);
} else {
  bg("radial-gradient(circle at 52% 25%, #1c5079 0%, #11213e 73%)");
  box(120, 115, 1680, 13, "#a98049");
  several(10, (i) => {
    const x = 176 + i * 171,
      len = 375 + 36 * i,
      a = 0.19 * sin(t * (2 + (i % 3)) + i * 0.4);
    const dx = sin(a),
      dy = cos(a);
    stroke(x, 126, len, 3, "#eac78f", 90 - (a * 360) / tau);
    stroke(
      x + dx * (len - 262),
      126 + dy * (len - 262),
      290,
      77,
      "linear-gradient(180deg, #986332 0%, #ffeb93 35%, #ffc45f 60%, #855125 100%)",
      90 - (a * 360) / tau,
      { borderRadius: 31 },
    );
    disc(x + dx * (len + 93), 126 + dy * (len + 93), 28, lemon);
  });
  label("WIND CHIMES", 77, 955, snow);
}
