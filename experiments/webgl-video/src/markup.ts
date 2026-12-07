import type { EnvironmentAsset, ModelAsset } from "./assets.ts";
import type { Timed, Vec3 } from "./motion.ts";

export type Child = Node | readonly Child[] | null | false | undefined;
type Container = { readonly children?: Child };
type Transform = {
  readonly position?: Timed<Vec3>;
  readonly rotation?: Timed<Vec3>;
  readonly scale?: Timed<number>;
};
export type Material = {
  readonly color: string;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly transmission?: number;
  readonly ior?: number;
  readonly thickness?: number;
  readonly attenuation?: string;
  readonly emission?: number;
  readonly clearcoat?: number;
};

type FilmProps = Container & {
  readonly id: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly fps?: number;
  readonly score?: "amber" | "pulse" | "room" | "velocity" | "glass" | "ember";
};
type ShotProps = Container & {
  readonly id: string;
  readonly seconds: number;
  readonly dissolve?: number;
};
type CameraProps = {
  readonly at: Timed<Vec3>;
  readonly target: Timed<Vec3>;
  readonly fov?: Timed<number>;
  readonly roll?: Timed<number>;
  readonly focus?: Timed<Vec3>;
  readonly aperture?: number;
  readonly shutter?: number;
  readonly shift?: readonly [number, number];
};
type LookProps = {
  readonly environment: EnvironmentAsset;
  readonly backdrop: string;
  readonly floor: string;
  readonly horizon?: string;
  readonly exposure?: number;
  readonly ambient?: number;
  readonly environmentYaw?: Timed<number>;
  readonly roughness?: number;
  readonly reflection?: number;
  readonly bloom?: number;
  readonly vignette?: number;
  readonly grain?: number;
  readonly haze?: number;
};
type LightProps = {
  readonly type: "sun" | "softbox" | "point";
  readonly at: Timed<Vec3>;
  readonly target?: Vec3;
  readonly color: string;
  readonly intensity: Timed<number>;
  readonly size?: readonly [number, number];
  readonly shadow?: boolean;
};
type ModelProps = Transform & Container & {
  readonly asset: ModelAsset;
  readonly size: number;
  readonly orient?: Vec3;
  readonly anchor?: "floor" | "center";
  readonly omit?: readonly string[];
  readonly animation?: string;
  readonly speed?: number;
  readonly shadows?: boolean;
};
type PartProps = Transform & Container & {
  readonly names: readonly string[];
  readonly pivot?: Vec3;
};
type ShapeProps = Transform & {
  readonly geometry: "sphere" | "cylinder" | "capsule" | "ring" | "box" | "plane" | "torus";
  readonly size: Vec3;
  readonly material: Material;
  readonly shadows?: boolean;
};
type RipplesProps = {
  readonly at: Vec3;
  readonly color: string;
  readonly start?: number;
  readonly radius: number;
  readonly speed?: number;
  readonly count?: number;
};
type DustProps = {
  readonly color: string;
  readonly count: number;
  readonly size?: number;
  readonly seed?: number;
  readonly extent?: Vec3;
  readonly drift?: Vec3;
};
type TextProps = {
  readonly title: string;
  readonly detail?: string;
  readonly x: number;
  readonly y: number;
  readonly align?: "left" | "center" | "right";
  readonly color: string;
  readonly accent?: string;
  readonly font?: "serif" | "sans" | "mono";
  readonly size: number;
  readonly opacity?: Timed<number>;
};

type Element<K extends string, P> = { readonly kind: K; readonly props: P };
export type FilmNode = Element<"film", FilmProps>;
export type ShotNode = Element<"shot", ShotProps>;
export type CameraNode = Element<"camera", CameraProps>;
export type LookNode = Element<"look", LookProps>;
export type LightNode = Element<"light", LightProps>;
export type ModelNode = Element<"model", ModelProps>;
export type PartNode = Element<"part", PartProps>;
export type ShapeNode = Element<"shape", ShapeProps>;
export type GroupNode = Element<"group", Transform & Container>;
export type RipplesNode = Element<"ripples", RipplesProps>;
export type DustNode = Element<"dust", DustProps>;
export type TextNode = Element<"text", TextProps>;
export type ObjectNode = LightNode | ModelNode | ShapeNode | GroupNode | RipplesNode | DustNode;
export type Node = FilmNode | ShotNode | CameraNode | LookNode | ObjectNode | PartNode | TextNode;

export const Film = (props: FilmProps): FilmNode => ({ kind: "film", props });
export const Shot = (props: ShotProps): ShotNode => ({ kind: "shot", props });
export const Camera = (props: CameraProps): CameraNode => ({ kind: "camera", props });
export const Look = (props: LookProps): LookNode => ({ kind: "look", props });
export const Light = (props: LightProps): LightNode => ({ kind: "light", props });
export const Model = (props: ModelProps): ModelNode => ({ kind: "model", props });
export const Part = (props: PartProps): PartNode => ({ kind: "part", props });
export const Shape = (props: ShapeProps): ShapeNode => ({ kind: "shape", props });
export const Group = (props: Transform & Container): GroupNode => ({ kind: "group", props });
export const Ripples = (props: RipplesProps): RipplesNode => ({ kind: "ripples", props });
export const Dust = (props: DustProps): DustNode => ({ kind: "dust", props });
export const Text = (props: TextProps): TextNode => ({ kind: "text", props });
