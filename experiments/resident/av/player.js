const $ = (id) => document.getElementById(id),
  v = document.querySelector("video"),
  ctx = new AudioContext({ sampleRate: 48000 });
const out = ctx.createGain(),
  g = [ctx.createGain(), ctx.createGain()];
out.gain.value = 0.8;
out.connect(ctx.destination);
g.forEach((x) => x.connect(out));
const order = examples.map((x) => x.key);
let idx = 0,
  side = 0,
  playing = false,
  start = 0,
  pos = 0,
  dur = 0,
  tracks = [],
  src = [],
  loop = true,
  url,
  token = 0;
function raw(s) {
  const b = atob(s),
    u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
function pcm(s) {
  const p = new Int16Array(raw(audioFiles[s]).buffer),
    b = ctx.createBuffer(2, p.length / 2, 48000);
  for (let ch = 0; ch < 2; ch++) {
    const a = b.getChannelData(ch);
    for (let i = 0; i < a.length; i++) a[i] = p[2 * i + ch] / 32768;
  }
  return b;
}
function select(n) {
  side = n;
  g.forEach((x, i) => {
    const param = x.gain;
    param.cancelScheduledValues(ctx.currentTime);
    param.setValueAtTime(param.value, ctx.currentTime);
    param.linearRampToValueAtTime(+(n === i), ctx.currentTime + 0.006);
    $(i ? "b" : "a").setAttribute("aria-pressed", n === i);
  });
}
function waves() {
  const c = $("waves").getContext("2d");
  c.clearRect(0, 0, 2000, 120);
  const peaks = tracks.map((b) => {
    const a = b.getChannelData(0),
      r = b.getChannelData(1),
      p = Array(1000).fill(0);
    for (let i = 0; i < a.length; i++) {
      const j = Math.floor((i * 1000) / a.length);
      p[j] = Math.max(p[j], Math.abs(a[i]), Math.abs(r[i]));
    }
    return p;
  });
  const peak = Math.max(...peaks.flat(), 0.01);
  peaks.forEach((p, i) => {
    c.fillStyle = i ? "#cefa80" : "#85d6ff";
    p.forEach((x, j) => {
      const h = 1 + Math.sqrt(x / peak) * 26;
      c.fillRect(j * 2, 30 + 60 * i - h, 2, h * 2);
    });
  });
}
function now() {
  return playing ? Math.min(dur, Math.max(0, ctx.currentTime - start)) : pos;
}
function stop() {
  pos = now();
  playing = false;
  token++;
  v.pause();
  src.forEach((x) => x.stop());
  src = [];
  $("play").textContent = "▶　Play";
}
async function play() {
  if (playing) return;
  if (pos >= dur - 0.005) pos = 0;
  const id = ++token;
  try {
    const resume = ctx.resume();
    v.currentTime = pos;
    await Promise.all([resume, v.play()]);
    if (id !== token) return;
    const when = ctx.currentTime + 0.008;
    start = when - pos;
    playing = true;
    src = tracks.map((b, i) => {
      const x = ctx.createBufferSource();
      x.buffer = b;
      x.connect(g[i]);
      x.start(when, pos);
      return x;
    });
    $("play").textContent = "Ⅱ　Pause";
  } catch (e) {
    if (id === token) $("status").textContent = e.message;
  }
}
function seek(p) {
  const run = playing;
  stop();
  pos = Math.min(Math.max(p, 0), dur);
  v.currentTime = pos;
  if (run) play();
}
function phone() {
  if (innerWidth <= 760 && v.readyState >= 2) {
    const c = $("mobile").getContext("2d");
    for (let i = 0; i < 2; i++) c.drawImage(v, i * 832, 0, 832, 468, 0, i * 468, 832, 468);
  }
}
function tick() {
  const t = now();
  if (playing && t >= dur) {
    stop();
    if (loop) play();
  } else if (playing && !v.seeking && Math.abs(v.currentTime - t) > 0.075) v.currentTime = t;
  $("cursor").style.left = (100 * t) / dur + "%";
  $("scrub").value = t;
  $("clock").textContent = t.toFixed(2) + " / " + dur.toFixed(2) + " s";
  if (playing) phone();
  requestAnimationFrame(tick);
}
function load(n) {
  stop();
  idx = (n + examples.length) % examples.length;
  const e = examples[idx],
    { a, b, key } = e;
  $("choose").selectedIndex = idx;
  pos = 0;
  dur = e.frames / 30;
  $("scrub").max = dur;
  $("status").textContent = "";
  $("title").textContent = e.name + "  /  " + e.type;
  $("note").textContent = e.detail;
  $("atime").textContent = a.seconds.toFixed(2) + " s";
  $("btime").textContent = b.seconds.toFixed(2) + " s";
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(new Blob([raw(e.movie)], { type: "video/mp4" }));
  v.src = url;
  v.load();
  tracks = [pcm(a.pcm), pcm(b.pcm)];
  waves();
  const stats = [
    ["Render speed", (a.seconds / b.seconds).toFixed(2) + "×"],
    ["Video", e.frames + " frames"],
    ["Mean SSIM", e.ssim.toFixed(4)],
    ["Audio", "48 kHz · Stereo"],
    ["Level A / B", a.rms.toFixed(2) + " / " + b.rms.toFixed(2) + " dB RMS"],
    ["Max offset", key === "orbit" ? "Noise floor" : Math.max(...e.lag.map(Math.abs)) + " samples"],
  ];
  $("metrics").innerHTML = stats.map(([k, v]) => "<div><small>" + k + "</small><b>" + v + "</b></div>").join("");
  $("links").innerHTML = fullFiles
    ? ["a", "b"]
        .map((m) => '<a href="' + key + "-" + m + '.mp4" target=_blank>1080p ' + m.toUpperCase() + " ↗</a>")
        .join("")
    : "";
}
examples.forEach((e, i) => $("choose").add(new Option(i + 1 + "　" + e.name + " · " + e.type, e.key)));
$("choose").onchange = (e) => load(e.target.selectedIndex);
$("prev").onclick = () => load(idx - 1);
$("next").onclick = () => load(idx + 1);
$("play").onclick = () => (playing ? stop() : play());
$("loop").onclick = () => {
  $("loop").setAttribute("aria-pressed", (loop = !loop));
};
$("a").onclick = () => select(0);
$("b").onclick = () => select(1);
$("volume").oninput = (e) => out.gain.setTargetAtTime(+e.target.value, ctx.currentTime, 0.01);
let restart = false;
$("scrub").oninput = (e) => {
  restart = restart || playing;
  stop();
  seek(+e.target.value);
};
$("scrub").onchange = () => {
  if (restart) play();
  restart = false;
};
onkeydown = (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "a" || k === "b") select(+(k === "b"));
  else if (k === " ") {
    e.preventDefault();
    $("play").click();
  } else if (k === "arrowleft" || k === "arrowright") {
    e.preventDefault();
    stop();
    seek(pos + (k === "arrowleft" ? -1 : 1) / 30);
  }
};
v.onloadeddata = v.onseeked = onresize = phone;
v.onerror = () => ($("status").textContent = "Video playback failed");
g[1].gain.value = 0;
select(0);
load(Math.max(0, order.indexOf(location.hash.slice(1))));
tick();
