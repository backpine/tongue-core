import { basename, join, resolve } from "node:path";
import { Effect, FileSystem, Predicate } from "effect";
import { Argument, Command } from "effect/cli";
import { cliVersion } from "../version.ts";
import { report } from "../root.ts";

// `tongue init`: what a folder needs to hold films. Never overwrites: it writes what is missing
// and says what to change in what is there.

const STARTER = `import { Center, Clip, Fill, Film, scene, Stage, t, Track, Transition } from "@tongue/film";

// A starting point: two scenes joined by a fade. Preview it with \`tongue dev film.tsx\`, check it
// with \`tongue check film.tsx\`, render it with \`tongue render film.tsx\`.
// Text needs a font: \`const inter = font("fonts/Inter.ttf")\`, then style={{ fontFamily: inter }}.

const Card = scene({
  name: "card",
  props: { color: t.color() },
  duration: 60,
  render: ({ color }) => (
    <Stage>
      <Fill color="#101114" />
      <Center>
        <div style={{ width: 420, height: 260, borderRadius: 32, background: color }} />
      </Center>
    </Stage>
  ),
});

export default (
  <Film width={1920} height={1080} fps={30}>
    <Track id="main">
      <Clip scene={Card} props={{ color: "#f0a64a" }} />
      <Transition.Fade frames={15} />
      <Clip scene={Card} props={{ color: "#4a8af0" }} />
    </Track>
  </Film>
);
`;

const TSCONFIG = `{
  "compilerOptions": {
    "target": "ESNext",
    "module": "Preserve",
    "moduleResolution": "bundler",
    "strict": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "jsx": "react-jsx",
    "jsxImportSource": "@tongue/film"
  }
}
`;

export const init = Command.make("init", {
  dir: Argument.String("dir").pipe(Argument.withDescription("The folder (default: here)"), Argument.withDefault(".")),
}, Effect.fn("init")(function* ({ dir }) {
  const fs = yield* FileSystem.FileSystem;
  const root = resolve(dir);
  const version = yield* Effect.promise(cliVersion);
  yield* fs.makeDirectory(root, { recursive: true });
  const written: Array<string> = [];
  const todo: Array<string> = [];
  const writeIfMissing = Effect.fn("writeIfMissing")(function* (name: string, content: string) {
    const file = join(root, name);
    if (yield* fs.exists(file)) return false;
    yield* fs.writeFileString(file, content);
    written.push(name);
    return true;
  });

  const pkg = { name: basename(root).toLowerCase().replace(/[^a-z0-9-]+/g, "-"), private: true, type: "module", dependencies: { "@tongue/film": version }, devDependencies: { "@tongue/cli": version } };
  if (!(yield* writeIfMissing("package.json", `${JSON.stringify(pkg, null, 2)}\n`))) {
    const text = yield* fs.readFileString(join(root, "package.json"));
    if (!text.includes("@tongue/film")) todo.push(`add @tongue/film to package.json (bun add @tongue/film@${version})`);
  }
  if (!(yield* writeIfMissing("tsconfig.json", TSCONFIG))) {
    const text = yield* fs.readFileString(join(root, "tsconfig.json"));
    const parsed: unknown = yield* Effect.try({ try: (): unknown => JSON.parse(text), catch: () => null }).pipe(Effect.orElseSucceed(() => null));
    const options = Predicate.isObject(parsed) ? parsed["compilerOptions"] : undefined;
    const source = Predicate.isObject(options) ? options["jsxImportSource"] : undefined;
    if (source !== "@tongue/film") todo.push(`set "jsx": "react-jsx" and "jsxImportSource": "@tongue/film" in tsconfig.json's compilerOptions`);
  }
  yield* writeIfMissing("film.tsx", STARTER);
  const ignore = join(root, ".gitignore");
  const ignored = (yield* fs.exists(ignore)) ? yield* fs.readFileString(ignore) : "";
  const missing = [".tongue", "out", "node_modules"].filter((line) => !ignored.split("\n").includes(line));
  if (missing.length) {
    yield* fs.writeFileString(ignore, `${ignored}${ignored && !ignored.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
    written.push(".gitignore");
  }
  const text = [
    written.length ? `Wrote ${written.join(", ")} in ${root}` : `${root} already has what a film needs`,
    ...todo.map((t) => `To do: ${t}`),
    "Next: bun install, then tongue dev film.tsx",
  ].join("\n");
  yield* report({ root, written, todo }, text);
})).pipe(
  Command.withDescription("Set a folder up for films: package.json, tsconfig.json (JSX for Tongue), a starter film.tsx."),
);
