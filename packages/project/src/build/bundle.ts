import type { CompiledModule, Link } from "./compile.ts";
import { sha256 } from "../hash.ts";
import { byText } from "../order.ts";

// A bundle: one module and everything it imports from the project, in one ES module that imports
// nothing. Its `link(imports)` runs the modules once, CommonJS style, and returns the entry's
// exports; `imports` supplies what lives outside the bundle (the film runtime, and for a film's
// timeline its scenes). So a host loads a bundle however it loads modules (a file in Bun, a URL in
// a browser, a module of a Dynamic Worker) and always links its own one copy of @tongue-core/film.

export const BUNDLE_FORMAT = 1;

export interface Bundle {
  /** Where it sits in a build: scenes/<id>.<hash>.js, or film.<hash>.js. */
  readonly path: string;
  readonly code: string;
  /** SHA-256 of `code`, hex. */
  readonly hash: string;
  /** The module whose exports `link` returns. */
  readonly entry: string;
  /** The project modules in it, sorted. */
  readonly modules: ReadonlyArray<string>;
}

/** The name a link target has inside a bundle (and in `imports`, when it is outside). */
export const linkName = (link: Link): string => (link.kind === "module" ? link.path : link.kind === "runtime" ? link.name : `scene:${link.id}`);

/** Every project module `entry` reaches, sorted. */
function reachable(entry: string, modules: ReadonlyMap<string, CompiledModule>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    const m = modules.get(path);
    if (!m) return;
    seen.add(path);
    for (const link of m.links.values()) if (link.kind === "module") visit(link.path);
  };
  visit(entry);
  return [...seen].sort();
}

const LOADER = `  const cache = new Map();
  const load = (id) => {
    const done = cache.get(id);
    if (done) return done.exports;
    const definition = modules.get(id);
    if (!definition) {
      if (Object.prototype.hasOwnProperty.call(imports, id)) return imports[id];
      throw new Error(\`This bundle needs "\${id}": pass it to link().\`);
    }
    const module = { exports: {} };
    cache.set(id, module);
    const [links, run] = definition;
    run.call(undefined, module, module.exports, (specifier) => {
      const target = links[specifier];
      if (target === undefined) throw new Error(\`\${id} requires "\${specifier}", which this bundle doesn't link.\`);
      return load(target);
    });
    return module.exports;
  };`;

/** The bundle of `entry`. `describe` says what it is, for its first line ("scene \"hook\""). */
export async function bundleOf(entry: string, modules: ReadonlyMap<string, CompiledModule>, place: { readonly dir: string; readonly stem: string; readonly describe: string }): Promise<Bundle> {
  const included = reachable(entry, modules);
  const outside = [...new Set(included.flatMap((p) => [...(modules.get(p)?.links.values() ?? [])].filter((l) => l.kind !== "module").map(linkName)))].sort();
  const definitions = included.map((path) => {
    const m = modules.get(path);
    const links = Object.fromEntries([...(m?.links ?? new Map<string, Link>())].sort(([a], [b]) => byText(a, b)).map(([specifier, link]) => [specifier, linkName(link)]));
    return `  [${JSON.stringify(path)}, [${JSON.stringify(links)}, function (module, exports, require) {\n${m?.code ?? ""}\n}]],`;
  });
  const others = included.length - 1;
  const code = [
    `// Tongue bundle (format ${BUNDLE_FORMAT}): ${place.describe}, from ${entry}${others > 0 ? ` and the ${others} module${others === 1 ? "" : "s"} it imports` : ""}.`,
    `// It imports nothing. link(imports) runs its modules once and returns ${entry}'s exports;`,
    `// imports: ${outside.map((o) => JSON.stringify(o)).join(", ")}.`,
    `export const format = ${BUNDLE_FORMAT};`,
    `export const entry = ${JSON.stringify(entry)};`,
    `export function link(imports) {`,
    `  const modules = new Map([`,
    ...definitions,
    `  ]);`,
    LOADER,
    `  return load(entry);`,
    `}`,
    ``,
  ].join("\n");
  const hash = await sha256(code);
  return { path: `${place.dir}${place.stem}.${hash.slice(0, 12)}.js`, code, hash, entry, modules: included };
}
