// Measure decoded YUV and audio, independently of timing. The first argument
// names a directory holding <studio>-{native,resident}.mp4 from the runner.
import { createHash } from "node:crypto";
import { spawnSync, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import studios from "./studios.json" with { type: "json" };
const dir = resolve(process.argv[2] ?? "out");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function inspect(file, studio, reference) {
  const codec = studio.codec ?? "h264";
  const legacyClock = reference && codec === "hevc";
  const data = readFileSync(file);
  const probe = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_streams",
        "-show_packets",
        "-show_entries",
        "packet=stream_index,pts_time,dts_time",
        "-of",
        "json",
        file,
      ],
      { encoding: "utf8" },
    ),
  );
  const [v, a] = probe.streams;
  assert.equal(probe.streams.length, 2);
  assert.deepEqual(
    [v.codec_name, v.pix_fmt, v.width, v.height, v.color_range, v.color_space, v.color_primaries, v.color_transfer],
    [codec, "yuv420p", 1920, 1080, "tv", "bt709", "bt709", "bt709"],
  );
  assert.equal(v.has_b_frames, 0);
  if (codec === "hevc") assert.equal(v.codec_tag_string, "hvc1");
  if (!legacyClock) assert.equal(v.avg_frame_rate, "30/1");
  assert.deepEqual([a.codec_name, a.sample_rate, a.channels], ["aac", "48000", 2]);
  assert(data.indexOf("moov") >= 0 && data.indexOf("moov") < data.indexOf("mdat"));
  const video = probe.packets.filter((p) => p.stream_index === v.index);
  assert.equal(video.length, studio.frames);
  let maxPtsError = 0;
  for (const [i, p] of video.entries()) {
    maxPtsError = Math.max(maxPtsError, Math.abs(p.pts_time - i / 30));
    // The unchanged HEVC CLI copies the Annex B demuxer's rounded timestamps.
    // Enforce the exact clock on every resident render, including HEVC.
    assert(maxPtsError < (legacyClock ? 0.0001 : 0.000001));
    assert.equal(p.pts_time, p.dts_time);
  }
  for (const stream of [v, a]) {
    assert.equal(stream.start_time, "0.000000");
    assert(Math.abs(stream.duration - studio.frames / 30) < 0.001);
  }
  const pcm = execFileSync("ffmpeg", ["-xerror", "-v", "error", "-i", file, "-map", "0:a:0", "-f", "s16le", "-"], {
    maxBuffer: 4000000,
  });
  assert(Math.abs(pcm.length / 4 - studio.frames * 1600) <= 1024);
  // Allow the PCM dither floor on an otherwise silent AAC track.
  let peak = 0;
  for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
  assert(studio.key === "orbit" ? peak <= 4 : peak > 500);
  return {
    maxPtsError,
    sha256: hash(data),
    bytes: data.length,
    peak,
    audioSha256: hash(pcm),
    decodedSamples: pcm.length / 4,
  };
}
export function compare(studio, directory = dir) {
  const paths = ["native", "resident"].map((mode) => join(directory, studio.key + "-" + mode + ".mp4"));
  const [native, resident] = paths.map((p, i) => inspect(p, studio, i === 0));
  assert.equal(native.audioSha256, resident.audioSha256);
  const work = mkdtempSync(join(tmpdir(), "tongue-"));
  try {
    const ff = spawnSync(
      "ffmpeg",
      [
        "-xerror",
        "-nostats",
        "-hide_banner",
        "-i",
        paths[0],
        "-i",
        paths[1],
        "-filter_complex",
        "[0:v]settb=1/30,setpts=N,split[a][c];[1:v]settb=1/30,setpts=N,split[b][d];[a][b]ssim=stats_file=s.log[s];[c][d]psnr=stats_file=p.log[p]",
        "-map",
        "[s]",
        "-map",
        "[p]",
        "-f",
        "null",
        "-",
      ],
      { encoding: "utf8", cwd: work },
    );
    assert.equal(ff.status, 0, ff.stderr);
    const stats = (filename, field) => {
      const rows = readFileSync(join(work, filename), "utf8").trim().split("\n");
      assert.equal(rows.length, studio.frames);
      const scores = rows.map((line) => parseFloat(line.split(field)[1]));
      const min = Math.min(...scores);
      assert(Number.isFinite(min));
      return { min, frame: scores.indexOf(min) };
    };
    const psnr = parseFloat(ff.stderr.match(/average:([0-9.]+)/)?.[1]);
    const ssim = parseFloat(ff.stderr.match(/All:([0-9.]+)/)?.[1]);
    const lowSSIM = stats("s.log", "All:"),
      lowPSNR = stats("p.log", "psnr_avg:");
    console.log(studio.key, { ssim, psnr, lowSSIM, lowPSNR });
    assert(ssim >= 0.99 && lowSSIM.min >= 0.97 && psnr >= 40, "visual regression");
    return [studio.key, { native, resident, ssim, psnr, lowSSIM, lowPSNR }];
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const report = Object.fromEntries(studios.map((studio) => compare(studio)));
  writeFileSync(join(dir, "quality.json"), JSON.stringify(report, null, 2) + "\n");
}
