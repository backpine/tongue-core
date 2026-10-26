import { Clip, Film, Track, Transition } from "@tongue-core/film";
import Outro from "./scenes/outro.tsx";
import Title from "./scenes/title.tsx";

// The timeline: a title, then the outro, joined by a crossfade. 5 seconds at 30 fps.

export default (
  <Film width={1920} height={1080} fps={30} background="#0f1115">
    <Track id="main">
      <Clip scene={Title} props={{ headline: "Your film starts here", subline: "Edit film.tsx and the scenes, then look with tongue stills" }} />
      <Transition.Fade frames={15} />
      <Clip scene={Outro} props={{ line: "Made with Tongue" }} />
    </Track>
  </Film>
);
