import { after, Camera, Center, Fill, Say, scene, Shot, Show, Stage, t } from "@tongue-core/film";
import { figtree } from "../assets.ts";
import { siteKit } from "../kit.ts";
import { drop, land, lift, pop } from "../motion.ts";
import { Lockup } from "../ui/lockup.tsx";
import { heysegment } from "../ui/theme.ts";

// "You can even instruct your agent to craft beautiful custom templates that match the business
//  owner's branding."
//
// The site's button grows into the whole frame; the words land as they are spoken; the Heysegment
// Sites lockup closes the film.

export default scene({
  name: "message",
  kit: siteKit,
  props: {
    voice: t.voice(),
    /** Frames the lockup holds after the last word (default 48). */
    hold: t.optional(t.number({ min: 0 })),
  },
  duration: ({ voice, hold }) => voice.frames + (hold ?? 48),
  keys: ["brand"],
  render: ({ voice }, kit) => {
    const c = kit.colors;
    const accent = { color: c.accent };
    const end = after(voice("branding").end, 4);
    return (
      <Stage style={{ fontFamily: figtree }}>
        <Fill morph="brand" color={`radial-gradient(circle at 50% 42%, ${c.primary} 0%, ${c.primary} 30%, ${c.deep} 100%)`} />
        <Camera drift={0.014}>
          <Shot at={0} />
        </Camera>
        <Center style={{ fontSize: 136, fontWeight: 800, lineHeight: 1.04, letterSpacing: -4, color: c.cream, padding: "0 150px" }}>
          <Say voice={voice} enter={land} exit={drop}>Instruct your <em style={accent}>agent</em></Say>
          <Say voice={voice} enter={land} exit={drop}>to craft <em style={accent}>beautiful</em></Say>
          <Say voice={voice} enter={land} exit={drop}><em style={accent}>custom</em> templates</Say>
          <Say voice={voice} enter={land} exit={drop}>that <em style={accent}>match</em></Say>
          <Say voice={voice} enter={land} exit={lift} until={end}>the business owner’s <em style={accent}>branding.</em></Say>
        </Center>
        <Fill color={heysegment.ink} from={after(end, 9)} enter="iris" />
        <Show from={after(end, 17)} enter={pop}>
          <Center>
            <Lockup height={150} />
          </Center>
        </Show>
      </Stage>
    );
  },
});
