import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { output, select, verify } from "./verify.ts";
import type { Plan } from "./plan.ts";

type Entry = { readonly id: string; readonly name: string; readonly url: string };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function json(line: string): unknown {
  try {
    const result: unknown = JSON.parse(line);
    return result;
  } catch {
    return null;
  }
}

async function tongue(args: readonly string[]) {
  const proc = Bun.spawn(["tongue-dev", ...args, "--json"], { stdout: "pipe", stderr: "pipe" });
  const [status, text, stderr] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { status, stdout: text, stderr, lines: text.trim().split("\n").map(json) };
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    workspace: { type: "string" }, folder: { type: "string" },
    set: { type: "string", default: "all" }, jobs: { type: "string", default: "4" },
  },
});
if (!values.workspace || !values.folder) throw new Error("Supply --workspace and --folder. Use --set films or --set studies to publish a subset.");
const scope = ["--workspace", values.workspace, "--folder", values.folder];
const count = Number(values.jobs);
if (!Number.isInteger(count) || count < 1 || count > 8) throw new Error("--jobs must be an integer from 1 to 8");

async function inventory(): Promise<Map<string, Entry>> {
  const ready = new Map<string, Entry>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const result = await tongue(["work", "list", "--type", "asset", ...scope, ...(cursor ? ["--before", cursor] : [])]);
    const body = result.lines[0];
    if (result.status !== 0 || !record(body) || body["ok"] !== true || !Array.isArray(body["items"])) {
      throw new Error("Could not list Tongue folder: " + result.stderr + result.stdout);
    }
    for (const item of body["items"]) {
      if (!record(item) || item["status"] !== "ready") continue;
      const id = item["id"];
      const name = item["name"];
      const url = item["url"];
      if (typeof id === "string" && typeof name === "string" && typeof url === "string" && !ready.has(name)) {
        ready.set(name, { id, name, url });
      }
    }
    cursor = typeof body["nextCursor"] === "string" ? body["nextCursor"] : undefined;
    if (cursor && cursors.has(cursor)) throw new Error("Tongue repeated a pagination cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return ready;
}

async function upload(plan: Plan): Promise<Entry> {
  const name = plan.id + ".mp4";
  let resume: string | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await tongue(["asset", "upload", resolve(output, name), ...scope, ...(resume ? ["--id", resume] : [])]);
    for (const line of result.lines) {
      if (!record(line)) continue;
      if (typeof line["assetId"] === "string") resume = line["assetId"];
      const asset = line["asset"];
      if (line["ok"] === true && record(asset) && typeof asset["id"] === "string" && typeof asset["url"] === "string") {
        console.log(name + " · " + asset["url"]);
        return { id: asset["id"], name, url: asset["url"] };
      }
    }
    if (attempt === 2) throw new Error(name + " · " + result.stderr + result.stdout);
    await Bun.sleep(500 * (attempt + 1));
    const existing = (await inventory()).get(name);
    if (existing) return existing;
  }
  throw new Error("Upload did not complete: " + name);
}

const plans = select(values.set);
const before = await inventory();
const pending = plans.filter(plan => !before.has(plan.id + ".mp4"));
for (const plan of pending) await verify(plan);

let next = 0;
const failures: string[] = [];
await Promise.all(Array.from({ length: Math.min(count, pending.length) }, async () => {
  for (;;) {
    const plan = pending[next++];
    if (!plan) return;
    try {
      await upload(plan);
    } catch (error) {
      failures.push(String(error));
    }
  }
}));
const after = await inventory();
const published = plans.flatMap(plan => {
  const item = after.get(plan.id + ".mp4");
  return item ? [item] : [];
});
await Bun.write(resolve(output, "tongue-" + values.set + ".json"), JSON.stringify({ workspace: values.workspace, folder: values.folder, assets: published }, null, 2) + "\n");
console.log(published.length + "/" + plans.length + " ready in Tongue");
if (published.length !== plans.length) throw new Error("Missing videos in Tongue. " + failures.join("\n"));
