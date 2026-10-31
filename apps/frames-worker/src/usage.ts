/** What GET / says: everything an agent needs to render its first frame. */
export const USAGE = `tongue frames: render frames of a Tongue film (TSX) on Cloudflare.

Every request but this one needs  Authorization: Bearer <token>.

POST /render?at=0,120,site+30&scale=0.5      body: one TSX file (the film)
POST /render   content-type: application/json  {"files": {"film.tsx": "…", "scenes/a.tsx": "…"}, "entry": "film.tsx", "at": [0, "4s"], "scale": 0.5}
POST /render   content-type: application/json  {"build": {"build.json": "…", "film.json": "…", "scenes/hook.3f9a12c4d5e6.js": "…"}, "at": [0], "scale": 0.5}
  (a built project: what \`tongue build\` writes to dist/; every bundle is checked against film.json)
  -> one frame: image/png (headers x-tongue-frame, x-tongue-size)
  -> several (up to 24): JSON {frames: [{at, frame, size, png: <base64>}]}
POST /info     same body -> the plan: {width, height, fps, length, seconds, tracks: [{id, clips, transitions}], assets, warnings, videos}
GET  /library  the fonts, images, videos and audio a film can use

at:    a frame number, a time ("12.5s"), a clip id ("site") or a clip plus frames ("site+30")
scale: 0.05 to 1 of the film's size (default 0.5)
Errors are JSON {error: {phase, message, file?, detail?}}; phase is compile, build, load, film, assets, request, render or memory.

Everything in the film markup draws here: <Mask>, <MotionBlur>, blend, filters, perspective, corners,
strokes, shadows, font axes, <Transition.Dissolve>, <Clip blend>. An italic needs its own file in the
library: font("fraunces", { italic: "fraunces-italic" }).

Video clips show their poster here (or a placeholder when the library has no such video): a
Worker can't decode video. Audio plays no part in frames.

A film is a module whose default export is <Film>. Imports: "@tongue-core/film" and relative files only.

  import { Center, Clip, Fill, Film, font, scene, Show, Stage, t, Track } from "@tongue-core/film";

  const inter = font("inter");
  const Title = scene({
    name: "title",
    props: { text: t.string() },
    duration: 90,
    render: ({ text }) => (
      <Stage>
        <Fill color="#101114" />
        <Center>
          <Show from={10} enter="rise">
            <div style={{ fontFamily: inter, fontSize: 120, fontWeight: 700, color: "#f4efe6" }}>{text}</div>
          </Show>
        </Center>
      </Stage>
    ),
  });

  export default (
    <Film width={1920} height={1080} fps={30}>
      <Track id="main">
        <Clip scene={Title} props={{ text: "Hello" }} id="intro" />
      </Track>
    </Film>
  );
`;
