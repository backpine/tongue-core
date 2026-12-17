const $ = (id) => document.getElementById(id);
const video = $("movie"),
  statusBox = $("status");
const set = (id, text) => ($(id).textContent = text);
const categories = ["All", ...new Set(films.map((s) => s.type))];
const pad = (n) => String(n).padStart(2, "0");
let selected,
  collection = "All",
  visible = films,
  sequence = false,
  currentUrl,
  ticket = 0,
  controller;
$("info").onclick = () => $("checks").showModal();
$("close").onclick = () => $("checks").close();
$("checks").onclick = (e) => {
  if (e.target === $("checks") && e.clientX < $("checks").getBoundingClientRect().left) $("checks").close();
};
set(
  "proof",
  totals.frames.toLocaleString("en-US") +
    " frames checked · " +
    totals.audioPackets.toLocaleString("en-US") +
    " AAC packets decoded",
);
set(
  "compare",
  totals.exact === 15
    ? "All 15 masters match their Phase 6 files byte for byte."
    : "14 masters match the Phase 6 files byte for byte. One Coherent Thought matches the previously recorded alternate. Only its first frame differs from the reference, by at most two levels across 182 color samples. All 15 audio tracks match.",
);
function toggleSequence(on) {
  sequence = on;
  $("playAll").setAttribute("aria-pressed", String(on));
  $("playAll").querySelector("span").textContent = on
    ? "Stop playlist"
    : visible.length === films.length
      ? "Play all 51"
      : visible.length === 1
        ? "Play film"
        : "Play all " + visible.length;
}
function filter() {
  const term = $("search").value.trim().toLowerCase();
  visible = films.filter(
    (s) =>
      (collection === "All" || s.type === collection) &&
      [s.key, s.type, s.name, s.detail, s.codec].join(" ").toLowerCase().includes(term),
  );
  set("total", visible.length);
  for (const s of films) $(s.key + "-card").hidden = !visible.includes(s);
  for (const button of $("filters").children)
    button.setAttribute("aria-pressed", String(button.textContent === collection));
  $("empty").hidden = !!visible.length;
  $("playAll").disabled = $("back").disabled = $("next").disabled = !visible.length;
  toggleSequence(false);
}
for (const group of categories) {
  const button = document.createElement("button");
  button.textContent = group;
  button.onclick = () => {
    collection = group;
    filter();
  };
  $("filters").append(button);
}
for (const s of films) {
  const card = document.createElement("button");
  card.className = "card";
  card.id = s.key + "-card";
  card.setAttribute("aria-label", "Play " + s.name);
  card.innerHTML =
    '<span class="thumb"><img alt=""><span class="badge"></span></span><span class="caption"></span>';
  card.querySelector("img").src = s.poster;
  card.querySelector(".badge").textContent = "0:" + pad(Math.round(s.frames / 30));
  card.querySelector(".caption").textContent = s.name;
  const g = document.createElement("span");
  g.className = "genre";
  g.textContent = s.type;
  card.querySelector(".caption").append(g);
  card.onclick = () => {
    toggleSequence(false);
    select(s, true);
    window.scrollTo(0, 0);
  };
  $("grid").append(card);
}
$("search").oninput = filter;
function step(n) {
  if (!visible.length) return;
  const i = visible.indexOf(selected);
  select(visible[i === -1 ? (n < 0 ? visible.length - 1 : 0) : (i + n + visible.length) % visible.length], true);
}
$("back").onclick = () => step(-1);
$("next").onclick = () => step(1);
$("playAll").onclick = () => {
  if (sequence) {
    toggleSequence(false);
    video.pause();
    return;
  }
  toggleSequence(visible.length > 1);
  select(visible[0], true);
};
video.onended = () => {
  if (sequence && visible.at(-1) !== selected) step(1);
  else toggleSequence(false);
};
video.onerror = () => {
  if (video.getAttribute("src")) fail();
};
function fail() {
  statusBox.hidden = false;
  set("status", "Playback failed. Select the film again to retry.");
  toggleSequence(false);
}
function pickHash() {
  return films.find((s) => s.key === location.hash.slice(1));
}
window.addEventListener("hashchange", () => {
  const s = pickHash();
  if (s && s !== selected) {
    toggleSequence(false);
    select(s, false);
  }
});
async function select(s, play) {
  const id = ++ticket;
  if (selected) $(selected.key + "-card").removeAttribute("aria-current");
  selected = s;
  $(s.key + "-card").setAttribute("aria-current", "true");
  if (location.hash !== "#" + s.key) history.replaceState(null, "", "#" + s.key);
  set("name", s.name);
  set("group", s.type);
  set("num", pad(films.indexOf(s) + 1) + " of " + films.length);
  set("detail", s.detail);
  set("length", (s.frames / 30).toFixed(1) + " s");
  $("render").innerHTML = "<strong>" + s.codec + " · 1080p</strong> in " + s.render.toFixed(2) + " s";
  set(
    "timing",
    s.name +
      " took " +
      s.render.toFixed(2) +
      " s in the renderer and " +
      s.wall.toFixed(2) +
      " s for the full export command, including startup and any media preparation. This is a single run on a shared cache that started empty.",
  );
  $("save").hidden = true;
  video.setAttribute("aria-label", s.name);
  video.pause();
  video.poster = s.poster;
  video.removeAttribute("src");
  video.load();
  delete video.dataset.key;
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  controller?.abort();
  controller = new AbortController();
  const timeout = setTimeout(() => {
    if (id === ticket) {
      statusBox.hidden = false;
      set("status", "Loading…");
    }
  }, 400);
  statusBox.hidden = true;
  try {
    let blob;
    if (s.file) {
      const bytes = Uint8Array.from(atob(s.file), (c) => c.charCodeAt(0));
      blob = new Blob([bytes], { type: "video/mp4" });
    } else {
      const reply = await fetch(s.url, { signal: controller.signal });
      if (!reply.ok) throw Error("Movie HTTP " + reply.status);
      blob = await reply.blob();
    }
    if (id !== ticket) return;
    if (blob.size !== s.bytes) throw Error("Incomplete movie");
    currentUrl = URL.createObjectURL(blob);
    $("save").href = currentUrl;
    $("save").download = s.key + ".mp4";
    $("save").hidden = false;
    video.src = currentUrl;
    video.dataset.key = s.key;
    statusBox.hidden = true;
    if (play)
      video.play().catch((e) => {
        if (id === ticket && e.name !== "NotAllowedError" && e.name !== "AbortError") fail();
      });
  } catch (e) {
    if (id === ticket) {
      console.error(e);
      fail();
    }
  } finally {
    clearTimeout(timeout);
  }
}
document.addEventListener("keydown", (e) => {
  if ($("checks").open || e.target.closest("input,video") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    video.pause();
    video.currentTime = Math.max(
      0,
      Math.min(
        (selected.frames - 1) / 30,
        (Math.floor(video.currentTime * 30 + 0.0001) + (e.key === "ArrowRight" ? 1 : -1) + 0.01) / 30,
      ),
    );
  } else if (e.key === " " && !e.target.closest("button,a")) {
    e.preventDefault();
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }
});
filter();
select(pickHash() || films[0], false);
