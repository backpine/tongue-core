import { Effect } from "effect";
import { BackendUnavailable } from "@tongue-core/sdk";
import { installBackend } from "../install.ts";
import { backends } from "../backends/definitions.ts";
import { qualifiedProvider } from "../backends/provider.ts";

const { id, host } = backends.cpu;
const unavailable = (message: string) => new BackendUnavailable({ backend: id, message });
const install = Effect.fn("CPU.install")(function* (cache: string | undefined, refresh: boolean) {
  if (process.platform + "-" + process.arch !== host) return yield* unavailable("Requires Linux x86-64");
  return yield* qualifiedProvider("cpu", "cpu", yield* installBackend("cpu"), { cache, refresh });
}, Effect.mapError(e => unavailable(e.message)));

export const cpuRenderer = (cache?: string, refresh = false) => install(cache, refresh);
