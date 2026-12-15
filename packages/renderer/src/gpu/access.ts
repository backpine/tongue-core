import { join } from "node:path";
import { Effect, FileSystem, Option } from "effect";

export const group = "tongue-render";
const helper = join(import.meta.dir, "../../bin/tongue-render-access");
const grant = "sudo '" + helper.replaceAll("'", "'\\''") + "' grant \"$(id -un)\"";

// Group files are advisory. Only opening the node proves access, including
// session ACLs, inherited permissions and the container's device policy.
export function deniedAccess(device: string, gid: number | undefined, active: number[], account: string, groups: string) {
  const candidates = groups.split("\n").map(line => line.split(":"))
    .filter(([name, , id]) => name === group || (id && Number(id) === gid));
  for (const [name, , id, members] of candidates) {
    if (account && members?.split(",").includes(account) && !active.includes(Number(id)))
      return { device, status: "refresh-session", message: "Start a new login session or reconnect SSH to activate " + name + " for " + device };
  }
  if (candidates.some(([, , id]) => active.includes(Number(id))) || (gid !== undefined && active.includes(gid)))
    return { device, status: "blocked", message: "Cannot open " + device + ". Check the device ACL, driver and container device mapping." };
  return { device, status: "permission-denied", command: grant,
    message: "Read/write access required on " + device + ". For local Tongue Renderer access, review and run " + grant + " then reconnect." };
}

export const canOpen = (device: string) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* Effect.isSuccess(fs.open(device, { flag: "r+" }).pipe(Effect.scoped));
});

export const gpuAccess = Effect.fn("AMD.access")(function* (pin?: string) {
  const fs = yield* FileSystem.FileSystem;
  const read = (path: string) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => ""));
  const entries = yield* fs.readDirectory("/dev/dri").pipe(Effect.orElseSucceed(() => []));
  const nodes = [];
  for (const name of entries.filter(n => /^renderD\d+$/.test(n)).sort()) {
    const device = join("/dev/dri", name);
    if (pin !== undefined && pin !== device) continue;
    if ((yield* read(join("/sys/class/drm", name, "device/vendor"))).trim() !== "0x1002") continue;
    if (yield* canOpen(device)) {
      nodes.push({ device, status: "ready", message: "Read/write access to " + device });
      continue;
    }
    const stat = yield* Effect.option(fs.stat(device));
    const gid = Option.getOrUndefined(Option.flatMap(stat, info => info.gid));
    const uid = String(process.getuid?.());
    const account = (yield* read("/etc/passwd")).split("\n").map(line => line.split(":")).find(parts => parts[2] === uid)?.[0];
    nodes.push(deniedAccess(device, gid, process.getgroups?.() ?? [], account ?? "", yield* read("/etc/group")));
  }
  return { name: "Tongue Renderer", group, nodes };
});
