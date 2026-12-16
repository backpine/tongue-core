// Share the validated coverage, paint, filtering and blend equations with GLES.
// Only the resource bindings, vector spellings, texture reads and entry point differ.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const source = readFileSync(join(import.meta.dir, "../../../crates/gpu-raster/src/shaders.rs"), "utf8");
function section(start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error("Missing shader section " + start);
  return source.slice(from, to);
}
const functions = section("vec2 applyInv", '"#;') + section("float expD", "void main()");
const draw = section("  vec2 p = gl_FragCoord.xy + uOrigin;", '\n}\n"#');
const body = (functions + "\nfloat4 evaluate() {\n" + draw + "\n}")
  .replaceAll(/\bivec(\d)/g, "int$1").replaceAll(/\bvec(\d)/g, "float$1")
  .replaceAll("discard;", "discard_fragment();")
  .replaceAll("outColor =", "return").replaceAll("    return;", "")
  .replace("texelFetch(uImage, c, level)", "uImage.read(uint2(c), level)")
  .replace("textureSize(uImage, level)", "int2(uImage.get_width(level), uImage.get_height(level))")
  .replace("texelFetch(uLayer, q - int2(sr.xy), 0)", "uLayer.read(uint2(q - int2(sr.xy)))")
  .replace("texelFetch(uBackdrop, int2(gl_FragCoord.xy), 0)", "uBackdrop.read(uint2(gl_FragCoord.xy))");
const template = readFileSync(join(import.meta.dir, "raster.metal"), "utf8");
const code = template.replace("// DRAW_FUNCTIONS", () => body);
if (/texelFetch|textureSize|outColor/.test(code)) throw new Error("Unhandled GLES binding");
console.log("static NSString *const shaderSource = @" + JSON.stringify(code) + ";");
