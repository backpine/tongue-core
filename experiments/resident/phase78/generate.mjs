import { writeFileSync, copyFileSync, mkdirSync, readFileSync } from "node:fs";
import catalog from "./catalog.mjs";
import { score } from "./score.mjs";
const read = (p) => readFileSync(p, "utf8");
const hashes = read("phase45/sources.txt").trim().split(/\s+/);
const keys = {
  camera: "5994",
  subject: "d4d5",
  orbit: "dac9",
  signal: "9705",
  dial: "c578",
  iris: "0588",
  voice: "41be",
};
function pinned(key) {
  const hash = hashes.find((h) => h.startsWith(keys[key]));
  if (!hash) throw Error(key);
  return (
    (key === "voice" ? "audio" : "video") +
    '("http://127.0.0.1:19078/' +
    hash +
    '", {name:"' +
    key +
    '",sha256:"' +
    hash +
    '"' +
    (key === "voice" ? "" : ",maxSize:1920") +
    "})"
  );
}
export function generate(s, dir) {
  mkdirSync(dir, { recursive: true });
  const write = (p, text) => writeFileSync(dir + "/" + p, text);
  write("package.json", '{"private":true,"type":"module"}');
  copyFileSync("films/flight/assets/fonts/Inter.woff2", dir + "/Inter.woff2");
  score(dir + "/mix.wav", s.frames, s.number);
  const voice = s.type === "Voice",
    cuts = s.key === "cuts";
  write(
    "assets.ts",
    `import {audio,font,${s.assets.length ? "video," : ""}type VideoAsset} from "@tongue-core/film";
export const category:string=${JSON.stringify(s.type)},id:string=${JSON.stringify(s.key)},length=${s.frames};
export const face=font("Inter.woff2"),mix=audio("mix.wav",{name:"mix"});
export const sources:Record<string,VideoAsset>={${s.assets.map((k) => k + ":" + pinned(k)).join(",")}};
${voice ? "export const mic=" + pinned("voice") + ";" : ""}`,
  );
  const modes = [...new Set(catalog.map((c) => c.type))];
  const library = modes
    .map((m) => 'if(category==="' + m + '"){\n' + read("phase78/studio/" + m.toLowerCase() + ".inc") + "\n}")
    .join(" else ");
  write(
    "scene.tsx",
    read("phase78/studio/layout.tsx").replace("// SCENE", () => library),
  );
  const sequence =
    s.key === "cuts"
      ? `<Clip video={sources["dial"]!} in={0} out={2} id="one"/><Transition.Push frames={18}/><Clip video={sources["signal"]!} in={0} out={2} id="two"/><Transition.Dissolve frames={18}/><Clip video={sources["orbit"]!} in={0} out={2} id="three"/>`
      : '<Clip scene={Picture} props={{}} id="canvas"/>';
  write(
    "film.tsx",
    `import {Clip,Track,Film${cuts ? ",Transition" : ""}} from "@tongue-core/film";
import {mix${cuts ? ",sources" : voice ? ",mic" : ""}} from "./assets.ts";
${cuts ? "" : 'import Picture from "./scene.tsx";'}
export default <Film width={1920} height={1080} fps={30} background="#12141b">
<Track id="art">${sequence}</Track>
<Track id="music"><Clip audio={mix} from={0} gain={${voice ? -18 : -1}} fadeIn={2} fadeOut={6} id="stereo" /></Track>
${voice ? '<Track id="microphone"><Clip audio={mic} from={0} gain={10} id="speech" /></Track>' : ""}
</Film>;`,
  );
}
