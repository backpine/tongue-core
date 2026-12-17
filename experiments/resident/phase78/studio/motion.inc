if (mode === "dawn") {
  bg("linear-gradient(180deg, #582778 0%, #ff845e 47%, #ffc278 60%, #8d386b 100%)");
  const sunX = 1120 + 320 * u,
    sunY = 660 - u * 438;
  disc(sunX, sunY, 210, "#ffda83", { opacity: 0.22 });
  disc(sunX, sunY, 181, "#ffe58e");
  several(3, (k) =>
    several(9, (i) => {
      const x = i * 367 - 180 - 40 * k * u,
        y = 568 + 120 * sin(i * 1.75 + k * 3.12) + k * 56;
      box(x - 201, y - 162, 434, 434, ["#b74863", "#742e59", "#402345"][k]!, { rotate: 45, borderRadius: 68 });
    }),
  );
  box(0, 646, 1920, 434, "linear-gradient(180deg, #c25668 0%, #542f62 100%)");
  several(30, (i) => {
    const s = 190 + 80 * sin(t * 4 + i * 8) + 95 * cos(i * 17);
    box(sunX - s / 2 + 56 * sin(i * 1.4 + t * 3), 648 + i * 14, s, 6, "#ffd39d", { opacity: 1 - i / 32 });
  });
  several(19, (i) =>
    box(i * 130 - 156 + 122 * u, 708 + 322 * Math.abs(cos(i * 34)), 62 + 78 * Math.abs(sin(i * 9)), 3, "#ffc8a8", {
      opacity: 0.51,
    }),
  );
  title("Daybreak", 71, 63, 116, snow);
  label("06  /  12     AM", 83, 227, snow);
} else if (mode === "glass") {
  bg("#e1dfc8");
  several(65, (i) => box(i * 32 - 64 + 64 * u, 0, 11, 1080, "#212629"));
  several(9, (i) => {
    const y = 534 + 204 * sin(t + i * 0.63);
    const x = 133 + i * 205;
    disc(
      x,
      y,
      161,
      "radial-gradient(circle at 32% 26%, #ffffff 0%, #92ebfb 27%, #137ca9 65%, #21224e 81%, #78ffff 100%)",
      { opacity: 0.86 },
    );
    ring(x, y, 162, "#081c35", 6);
    disc(x - 51, y - 69, 21, snow, { opacity: 0.92 });
  });
  box(48, 55, 513, 92, ink);
  label("OPTICAL BENCH    /    09", 84, 86, snow);
} else if (mode === "coil") {
  bg("radial-gradient(circle at 50% 50%, #1b4359 0%, #091628 77%)");
  several(42, (i) => {
    const a = i * 0.247 + t * 2,
      x = 77 + i * 43,
      dy = 279 * sin(a);
    box(x - 2, 540 - Math.abs(dy), 4, 2 * Math.abs(dy) + 1, "#73bbce", { opacity: 0.5 });
    disc(x, 540 + dy, 18 + 9 * cos(a), mint, { opacity: 0.78 + 0.22 * cos(a) });
    disc(x, 540 - dy, 18 - 9 * cos(a), pink, { opacity: 0.78 - 0.22 * cos(a) });
  });
  label("PHASE  +", 85, 76, mint);
  label("PHASE  −", 1642, 76, pink);
  title("Double helix", 74, 890, 86, snow);
  label("02    /    42", 1645, 941, snow);
} else if (mode === "fold") {
  bg("#f3ddbf");
  const open = 28 + 126 * (0.5 - 0.5 * cos(t));
  several(23, (i) => {
    const x = 960,
      y = 900;
    const a = -90 - open / 2 + (open * i) / 22;
    const c = ["#8e273d", "#f24c38", "#f68b32", "#ecbc53", "#f6d890"][i % 5]!;
    stroke(x, y, 758, 112, c, a, { borderRadius: 56 });
    stroke(x, y, 718, 4, "#641842", a, { opacity: 0.36 });
    disc(x + 665 * cos((a * tau) / 360), y + 665 * sin((a * tau) / 360), 16, snow);
  });
  disc(960, 900, 69, "#552431");
  disc(960, 900, 30, "#dfaf63");
  label("FOLDS", 68, 67, "#692635");
  title("23", 1650, 851, 121, "#692635");
} else if (mode === "tide") {
  bg("#161740");
  several(11, (j) =>
    several(20, (i) => {
      const p = i * 0.37 + j * 0.56 - t * 2,
        r = 24 + 17 * cos(p);
      const x = 92 + i * 91,
        y = 86 + j * 91;
      disc(x, y, r, cos(p) > 0 ? "#ff9064" : "#9378fb");
      disc(x + r * 0.43 * cos(p), y + r * 0.43 * sin(p), r * 0.47, cos(p) > 0 ? pink : mint);
    }),
  );
} else {
  bg("radial-gradient(circle at 66% 42%, #402967 0%, #151830 58%, #090f20 100%)");
  several(80, (i) =>
    disc((79 + i * 617 + 90 * u) % 1920, (43 + 997 * i) % 1080, 1 + (i % 4), snow, {
      opacity: 0.56 + 0.35 * sin(i + t),
    }),
  );
  const x = 1218,
    y = 528,
    r = 363;
  ring(x, y, 484, "#ebba8c", 3, { tilt: 64, rotate: -23, perspective: 3000 });
  disc(x, y, r, "radial-gradient(circle at 32% 24%, #ffda95 0%, #e57e53 36%, #9d365f 68%, #311844 90%)");
  several(17, (i) => {
    const angle = ((i + 1) * tau) / 36;
    const w = 2 * r * sin(angle);
    box(x - w / 2, y - r * cos(angle), w, 6 + 7 * sin(angle), i % 3 ? "#ffb56b" : "#391849", { opacity: 0.38 });
  });
  ring(x, y, 543, "#98a8fa", 3, { tilt: 64, rotate: -23, perspective: 3000 });
  disc(
    x + 560 * cos(t),
    y - 182 * cos(t) + 120 * sin(t),
    63,
    "radial-gradient(circle at 32% 28%, #fbfafa 0%, #b9cae3 35%, #535281 72%, #242442 100%)",
  );
  title("Close", 85, 361, 137, snow);
  title("approach", 85, 501, 137, snow);
  label("MOON    /    01", 94, 735, pink);
}
