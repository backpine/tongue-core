import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildProject, projectFromTemplate, type ModuleHost } from "@tongue-core/project";
import { builtInTemplates, readTemplateFolder, TEMPLATES_DIR } from "@tongue-core/templates";
import { Effect } from "effect";

// Every built-in template is a complete project: it lists, reads, and builds into film.json as it
// is. (The SDK's tests render them; this one only needs the project package.)

const fileHost = (): ModuleHost => {
  const dir = mkdtempSync(join(tmpdir(), "tongue-templates-"));
  return {
    load: async (bundle) => {
      const file = join(dir, bundle.path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bundle.code);
      const module: unknown = await import(file);
      return module;
    },
  };
};

const decoder = new TextDecoder();

describe("built-in templates", () => {
  test("list them with what they make", async () => {
    const list = await builtInTemplates.list();
    expect(list.map((t) => [t.name, t.width, t.height, t.fps])).toEqual([["blank", 1920, 1080, 30], ["promo", 1920, 1080, 30], ["social-post", 1080, 1920, 30]]);
  });

  test("an unknown template names the ones there are", async () => {
    expect(builtInTemplates.read("nope")).rejects.toThrow('There is no template "nope" (templates: blank, promo, social-post).');
  });

  for (const name of ["blank", "promo", "social-post"]) {
    test(`${name} builds into film.json as it is`, async () => {
      const template = await readTemplateFolder(join(TEMPLATES_DIR, name));
      const files = projectFromTemplate(template, { name: `my-${name}`, tongue: "0.1.0" });
      const code = new Map(files.filter((f) => /\.(ts|tsx|json)$/.test(f.path)).map((f) => [f.path, decoder.decode(f.bytes)]));
      const build = await Effect.runPromise(buildProject(code, fileHost(), { tongue: "0.1.0", assets: [] }));
      expect(build.doc.film.width).toBe(template.manifest.width);
      expect(build.doc.film.height).toBe(template.manifest.height);
      expect(build.doc.warnings).toEqual([]);
      expect(build.doc.tracks.flatMap((t) => t.clips).every((c) => c.origin?.file === "film.tsx")).toBe(true);
    });
  }
});
