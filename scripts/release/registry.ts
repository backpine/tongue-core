import { run } from "./shell.ts";
import { isJsonObject, ReleaseError, ROOT, toJson } from "./workspace.ts";

// What npm already has: the versions and dist-tags of a package, and who this machine publishes as.

export const REGISTRY = "https://registry.npmjs.org";

export interface OnNpm {
  readonly versions: ReadonlySet<string>;
  /** dist-tag → version (latest, next). */
  readonly tags: ReadonlyMap<string, string>;
}

/** The package on npm, or null when npm has never had it. */
export async function onNpm(name: string): Promise<OnNpm | null> {
  const response = await fetch(`${REGISTRY}/${name.replace("/", "%2f")}`, { headers: { accept: "application/vnd.npm.install-v1+json" } });
  if (response.status === 404) return null;
  if (!response.ok) throw new ReleaseError(`npm answered ${response.status} for ${name}`);
  const body = toJson(await response.json());
  if (!isJsonObject(body)) throw new ReleaseError(`npm's answer for ${name} isn't an object`);
  const versions = body["versions"];
  const tags = body["dist-tags"];
  const tagged = new Map<string, string>();
  if (isJsonObject(tags)) for (const [tag, version] of Object.entries(tags)) if (typeof version === "string") tagged.set(tag, version);
  return { versions: new Set(isJsonObject(versions) ? Object.keys(versions) : []), tags: tagged };
}

/** Who `npm publish` would publish as, or null when this machine isn't logged in to npm. */
export function npmUser(): string | null {
  const r = run(["npm", "whoami", "--registry", REGISTRY], { cwd: ROOT });
  return r.code === 0 && r.out.length > 0 ? r.out.split("\n").at(-1) ?? null : null;
}

/** name → every version npm has of it. */
export type Published = ReadonlyMap<string, ReadonlySet<string>>;

/** What npm has of each package (none, for a package npm has never seen). */
export async function registry(names: Iterable<string>): Promise<Published> {
  const versions = new Map<string, ReadonlySet<string>>();
  await Promise.all([...names].map(async name => {
    versions.set(name, (await onNpm(name))?.versions ?? new Set());
  }));
  return versions;
}

/** The newest version npm has of a package, optionally within a range. */
export function newest(published: Published, name: string, range?: string): string | undefined {
  return [...published.get(name) ?? []].filter(v => !range || Bun.semver.satisfies(v, range))
    .sort((a, b) => Bun.semver.order(b, a))[0];
}
