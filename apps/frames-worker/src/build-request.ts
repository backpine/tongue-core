import type { ModuleSource } from "./compile.ts";

// A built project sent for frames: build.json, film.json and the scene bundles `tongue build`
// wrote. Each bundle is checked against the hash film.json gives it, then everything becomes a
// module of the film's Dynamic Worker: film.json as JSON, the bundles as they are (they import
// nothing), and an entry that assembles them with the engine's own @tongue-core/film.

export class BuildError extends Error {
  constructor(message: string, readonly file: string | null = null) {
    super(message);
  }
}

export interface BuildModules {
  /** The Dynamic Worker's modules for the film, film-entry.js among them. */
  readonly modules: ReadonlyMap<string, ModuleSource>;
  /** What identifies the film: film.json and its bundles' hashes. */
  readonly key: string;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function parsed(files: ReadonlyMap<string, string>, path: string): Readonly<Record<string, unknown>> {
  const text = files.get(path);
  if (text === undefined) throw new BuildError(`The build has no ${path}.`, path);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new BuildError(`${path} isn't JSON: ${e instanceof Error ? e.message : String(e)}`, path);
  }
  if (!isRecord(value)) throw new BuildError(`${path} must be a JSON object.`, path);
  return value;
}

/** The modules of a build's film. Only what film.json lists is used; the full check of film.json
 *  happens in the Dynamic Worker, where it is assembled. */
export async function buildModules(files: ReadonlyMap<string, string>): Promise<BuildModules> {
  const manifest = parsed(files, "build.json");
  const filmPath = manifest["film"];
  if (manifest["format"] !== "tongue.build" || typeof filmPath !== "string") throw new BuildError("build.json isn't a Tongue build (format tongue.build, with a film).", "build.json");
  const doc = parsed(files, filmPath);
  const scenes = doc["scenes"];
  if (!Array.isArray(scenes)) throw new BuildError(`${filmPath} has no scenes list.`, filmPath);

  const modules = new Map<string, ModuleSource>([[`build/${filmPath}`, { json: doc }]]);
  const imports: Array<string> = [];
  const linked: Array<string> = [];
  const hashes: Array<string> = [];
  for (const [i, entry] of scenes.entries()) {
    const id = isRecord(entry) ? entry["id"] : undefined, bundle = isRecord(entry) ? entry["bundle"] : undefined, hash = isRecord(entry) ? entry["hash"] : undefined;
    if (typeof id !== "string" || typeof bundle !== "string" || typeof hash !== "string" || !/^scenes\/[a-z][a-z0-9-]*\.[0-9a-f]{12}\.js$/.test(bundle)) {
      throw new BuildError(`${filmPath}: scenes[${i}] needs an id, a bundle (scenes/<id>.<hash>.js) and a hash.`, filmPath);
    }
    const code = files.get(bundle);
    if (code === undefined) throw new BuildError(`The build has no ${bundle} (scene "${id}").`, bundle);
    if ((await sha256(code)) !== hash) throw new BuildError(`${bundle} isn't the bundle ${filmPath} was built with (its hash differs): rebuild the project.`, bundle);
    modules.set(`build/${bundle}`, { js: code });
    imports.push(`import * as scene${i} from ${JSON.stringify(`./build/${bundle}`)};`);
    linked.push(`${JSON.stringify(id)}: scene${i}`);
    hashes.push(hash);
  }
  modules.set("film-entry.js", {
    js: [
      `import { filmFromBuild } from "./engine.js";`,
      `import doc from ${JSON.stringify(`./build/${filmPath}`)};`,
      ...imports,
      `export default filmFromBuild(doc, { ${linked.join(", ")} });`,
      "",
    ].join("\n"),
  });
  return { modules, key: await sha256(JSON.stringify([files.get(filmPath), hashes])) };
}
