import { Clip, Film, Track, Transition } from "@tongue-core/film";
import { hero, kitchen, tone } from "./assets.ts";
import { look } from "./kit/brand.ts";
import copy from "./lib/copy.json";
import Card from "./scenes/card.tsx";
import Hook from "./scenes/hook.tsx";

export default (
  <Film width={640} height={360} fps={30} background="#0e1116" kit={look} tail={6}>
    <Track id="main">
      <Clip scene={Hook} props={{ headline: copy.headline, photo: hero }} />
      <Transition.Morph frames={12} others={{ enter: "rise", exit: "fade", stagger: 2 }} />
      <Clip scene={Card} props={{ line: "a" }} id="card-one" />
      <Transition.Fade frames={8} />
      <Clip scene={Card} props={{ line: "bb", count: 2 }} id="card-two" />
      <Transition.Push frames={10} direction="up" ease="glide" />
      <Clip image={hero} duration={30} fit="contain" />
    </Track>
    <Track id="broll">
      <Clip video={kitchen} in={1} out={3} from={10} opacity={0.5} />
    </Track>
    <Track id="sound">
      <Clip audio={tone} in={0} out={2} gain={-6} fadeOut={10} />
    </Track>
  </Film>
);
