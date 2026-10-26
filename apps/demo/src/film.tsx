import { Clip, Film, Track, Transition } from "@tongue-core/film";
import { launch, whoosh } from "./assets.ts";
import { dana, otherSites } from "./clients.ts";
import { oakline, type SiteKit } from "./kit.ts";
import { arrive } from "./motion.ts";
import { segments, vo } from "./narration.ts";
import Ask from "./scenes/ask.tsx";
import Message from "./scenes/message.tsx";
import Site from "./scenes/site.tsx";
import { ProgressLine } from "./ui/progress-line.tsx";

// The showcase: a 35-second launch video for Heysegment Sites.
//
//   main     cold open (earlier footage, trimmed, double speed) ─fade─ ask ─morph─ site ─morph─ message
//   overlay  a progress line over the narrated part (an inline clip)
//   voice    the narration, placed after the cold open
//   sfx      a whoosh into the first scene
//
// The kit is the business the agent builds for: `launchFilm(trattoria)` is the same film made for
// a restaurant, with no scene code changed.

const prompt = "Use Heysegment to go analyze these five websites, find the best images from each site, and then build out a beautiful, high-converting homepage for each business.";
/** The cold open: 6 s of footage at double speed. */
const coldOpen = { in: 19, out: 25, speed: 2 };
const narrationStarts = ((coldOpen.out - coldOpen.in) / coldOpen.speed) * 30;

/** The film for one business. */
export const launchFilm = (kit: SiteKit) => (
  <Film width={1920} height={1080} fps={30} background="#111214" kit={kit}>
    <Track id="main">
      <Clip video={launch} in={coldOpen.in} out={coldOpen.out} speed={coldOpen.speed} id="cold-open" />
      <Transition.Fade frames={18} />
      <Clip scene={Ask} props={{ voice: segments.ask, prompt, others: otherSites }} id="ask" />
      <Transition.Morph frames={26} ease="glide" others={{ exit: "fade", enter: arrive, stagger: 2 }} />
      <Clip scene={Site} props={{ voice: segments.site, lead: dana, others: otherSites }} id="site" />
      <Transition.Morph frames={20} ease="snap" others={{ exit: "recede", enter: "fade" }} />
      <Clip scene={Message} props={{ voice: segments.message }} id="message" />
    </Track>
    <Track id="overlay">
      <Clip from={narrationStarts} duration={vo.frames} opacity={0.9} id="progress">
        <ProgressLine frames={vo.frames} color={kit.colors.accent} />
      </Clip>
    </Track>
    <Track id="voice">
      <Clip voice={vo} from={narrationStarts} id="narration" />
    </Track>
    <Track id="sfx">
      <Clip audio={whoosh} from={narrationStarts - 12} out={0.9} gain={-10} fadeOut={8} id="whoosh" />
    </Track>
  </Film>
);

export default launchFilm(oakline);
