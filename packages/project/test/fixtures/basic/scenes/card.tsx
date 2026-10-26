import { Center, Fill, scene, Stage, t } from "@tongue-core/film";
import { brand } from "../kit/brand.ts";
import { Headline } from "../kit/headline.tsx";

export default scene({
  name: "card",
  kit: brand,
  props: { line: t.string({ maxLength: 40 }), count: t.optional(t.number({ integer: true, min: 1 })) },
  duration: ({ line }) => 30 + line.length,
  keys: ["headline"],
  render: ({ line, count }, kit) => (
    <Stage>
      <Fill color={kit.colors.accent} />
      <Center>
        <Headline text={count === undefined ? line : `${count} × ${line}`} font={kit.fonts.display} color={kit.colors.ink} />
      </Center>
    </Stage>
  ),
});
