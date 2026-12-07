import { Schema } from "effect";

export const Finite = Schema.Finite;
export const Positive = Finite.check(Schema.isGreaterThan(0));
export const Dimension = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4096 }));
export const Unit = Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
export const Nonnegative = Finite.check(Schema.isGreaterThanOrEqualTo(0));
export const Name = Schema.String.check(Schema.isMinLength(1));
export const Color = Schema.String.check(Schema.isPattern(/^#[\da-f]{6}([\da-f]{2})?$/i));
export const Point = Schema.Tuple([Unit, Unit]);
export const Extent = Positive.check(Schema.isLessThanOrEqualTo(8192));
export const Fit = Schema.Literals(["cover", "contain", "stretch"]);
export const Align = Schema.Literals(["left", "center", "right"]);
export const Blend = Schema.Literals(["multiply", "screen", "overlay"]);
export const Shadow = Schema.Struct({ x: Finite, y: Finite, blur: Nonnegative, color: Color });
export const Stroke = Schema.Struct({ color: Color, width: Positive });

const Paint = Schema.Union([
  Color,
  Schema.Struct({
    from: Point,
    to: Point,
    stops: Schema.Array(Schema.Tuple([Unit, Color])).check(Schema.isMinLength(2)),
  }),
]);

const style = {
  opacity: Schema.optionalKey(Unit),
  rotate: Schema.optionalKey(Finite),
  blend: Schema.optionalKey(Blend),
  shadow: Schema.optionalKey(Shadow),
};
const common = { id: Name, x: Finite, y: Finite, ...style };
const box = { width: Extent, height: Extent, radius: Schema.optionalKey(Nonnegative) };
const imageStyle = {
  fit: Schema.optionalKey(Fit),
  focal: Schema.optionalKey(Point),
  blur: Schema.optionalKey(Nonnegative),
  grayscale: Schema.optionalKey(Unit),
  saturate: Schema.optionalKey(Nonnegative),
};
const textStyle = {
  align: Schema.optionalKey(Align),
  leading: Schema.optionalKey(Positive),
  tracking: Schema.optionalKey(Finite),
  stroke: Schema.optionalKey(Stroke),
};
const Text = Schema.Struct({
  type: Schema.Literal("text"), ...common, ...textStyle,
  text: Schema.String, family: Name, size: Positive, fill: Color,
});
const Image = Schema.Struct({
  type: Schema.Literal("image"), ...common, ...box, ...imageStyle, src: Name,
});
const Rect = Schema.Struct({
  type: Schema.Literal("rect"), ...common, ...box, fill: Paint,
});
export const Layer = Schema.Union([Text, Image, Rect]).pipe(Schema.toTaggedUnion("type"));
const boxChanges = { width: Schema.optionalKey(Extent), height: Schema.optionalKey(Extent), radius: box.radius };
export const TextChanges = Schema.Struct({
  ...style, ...textStyle, text: Schema.optionalKey(Schema.String), family: Schema.optionalKey(Name),
  size: Schema.optionalKey(Positive), fill: Schema.optionalKey(Color),
});
export const ImageChanges = Schema.Struct({ ...style, ...boxChanges, ...imageStyle, src: Schema.optionalKey(Name) });
export const RectChanges = Schema.Struct({ ...style, ...boxChanges, fill: Schema.optionalKey(Paint) });

export const Scene = Schema.Struct({
  version: Schema.Literal(1),
  width: Dimension,
  height: Dimension,
  background: Schema.optionalKey(Color),
  fonts: Schema.optionalKey(Schema.Record(Schema.String, Name)),
  layers: Schema.Array(Layer),
});

export type Scene = typeof Scene.Type;
export type Layer = typeof Layer.Type;
export type ImageLayer = typeof Image.Type;
export type TextLayer = typeof Text.Type;
export type Paint = typeof Paint.Type;

export const strict = { onExcessProperty: "error", errors: "all" } satisfies NonNullable<Parameters<typeof Schema.decodeUnknownSync>[1]>;
const decode = Schema.decodeUnknownSync(Scene, strict);
export const decodeSceneFile = Schema.decodeUnknownSync(Schema.fromJsonString(Scene), strict);
export const encodeScene = Schema.encodeSync(Schema.fromJsonString(Scene, { space: 2 }));

export function parseScene(input: unknown): Scene {
  return validateScene(decode(input));
}

export function validateScene(scene: Scene): Scene {
  const ids = new Set<string>();
  for (const layer of scene.layers) {
    if (ids.has(layer.id)) throw new Error(`Duplicate layer id: ${layer.id}`);
    ids.add(layer.id);
    if (layer.type === "rect" && typeof layer.fill !== "string") {
      const { from, to, stops } = layer.fill;
      if (from[0] === to[0] && from[1] === to[1]) throw new Error(`Gradient endpoints coincide: ${layer.id}`);
      let last = -1;
      for (const [offset] of stops) {
        if (offset < last) throw new Error(`Gradient stops must be ordered: ${layer.id}`);
        last = offset;
      }
    }
  }
  return scene;
}
