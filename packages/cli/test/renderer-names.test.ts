import { expect, test } from "bun:test";
import { nativeNames } from "../src/renderer.ts";
import { Backend } from "../../renderer/src/video/protocol.ts";

test("renderer selection and installation list every native backend", () => {
  expect([...nativeNames].sort()).toEqual([...Backend.literals].sort());
});
