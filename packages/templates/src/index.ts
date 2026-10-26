import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { IGNORED_DIRS, parseTemplateManifest, TEMPLATE_FILE, TemplateError, type Template, type TemplateFile, type TemplateSource } from "@tongue-core/project";
import { Effect } from "effect";

// @tongue-core/templates: the film projects `tongue init` starts from, and reading templates from
// folders (these, or anyone's). Each template is a complete project plus template.json; the
// test suite builds every one, so a template can't ship broken.

/** Where the built-in templates are. */
export const TEMPLATES_DIR = fileURLToPath(new URL("../templates", import.meta.url));

/** Every file under `dir` (but what Tongue writes there), as a template's files. */
async function filesOf(dir: string): Promise<ReadonlyArray<TemplateFile>> {
  const out: Array<TemplateFile> = [];
  const walk = async (at: string): Promise<void> => {
    for (const name of (await readdir(at)).sort()) {
      const path = join(at, name);
      if ((await stat(path)).isDirectory()) {
        if (!IGNORED_DIRS.has(name)) await walk(path);
      } else {
        out.push({ path: relative(dir, path).split(sep).join("/"), bytes: new Uint8Array(await readFile(path)) });
      }
    }
  };
  await walk(dir);
  return out;
}

/** The template in `dir`: its template.json and its files. Rejects with a TemplateError. */
export async function readTemplateFolder(dir: string): Promise<Template> {
  const text = await readFile(join(dir, TEMPLATE_FILE), "utf8").catch(() => null);
  if (text === null) throw new TemplateError({ template: dir, message: `${dir} isn't a template: it has no ${TEMPLATE_FILE}.` });
  const manifest = await Effect.runPromise(parseTemplateManifest(text, dir));
  const files = (await filesOf(dir)).filter((f) => f.path !== TEMPLATE_FILE);
  return { manifest, files };
}

/** The templates in the folders of `root`, by name. */
export function templateFolders(root: string): TemplateSource {
  const folders = async (): Promise<ReadonlyArray<string>> => {
    const names = await readdir(root).catch(() => []);
    const found: Array<string> = [];
    for (const name of names.sort()) {
      if ((await stat(join(root, name, TEMPLATE_FILE)).catch(() => null))?.isFile()) found.push(name);
    }
    return found;
  };
  return {
    list: async () => Promise.all((await folders()).map(async (name) => (await readTemplateFolder(join(root, name))).manifest)),
    read: async (name) => {
      const known = await folders();
      if (!known.includes(name)) throw new TemplateError({ template: name, message: `There is no template "${name}" (templates: ${known.join(", ")}).` });
      return readTemplateFolder(join(root, name));
    },
  };
}

/** The templates that come with Tongue. */
export const builtInTemplates: TemplateSource = templateFolders(TEMPLATES_DIR);
