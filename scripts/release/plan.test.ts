import { expect, test } from "bun:test";
import type { NativeState } from "./native.ts";
import { planRelease, type PlanOptions } from "./plan.ts";
import type { Published } from "./registry.ts";
import { SCOPE, type Json, type Workspace } from "./workspace.ts";

// The planner's rules on a small repo: film ← sdk ← cli, sdk ← renderer ⇠ apple (optional, by
// protocol range). Versions in `here` are the repo's; `npm` is what is published.

const name = (short: string) => SCOPE + "/" + short;

function pkg(short: string, version: string, deps: Readonly<Record<string, string>> = {}, optional: Readonly<Record<string, string>> = {}): Workspace {
  const dependencies: Record<string, Json> = {}, optionalDependencies: Record<string, Json> = {};
  for (const [d, r] of Object.entries(deps)) dependencies[name(d)] = r;
  for (const [d, r] of Object.entries(optional)) optionalDependencies[name(d)] = r;
  const native = short === "apple" ? { inputs: ["packages/apple/native"] } : null;
  return {
    short, dir: "/repo/packages/" + short, manifestPath: "/repo/packages/" + short + "/package.json", name: name(short), version,
    manifest: { name: name(short), version, dependencies, optionalDependencies, ...(native ? { native: { inputs: [...native.inputs] }, os: ["darwin"], cpu: ["arm64"] } : {}) },
    internal: [...Object.keys(deps), ...Object.keys(optional)].map(name).sort(), native,
  };
}

const repo = (v: Readonly<Record<string, string>> = {}) => [
  pkg("film", v["film"] ?? "0.1.0"),
  pkg("apple", v["apple"] ?? "0.1.0"),
  pkg("sdk", v["sdk"] ?? "0.1.0", { film: "workspace:^" }),
  pkg("renderer", v["renderer"] ?? "0.1.0", { sdk: "workspace:^" }, { apple: v["appleRange"] ?? "workspace:^0.1.0" }),
  pkg("cli", v["cli"] ?? "0.1.0", { sdk: "workspace:^" }, { renderer: "workspace:^" }),
];

const npm = (v: Readonly<Record<string, ReadonlyArray<string>>> = {}): Published =>
  new Map(["film", "apple", "sdk", "renderer", "cli"].map(s => [name(s), new Set(v[s] ?? ["0.1.0"])]));

const record = { inputs: "i", files: { "target/bin/x": "h" }, built: { host: "darwin-arm64", at: "2026-12-17T00:00:00Z" }, tested: null };
const states = (kind: NativeState["kind"]) => (): NativeState =>
  kind === "unbuilt" ? { kind } : kind === "modified" ? { kind, record, files: ["target/bin/x"] } : { kind, record };

const plan = (packages: ReadonlyArray<Workspace>, published: Published, kind: NativeState["kind"] = "ready", options: PlanOptions = {}) => {
  const p = planRelease(packages, published, states(kind), options);
  return { publish: p.publish.map(w => w.short), hold: [...p.hold.keys()].map(n => n.replace(SCOPE + "/", "")), why: p.hold, skipped: p.skipped, untested: p.untested };
};

test("nothing pending publishes nothing", () => {
  expect(plan(repo(), npm()).publish).toEqual([]);
});

test("a CLI patch publishes only the CLI", () => {
  expect(plan(repo({ cli: "0.1.1" }), npm()).publish).toEqual(["cli"]);
});

test("a core patch publishes only the core: dependents' published ranges already admit it", () => {
  expect(plan(repo({ film: "0.1.1" }), npm()).publish).toEqual(["film"]);
});

test("dependencies publish first, and asking for a package brings its unpublished dependencies", () => {
  const packages = repo({ film: "0.1.1", sdk: "0.1.1", cli: "0.1.1", apple: "0.1.1" });
  expect(plan(packages, npm()).publish).toEqual(["film", "apple", "sdk", "cli"]);
  const only = plan(packages, npm(), "ready", { only: ["cli"] });
  expect(only.publish).toEqual(["film", "sdk", "cli"]);
  expect(only.skipped).toEqual([name("apple")]);
});

test("a platform package publishes from any machine once its payload is ready", () => {
  const packages = repo({ apple: "0.1.1" });
  expect(plan(packages, npm(), "ready").publish).toEqual(["apple"]);
  const notReady: ReadonlyArray<NativeState["kind"]> = ["stale", "modified", "unbuilt", "untested"];
  for (const kind of notReady) {
    const held = plan(packages, npm(), kind);
    expect(held.publish).toEqual([]);
    expect(held.why.get(name("apple"))).toContain("apple");
  }
  expect(plan(packages, npm(), "untested").why.get(name("apple"))).toContain("--skip-hw");
  const skipped = plan(packages, npm(), "untested", { skipHw: true });
  expect(skipped.publish).toEqual(["apple"]);
  expect(skipped.untested).toEqual([name("apple")]);
  expect(plan(packages, npm(), "stale", { skipHw: true }).publish).toEqual([]);
});

test("a held platform package doesn't hold the renderer while npm has one in its range", () => {
  const packages = repo({ apple: "0.1.1", renderer: "0.1.1" });
  const p = plan(packages, npm(), "stale");
  expect(p.publish).toEqual(["renderer"]);
  expect(p.hold).toEqual(["apple"]);
});

test("a protocol break holds the renderer, and then the CLI, until the platform publishes", () => {
  const packages = repo({ apple: "0.2.0", renderer: "0.1.1", cli: "0.1.1", appleRange: "workspace:^0.2.0" });
  const held = plan(packages, npm(), "untested");
  expect(held.publish).toEqual([]);
  expect(held.hold).toEqual(["apple", "renderer", "cli"]);
  expect(held.why.get(name("renderer"))).toContain("which is held");
  expect(plan(packages, npm(), "ready").publish).toEqual(["apple", "renderer", "cli"]);
  expect(plan(packages, npm({ apple: ["0.1.0", "0.2.0"] }), "stale").publish).toEqual(["renderer", "cli"]);
});

test("a checkout behind npm, or asking for something published, is refused", () => {
  expect(() => plan(repo(), npm({ cli: ["0.1.0", "0.1.1"] }))).toThrow("Pull before releasing");
  expect(() => plan(repo(), npm(), "ready", { only: ["cli"] })).toThrow("already on npm");
  expect(() => plan(repo(), npm(), "ready", { only: ["nope"] })).toThrow("isn't a published package");
});
