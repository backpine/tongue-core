// The only local endpoint is a read-only mirror of the pinned original inputs.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const originals = readFileSync("phase45/sources.txt", "utf8").trim().split(/\s+/);
for (const hash of originals)
  assert.equal(
    createHash("sha256")
      .update(readFileSync("/raw/" + hash))
      .digest("hex"),
    hash,
  );
Bun.serve({
  hostname: "127.0.0.1",
  port: 19078,
  fetch(req) {
    const id = new URL(req.url).pathname.slice(1);
    if (!originals.includes(id)) return new Response(null, { status: 404 });
    return new Response(Bun.file("/raw/" + id));
  },
});
console.log("ready");
