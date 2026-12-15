// Run with Bun on Linux. No dependencies beyond ffmpeg and ffprobe.
import { readFileSync as read, writeFileSync as write, mkdirSync, realpathSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { release, arch, cpus } from "node:os";
import { W, H, frames, fps, clicks, picture } from "./pattern.mjs";
const [route, output, device] = process.argv.slice(2);
if (
  !["cpu", "vaapi", "cuda", "qsv", "verify"].includes(route) ||
  !output ||
  (route !== "cpu" && !device) ||
  (route === "cpu" && device)
) {
  console.error("bun check.mjs cpu|vaapi|cuda|qsv|verify NEW_OUTPUT_DIR [DRM_NODE|CUDA_INDEX|MP4]");
  process.exit(2);
}
const dir = resolve(output),
  base = import.meta.dir;
mkdirSync(dir); // never overwrite an earlier run
const result = join(dir, "report.json"),
  hash = (d) => createHash("sha256").update(d).digest("hex");
const report = {
  schema: 1,
  suite: "clock-v1",
  scope: "ffmpeg-component",
  route,
  device,
  started: new Date().toISOString(),
  status: "fail",
  proofOfTongueIntegration: false,
  deviceResidencyVerified: false,
  environment: { bun: Bun.version, kernel: release(), arch: arch(), cpu: cpus()[0]?.model },
  harness: hash(read(import.meta.path)),
  checks: [],
};
function assert(ok, msg) {
  if (!ok) throw Error(msg);
}
function command(cmd, args, log = null, required = true) {
  const r = spawnSync(cmd, args, { timeout: 45000, maxBuffer: 32 * 1024 * 1024 });
  if (log) write(join(dir, log), String(r.stderr ?? ""));
  if (r.status !== 0) {
    if (!required) return null;
    throw Error(
      [cmd, r.status, r.signal, r.error?.message, String(r.stderr ?? "").slice(-1200)].filter((x) => x != null).join(" "),
    );
  }
  return r.stdout;
}
const ff = process.env.TONGUE_FFMPEG || "ffmpeg",
  fp = process.env.TONGUE_FFPROBE || "ffprobe";
function inspect(file, args) {
  return JSON.parse(command(fp, ["-v", "error", ...args, "-of", "json", file]).toString());
}
function readOptional(p) {
  try {
    return read(p, "utf8").trim();
  } catch {
    return null;
  }
}
function profile() {
  if (route === "cpu")
    return {
      pre: [],
      scale: "scale=320:192:flags=bilinear",
      codec: "libx264",
      opts: ["-preset", "veryfast", "-crf", "14", "-threads", "2", "-pix_fmt", "yuv420p"],
    };
  let init,
    scale,
    codec,
    opts,
    extra = [];
  if (route === "cuda") {
    assert(/^\d+$/.test(device), "expected CUDA ordinal");
    init = "cuda=hw:" + device;
    scale = "scale_cuda=w=320:h=192:format=nv12";
    codec = "h264_nvenc";
    opts = ["-preset", "p6", "-rc", "vbr", "-cq", "16", "-b:v", "0"];
    report.environment.nvidia = command(
      "nvidia-smi",
      ["--query-gpu=index,pci.bus_id,name,driver_version", "--format=csv,noheader"],
      null,
      false,
    )?.toString();
  } else {
    const node = realpathSync(device);
    assert(/^\/dev\/dri\/renderD\d+$/.test(node), "expected a DRM render node");
    const sys = "/sys/class/drm/" + basename(node) + "/device";
    report.environment.drm = {
      node,
      uevent: readOptional(sys + "/uevent"),
      driver: command("vainfo", ["--display", "drm", "--device", node], null, false)?.toString().split("\n").slice(0, 2),
    };
    if (route === "vaapi") {
      init = "vaapi=hw:" + node;
      scale = "scale_vaapi=w=320:h=192:format=nv12";
      codec = "h264_vaapi";
      opts = ["-rc_mode", "CQP", "-qp", "16"];
    } else {
      init = "vaapi=va:" + node;
      extra = ["-init_hw_device", "qsv=hw@va"];
      scale = "scale_qsv=w=320:h=192:format=nv12";
      codec = "h264_qsv";
      opts = ["-global_quality", "16"];
    }
  }
  return {
    pre: [
      "-init_hw_device",
      init,
      ...extra,
      "-filter_hw_device",
      "hw",
      "-hwaccel",
      route,
      "-hwaccel_device",
      "hw",
      "-hwaccel_output_format",
      route,
      ...(route === "qsv" ? ["-c:v", "h264_qsv"] : []),
    ],
    scale,
    codec,
    opts,
  };
}
function render() {
  const p = profile(),
    out = join(dir, "clock-out.mp4");
  const args = [
    "-nostdin",
    "-n",
    "-hide_banner",
    "-v",
    "verbose",
    "-xerror",
    ...p.pre,
    "-threads",
    "2",
    "-i",
    join(base, "clock.mp4"),
    "-f",
    "s16le",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-i",
    join(base, "clicks.s16"),
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-vf",
    p.scale,
    "-c:v",
    p.codec,
    ...p.opts,
    "-g",
    "60",
    "-profile:v",
    "high",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_range",
    "tv",
    "-c:a",
    "aac",
    "-b:a",
    "320k",
    "-movflags",
    "+faststart",
    out,
  ];
  report.args = args.map((x) => x.replace(base, "<suite>").replace(dir, "<run>"));
  const start = performance.now();
  command(ff, args, "ffmpeg.log");
  report.elapsedMs = performance.now() - start;
  const log = read(join(dir, "ffmpeg.log"), "utf8");
  assert(log.includes(p.codec), "no evidence of requested encoder");
  if (route !== "cpu") {
    assert(
      !/hwdownload|hwupload|auto_scale_|fallback to software/i.test(log),
      "unexpected transfer or software filter in graph",
    );
    assert(
      log.includes("pixfmt:" + route) || log.includes("pix_fmt:" + route) || log.includes("pixfmt: " + route),
      "hardware pixel format missing from verbose input graph",
    );
  }
  report.checks.push("explicit graph and encoder");
  return out;
}
function validate(file) {
  const info = inspect(file, ["-show_streams", "-show_format"]);
  write(join(dir, "streams.json"), JSON.stringify(info, null, 2));
  const v = info.streams.find((s) => s.codec_type === "video"),
    a = info.streams.find((s) => s.codec_type === "audio");
  assert(v && a && info.streams.length === 2 && v.codec_name === "h264" && a.codec_name === "aac", "stream layout or codec");
  assert(v.width === W && v.height === H && v.pix_fmt === "yuv420p" && v.r_frame_rate === "30/1", "size, format or fps");
  assert(
    v.color_range === "tv" && [v.color_space, v.color_transfer, v.color_primaries].every((x) => x === "bt709"),
    "colour metadata",
  );
  assert(+a.sample_rate === 48000 && a.channels === 2, "audio format");
  assert(
    +v.start_time === 0 &&
      +a.start_time === 0 &&
      Math.abs(+v.duration - frames / fps) < 1e-5 &&
      Math.abs(+a.duration - frames / fps) < 1 / 48000,
    "stream timing",
  );
  const bytes = read(file);
  report.outputSha256 = hash(bytes);
  assert(bytes.indexOf("moov") >= 0 && bytes.indexOf("moov") < bytes.indexOf("mdat"), "faststart");
  report.checks.push("streams, duration, colour and faststart");
  const times = inspect(file, ["-select_streams", "v:0", "-show_frames", "-show_entries", "frame=pts"]).frames;
  const [n, d] = v.time_base.split("/").map(Number);
  assert(times.length === frames, "decoded frame count");
  for (const [i, t] of times.entries())
    assert(Math.abs(t.pts * n * fps - i * d) <= (n * fps) / 2, "presentation timestamp at " + i);
  for (const stream of ["v:0", "a:0"]) {
    const p = inspect(file, ["-select_streams", stream, "-show_packets", "-show_entries", "packet=dts"]).packets;
    assert(p.length > 0 && p.every((x, i) => Number.isFinite(x.dts) && (!i || x.dts > p[i - 1].dts)), "DTS " + stream);
  }
  report.checks.push("96 frame timestamps and packet order");
  const decoded = (args) =>
    command(ff, ["-nostdin", "-v", "error", "-xerror", "-threads", "2", "-i", file, ...args, "pipe:1"]);
  const raw = decoded(["-map", "0:v:0", "-fps_mode", "passthrough", "-pix_fmt", "yuv420p", "-f", "rawvideo"]);
  const size = (W * H * 3) / 2;
  assert(raw.length === size * frames, "video byte count");
  const values = [];
  for (let i = 0; i < frames; i++) {
    const got = raw.subarray(size * i, size * (i + 1)),
      ref = picture(i);
    let id = 0;
    for (let bit = 0; bit < 8; bit++) if (got[16 * W + bit * 40 + 20] > 125) id |= 1 << bit;
    assert(id === i, "frame ID " + id + " at " + i);
    assert(got[48 * W + 160] > 125 === clicks.includes(i), "flash at " + i);
    let s = 0;
    for (let k = 0; k < size; k++) s += (got[k] - ref[k]) ** 2;
    values.push(s === 0 ? 999 : 10 * Math.log10((255 ** 2 * size) / s));
  }
  report.minPsnr = Math.min(...values);
  report.worstFrame = values.indexOf(report.minPsnr);
  write(join(dir, "psnr.json"), JSON.stringify(values));
  assert(report.minPsnr >= 32, "pattern PSNR below 32 dB at " + report.worstFrame);
  report.checks.push("frame identity, flashes and pattern quality");
  const pcm = decoded(["-map", "0:a:0", "-f", "s16le"]);
  assert(pcm.length === frames * 1600 * 4, "audio length");
  report.pcmSha256 = hash(pcm);
  report.clicks = [];
  for (let channel = 0; channel < 2; channel++) {
    const starts = [];
    for (let i = 0; i < pcm.length / 4; i++) {
      if (Math.abs(pcm.readInt16LE(4 * i + channel * 2)) > 7500 && (!starts.length || i - starts.at(-1) > 480))
        starts.push(i);
    }
    assert(starts.length === clicks.length, "missing or unexpected click on channel " + channel);
    const errors = starts.map((s, i) => s - clicks[i] * 1600);
    report.clicks.push({ channel, errorsInSamples: errors });
    assert(
      errors.every((e) => Math.abs(e) <= 48),
      "audio offset over 1 ms",
    );
  }
  report.checks.push("stereo click alignment and sample count");
}
try {
  report.inputs = JSON.parse(read(join(base, "inputs.json"), "utf8"));
  for (const name of ["clock.mp4", "clicks.s16", "pattern.mjs"])
    assert(hash(read(join(base, name))) === report.inputs[name], "fixture mismatch " + name);
  for (const [name, exe] of [
    ["ffmpeg", ff],
    ["ffprobe", fp],
  ])
    report.environment[name] = command(exe, ["-version"]).toString().trim().split("\n");
  validate(route === "verify" ? resolve(device) : render());
  report.status = "pass";
} catch (e) {
  report.error = e.message;
  process.exitCode = 1;
}
write(result, JSON.stringify(report, null, 2) + "\n");
console.log(route, report.status, report.checks, report.minPsnr, report.error ?? "");
