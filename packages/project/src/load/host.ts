import * as film from "@tongue-core/film";
import { collectAssets } from "@tongue-core/film";
import * as jsxDev from "@tongue-core/film/jsx-dev-runtime";
import { Effect, Predicate } from "effect";
import { LoadError } from "../errors.ts";

// Running bundles. A host turns a bundle's code into a module, however its platform loads modules;
// `link` then runs it against this package's own @tongue-core/film, the one copy everything shares
// (the film package recognises its assets, scenes and nodes by identity).

/** A bundle to load: where it sits in a build, its code and hash, and the module whose exports it gives. */
export interface BundleCode {
  readonly path: string;
  readonly code: string;
  /** SHA-256 of `code`, hex. */
  readonly hash: string;
  readonly entry: string;
}

/** Loads a bundle as an ES module and returns the module. A bundle imports nothing, so importing
 *  a file (Bun), a URL (a browser) or a Worker module all work. */
export interface ModuleHost {
  readonly load: (bundle: { readonly path: string; readonly code: string }) => Promise<unknown>;
}

/** What every bundle links: the film runtime. */
export const RUNTIME: Readonly<Record<string, unknown>> = { "@tongue-core/film": film, "@tongue-core/film/jsx-dev-runtime": jsxDev };

/** Loads a bundle with `host`: the module, not yet linked. */
export const loadBundle = Effect.fn("loadBundle")(function* (host: ModuleHost, bundle: BundleCode) {
  return yield* Effect.tryPromise({
    try: () => host.load(bundle),
    catch: (e) => new LoadError({ file: bundle.entry, message: `${bundle.path} didn't load: ${e instanceof Error ? e.message : String(e)}` }),
  });
});

/** Links a loaded bundle to the runtime (plus `extra`) and returns its entry's exports. Throws a
 *  LoadError (it runs inside collectAssets, which only takes plain functions). */
export function linkModule(module: unknown, bundle: { readonly path: string; readonly entry: string }, extra: Readonly<Record<string, unknown>> = {}): unknown {
  if (!Predicate.hasProperty(module, "link") || typeof module.link !== "function") throw new LoadError({ file: bundle.entry, message: `${bundle.path} isn't a Tongue bundle (it has no link function).` });
  try {
    return Reflect.apply(module.link, undefined, [{ ...RUNTIME, ...extra }]);
  } catch (e) {
    throw new LoadError({ file: bundle.entry, message: `${bundle.entry} threw while it loaded: ${e instanceof Error ? e.message : String(e)}` });
  }
}

/** Loads and links a bundle, keeping the assets its modules declare while they run. */
export const linkBundle = Effect.fn("linkBundle")(function* (host: ModuleHost, bundle: BundleCode, extra: Readonly<Record<string, unknown>> = {}) {
  const module = yield* loadBundle(host, bundle);
  const { value, assets } = yield* Effect.tryPromise({
    try: () => collectAssets(async () => linkModule(module, bundle, extra)),
    catch: (e) => (e instanceof LoadError ? e : new LoadError({ file: bundle.entry, message: e instanceof Error ? e.message : String(e) })),
  });
  return { exports: value, assets };
});

