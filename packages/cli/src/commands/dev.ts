import { devServer } from "@tongue/sdk";
import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { filmArgument } from "../arguments.ts";

export const dev = Command.make("dev", {
  film: filmArgument,
  port: Flag.Int("port").pipe(Flag.withDescription("Port to serve on"), Flag.withDefault(4410)),
  host: Flag.String("host").pipe(Flag.withDescription("Interface to listen on"), Flag.withDefault("0.0.0.0")),
}, Effect.fn("dev")(function* ({ film, port, host }) {
  yield* devServer(film, { port, hostname: host, log: (line) => console.error(line) });
})).pipe(
  Command.withDescription("Preview the film in the browser player; every edit rebuilds and reloads it."),
);
