const $ = (id) => document.getElementById(id);
const videos = [$("left"), $("right")];
const [left, right] = videos;
const { studios, hardware, quality, urls, posters, thumbs } = data;
let selected = 0,
  frame = 0,
  playing = false,
  source = 0,
  muted = false,
  epoch = 0,
  ticker;
const icon = (path) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + path + "</svg>";
const text = (id, value) => ($(id).textContent = value);
const fmt = (n) => n.toFixed(2);
const time = (n) => fmt(n) + " s";
const stamp = (m) => time(m.seconds) + " · " + m.fps.toFixed(1) + " fps";
const current = () => studios[selected];
function mark(id, yes) {
  $(id).setAttribute("aria-pressed", String(yes));
}
function clock(i) {
  frame = Math.max(0, Math.min(current().frames - 1, i));
  $("seek").value = frame;
  $("seek").style.setProperty("--percent", (100 * frame) / (current().frames - 1) + "%");
  text("time", fmt(frame / 30) + " / " + fmt(current().frames / 30));
  text("frame", "F " + String(frame + 1).padStart(3, "0") + " / " + current().frames);
}
function setFrame(i) {
  clock(i);
  const t = (frame + 0.25) / 30;
  for (const video of videos) video.currentTime = t;
}
function reflect() {
  $("play").innerHTML = icon(
    playing ? '<path d="M8 5V19M16 5V19" stroke-width="4"/>' : '<path d="M6 4L20 12L6 20Z" fill="currentColor"/>',
  );
  $("play").setAttribute("aria-label", playing ? "Pause" : "Play");
}
function pause(align = true) {
  epoch++;
  playing = false;
  cancelAnimationFrame(ticker);
  for (const video of videos) video.pause();
  right.playbackRate = left.playbackRate = 1;
  if (align) setFrame(frame);
  reflect();
}
function tick() {
  if (!playing) return;
  const master = videos[source],
    other = videos[1 - source];
  clock(Math.floor(master.currentTime * 30));
  const diff = master.currentTime - other.currentTime;
  // Keep the audible track at 1x. Correct small drifts on the muted side.
  if (!other.seeking && Math.abs(diff) > 0.065) other.currentTime = master.currentTime;
  other.playbackRate = Math.abs(diff) < 0.012 ? 1 : diff > 0 ? 1.035 : 0.965;
  ticker = requestAnimationFrame(tick);
}
async function toggle() {
  if (playing) {
    pause();
    return;
  }
  if (frame === current().frames - 1) setFrame(0);
  const ticket = ++epoch;
  playing = true;
  reflect();
  text("message", "");
  try {
    await Promise.all(videos.map((v) => v.play()));
    if (ticket === epoch) tick();
  } catch (e) {
    if (ticket !== epoch) return;
    pause(false);
    text("message", "Couldn’t start both streams. Retry or use the two original MP4 links.");
  }
}
function step(delta) {
  pause(false);
  setFrame(frame + delta);
}
function listen(i) {
  source = i;
  left.playbackRate = right.playbackRate = 1;
  videos.forEach((v, id) => (v.muted = true));
  videos[source].muted = muted;
  mark("audioA", !source);
  mark("audioB", !!source);
  $("sound").innerHTML = icon(
    '<path d="M3 9H7L12 5V19L7 15H3Z"/>' +
      (muted ? '<path d="M16 9L22 15M22 9L16 15"/>' : '<path d="M16 8Q20 12 16 16M19 5Q26 12 19 19"/>'),
  );
  $("sound").setAttribute("aria-label", muted ? "Unmute" : "Mute");
}
function mode(wipe) {
  $("stage").classList.toggle("wipe", wipe);
  mark("wipe", wipe);
  mark("pair", !wipe);
}
let avc = false;
function streams(preview) {
  const s = current();
  avc = preview;
  const notice = $("playbackInfo");
  notice.replaceChildren();
  for (const cue of s.cues ?? []) {
    const jump = document.createElement("button");
    const stamp = document.createElement("span");
    stamp.textContent = fmt(cue.frame / 30) + " s";
    jump.append(stamp, cue.name);
    jump.title = "Pause both videos at frame " + (cue.frame + 1);
    jump.addEventListener("click", () => {
      pause(false);
      setFrame(cue.frame);
    });
    notice.append(jump);
  }
  if (s.codec === "hevc") {
    notice.textContent = avc
      ? "Playing high-quality H.264 copies. The metrics and original links use HEVC."
      : "Playing the original HEVC files.";
    const change = document.createElement("button");
    change.textContent = avc ? "Try HEVC originals" : "Use H.264 copies";
    change.onclick = () => {
      pause(false);
      clock(0);
      text("message", "");
      streams(!avc);
    };
    notice.append(change);
  }
  videos.forEach((v, index) => {
    const id = s.key + (index ? "-resident" : "-native") + (avc ? "-avc" : "");
    v.poster = posters[s.key][index];
    v.src = urls[id];
    v.load();
  });
}
function pick(i) {
  pause(false);
  selected = i;
  const s = current(),
    q = quality[s.key];
  const a = urls[s.key + "-native"],
    b = urls[s.key + "-resident"];
  text("message", "");
  streams(s.codec === "hevc" && !left.canPlayType('video/mp4; codecs="hvc1.1.6.L120.B0"'));
  text("codec", (s.codec === "hevc" ? "HEVC" : "H.264") + " · QP " + (s.qp ?? 8));
  if (data.scaling || data.transparency) {
    $("tab" + i).scrollIntoView({ block: "nearest", inline: "nearest" });
    const ext = s.codec === "hevc" ? "HEVC" : "MP4";
    text("fileA", "A · Original " + ext + " ↗");
    text("fileB", "B · Original " + ext + " ↗");
  }
  $("seek").max = s.frames - 1;
  clock(0);
  text("hint", s.detail);
  text("lowest", "Lowest SSIM · frame " + (q.lowSSIM.frame + 1));
  text("leftStats", stamp(s.native));
  text("rightStats", stamp(s.resident));
  $("studio").href = "https://tongue.dev/accounts/52bg3j69fq7y/studios/" + s.studio;
  if (data.transparency) $("webm").href = s.source;
  $("fileA").href = a;
  $("fileB").href = b;
  text(
    "sync",
    s.key === "orbit" ? "Silent study · Space to play · ← → to step" : "Space to play · ← → to step · A or B for audio",
  );
  const stats = [
    ["Render speedup", fmt(s.speedup) + "×", time(s.native.seconds - s.resident.seconds) + " saved per render"],
    ["Frame similarity", q.ssim.toFixed(5), "Mean SSIM · " + s.frames + " frames"],
    ["Signal to noise", q.psnr.toFixed(2) + " dB", "PSNR across all frames"],
    ["Stereo audio", "Identical", s.key === "orbit" ? "Silent track · 48 kHz" : "Decoded PCM · 48 kHz"],
  ];
  $("metrics").innerHTML = stats
    .map(
      ([label, value, detail]) =>
        '<div class="stat"><div>' + label + "</div><strong>" + value + "</strong><small>" + detail + "</small></div>",
    )
    .join("");
  studios.forEach((_, idx) => {
    mark("tab" + idx, idx === i);
    $("row" + idx).classList.toggle("selected", idx === i);
  });
}
function addRow(id, html) {
  const row = document.createElement("tr");
  row.innerHTML = html;
  $(id).append(row);
  return row;
}
studios.forEach((s, i) => {
  const b = document.createElement("button");
  b.id = "tab" + i;
  b.innerHTML =
    '<img alt="" src="' +
    thumbs[s.key] +
    '"><span><strong>' +
    s.name +
    "</strong><small>" +
    s.type +
    '</small></span><span class="num">0' +
    (i + 1) +
    "</span>";
  b.onclick = () => pick(i);
  $("films").append(b);
  const q = quality[s.key];
  const stat = (x) => "<td>" + time(x.seconds) + "<small>" + x.fps.toFixed(1) + " fps</small></td>";
  const row = addRow(
    "times",
    "<td><button>" +
      s.name +
      "</button></td>" +
      stat(s.native) +
      stat(s.resident) +
      "<td><b>" +
      fmt(s.speedup) +
      "×</b></td><td>" +
      q.ssim.toFixed(5) +
      "</td><td>" +
      fmt(q.psnr) +
      " dB</td><td>Match</td>",
  );
  row.id = "row" + i;
  row.querySelector("button").onclick = () => {
    pick(i);
    $("films").scrollIntoView({ block: "start" });
  };
  if (data.scaling || data.transparency) {
    addRow(
      "raw",
      "<td>" +
        s.name +
        "</td>" +
        [s.native, s.resident].map((m) => "<td>" + m.times.map(fmt).join(" · ") + "</td>").join("") +
        "<td>" +
        s.native.workers +
        " / " +
        s.resident.workers +
        "</td><td>" +
        q.lowSSIM.min.toFixed(6) +
        "</td>",
    );
  } else
    addRow(
      "raw",
      "<td>" +
        s.name +
        "</td>" +
        [s.native, s.staged, s.resident].map((m) => "<td>" + m.times.map(fmt).join(" · ") + "</td>").join("") +
        "<td>" +
        fmt(s.staged.seconds / s.resident.seconds) +
        "×</td>",
    );
});
if (data.scaling) {
  const ordered = [...data.scaling].sort((a, b) => a.seconds - b.seconds);
  const best = ordered[0],
    max = ordered.at(-1).seconds;
  const count = (n) => n + " worker" + (n === 1 ? "" : "s");
  text(
    "scalingNote",
    "The fastest median was " +
      time(best.seconds) +
      " with " +
      count(best.workers) +
      ". Shorter bars mean faster renders.",
  );
  for (const s of data.scaling) {
    const row = document.createElement("div");
    row.innerHTML =
      "<span>" +
      count(s.workers) +
      "</span><div class='bar " +
      (s === best ? "fast" : "") +
      "'><span style='width:" +
      (100 * s.seconds) / max +
      "%'></span></div><b>" +
      time(s.seconds) +
      "</b>";
    $("scalingRows").append(row);
  }
  text(
    "exports",
    Object.values(data.audit)
      .reduce((sum, item) => sum + item.exports, 0)
      .toLocaleString("en-US"),
  );
  text(
    "checks",
    "Independent clock tests verified " +
      data.markers.reduce((sum, item) => sum + item.count, 0) +
      " frame IDs and timestamps across " +
      data.markers.length +
      " cases, including an uneven partial render with reverse playback, resizing, variable timing, three workers and HEVC together.",
  );
}
if (data.transparency) {
  const patches = data.markers.reduce((n, x) => n + x.samples, 0);
  const worst = Math.max(...data.markers.map((x) => x.maxError));
  text(
    "checks",
    "Across " +
      patches.toLocaleString("en-US") +
      " patch checks on black and white backgrounds, the largest mean brightness error was " +
      worst.toFixed(2) +
      " on a 0–255 scale.",
  );
  text(
    "exports",
    Object.values(data.audit)
      .reduce((n, x) => n + x.exports, 0)
      .toLocaleString("en-US"),
  );
}
text("machine", [hardware.cpu, hardware.gpu, hardware.ffmpeg].join(" · "));
$("download").onclick = () => {
  const { posters, thumbs, ...metrics } = data;
  const link = document.createElement("a");
  link.download = "tongue-measurements.json";
  link.href = URL.createObjectURL(new Blob([JSON.stringify(metrics, null, 2)], { type: "application/json" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};
$("lowest").onclick = () => {
  pause(false);
  mode(true);
  setFrame(quality[current().key].lowSSIM.frame);
  $("stage").scrollIntoView({ block: "center" });
};
$("pair").onclick = () => mode(false);
$("wipe").onclick = () => mode(true);
$("slider").oninput = () => $("stage").style.setProperty("--cut", $("slider").value + "%");
$("seek").oninput = () => {
  pause(false);
  setFrame($("seek").valueAsNumber);
};
$("back").onclick = () => step(-1);
$("next").onclick = () => step(1);
$("audioA").onclick = () => {
  muted = false;
  listen(0);
};
$("audioB").onclick = () => {
  muted = false;
  listen(1);
};
$("sound").onclick = () => {
  muted = !muted;
  listen(source);
};
$("play").onclick = toggle;
$("full").onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if ($("stage").requestFullscreen) await $("stage").requestFullscreen();
  else videos[source].webkitEnterFullscreen?.();
};
videos.forEach((v) => {
  v.onclick = toggle;
  v.onended = () => {
    if (playing) {
      pause(false);
      setFrame(current().frames - 1);
    }
  };
  v.onerror = () => {
    pause(false);
    if (current().codec === "hevc" && !avc) {
      clock(0);
      streams(true);
      return;
    }
    text("message", "Video could not load. Use the original MP4 links to open the files directly.");
  };
});
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.target instanceof HTMLInputElement) return;
  if (e.code === "Space") {
    e.preventDefault();
    toggle();
  }
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    step(e.key === "ArrowLeft" ? -1 : 1);
  }
  if (e.code === "KeyA" || e.code === "KeyB") {
    muted = false;
    listen(e.code === "KeyB" ? 1 : 0);
  }
});
listen(0);
pick(0);
