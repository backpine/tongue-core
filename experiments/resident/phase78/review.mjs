// Validate each full resolution file, generate a native playback copy and
// preserve every compressed AAC packet including the priming edit.
import { execFileSync } from "node:child_process";
import { readFileSync as read, writeFileSync as write, existsSync as exists, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { writeMp4 } from "../sdk/src/render/mp4.ts";
import catalog from "./catalog.mjs";
import base from "../phase6/cases.mjs";
process.chdir(import.meta.dir + "/..");
const [batch, ...keys] = process.argv.slice(2);
const root = "out/p78/" + batch + "/";
const sha = (x) => createHash("sha256").update(x).digest("hex");
function word(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function inspect(path, n, width, height, codec) {
  const bytes = read(path);
  const info = JSON.parse(execFileSync(".deps/inspect", [path, "--packets"], { maxBuffer: 4 * 1024 * 1024 }));
  const [v, a] = info.streams;
  assert.equal(info.streams.length, 2);
  assert.equal(v.codec_name, codec);
  assert.equal(v.width, width);
  assert.equal(v.height, height);
  assert.equal(v.packets.length, n);
  assert.equal(v.duration_ts, n * 1600);
  assert.equal(v.time_base, "1/48000");
  assert(v.packets[0].key);
  for (const [i, p] of v.packets.entries())
    assert(p.pts === i * 1600 && p.dts === p.pts && p.duration === 1600 && p.size > 0);
  assert(a.codec_name === "aac" && a.channels === 2 && a.duration_ts === v.duration_ts && a.sample_rate === "48000");
  const delay = -a.packets[0].dts;
  const data = [
    word(delay),
    word(a.duration_ts),
    word(a.config_length),
    bytes.subarray(a.config_offset, a.config_offset + a.config_length),
  ];
  for (const [i, p] of a.packets.entries()) {
    assert(p.pts === 1024 * i - delay && p.size > 0);
    data.push(word(p.size), bytes.subarray(p.offset, p.offset + p.size));
  }
  const audio = Buffer.concat(data);
  return {
    audio,
    sha256: sha(bytes),
    size: bytes.length,
    packets: a.packets.length,
    keys: v.packets.filter((x) => x.key).length,
  };
}
for (const s of [...catalog, ...base]) {
  if (keys.length && !keys.includes(s.key)) continue;
  const name = root + s.key,
    src = name + ".mp4",
    preview = name + "-web.mp4",
    spool = name + ".spool",
    cover = name + ".webp";
  if (!exists(name + ".json")) continue;
  const rec = JSON.parse(read(name + ".json"));
  if (exists(name + ".verified") && JSON.parse(read(name + ".verified")).original === rec.sha256) continue;
  const orig = inspect(src, s.frames, 1920, 1080, s.codec);
  assert.equal(orig.sha256, rec.sha256);
  const width = 960,
    height = 540;
  const frame =
    {
      flight: 45,
      echo: 51,
      halo: 165,
      desk: 144,
      news: 111,
      margin: 56,
      air: 52,
      loop: 47,
      hevc: 66,
      camera: 52,
      iris: 82,
      ladder: 60,
      code: 130,
      print: 109,
      spring: 100,
      steps: 136,
      route: 125,
      race: 140,
      timer: 71,
      switch: 105,
      cuts: 93,
    }[s.key] ?? Math.floor(0.41 * s.frames);
  const qp = +(process.env.QP || 26);
  const output = execFileSync(
    ".deps/prepare",
    ["review", src, "" + width, "" + height, "0", spool, cover, "" + frame, "" + qp],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  assert.equal(Number(output), s.frames);
  writeMp4([spool], orig.audio, preview, width, height, 30, s.frames, false);
  rmSync(spool);
  const proxy = inspect(preview, s.frames, width, height, "h264");
  assert(proxy.audio.equals(orig.audio));
  assert(read(cover).length > 500);
  const result = {
    original: orig.sha256,
    bytes: orig.size,
    frames: s.frames,
    keyframes: orig.keys,
    aacPackets: orig.packets,
    audioHash: sha(orig.audio),
    preview: proxy.sha256,
    previewBytes: proxy.size,
    frame,
    qp,
  };
  write(name + ".verified", JSON.stringify(result, null, 2) + "\n");
  console.log(s.key, orig.size, proxy.size, result.audioHash.slice(0, 10));
}
