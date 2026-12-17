if (mode === "print") {
  bg("#f5eedb");
  stamp("PRINT ROOM", "FOUR PASSES", ink);
  const d = 28 + (158 * (1 + cos(t))) / 2;
  ["#00adc2", "#f51d73", "#ffbe03", ink].forEach((c, i) => {
    center("PRESS", 236 + i * 16, 372, c, {
      x: i === 3 ? 0 : d * cos(t + i * 2.094),
      y: i === 3 ? 0 : d * sin(t + i * 2.094),
      fontWeight: 880,
    });
    disc(110 + 62 * i, 946, 23, c);
  });
  label("C    M    Y    K", 1550, 927, ink);
  [0, 1].forEach((i) => {
    const x = 102 + 1716 * i;
    ring(x, 812, 36, ink);
    box(x - 52, 811, 104, 3, ink);
    box(x - 1, 760, 3, 104, ink);
  });
} else if (mode === "lift") {
  bg("#e75036");
  several(11, (i) => box(i * 196, 0, 2, 1080, "#f78d56"));
  const floor = Math.min(5, Math.floor(phase));
  const y = 950 - f * 4.8;
  box(1267, 0, 501, 1080, "#40192b");
  box(1512, 0, 9, y, snow);
  box(1327, y - 72, 381, 213, "#ffde81", { borderRadius: 32 });
  title(two(floor + 1), 1371, y - 110, 204, ink);
  label("LIFT  /  A", 79, 72, snow);
  title("GOING", 60, 205, 273, snow, { fontWeight: 860 });
  title("UP", 61, 465, 315, snow, { y: -30 * pulse });
  stroke(716, 750, 223, 32, snow, -90);
  stroke(706, 524, 141, 32, snow, 134);
  stroke(706, 524, 141, 32, snow, 46);
  label("FLOOR    " + two(floor + 1) + "   OF   06", 86, 942, snow);
} else if (mode === "weight") {
  bg("#161519");
  stamp("TYPE SPECIMEN", "INTER   /   VARIABLE", snow);
  "Elastic".split("").forEach((s, i) => {
    const a = t * 2 - i * 0.72;
    const x = [80, 405, 557, 854, 1120, 1320, 1460][i]!;
    title(s, x, 208 + 92 * sin(a), 479, i === 2 || i === 5 ? lemon : snow, {
      fontWeight: Math.round(480 + 340 * sin(a)),
      letterSpacing: 0,
    });
  });
  several(81, (i) => {
    const x = 85 + i * 21.8;
    const ht = 35 + 32 * sin(2 * t - i * 0.063);
    box(x, 920 - ht, 5, ht, lemon);
  });
  label("100", 80, 948, snow);
  label("900", 1770, 948, snow);
} else if (mode === "code") {
  bg("#152528");
  label("BOARDING     /     GATE    08", 93, 110, mint);
  title("Departures", 84, 162, 138, snow);
  const word = ["BERLIN", "LISBON", "DENVER"][Math.floor(f / 60)]!;
  several(6, (i) => {
    const n = Math.max(0, 26 - (f % 60) + i * 3);
    const c = n ? String.fromCharCode(65 + ((i * 7 + Math.floor(f / 2)) % 26)) : word[i]!;
    box(90 + 293 * i, 393, 274, 357, "#314142", { borderRadius: 24 });
    box(90 + 293 * i, 403, 274, 163, "#415152", { borderRadius: 18 });
    title(c, 90 + 293 * i, 393, 262, i === 5 ? "#ffcf56" : snow, {
      width: 274,
      textAlign: "center",
      letterSpacing: 0,
      tilt: n ? 45 * cos(f) : 0,
    });
    box(90 + 293 * i, 565, 274, 8, "#112023");
  });
  box(90, 897, 1740, 3, snow);
  box(90, 886, (1740 * (f % 60)) / 60, 23, mint, { borderRadius: 4 });
  label("ON TIME", 90, 947, mint);
} else if (mode === "tape") {
  bg("#291347");
  several(22, (i) =>
    ring(950, 540, 180 + i * 43, "#885ac3", 3, { turn: 43, rotate: t * 36 + i * 4, perspective: 2680 }),
  );
  [1, -1].forEach((dir, k) => {
    const y = 530 + dir * 115,
      x = -950 + dir * 345 * sin(t);
    box(-540, y - 126, 3000, 272, k ? lemon : pink, { rotate: dir * 17 });
    title("MOVE   IN   BOTH   DIRECTIONS   MOVE   IN   BOTH", x, y - 100, 143, ink, {
      rotate: dir * 17,
      letterSpacing: -6,
      width: 3780,
      textAlign: "center",
      y: dir * 0.305 * (x + 930),
    });
  });
  label("CROSSING LINES", 74, 62, snow);
} else {
  bg("#faf4dc");
  "BOING".split("").forEach((s, i) => {
    const k = math.clamp((f - i * 6) / 36, 0, 1);
    const lift = Math.abs(sin(t * 3 - i * 0.8));
    const y = 669 - 1020 * (1 - k) ** 3 - 264 * lift;
    const x = 232 + i * 365;
    disc(x, 811, 131, ink, { tilt: 81, perspective: 3000, opacity: 0.11 + 0.12 * (1 - lift) });
    title(s, x - 175, y - 246, 294, hue[[0, 5, 1, 3, 4][i]!]!, {
      rotate: 9 * sin(t * 2 + i),
      width: 350,
      textAlign: "center",
      fontWeight: 870,
    });
  });
  box(73, 873, 1774, 5, ink);
  label("SOFT LANDING", 75, 931, ink);
  label("01    02    03    04    05", 1425, 931, ink);
}
