const $ = (id) => document.getElementById(id),
  video = document.querySelector("video"),
  canvas = $("screen"),
  paint = canvas.getContext("2d");
const roles = { a: "Current", b: "Phase 2", c: "Direct VAAPI" },
  colors = { a: "#87ccff", b: "#c8a7ff", c: "#c2f778" };
const modes = Object.keys(roles),
  ctx = new AudioContext({ sampleRate: 48000 }),
  volume = ctx.createGain();
volume.gain.value = 0.8;
volume.connect(ctx.destination);
const gains = modes.map((k, i) => {
  const g = ctx.createGain();
  g.gain.value = i === 2 ? 1 : 0;
  g.connect(volume);
  return g;
});
let state = 0,
  side = 2,
  scene,
  index,
  playing = false,
  token = 0,
  position = 0,
  epoch = 0,
  lengthSec = 0,
  sources = [],
  tracks = [],
  objectUrl,
  loop = true;
function raw(s) {
  const bin = atob(s),
    bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function audio(hash) {
  const pcm = new Int16Array(raw(sounds[hash]).buffer),
    b = ctx.createBuffer(2, pcm.length / 2, 48000);
  for (let ch = 0; ch < 2; ch++) {
    const samples = b.getChannelData(ch);
    for (let i = 0; i < samples.length; i++) samples[i] = pcm[2 * i + ch] / 32768;
  }
  return b;
}
function wave() {
  const w = $("wave").getContext("2d");
  w.clearRect(0, 0, 2400, 108);
  const track = tracks[side],
    l = track.getChannelData(0),
    r = track.getChannelData(1);
  const peaks = new Float32Array(1200);
  for (let i = 0; i < l.length; i++) {
    const j = Math.floor((i * 1200) / l.length);
    peaks[j] = Math.max(peaks[j], Math.abs(l[i]), Math.abs(r[i]));
  }
  const max = Math.max(0.01, ...peaks);
  w.fillStyle = colors[modes[side]];
  peaks.forEach((v, i) => {
    const h = Math.sqrt(v / max) * 49 + 1;
    w.fillRect(i * 2, 54 - h, 2, h * 2);
  });
}
function listen(i) {
  side = i;
  const now = ctx.currentTime;
  gains.forEach((g, j) => {
    g.gain.cancelScheduledValues(now);
    g.gain.setValueAtTime(g.gain.value, now);
    g.gain.linearRampToValueAtTime(+(i === j), now + 0.006);
    $(modes[j]).setAttribute("aria-pressed", i === j);
  });
  wave();
}
const seconds = (x) => x.toFixed(2) + " s",
  percent = (b, c) => ((c / b - 1) * 100).toFixed(1) + "%";
function columns() {
  const layout = $("view").value,
    parts = [...layout.replace("w", "")],
    wipe = layout.endsWith("w"),
    stacked = !wipe && innerWidth < 820;
  $("wipe").hidden = $("wipeHint").hidden = !wipe;
  $("labels").innerHTML = parts
    .map(
      (k) =>
        '<div class="' +
        k +
        '">' +
        k.toUpperCase() +
        " · " +
        roles[k] +
        "<i>" +
        seconds(scene[k].seconds) +
        "</i></div>",
    )
    .join("");
  const w = 768,
    h = 432;
  canvas.width = w * (wipe || stacked ? 1 : parts.length);
  canvas.height = h * (stacked ? parts.length : 1);
  $("stage").style.maxWidth = wipe || parts.length === 1 ? "min(100%,103.11vh)" : "";
  $("stage").style.marginInline = "auto";
  state = { parts, wipe, stacked, w, h };
  draw();
}
function draw() {
  if (!state || video.readyState < 2) return;
  const { parts, wipe, stacked, w, h } = state;
  const x = Math.round((w * +$("wipe").value) / 100);
  parts.forEach((k, i) => {
    const pos = modes.indexOf(k) * w;
    if (wipe) {
      const dx = i ? x : 0,
        cw = i ? w - x : x;
      if (cw) paint.drawImage(video, pos + dx, 0, cw, h, dx, 0, cw, h);
    } else {
      paint.drawImage(video, pos, 0, w, h, stacked ? 0 : w * i, stacked ? h * i : 0, w, h);
      if (stacked && parts.length > 1) {
        paint.fillStyle = "#0e1015dd";
        paint.fillRect(12, h * i + 12, 36, 36);
        paint.fillStyle = colors[k];
        paint.font = "bold 24px system-ui";
        paint.fillText(k.toUpperCase(), 21, h * i + 39);
      }
    }
  });
  if (wipe) {
    paint.fillStyle = "#fff";
    paint.fillRect(x - 1, 0, 2, h);
    paint.fillRect(x - 4, h / 2 - 18, 8, 36);
  }
}
const time = () => (playing ? Math.min(lengthSec, Math.max(0, ctx.currentTime - epoch)) : position);
function pause() {
  position = time();
  playing = false;
  token++;
  video.pause();
  sources.forEach((s) => s.stop());
  sources = [];
  $("play").textContent = "▶ Play";
}
async function play() {
  if (playing) return;
  if (position >= lengthSec - 0.003) position = 0;
  const current = ++token;
  try {
    video.currentTime = position;
    await Promise.all([ctx.resume(), video.play()]);
    if (current !== token) return;
    const start = ctx.currentTime + 0.008;
    epoch = start - position;
    playing = true;
    sources = tracks.map((b, i) => {
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(gains[i]);
      s.start(start, position);
      return s;
    });
    $("play").textContent = "Ⅱ Pause";
  } catch (e) {
    if (current === token) {
      pause();
      $("status").textContent = e.message;
    }
  }
}
function seek(t) {
  position = Math.max(0, Math.min(t, lengthSec));
  video.currentTime = position;
}
function tick() {
  const t = time();
  if (playing && t >= lengthSec) {
    pause();
    if (loop) play();
  } else if (playing) {
    if (!video.seeking && Math.abs(video.currentTime - t) > 0.065) video.currentTime = t;
    draw();
  }
  if (!scrubbing) $("seek").value = t;
  $("marker").style.left = (100 * t) / lengthSec + "%";
  $("clock").textContent = t.toFixed(2) + " / " + lengthSec.toFixed(2) + " s";
  requestAnimationFrame(tick);
}
function load(i) {
  pause();
  $("status").textContent = "";
  $("play").disabled = true;
  index = (i + scenes.length) % scenes.length;
  scene = scenes[index];
  position = 0;
  const { a, b, c, frames, key, codec, type, name, detail, workers, mean, identical } = scene;
  $("scene").selectedIndex = index;
  $("name").textContent = name + " · " + type;
  $("meta").textContent =
    "1080p   /   30 fps   /   " + (codec === "hevc" ? "HEVC Main" : "H.264 High") + "   /   " + frames + " frames";
  $("subtitle").textContent = detail;
  lengthSec = frames / 30;
  $("seek").max = lengthSec;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = URL.createObjectURL(new Blob([raw(scene.movie)], { type: "video/mp4" }));
  video.src = objectUrl;
  video.load();
  columns();
  const buffers = new Map();
  tracks = modes.map((m) => {
    const hash = scene[m].pcm;
    if (!buffers.has(hash)) buffers.set(hash, audio(hash));
    return buffers.get(hash);
  });
  listen(side);
  const metrics = [
    ["C · Direct time", seconds(c.seconds), workers + " GPU worker" + (workers > 1 ? "s" : "") + " · QP " + scene.qp],
    ["C vs B · Time", percent(b.seconds, c.seconds), "Phase 2 took " + seconds(b.seconds)],
    ["Matched frames", identical + " / " + frames, "B vs C · full-resolution pixels"],
    [
      "Audio B / C",
      c.aac === b.aac ? "Identical AAC" : "Changed AAC",
      key === "orbit"
        ? "Near-silent control"
        : "A vs C · " + Math.max(...scene.offsets.map(Math.abs)) + " samples offset",
    ],
  ];
  $("metrics").innerHTML = metrics
    .map(([k, v, n]) => "<div><small>" + k + "</small><strong>" + v + "</strong><span>" + n + "</span></div>")
    .join("");
  $("originals").innerHTML =
    (full
      ? '<a style="color:var(--c)" href="' + key + '-c.mp4" target="_blank">Open the 1080p direct render ↗</a> · '
      : "") +
    "A vs C · " +
    mean.toFixed(5) +
    " mean SSIM";
  document.querySelectorAll("#rows tr").forEach((el, j) => el.classList.toggle("current", j === index));
}
function summary() {
  const sums = { a: 0, b: 0, c: 0, frames: 0, identical: 0 };
  const row = (e) =>
    modes.map((k) => "<td>" + seconds(e[k].seconds) + "</td>").join("") +
    "<td>" +
    percent(e.b.seconds, e.c.seconds) +
    "</td><td>" +
    e.identical +
    " / " +
    e.frames +
    "</td>";
  scenes.forEach((s, i) => {
    const title = s.name + " · " + s.type;
    $("scene").add(new Option(i + 1 + "　" + title, s.key));
    const tr = document.createElement("tr");
    tr.innerHTML = "<td><button>" + title + "</button></td>" + row(s) + "<td>" + s.mean.toFixed(5) + "</td>";
    tr.querySelector("button").onclick = () => {
      load(i);
      scrollTo({ top: 0, behavior: "smooth" });
    };
    $("rows").appendChild(tr);
    for (const k of modes) sums[k] += s[k].seconds;
    sums.identical += s.identical;
    sums.frames += s.frames;
  });
  $("headline").textContent =
    sums.identical.toLocaleString() +
    " of " +
    sums.frames.toLocaleString() +
    " frames match · C took " +
    seconds(sums.c) +
    " in total";
  $("totals").innerHTML =
    "<tr><td>Total</td>" +
    row({ ...sums, a: { seconds: sums.a }, b: { seconds: sums.b }, c: { seconds: sums.c } }) +
    "<td>—</td></tr>";
}
$("scene").onchange = (e) => load(e.target.selectedIndex);
$("next").onclick = () => load(index + 1);
$("prev").onclick = () => load(index - 1);
$("play").onclick = () => (playing ? pause() : play());
$("view").onchange = columns;
$("wipe").oninput = draw;
$("loop").onclick = () => {
  $("loop").setAttribute("aria-pressed", (loop = !loop));
};
$("volume").oninput = (e) => volume.gain.setTargetAtTime(+e.target.value, ctx.currentTime, 0.01);
modes.forEach((k, i) => ($(k).onclick = () => listen(i)));
let scrubbing = false,
  restart = false;
$("seek").oninput = (e) => {
  scrubbing = true;
  restart = restart || playing;
  pause();
  seek(+e.target.value);
};
$("seek").onchange = () => {
  scrubbing = false;
  if (restart) play();
  restart = false;
};
onkeydown = (e) => {
  if (e.altKey || e.metaKey || e.ctrlKey) return;
  const k = e.key.toLowerCase();
  if (modes.includes(k)) listen(modes.indexOf(k));
  else if (k === " ") {
    e.preventDefault();
    $("play").click();
  } else if (k === "arrowleft" || k === "arrowright") {
    e.preventDefault();
    pause();
    seek(Math.min(lengthSec - 1 / 30, (Math.round(position * 30) + (k === "arrowleft" ? -1 : 1)) / 30));
  }
};
onresize = columns;
video.onloadeddata = () => {
  draw();
  $("play").disabled = false;
};
video.onseeked = draw;
video.onerror = () => {
  $("status").textContent = "This browser could not play the preview. Open the HTML in Chrome.";
};
if (innerWidth < 820) $("view").value = "ac";
summary();
load(
  Math.max(
    0,
    scenes.findIndex((s) => s.key === location.hash.slice(1)),
  ),
);
tick();
