#!/usr/bin/env bun
import { BunRuntime } from "@effect/platform-bun";
import { Effect } from "effect";
import { cli } from "./main.ts";
import { cliVersion } from "./version.ts";

const version = await cliVersion();
BunRuntime.runMain(cli(process.argv.slice(2), version).pipe(Effect.map((code) => {
  // check sets 2 itself when the film has problems; a failure's code wins.
  if (code !== 0 || process.exitCode === undefined) process.exitCode = code;
})));
