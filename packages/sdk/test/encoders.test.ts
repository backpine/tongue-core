import { describe, expect, test } from "bun:test";
import { AUTO_ENCODERS, DEFAULT_SETTINGS, ENCODER_NAMES, ENCODER_SUMMARIES, EncoderError, encoderSpec, encoderWorks, isEncoderName } from "../src/encode/encoders.ts";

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
