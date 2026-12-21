// Discover the default Metal device from the verified package. Both codecs
// must pass a real hardware round trip before this provider can open a film.
import { CString, dlopen, FFIType } from "bun:ffi";
import { release } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { BackendUnavailable } from "@tongue-core/sdk";
import { installBackend } from "../install.ts";
import { backends } from "../backends/definitions.ts";
import { qualifiedProvider, type DeviceOptions } from "../backends/provider.ts";

const unavailable = (message: string) => new BackendUnavailable({ backend: backends.apple.id, message });
export type AppleOptions = DeviceOptions;

function discover(bin: string) {
  const lib = dlopen(join(bin, "libtongue_apple.dylib"), { gpu_identity: { args: [], returns: FFIType.ptr } });
  try {
    const id = lib.symbols.gpu_identity();
    if (!id) throw new Error("No unified-memory Apple Metal device");
    return new CString(id).toString();
  } finally { lib.close(); }
}

const install = Effect.fn("Apple.install")(function* (options: AppleOptions) {
  if (process.platform + "-" + process.arch !== backends.apple.host) return yield* unavailable("Requires Apple silicon and native arm64 Bun");
  if (parseInt(release(), 10) < 23) return yield* unavailable("Requires macOS 14 or later");
  const installation = yield* installBackend("apple");
  const device = yield* Effect.try({ try: () => discover(installation.bin), catch: cause => unavailable(String(cause)) });
  if (options.device !== undefined && options.device !== device) return yield* unavailable("No Metal device at " + options.device);
  return yield* qualifiedProvider("apple", device, installation, options);
}, Effect.mapError(e => unavailable(e.message)));

export const appleRenderer = (options: AppleOptions = {}) => install(options);
