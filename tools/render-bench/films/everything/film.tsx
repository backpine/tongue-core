import { Clip, Film, Track, Transition, voiceover } from "@tongue-core/film";
import { clip, music, texture, vfr, voice, whoosh } from "./assets.ts";
import { look } from "./kit/look.ts";
import transcript from "./lib/transcript.json";
import { AT, FOOTAGE, FPS, NARRATION_TAIL } from "./lib/timing.ts";
import Effects from "./scenes/effects.tsx";
import Grain from "./scenes/grain.tsx";
import Layout from "./scenes/layout.tsx";
import LowerThird from "./scenes/lower-third.tsx";
import MorphA from "./scenes/morph-a.tsx";
import MorphB from "./scenes/morph-b.tsx";
import Motion from "./scenes/motion.tsx";
import Narration from "./scenes/narration.tsx";
import Paths from "./scenes/paths.tsx";
import Pictures from "./scenes/pictures.tsx";
import Type from "./scenes/type.tsx";
import Walkthrough from "./scenes/walkthrough.tsx";

// The render benchmark's film: every kind of clip, transition, track and primitive Tongue has, in
// about 75 seconds, so one render exercises all of it (tools/render-bench/README.md).
//
//   main     six feature scenes ─ footage (fast, reversed, frozen, slow VFR) ─ a still ─ the
//            walkthrough ─ a morph pair ─ the narration; joined by every transition
//   overlay  a blended grain over everything
//   captions a lower third over the footage
//   voice    the narration, under its scene
//   music    a bed, faded in and out
//   sfx      a whoosh into the walkthrough, time-stretched

const narration = voiceover({ audio: voice, transcript, fps: FPS });
const length = AT.narration + narration.frames + NARRATION_TAIL;

export default (
  <Film width={1920} height={1080} fps={FPS} background="#000000" kit={look}>
    <Track id="main">
      <Clip scene={Type} id="type" />
      <Transition.Fade frames={12} />
      <Clip scene={Layout} id="layout" />
      <Transition.Wipe frames={15} direction="left" />
      <Clip scene={Effects} id="effects" />
      <Transition.Push frames={15} direction="up" ease="snap" />
      <Clip scene={Motion} id="motion" />
      <Transition.Dissolve frames={20} noise="cloud" />
      <Clip scene={Paths} id="paths" />
      <Transition.Dissolve frames={20} noise="ridged" size={0.6} edge="#ff9f43" />
      <Clip scene={Pictures} id="pictures" />
      <Transition.Wipe frames={12} direction="right" />
      <Clip video={clip} in={2} out={6} speed={2} id="fast" />
      <Transition.Fade frames={10} />
      <Clip video={clip} in={0} out={2} reverse fit="contain" id="reversed" />
      <Transition.Push frames={12} direction="left" />
      <Clip video={clip} in={5} freeze duration={FOOTAGE.frozen} id="frozen" />
      <Transition.Fade frames={8} />
      <Clip video={vfr} in={0} out={2} speed={0.5} id="slow" />
      <Transition.Wipe frames={12} direction="down" />
      <Clip image={texture} fit="cover" duration={FOOTAGE.still} id="still" />
      <Transition.Fade frames={10} />
      <Clip scene={Walkthrough} id="walkthrough" />
      <Transition.Morph frames={24} ease="glide" others={{ exit: "fade", enter: "rise", stagger: 2 }} />
      <Clip scene={MorphA} id="morph-a" />
      <Transition.Morph frames={26} ease="settle" others={{ exit: "recede", enter: "fade" }} />
      <Clip scene={MorphB} id="morph-b" />
      <Transition.Fade frames={10} />
      <Clip scene={Narration} props={{ voice: narration }} id="narration" />
    </Track>
    <Track id="overlay">
      <Clip scene={Grain} props={{ frames: length }} from={0} blend="overlay" opacity={0.35} id="grain" />
    </Track>
    <Track id="captions">
      <Clip scene={LowerThird} props={{ text: "Footage: fast, reversed, frozen, slow" }} from={AT.footage + 20} opacity={0.92} id="lower-third" />
    </Track>
    <Track id="voice">
      <Clip voice={narration} from={AT.narration} id="voiceover" />
    </Track>
    <Track id="music">
      <Clip audio={music} from={0} out={length / FPS} gain={-14} fadeIn={30} fadeOut={60} id="bed" />
    </Track>
    <Track id="sfx">
      <Clip audio={whoosh} from={AT.walkthrough - 18} speed={1.5} gain={-6} id="whoosh" />
    </Track>
  </Film>
);
