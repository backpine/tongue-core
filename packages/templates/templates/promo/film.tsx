import { Clip, Film, Track, Transition } from "@tongue-core/film";
import { aurora, dusk } from "./assets.ts";
import { look } from "./kit/brand.ts";
import Caption from "./scenes/caption.tsx";
import Intro from "./scenes/intro.tsx";
import LowerThird from "./scenes/lower-third.tsx";
import Outro from "./scenes/outro.tsx";

// The timeline. "base" plays the title card, the footage, a still and the end card; "titles"
// draws over it: a lower third during the footage, a quote over the still. 12.5 s at 30 fps.

export default (
  <Film width={1920} height={1080} fps={30} background="#0b0d17" kit={look}>
    <Track id="base">
      <Clip scene={Intro} props={{ kicker: "Introducing", title: "Northern Light Tours" }} />
      <Transition.Wipe frames={15} direction="left" />
      <Clip video={aurora} in={0} out={4} />
      <Transition.Fade frames={12} />
      <Clip image={dusk} duration={90} />
      <Transition.Fade frames={15} />
      <Clip scene={Outro} props={{ headline: "Book your night", url: "northernlight.example" }} />
    </Track>
    <Track id="titles">
      <Clip scene={LowerThird} from={95} props={{ label: "Tonight", title: "Clear skies over the fjord" }} />
      <Clip scene={Caption} from={205} props={{ quote: "The sky moved like it was breathing.", credit: "a guest, last March" }} />
    </Track>
  </Film>
);
