import { Clip, Film, Track, Transition } from "@tongue-core/film";
import { dusk } from "./assets.ts";
import { look } from "./kit/brand.ts";
import Cta from "./scenes/cta.tsx";
import Hook from "./scenes/hook.tsx";
import Points from "./scenes/points.tsx";

// The timeline: hook, the points, the call to action. About 9 seconds at 30 fps.

export default (
  <Film width={1080} height={1920} fps={30} background="#17133b" kit={look}>
    <Track id="main">
      <Clip scene={Hook} props={{ lines: ["Three things", "every morning", "deserves"], highlight: "morning", photo: dusk }} />
      <Transition.Push frames={14} direction="up" />
      <Clip scene={Points} props={{ title: "Start with these", points: ["Light before screens", "Water before coffee", "Ten minutes outside"] }} />
      <Transition.Wipe frames={14} direction="up" />
      <Clip scene={Cta} props={{ action: "Save this for tomorrow", detail: "A new routine every Monday" }} />
    </Track>
  </Film>
);
