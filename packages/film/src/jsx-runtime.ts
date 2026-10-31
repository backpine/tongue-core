import type { ImageAsset, VideoAsset } from "./assets.ts";
import { isChild, node, type Child, type Node, type PropRecord } from "./markup/node.ts";
import type { Style } from "./style.ts";
import type { At } from "./time/at.ts";

// The automatic JSX runtime (`jsxImportSource: "@tongue-core/film"`). It builds plain nodes and never
// runs a component: components run later, while a frame is drawn, so they can read the time.

export const Fragment = Symbol.for("tongue.fragment");

const isRecord = (v: unknown): v is PropRecord => typeof v === "object" && v !== null && !Array.isArray(v);

function childrenOf(props: PropRecord): ReadonlyArray<Child> {
  const c = props["children"];
  if (c === undefined) return [];
  if (!isChild(c)) throw new TypeError("A JSX child must be markup, text, a number, a boolean or null.");
  return Array.isArray(c) ? c : [c];
}

export function jsx(type: unknown, props: unknown): Node {
  const record = isRecord(props) ? props : {};
  if (type === Fragment) return node({ kind: "fragment", children: childrenOf(record) });
  if (typeof type === "string") return node({ kind: "element", tag: type, props: record, children: childrenOf(record) });
  if (typeof type === "function") {
    const fn = type;
    const name = typeof fn.name === "string" && fn.name.length > 0 ? fn.name : "Component";
    return node({
      kind: "component",
      name,
      render: () => {
        const out: unknown = fn(record);
        if (!isChild(out)) throw new TypeError(`<${name}> returned something that is not markup.`);
        return out;
      },
    });
  }
  throw new TypeError("A JSX tag must be an element name or a component function.");
}

export const jsxs = jsx;

interface CommonProps {
  readonly id?: string;
  /** Elements with the same key in two clips (or before and after a change) travel between them. */
  readonly morph?: string;
  readonly style?: Style;
  /** Style while the pointer is over the element. */
  readonly hovered?: Style;
  /** Style while the pointer is clicking it. */
  readonly pressed?: Style;
  /** Draws the element onto any four-sided shape: its corners land on these points, in the order
   *  top left, top right, bottom right, bottom left, in its parent's coordinates. For textured faces
   *  of 3D objects. The element keeps its own size as its resolution, so size it about as large as
   *  it appears. Replaces `turn` and `tilt`. */
  readonly corners?: Corners;
  readonly children?: Child;
}

export type Corners = readonly [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]];

interface ImageProps extends CommonProps {
  readonly src: ImageAsset;
}

interface VideoProps extends CommonProps {
  readonly src: VideoAsset;
  /** When playback starts, in the scene's frames (default 0). */
  readonly start?: At;
  /** Seconds into the file to play from and to (default: the whole file). */
  readonly in?: number;
  readonly out?: number;
  readonly speed?: number;
  readonly reverse?: boolean;
  /** Start again from `in` after `out`. */
  readonly loop?: boolean;
  /** Hold the `in` frame. */
  readonly freeze?: boolean;
}

interface SvgProps extends CommonProps {
  /** "minX minY width height" */
  readonly viewBox: string;
}

interface PathProps {
  readonly d: string;
  /** A color, or "none". Default: the text color, or "none" when the path has a `stroke`. */
  readonly fill?: string;
  readonly fillRule?: "nonzero" | "evenodd";
  /** Draws the outline in this color. */
  readonly stroke?: string;
  /** In the svg's viewBox units (default 1). */
  readonly strokeWidth?: number;
  /** How open ends finish (default "butt"). */
  readonly strokeCap?: "butt" | "round" | "square";
  /** How corners turn (default "miter"). */
  readonly strokeJoin?: "miter" | "round" | "bevel";
  /** How much of the outline to draw, for lines that draw themselves: `0.4` is the first 40% of its
   *  length, `[0.2, 0.6]` the stretch between those fractions. Needs `stroke`. */
  readonly trim?: number | readonly [number, number];
}

export declare namespace JSX {
  type Element = Node;
  type ElementType = string | ((props: never) => Child);
  interface ElementChildrenAttribute {
    readonly children: unknown;
  }
  interface IntrinsicAttributes {
    readonly key?: string | number;
  }
  interface IntrinsicElements {
    readonly div: CommonProps;
    readonly section: CommonProps;
    readonly nav: CommonProps;
    readonly header: CommonProps;
    readonly footer: CommonProps;
    readonly main: CommonProps;
    readonly aside: CommonProps;
    readonly article: CommonProps;
    readonly button: CommonProps;
    readonly label: CommonProps;
    readonly ul: CommonProps;
    readonly li: CommonProps;
    readonly p: CommonProps;
    readonly h1: CommonProps;
    readonly h2: CommonProps;
    readonly h3: CommonProps;
    readonly span: CommonProps;
    readonly em: CommonProps;
    readonly strong: CommonProps;
    readonly b: CommonProps;
    readonly img: ImageProps;
    readonly video: VideoProps;
    readonly svg: SvgProps;
    readonly path: PathProps;
  }
}
