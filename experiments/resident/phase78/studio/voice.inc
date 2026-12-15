const lines: [number, string][] = [
  [0, "were to start"],
  [11, "like recording"],
  [32, "like this"],
  [74, "and then"],
  [100, "if"],
  [134, "you have like"],
  [158, "one"],
  [181, "full"],
  [191, "coherent thought"],
  [222, "and then you stop."],
];
const line = lines.filter((x) => x[0] <= f).length - 1;
const [at, words] = lines[line]!;
const rise = 1 - unit((f - at) / 5),
  r = rise * rise;
if (mode === "air") {
  bg("radial-gradient(circle at 60% 66%, #286565 0%, #0c2729 78%)");
  several(10, (i) => ring(960, 582, 346 + i * 63 + 15 * sin(t), mint, 3, { opacity: 0.6 - i * 0.05 }));
  movie("subject", 0, 0, 1920, 1080);
  disc(101, 99, 16, red, { opacity: 0.55 + 0.45 * pulse });
  label("ON THE RECORD", 139, 83, snow);
  label("TAKE   01", 1642, 83, snow);
  box(415, 827, 1090, 142, lemon, { borderRadius: 71 });
  center(words, 837 + 23 * r, 91, ink, { scale: 1 - 0.15 * r });
  box(415, 1004, 1090 * u, 6, snow);
} else if (mode === "margin") {
  bg("#f5e7cc");
  movie("camera", 902 + 36 * sin(t), 0, 1030, 1080);
  box(85, 79, 49, 49, red);
  label("FIELD NOTES     /     02", 163, 90, ink);
  title("One coherent", 74, 201, 102, ink);
  title("thought.", 74, 317, 102, ink);
  box(80, 521, 735, 3, ink);
  several(3, (i) => {
    const j = line + i - 1;
    if (j >= 0 && j < lines.length)
      title(lines[j]![1], 80, 583 + i * 119 + 25 * r, 75, i === 1 ? red : ink, {
        opacity: i === 1 ? 1 : 0.27,
        fontWeight: i === 1 ? 760 : 440,
      });
  });
  label("TRANSCRIPT", 82, 971, ink);
  label(two(line + 1) + " / 10", 635, 971, ink);
} else if (mode === "echo") {
  bg("#272481");
  several(5, (i) => {
    const x = (i % 2 ? 1 : -1) * 180 * sin(t + i * 0.43);
    center(
      ["RECORDING", "THOUGHT", "COHERENT", "RECORDING", "THOUGHT"][i]!,
      i * 223 - 67,
      236,
      i % 2 ? pink : "#6d62ef",
      { x, rotate: -5 },
    );
  });
  movie("subject", 0, 0, 1920, 1080);
  center(words, 802 + r * 32, 125, snow, { textShadow: "0 8px 23px rgba(0,0,0,.7)" });
} else if (mode === "desk") {
  bg("#161c26");
  label("EDIT  /  A", 90, 73, mint);
  label("00:00:" + two(Math.floor(phase)) + ":" + two(f % 30), 1490, 72, snow);
  movie("camera", 65, 148, 1146, 645, { borderRadius: 22 });
  title("Selects", 1275, 164, 88, snow);
  several(5, (i) => {
    const j = math.clamp(line - 2, 0, 5) + i;
    box(1275, 302 + 90 * i, 567, 76, j === line ? mint : "#2a3340", { borderRadius: 11 });
    title(lines[j]![1], 1302, 313 + 90 * i, 41, j === line ? ink : snow);
  });
  several(148, (i) => {
    const a = 9 + 88 * Math.abs(sin(i * 0.27) * cos(i * 1.05));
    box(75 + i * 12, 931 - a, 7, 2 * a, i < 148 * u ? mint : "#4d5c72");
  });
  box(75 + u * 1770, 838, 5, 193, red);
} else if (mode === "halo") {
  bg("linear-gradient(160deg, #fddf9d 0%, #ef6c40 63%, #813757 100%)");
  disc(960, 755 - 310 * u, 471, "#ffe598");
  several(15, (i) => box(0, 420 + i * 47, 1920, 2 + i, "#b73b55", { opacity: 0.44 }));
  center("AFTER HOURS", 52, 119, "#84392d", { letterSpacing: 13 });
  movie("subject", 0, 0, 1920, 1080);
  center(words, 859, 100, "#ffffcf", { rotate: -3 + 3 * cos(t), textShadow: "0 6px 14px rgba(0,0,0,.63)" });
} else {
  bg("#051327");
  movie("camera", 0, -54, 1920, 1080);
  box(77, 64, 162, 66, red);
  label("LIVE", 118, 81, snow, { opacity: 0.8 + pulse * 0.2 });
  const dx = 420 * (1 - unit(f / 10)) ** 3;
  box(69 - dx, 772, 454, 83, blue);
  label("NIGHT EDITION", 123 - dx, 798, snow);
  box(69 - dx, 855, 1782, 146, snow);
  box(69 - dx, 855, 25, 146, red);
  title(words, 128 - dx, 866 + 20 * r, 90, ink);
  title("01", 1666 - dx, 865, 92, blue);
  box(69, 1002, 1782 * u, 10, blue);
}
