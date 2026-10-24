// Enforces the project's core rule: no type casts. Walks every .ts/.tsx file under the given
// directories and fails on `x as T` (including `as const`), `<T>x`, the non-null `x!`, and any
// use of the `any` type. Usage: bun scripts/no-casts.ts <dir> [dir...]
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

type Finding = { readonly file: string; readonly line: number; readonly what: string; readonly text: string };

function files(dir: string): ReadonlyArray<string> {
  if (!existsSync(dir)) return [];
  if (!statSync(dir).isDirectory()) return /\.(ts|tsx)$/.test(dir) ? [dir] : [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === "dist" || name.startsWith(".")) return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

function scan(path: string): ReadonlyArray<Finding> {
  const text = readFileSync(path, "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Array<Finding> = [];
  const report = (node: ts.Node, what: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    found.push({ file: relative(process.cwd(), path), line: line + 1, what, text: node.getText(source).slice(0, 80) });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isAsExpression(node)) report(node, "`as` cast");
    else if (ts.isTypeAssertionExpression(node)) report(node, "<T> cast");
    else if (ts.isNonNullExpression(node)) report(node, "non-null `!`");
    else if (node.kind === ts.SyntaxKind.AnyKeyword) report(node, "`any` type");
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const roots = process.argv.slice(2);
const findings = roots.flatMap(files).flatMap(scan);
for (const f of findings) console.error(`${f.file}:${f.line}  ${f.what}  ${f.text}`);
if (findings.length > 0) {
  console.error(`\n${findings.length} cast(s) found. This project never typecasts: narrow with guards or fix the types.`);
  process.exit(1);
}
console.log(`no casts in ${roots.flatMap(files).length} files`);
