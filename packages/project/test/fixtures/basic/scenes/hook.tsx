import { Center, Fill, scene, Show, Stage, t } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";
import { Headline } from "../kit/headline.tsx";

export default scene({
  name: "hook",
  kit: brand,
  props: { headline: t.string(), photo: t.image() },
  duration: 60,
  keys: ["headline"],
  render: ({ headline, photo }, kit) => (
    <Stage>
      <img src={photo} style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", objectFit: "cover" }} />
      <Fill color="rgba(0,0,0,0.4)" />
      <Center>
        <Show from={6} enter="rise">
          <Headline text={headline} font={kit.fonts.display} color={kit.colors.ink} />
        </Show>
      </Center>
    </Stage>
  ),
});
