import { expect, test } from "bun:test";
import { Option } from "effect";
import { nativeNames, resolveRenderer } from "../src/renderer.ts";
import { Backend } from "../../renderer/src/video/protocol.ts";

test("renderer selection and installation list every native backend", () => {
  expect([...nativeNames].sort()).toEqual([...Backend.literals].sort());
});

test("an NVENC pin selects the native renderer on Windows, and flags still win", () => {
  const none = { renderer: Option.none(), device: Option.none() };
  expect(resolveRenderer(none, { encoder: "nvenc-hevc" }, "win32")).toBe("auto");
  expect(resolveRenderer({ ...none, renderer: Option.some("ffmpeg") }, { encoder: "nvenc-hevc" }, "win32")).toBe("ffmpeg");
  expect(resolveRenderer(none, { encoder: "x264" }, "win32")).toBe("ffmpeg");
  expect(resolveRenderer(none, { hardwareDecode: true }, "win32")).toBe("auto");
  expect(resolveRenderer({ ...none, device: Option.some("0000:01:00.0") }, undefined, "win32")).toBe("auto");
});
