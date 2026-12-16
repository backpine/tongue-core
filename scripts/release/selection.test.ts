import { expect, test } from "bun:test";
import { buildInputs, select } from "./selection.ts";
import { forHost, strings, workspaces } from "./workspace.ts";

const all = workspaces();
const mac = forHost(all, "darwin", "arm64");
const linux = forHost(all, "linux", "x64");
const name = (short: string) => "@tongue-core/" + short;
const version = (short: string) => {
  const w = all.find(w => w.short === short);
  if (!w) throw new Error("Missing " + short);
  return w.version;
};
function registryExcept(...missing: string[]) {
  const published = new Map<string, Set<string>>();
  for (const w of all) if (!missing.includes(w.short)) published.set(w.name, new Set([w.version]));
  return published;
}

test("a CLI-only update uses npm on both hosts and stages no native binaries", () => {
  for (const local of [mac, linux]) {
    const { selected } = select(all, registryExcept("cli"), local);
    expect(selected.map(w => w.short)).toEqual(["cli"]);
    expect(buildInputs(all, selected).filter(w => w.manifest["os"])).toEqual([]);
  }
});

test("native updates are independently releasable only on compatible hosts", () => {
  const published = registryExcept("renderer-apple", "renderer-amd");
  expect(select(all, published, mac).selected.map(w => w.short)).toEqual(["renderer-apple"]);
  expect(select(all, published, linux).selected.map(w => w.short)).toEqual(["renderer-amd"]);
  expect(select(all, published, forHost(all, "darwin", "x64")).selected).toEqual([]);
});

test("a missing optional backend blocks the host and CLI when no compatible release exists", () => {
  const published = registryExcept("renderer-apple", "renderer", "cli");
  const other = select(all, published, linux);
  expect(other.selected).toEqual([]);
  expect(other.deferred.get(name("renderer"))).toContain(name("renderer-apple"));
  expect(other.deferred.get(name("cli"))).toContain(name("renderer"));
});

test("Mac can use the published Linux runtime until the split and resume after each successful publish", () => {
  const published = registryExcept("renderer-apple", "renderer", "cli", "sdk", "raster-linux-x64", "media-linux-x64", "renderer-amd");
  published.set(name("sdk"), new Set(["0.1.0-rc.15"]));
  published.set(name("renderer-amd"), new Set(["0.1.0-rc.16"]));
  published.set(name("renderer"), new Set(["0.1.0-rc.16"]));
  const order = ["renderer-apple", "renderer", "cli"];
  const plan = select(all, published, mac);
  expect(plan.deferred.get(name("sdk"))).toContain("raster-linux-x64");
  const host = plan.selected.find(w => w.short === "renderer");
  if (!host) throw new Error("Missing host");
  const optional = strings(host.manifest, "optionalDependencies");
  expect(optional.get("tongue-linux-runtime")).toBe("npm:@tongue-core/renderer@0.1.0-rc.16");
  expect(optional.has(name("media-linux-x64"))).toBe(false);
  for (const [index, short] of order.entries()) {
    expect(select(all, published, mac).selected.map(w => w.short)).toEqual(order.slice(index));
    published.set(name(short), new Set([version(short)]));
  }
  expect(select(all, published, mac).selected).toEqual([]);
  expect(select(all, published, linux).selected.map(w => w.short))
    .toEqual(["media-linux-x64", "renderer-amd", "raster-linux-x64", "sdk"]);
});

test("use the split media package once available, reject incompatible or stale versions", () => {
  const published = registryExcept("renderer");
  const [host] = select(all, published, mac).selected;
  if (!host) throw new Error("Missing host");
  expect(strings(host.manifest, "optionalDependencies").has(name("media-linux-x64"))).toBe(true);
  published.set(name("renderer-amd"), new Set(["0.1.0-rc.15"]));
  expect(select(all, published, mac).selected).toEqual([]);
  const stale = registryExcept("cli");
  stale.set(name("cli"), new Set(["99.0.0"]));
  expect(() => select(all, stale, mac)).toThrow("behind npm");
});
