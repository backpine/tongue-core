import { environment, model } from "../src/assets.ts";
import { Light, Look, Shape, Text } from "../src/markup.ts";
import { reveal } from "../src/motion.ts";
import type { Timed, Vec3 } from "../src/motion.ts";

export const bottle = model("matrix-support");
export const watch = model("chronograph");
export const chair = model("velvet-chair");
export const car = model("toy-coupe");
export const lamp = model("iridescent-lamp");
export const hurricane = model("hurricane");
export const studio = environment("softbox");
export const dawn = environment("dawn");
export const workshop = environment("workshop");

export function Softbox({ at, tint = "#fff1db", strength = 5, size = [2.2, 2.8] }: {
  readonly at: Timed<Vec3>; readonly tint?: string; readonly strength?: Timed<number>; readonly size?: readonly [number, number];
}) {
  return <Light type="softbox" at={at} target={[0, 0.85, 0]} color={tint} intensity={strength} size={size} />;
}

export function Sun({ at = [-3, 6, 2.3], tint = "#fff1d2", strength = 2.35 }: {
  readonly at?: Timed<Vec3>; readonly tint?: string; readonly strength?: Timed<number>;
}) {
  return <Light type="sun" at={at} target={[0, 0.4, 0]} color={tint} intensity={strength} shadow />;
}

export function Pearl({ reflection, rotation = 12 }: { readonly reflection?: number; readonly rotation?: Timed<number> }) {
  return <>
    <Look environment={studio} backdrop="#fbf4e9" horizon="#cfc4b4" floor="#ccbead"
      exposure={0.86} ambient={0.86} haze={0.086} grain={0.017} bloom={0.08} reflection={reflection} environmentYaw={rotation} />
    <Sun strength={2.35} />
    <Softbox at={[2.4, 2.6, 0.3]} tint="#fff9ef" strength={3.2} />
    <Softbox at={[0.1, 1.3, -3]} strength={5.5} size={[4, 2.2]} />
  </>;
}

export function Cinder({ reflection, rotation = 35 }: { readonly reflection?: number; readonly rotation?: Timed<number> }) {
  return <>
    <Look environment={dawn} backdrop="#382016" horizon="#170d0a" floor="#21160f" exposure={0.93}
      ambient={0.5} haze={0.04} bloom={0.13} grain={0.026} reflection={reflection} environmentYaw={rotation} />
    <Sun tint="#ffd7a0" strength={1.36} at={[-2, 4, 3]} />
    <Softbox at={[-2.7, 2.5, 0.15]} tint="#ffce97" strength={7.6} size={[1.6, 3.5]} />
    <Softbox at={[2.4, 1.4, -2.6]} tint="#ffc373" strength={10} size={[2, 3]} />
    <Softbox at={[0.5, 2, 3.4]} tint="#fce9d1" strength={2.1} size={[2.7, 2]} />
  </>;
}

export function Night({ reflection, rotation = -55 }: { readonly reflection?: number; readonly rotation?: Timed<number> }) {
  return <>
    <Look environment={studio} backdrop="#1c2937" horizon="#111821" floor="#0d1621" exposure={0.89}
      ambient={0.62} haze={0.069} bloom={0.24} grain={0.023} reflection={reflection} environmentYaw={rotation} />
    <Sun tint="#c3ddff" strength={1.2} at={[-3, 4, 2]} />
    <Softbox at={[-2.2, 2.3, 0.6]} tint="#8ecdff" strength={7.5} size={[0.75, 3]} />
    <Softbox at={[2.3, 1.4, -1.4]} tint="#b7d6ff" strength={11} size={[2.5, 0.65]} />
    <Softbox at={[0.5, 2.6, 3]} tint="#f1f4ff" strength={3.5} />
  </>;
}

export function Meadow({ reflection, rotation = 100 }: { readonly reflection?: number; readonly rotation?: Timed<number> }) {
  return <>
    <Look environment={dawn} backdrop="#526663" horizon="#303e3c" floor="#344640" exposure={0.92}
      ambient={0.9} haze={0.08} grain={0.022} bloom={0.11} reflection={reflection} environmentYaw={rotation} />
    <Sun tint="#ffe4b2" strength={2.4} at={[-3, 5, 0.15]} />
    <Softbox at={[2.3, 2.6, 1.5]} tint="#c4e8e4" strength={4.5} />
    <Softbox at={[-1.3, 2.2, -2.5]} tint="#ffe3a9" strength={7} />
  </>;
}

export function Plinth({ diameter = 2.4, height = 0.2, color = "#baa98f", position }: {
  readonly diameter?: number; readonly height?: number; readonly color?: string; readonly position?: Vec3;
}) {
  return <Shape geometry="cylinder" size={[diameter, height, diameter]} position={position ?? [0, height / 2 - 0.003, 0]}
    material={{ color, roughness: 0.5, metalness: 0.22 }} shadows />;
}

export function Title({ title, detail, dark, center, y = 0.68, size = 0.104, font = "serif" }: {
  readonly title: string; readonly detail?: string; readonly dark?: boolean; readonly center?: boolean;
  readonly y?: number; readonly size?: number; readonly font?: "serif" | "sans" | "mono";
}) {
  return <Text title={title} detail={detail} x={center ? 0.5 : 0.075} y={y} align={center ? "center" : "left"}
    size={size} font={font} color={dark ? "#211a14" : "#fff2db"} accent={dark ? "#493725" : "#f3d3a6"} opacity={reveal(0.1, 0.55)} />;
}
