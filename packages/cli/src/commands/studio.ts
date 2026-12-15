import { rendererFlags, withRenderer } from "../renderer.ts";
import { studioServer } from "@tongue-core/sdk";
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";

export const studio = Command.make("studio", { ...rendererFlags,
  project: Argument.String("project").pipe(Argument.withDescription("The film project (a folder with tongue.json); default: here"), Argument.optional),
  remote: Flag.String("remote").pipe(Flag.withDescription("Open a build served anywhere (its folder's URL) instead of a project"), Flag.optional),
  port: Flag.Int("port").pipe(Flag.withDescription("Port to serve on"), Flag.withDefault(4420)),
  host: Flag.String("host").pipe(Flag.withDescription("Interface to listen on (0.0.0.0 opens it to the network)"), Flag.withDefault("127.0.0.1")),
  noWatch: Flag.Boolean("no-watch").pipe(Flag.withDescription("Don't rebuild when the project changes"), Flag.withDefault(false)),
}, Effect.fn("studio")(function* ({ project, remote, port, host, noWatch }) {
  const url = Option.getOrUndefined(remote);
  yield* studioServer(url === undefined ? Option.getOrElse(project, () => ".") : null, {
    port, hostname: host, watch: !noWatch, log: (line) => console.error(line), ...(url === undefined ? {} : { remote: url }),
  });
}, withRenderer)).pipe(
  Command.withDescription("Open the studio: the film, timeline and local annotations in the browser. A project is rebuilt and reloaded on every edit; --remote opens a build served anywhere."),
);
