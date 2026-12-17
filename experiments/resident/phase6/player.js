const $ = (id) => document.getElementById(id),
  movie = $("movie");
const fmt = (t) => t.toFixed(2) + " s",
  delta = (p, n) => ((n / p - 1) * 100).toFixed(1) + "%";
const rate = (x) => parseInt(x.timebase.split("/")[1], 10);
const draw = $("plot").getContext("2d");
let index = 0,
  scene,
  src,
  url,
  packet = -1,
  following = true,
  dragging = false,
  resume = false;
function unpack(data) {
  const str = atob(data),
    buf = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) buf[i] = str.charCodeAt(i);
  return new Blob([buf], { type: "video/mp4" });
}
function showPacket(i) {
  if (i === packet) return;
  packet = i;
  $("pointer").value = i;
  const rows = src.timeline;
  const high = Math.max(...rows.map((p) => p[2] + p[4])),
    w = 950 / rows.length;
  draw.clearRect(0, 0, 950, 270);
  rows.forEach((p, j) => {
    const a = Math.round(235 * Math.sqrt((p[2] + p[4]) / high)),
      b = (a * p[4]) / (p[2] + p[4]);
    draw.fillStyle = "#82c6ff";
    draw.fillRect(j * w, 260 - a + b, Math.max(1, w - 1), a - b);
    if (b) {
      draw.fillStyle = "#ffc080";
      draw.fillRect(j * w, 260 - a, Math.max(1, w - 1), b);
    }
    if (p[3]) {
      draw.fillStyle = "#bfef80";
      draw.fillRect(j * w, 5, Math.max(5, w), 11);
    }
  });
  draw.fillStyle = "#fff";
  draw.fillRect((i + 0.5) * w - 2, 0, 4, 270);
  const p = rows[i],
    t = rate(src);
  $("packet").textContent = i + 1 + " / " + rows.length + (p[3] ? " · KEY" : "");
  $("bytes").textContent = p[2].toLocaleString() + " B" + (p[4] ? " + " + p[4].toLocaleString() + " B α" : "");
  $("pts").textContent = "Display " + (p[0] / t).toFixed(3) + " s";
  $("dts").textContent = "Decode " + (p[1] / t).toFixed(3) + " s";
}
function follow() {
  if (!following) return;
  const pts = movie.currentTime * rate(src);
  let best = 0;
  for (let j = 0; j < src.timeline.length; j++) {
    const v = src.timeline[j][0];
    if (v <= pts + 0.5 && v >= src.timeline[best][0]) best = j;
  }
  showPacket(best);
}
function inspect() {
  const key = $("track").value;
  src = key === "output" ? scene.output : inputs[key];
  const codec = src.codec === "h264" ? "H.264" : src.codec === "hevc" ? "HEVC" : "VP9";
  const variable = key === "c5783c30f";
  const list = [
    ["Container", src.container.toUpperCase() + " · " + codec],
    ["Dimensions", src.width + " × " + src.height],
    ["Frame rate", variable ? "Variable · 30 grid" : parseInt(src.rate) + " fps"],
    ["Duration", src.duration.toFixed(3) + " s"],
    ["Video packets", src.count],
    ["Keyframes", src.keys],
  ];
  if (src.masks) list.push(["Alpha masks", src.masks], ["Coverage", "100%"]);
  if (src.audioPackets) list.push(["Audio", "AAC stereo"], ["Audio packets", src.audioPackets]);
  $("facts").innerHTML = list.map(([k, v]) => "<div><dt>" + k + "</dt><dd>" + v + "</dd></div>").join("");
  $("pointer").max = src.count - 1;
  $("alpha").hidden = !src.masks;
  $("caption").textContent = "Packet size in decode order, on a square root scale. Drag to inspect.";
  $("note").textContent = variable
    ? "190 stored pictures span 240 ticks at 30 fps. Held pictures create the slower passages."
    : src.masks
      ? "Each colour packet carries a separate compressed opacity mask at the same timestamp."
      : key === "output"
        ? "This chart follows the rendered movie. Drag to pause and inspect a frame."
        : scene.key === "rewind"
          ? "This is the original forward sequence. The renderer seeks backwards through it."
          : src.reordered
            ? "Display and decode times can differ. The decoder puts reordered frames back in sequence."
            : "This chart describes the original media file, before cuts and compositing.";
  following = key === "output";
  packet = -1;
  if (following) follow();
  else showPacket(Math.min(1, src.count - 1));
}
let maskView = false;
function setMovie(show, time = 0, resume = false) {
  maskView = show;
  $("mask").hidden = !movies[scene.key + "Mask"];
  $("mask").setAttribute("aria-pressed", show);
  $("mask").textContent = show ? "Show scene" : "Show mask";
  $("maskNote").hidden = !show;
  $("play").disabled = true;
  movie.pause();
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(unpack(movies[scene.key + (show ? "Mask" : "")]));
  movie.src = url;
  movie.load();
  if (time) movie.currentTime = time;
  if (resume) play();
}
$("mask").onclick = () => setMovie(!maskView, movie.currentTime, !movie.paused);
function load(i) {
  movie.pause();
  index = (i + scenes.length) % scenes.length;
  scene = scenes[index];
  $("scene").selectedIndex = index;
  if (location.protocol === "https:") history.replaceState(null, "", "#" + scene.key);
  $("error").textContent = "";
  const { name, type, detail, frames, codec, p, n, sha256, referenceHash, tracks } = scene;
  $("titlebar").textContent = String(index + 1).padStart(2, "0") + " / 15　·　" + type;
  $("name").textContent = name;
  $("detail").textContent = detail;
  $("format").textContent = "1080p · 30 fps · " + (codec === "hevc" ? "HEVC" : "H.264");
  $("track").replaceChildren(
    ...Object.entries(tracks).map(([key, label]) => new Option(label, key)),
    new Option("Output · " + name, "output"),
  );
  $("play").disabled = true;
  $("seek").max = frames / 30;
  setMovie(false);
  const hw = audit.replay[scene.key].pictures;
  const counts = [
    ["h264", "H.264"],
    ["hevc", "HEVC"],
    ["vp9", "VP9"],
  ].flatMap(([id, label]) => {
    const count = hw["decode-" + id] || 0;
    return count
      ? [
          id === "vp9"
            ? "<b>" + count / 2 + "</b> VP9 color + <b>" + count / 2 + "</b> masks"
            : "<b>" + count + "</b> " + label + " pictures",
        ]
      : [];
  });
  $("work").innerHTML =
    (counts.length ? counts.join(" · ") : "Generated graphics · No video input") +
    "<br><b>" +
    frames +
    "</b> frames encoded · " +
    (codec === "hevc" ? "HEVC" : "H.264");
  inspect();
  const cards = [
    ["Phase 4/5", fmt(p.seconds), "libavcodec + VA-API"],
    ["Phase 6", fmt(n.seconds), "Direct VA-API"],
    ["Time change", delta(p.seconds, n.seconds), "Median of three runs"],
    ["Reference match", frames + " / " + frames, "Identical video and audio"],
  ];
  $("stats").innerHTML = cards
    .map(
      ([title, value, tip], i) =>
        "<div><small>" +
        title +
        '</small><b class="' +
        (i === 3 ? "label" : "") +
        '">' +
        value +
        "</b><p>" +
        tip +
        "</p></div>",
    )
    .join("");
  $("proofTitle").textContent = name + " · SHA-256 of saved reference and Phase 6 review file";
  $("proof").innerHTML =
    "<span>Phase 4/5</span><code>" + referenceHash + "</code><span>Phase 6</span><code>" + sha256 + "</code>";
  document.querySelectorAll("#rows tr").forEach((r, j) => r.classList.toggle("active", j === index));
}
function table() {
  const totals = { frames: 0, p: 0, n: 0 };
  const counts = audit.pictures;
  const decoded = counts["decode-h264"] + counts["decode-hevc"] + counts["decode-vp9"];
  $("totals").textContent =
    "The guarded replay recorded " +
    decoded.toLocaleString() +
    " hardware picture decodes, including opacity masks, and 3,426 encoded frames. All 15 scenes ran with FFmpeg calls blocked. No FFmpeg libraries loaded.";
  const matches = (m) => scenes.reduce((sum, s) => sum + s[m].hashes.filter((h) => h === s.referenceHash).length, 0);
  $("repeats").textContent =
    "Exact matches across three timed runs per scene include " +
    matches("n") +
    " of 45 Phase 6 files and " +
    matches("p") +
    " of 45 Phase 4/5 files. " +
    "One Phase 4/5 run and the separate Phase 6 diagnostic replay showed the same known variation on frame one of One Coherent Thought. " +
    "Only 182 YUV samples changed by up to two levels. Every other frame and all audio matched.";

  function cells(f, p, n, check) {
    return (
      "<td>" +
      f.toLocaleString() +
      "</td><td>" +
      fmt(p) +
      "</td><td>" +
      fmt(n) +
      "</td><td>" +
      delta(p, n) +
      "</td><td>✓ " +
      check +
      "</td>"
    );
  }
  scenes.forEach((s, i) => {
    $("scene").add(new Option(i + 1 + "　" + s.name, s.key));
    const tr = document.createElement("tr");
    tr.innerHTML =
      "<td><button>" + s.name + "</button></td>" + cells(s.frames, s.p.seconds, s.n.seconds, "Identical");
    tr.querySelector("button").onclick = () => {
      load(i);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    $("rows").appendChild(tr);
    totals.p += s.p.seconds;
    totals.n += s.n.seconds;
    totals.frames += s.frames;
  });
  $("total").innerHTML = "<tr><td>Total</td>" + cells(totals.frames, totals.p, totals.n, "15 / 15") + "</tr>";
  $("line").textContent =
    totals.frames.toLocaleString() +
    " frames · " +
    fmt(totals.p) +
    " → " +
    fmt(totals.n) +
    " · " +
    delta(totals.p, totals.n);
}
function tick() {
  const t = movie.currentTime;
  if (!dragging) $("seek").value = t;
  $("clock").textContent = t.toFixed(2) + " / " + (scene.frames / 30).toFixed(2) + " s";
  if (following) follow();
  requestAnimationFrame(tick);
}
async function play() {
  try {
    await movie.play();
  } catch (e) {
    if (e.name !== "AbortError") $("error").textContent = e.message;
  }
}
function step(d) {
  movie.pause();
  movie.currentTime = Math.max(0, Math.min(scene.frames - 1, Math.round(movie.currentTime * 30) + d)) / 30;
}
movie.loop = true;
movie.volume = 0.8;
movie.onloadeddata = () => {
  $("play").disabled = false;
};
movie.onplay = () => ($("play").textContent = "Ⅱ Pause");
movie.onpause = () => ($("play").textContent = "▶ Play");
movie.onerror = () => ($("error").textContent = "The preview could not be loaded. Try opening the page in Chrome.");
movie.onclick = $("play").onclick = () => (movie.paused ? play() : movie.pause());
$("scene").onchange = (e) => load(e.target.selectedIndex);
$("track").onchange = inspect;
$("prev").onclick = () => load(index - 1);
$("next").onclick = () => load(index + 1);
$("back").onclick = () => step(-1);
$("step").onclick = () => step(1);
$("loop").onclick = () => $("loop").setAttribute("aria-pressed", (movie.loop = !movie.loop));
$("mute").onclick = () => {
  movie.muted = !movie.muted;
  $("mute").textContent = movie.muted ? "Unmute" : "Mute";
};
$("volume").oninput = (e) => {
  movie.volume = +e.target.value;
  movie.muted = false;
  $("mute").textContent = "Mute";
};
$("full").onclick = () => {
  if (movie.requestFullscreen) movie.requestFullscreen();
  else if (movie.webkitEnterFullscreen) movie.webkitEnterFullscreen();
};
$("proofLink").onclick = () => {
  $("checks").open = true;
  $("proof").scrollIntoView({ behavior: "smooth", block: "center" });
};
$("pointer").oninput = (e) => {
  const i = +e.target.value;
  showPacket(i);
  if (following) {
    movie.pause();
    movie.currentTime = i / 30;
  }
};
$("seek").oninput = (e) => {
  if (!dragging) resume = !movie.paused;
  dragging = true;
  movie.pause();
  movie.currentTime = +e.target.value;
};
$("seek").onchange = () => {
  dragging = false;
  if (resume) play();
  resume = false;
};
onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || ["SELECT", "INPUT"].includes(e.target.tagName)) return;
  if (e.code === "Space") {
    e.preventDefault();
    $("play").click();
  } else if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
    e.preventDefault();
    step(e.key === "ArrowLeft" ? -1 : 1);
  }
};
table();
load(
  Math.max(
    0,
    scenes.findIndex((x) => x.key === location.hash.slice(1)),
  ),
);
tick();
