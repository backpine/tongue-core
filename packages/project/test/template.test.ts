import { describe, expect, test } from "bun:test";
import { parseTemplateManifest, projectFromTemplate, projectName, PROJECT_TSCONFIG, type Template } from "@tongue-core/project";
import { failure, run } from "./support.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : null);

describe("templates", () => {
  const template: Template = {
    manifest: { name: "tiny", title: "Tiny", description: "A test template.", width: 320, height: 180, fps: 30 },
    files: [
      { path: "template.json", bytes: bytes("{}") },
      { path: "tongue.json", bytes: bytes('{"name":"old"}') },
      { path: "film.tsx", bytes: bytes("export default null;") },
      { path: "scenes/a.tsx", bytes: bytes("export default null;") },
    ],
  };

  test("a project from a template: its files, a fresh tongue.json, tsconfig.json and .gitignore", () => {
    const files = projectFromTemplate(template, { name: "my-film", tongue: "0.1.0" });
    expect(files.map((f) => f.path)).toEqual([".gitignore", "film.tsx", "scenes/a.tsx", "tongue.json", "tsconfig.json"]);
    expect(JSON.parse(text(files.find((f) => f.path === "tongue.json")?.bytes) ?? "")).toEqual({ name: "my-film", tongue: "0.1.0", template: "tiny" });
    expect(text(files.find((f) => f.path === "tsconfig.json")?.bytes)).toBe(PROJECT_TSCONFIG);
    expect(text(files.find((f) => f.path === ".gitignore")?.bytes)).toBe(".tongue\ndist\nout\n");
  });

  test("template.json is checked", async () => {
    expect(await run(parseTemplateManifest(JSON.stringify(template.manifest), "tiny"))).toEqual(template.manifest);
    expect((await failure(parseTemplateManifest('{"name":"Tiny"}', "tiny"))).message).toStartWith("template.json: ");
  });

  test("project names come from folder names", () => {
    expect(projectName("Summer Promo")).toBe("summer-promo");
    expect(projectName("__")).toBe("film");
  });
});
