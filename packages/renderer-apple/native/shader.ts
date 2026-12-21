// Share the validated coverage, paint, filtering and blend equations with GLES.
// Only the resource bindings, vector spellings, texture reads and entry point differ.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const source = readFileSync(join(import.meta.dir, "../../../crates/gpu-raster/src/shaders.rs"), "utf8").replaceAll("\r\n", "\n");
function section(name: string) {
  const start = "// BEGIN " + name + "\n";
  const end = "// END " + name + "\n";
  const from = source.indexOf(start);
  const to = source.indexOf(end);
  if (from < 0 || to <= from || source.lastIndexOf(start) !== from || source.lastIndexOf(end) !== to)
    throw new Error("Missing or duplicate shader section " + name);
  return source.slice(from + start.length, to);
}
const functions = section("geometry") + section("paint");
const draw = section("draw");
const body = (functions + "\nfloat4 evaluate() {\n" + draw + "\n}")
  .replaceAll(/\bivec(\d)/g, "int$1").replaceAll(/\bvec(\d)/g, "float$1")
  .replaceAll("discard;", "discard_fragment();")
  .replaceAll("outColor =", "return").replaceAll("    return;", "")
  .replace("texelFetch(uImage, c, level)", "uImage.read(uint2(c), level)")
  .replace("textureSize(uImage, level)", "int2(uImage.get_width(level), uImage.get_height(level))")
  .replace("texelFetch(uLayer, q - int2(sr.xy), 0)", "uLayer.read(uint2(q - int2(sr.xy)))")
  .replace("texelFetch(uBackdrop, int2(gl_FragCoord.xy), 0)", "uBackdrop.read(uint2(gl_FragCoord.xy))");
const template = readFileSync(join(import.meta.dir, "raster.metal"), "utf8").replaceAll("\r\n", "\n");
if (template.split("// DRAW_FUNCTIONS").length !== 2) throw new Error("Expected one Metal shader insertion point");
const code = template.replace("// DRAW_FUNCTIONS", () => body);
if (/texelFetch|textureSize|outColor/.test(code)) throw new Error("Unhandled GLES binding");
console.log("static NSString *const shaderSource = @" + JSON.stringify(code) + ";");
