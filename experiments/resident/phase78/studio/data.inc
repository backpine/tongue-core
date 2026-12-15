if (mode === "bars") {
  bg("#efece3");
  stamp("TRANSIT    /    DEMO", "24 HOURS", ink);
  title("Passenger flow", 74, 156, 114, ink);
  const sel = Math.min(23, Math.floor(24 * u));
  const val = (i: number) =>
    Math.round(62 + 385 / (1 + (i - 8) ** 2 * 0.47) + 404 / (1 + (i - 17) ** 2 * 0.38) + 49 * sin((i + 2) * 1.18));
  title(two(sel) + ":00", 1436, 154, 111, blue);
  several(5, (i) => box(84, 402 + i * 123, 1741, 2, "#c9c9bf"));
  several(24, (i) => {
    const h = val(i) * unit(0.13 + (f - i) / 12),
      x = 86 + i * 73;
    box(x, 894 - h, 56, h, i === sel ? red : i < sel ? blue : "#b8bedd", { borderRadius: 7 });
    if (i === sel) title(String(val(i)), x - 2, 833 - h, 39, red);
    if (!(i % 3)) label(two(i), x + 4, 930, ink);
  });
} else if (mode === "race") {
  bg("#132023");
  stamp("TRACK    /    SIMULATION", "100 M", snow);
  title("Photo finish", 72, 153, 117, snow);
  const x = 254,
    finish = 1620;
  several(11, (i) => box(x + (finish * i) / 10, 396, 2, 540, snow, { opacity: 0.17 }));
  several(4, (i) => {
    const p = unit(u * 1.075 + 0.063 * sin(t + i * 1.4) * sin(t * 0.5) - i * 0.009);
    const y = 447 + i * 135;
    label("0" + (i + 1), 80, y - 17, hue[i + 1]!);
    box(x, y - 9, finish, 18, "#3c494b", { borderRadius: 11 });
    box(x, y - 9, finish * p + 1, 18, hue[i + 1]!, { borderRadius: 11 });
    disc(x + finish * p, y, 35, hue[i + 1]!);
    disc(x + finish * p, y, 13, ink);
  });
  several(22, (i) => box(x + finish - 14, 383 + i * 25, 26, 25, i % 2 ? snow : ink));
  title(phase.toFixed(2) + " s", 1504, 212, 54, mint);
} else if (mode === "timer") {
  bg("#142441");
  grid("#7297ba", 90, 0.14);
  several(60, (i) => {
    const a = (i * tau) / 60 - tau / 4;
    stroke(
      960 + 363 * cos(a),
      540 + 363 * sin(a),
      i % 5 ? 52 : 91,
      i % 5 ? 9 : 16,
      i < 60 * (1 - u) ? mint : "#405373",
      i * 6 - 90,
    );
  });
  center(String(Math.ceil(6 - phase)), 269, 409, snow, { scale: 1 + pulse * 0.06 });
  center("SECONDS", 729, 32, mint, { letterSpacing: 9 });
  label("INTERVAL", 62, 84, snow);
  label("00:" + two(Math.floor(phase)), 1632, 928, snow);
} else if (mode === "weather") {
  bg("linear-gradient(180deg, #88cadd 0%, #dbf1dc 67%, #fee3ac 100%)");
  const blueInk = "#103551";
  title("Wednesday", 82, 85, 114, blueInk);
  label("SAMPLE FORECAST   /   06", 88, 253, blueInk);
  const temp = 16 + Math.round(9 * sin((u * tau) / 2));
  title(String(temp) + "°", 43, 314, 445, blueInk, { letterSpacing: -36 });
  box(95, 901, 633, 32, "#fdf9db", { borderRadius: 25 });
  box(95, 901, 100 + (500 * (temp - 16)) / 9, 32, red, { borderRadius: 25 });
  const x = 1370,
    y = 547 - 157 * sin((u * tau) / 2);
  several(16, (i) => stroke(x, y, 340, 18, "#fff8b2", i * 22.5 + 15 * phase, { borderRadius: 9 }));
  disc(x, y, 264, "#ffb942");
  disc(x - 22, y - 29, 229, "#ffdd6c");
  [1, -1].forEach((sign, k) => {
    const left = 827 + 286 * k + sign * 121 * sin(t * 0.62),
      top = 678 + 139 * k,
      c = k ? "#fffdeb" : "#eafafa";
    box(left, top, 690, 146, c, { borderRadius: 79 });
    disc(left + 195, top, 129, c);
    disc(left + 398, top - 38, 180, c);
  });
} else if (mode === "route") {
  bg("#f4e5bb");
  grid("#c4ae80", 70, 0.35);
  title("Local service", 74, 56, 124, ink);
  const points = [
    [131, 795],
    [475, 795],
    [749, 521],
    [1064, 521],
    [1314, 271],
    [1751, 271],
  ];
  const stops = ["PARK", "MARKET", "CANAL", "CENTRAL", "HILL", "NORTH"];
  const z = unit(u * 1.12) * 5;
  several(5, (i) => {
    const [x, y] = points[i]!,
      [xx, yy] = points[i + 1]!;
    const len = Math.sqrt((xx! - x!) ** 2 + (yy! - y!) ** 2),
      angle = yy === y ? 0 : -45;
    stroke(x!, y!, len, 38, "#bcac88", angle);
    stroke(x!, y!, len * unit(z - i) + 0.01, 38, "#097565", angle);
  });
  points.forEach(([x, y], i) => {
    disc(x!, y!, 38, ink);
    disc(x!, y!, 24, i <= z ? mint : snow);
    label(stops[i]!, x! - 48, y! + 63, ink, { fontSize: 23 });
  });
  const k = Math.min(4, Math.floor(z)),
    a = points[k]!,
    d = points[k + 1]!,
    x = a[0]! + (d[0]! - a[0]!) * (z - k),
    y = a[1]! + (d[1]! - a[1]!) * (z - k);
  ring(x, y, 56 + 18 * pulse, red, 6);
  disc(x, y, 31, red);
  box(1247, 817, 599, 173, ink, { borderRadius: 18 });
  label(z === 5 ? "ARRIVED" : "NEXT STOP", 1290, 844, mint);
  title(stops[k + 1]!, 1283, 885, 63, snow);
} else {
  bg("#162519");
  stamp("TRAIL PROFILE", "SIMULATED", snow);
  title("Elevation", 74, 172, 126, snow);
  const y = (j: number) => 862 - j * 5.23 - 47 * sin(0.195 * j) - 28 * sin(0.43 * j + 1);
  several(101, (i) => {
    const h = 952 - y(i);
    box(76 + i * 17.43, 952 - h, 15, h, i <= u * 100 ? lemon : "#476044", { borderRadius: 7 });
  });
  const i = 100 * u,
    x = 76 + i * 17.43;
  disc(x, y(i), 31, snow);
  ring(x, y(i), 46 + pulse * 14, snow, 4);
  title(Math.round(1100 + 0.85 * (862 - y(i))) + " m", 1374, 189, 83, lemon);
  label("BASE CAMP", 78, 978, snow);
  label("SUMMIT", 1654, 978, snow);
}
