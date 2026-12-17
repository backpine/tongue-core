// Build this machine's platform packages and record each build in its build.json.
//
//   bun run build:native [packages…] [--force]
//
// Without names it builds every platform package for this host whose source changed since its
// committed build (or that has none). Then run `bun run verify:hw`, and commit the payload with
// build.json: that is what lets either machine publish it. See RELEASING.md, "Native payloads".
import { members } from "./release/graph.ts";
import { buildNative, describeState, nativeState } from "./release/native.ts";
import { HOST, hostsOf, ReleaseError, runsOn, SCOPE } from "./release/workspace.ts";

const USAGE = `bun run build:native [packages…] [--force]
  Builds this machine's platform packages whose source changed since their committed build (or
  the named ones), and records each in build.json. --force rebuilds even when up to date.`;

function main(argv: ReadonlyArray<string>): void {
  const [command, ...rest] = argv;
  if (command !== "build") throw new ReleaseError(USAGE);
  const flags = new Set(rest.filter(a => a.startsWith("--")));
  for (const f of flags) if (f !== "--force" && f !== "--help") throw new ReleaseError(`unknown flag ${f}\n${USAGE}`);
  if (flags.has("--help")) return console.log(USAGE);
  const platforms = members().filter(m => m.native);
  const names = rest.filter(a => !a.startsWith("--"));
  const chosen = names.length ? names.map(n => {
    const m = platforms.find(m => m.name === n || m.name === SCOPE + "/" + n);
    if (!m) throw new ReleaseError(`${n} isn't a platform package (${platforms.map(m => m.name.replace(SCOPE + "/", "")).join(", ")})`);
    if (!runsOn(m.manifest)) throw new ReleaseError(`${m.name} builds on ${hostsOf(m.manifest)}, not ${HOST}`);
    return m;
  }) : platforms.filter(m => runsOn(m.manifest));
  console.log(`tongue build:native on ${HOST}`);
  let built = 0;
  for (const m of chosen) if (buildNative({ ...m, dir: m.path }, { force: flags.has("--force"), log: console.log })) built++;
  for (const m of platforms.filter(m => !runsOn(m.manifest)))
    console.log(`  elsewhere   ${m.name}  ${describeState({ ...m, dir: m.path }, nativeState({ ...m, dir: m.path }))}`);
  if (built) console.log("\nNext: bun run verify:hw, then commit each package's payload and build.json.");
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error("build:native: " + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
