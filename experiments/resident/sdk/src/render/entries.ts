import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The render's processes are files beside this one: worker.ts and soundtrack-process.ts in the
// repo, worker.js and soundtrack-process.js in the published package.

const here = fileURLToPath(import.meta.url);

/** The path of the render process `name` ("worker", "soundtrack-process"). */
export const entry = (name: string): string => join(dirname(here), here.endsWith(".ts") ? `${name}.ts` : `${name}.js`);
