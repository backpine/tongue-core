import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTO_ENCODERS, DEFAULT_SETTINGS, ENCODER_NAMES, ENCODER_SUMMARIES, EncoderError, encoderSpec, encoderWorks, isEncoderName, openEncoder, type EncoderName } from "../src/encode/encoders.ts";

describe("encoder specs", () => {
  test("x264 carries its settings", () => {
    const spec = encoderSpec("x264", { ...DEFAULT_SETTINGS, crf: 18, gop: 48 }, 30);
    expect(spec.name).toBe("x264 veryfast crf 18");
    expect(spec.hardware).toBe(false);
    expect(spec.encode).toContain("libx264");
    expect(spec.encode.join(" ")).toContain("-crf 18");
    expect(spec.encode.join(" ")).toContain("-g 48");
  });

  test("the keyframe interval defaults to two seconds", () => {
    expect(encoderSpec("x264", DEFAULT_SETTINGS, 24).encode.join(" ")).toContain("-g 48");
  });

  test("bad x264 settings are refused before ffmpeg runs", () => {
    expect(() => encoderSpec("x264", { ...DEFAULT_SETTINGS, preset: "warp" }, 30)).toThrow(EncoderError);
    expect(() => encoderSpec("x264", { ...DEFAULT_SETTINGS, x264Params: "a=1; rm -rf /" }, 30)).toThrow(/x264 params/);
  });

  test("VAAPI HEVC uses constant QP and fixes AMD's padded height", () => {
    const spec = encoderSpec("vaapi-hevc", DEFAULT_SETTINGS, 30);
    expect(spec.name).toBe("vaapi-hevc qp 18");
    expect(spec.fixCrop).toBe(true);
    expect(spec.encode.join(" ")).toContain("-rc_mode CQP -qp 18");
    expect(encoderSpec("vaapi-h264", { ...DEFAULT_SETTINGS, qp: 20 }, 30).name).toBe("vaapi-h264 qp 20");
  });

  test("every encoder has a spec and a summary; auto ends in software", () => {
    for (const name of ENCODER_NAMES) {
      expect(encoderSpec(name, DEFAULT_SETTINGS, 30).encode.length).toBeGreaterThan(0);
      expect(ENCODER_SUMMARIES[name].length).toBeGreaterThan(0);
    }
    expect(AUTO_ENCODERS.at(-1)).toBe("x264");
    expect(isEncoderName("nvenc-hevc")).toBe(true);
    expect(isEncoderName("av1")).toBe(false);
  });
});

test("x264 works here, and a broken ffmpeg path doesn't throw", async () => {
  expect(await encoderWorks(process.env["TONGUE_FFMPEG"] ?? "ffmpeg", encoderSpec("x264", DEFAULT_SETTINGS, 30))).toBe(true);
  expect(await encoderWorks("/nonexistent/ffmpeg", encoderSpec("x264", DEFAULT_SETTINGS, 30))).toBe(false);
});

// AMD pads HEVC pictures and windows some widths wrongly (540 across decoded as 572, then 544).
test("every encoder that works here writes exactly the size it was given", async () => {
  const ffmpeg = process.env["TONGUE_FFMPEG"] ?? "ffmpeg";
  const tools = { ffmpeg, ffprobe: process.env["TONGUE_FFPROBE"] ?? "ffprobe" };
  const dir = mkdtempSync(join(tmpdir(), "tongue-encoders-"));
  try {
    for (const name of ["x264", "vaapi-hevc", "vaapi-h264"] satisfies ReadonlyArray<EncoderName>) {
      const spec = encoderSpec(name, DEFAULT_SETTINGS, 30);
      for (const [width, height] of [[540, 960], [480, 270], [1920, 1080], [1080, 1920]] satisfies ReadonlyArray<readonly [number, number]>) {
        if (!(await encoderWorks(ffmpeg, spec, { width, height }))) continue;
        const out = join(dir, `${name}-${width}x${height}.mp4`);
        const encoder = openEncoder(tools, spec, { width, height, fps: 30, out });
        const frame = new Uint8Array(width * height * 1.5).fill(128);
        for (let i = 0; i < 4; i++) await encoder.write(frame);
        await encoder.finish();
        const probe = Bun.spawnSync([tools.ffprobe, "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", out]);
        expect(`${name} ${new TextDecoder().decode(probe.stdout).trim()}`).toBe(`${name} ${width},${height}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
