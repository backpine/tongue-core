import { Camera, Dust, Group, Model, Part, Ripples, Shape, Shot } from "../src/markup.ts";
import { keys, orbit, pan, path, settle, smoother } from "../src/motion.ts";
import type { Timed, Vec3 } from "../src/motion.ts";
import { shot } from "../src/plan.ts";
import { bottle, Cinder, Meadow, Pearl, Plinth, Softbox, Title } from "./rigs.tsx";

function Dropper({ position = [0, 0, 0], rotation = [0, 0, 0], open = false }: {
  readonly position?: Timed<Vec3>; readonly rotation?: Timed<Vec3>; readonly open?: boolean;
}) {
  return <Model asset={bottle} size={1.86} position={position} rotation={rotation}>
    <Part names={["Ribbed collar", "Rubber bulb"]} pivot={[0, 1.43, 0]}
      position={open ? path([0, [0, 0, 0]], [0.58, [0, 0.11, 0]], [1.6, [0.31, 0.87, 0.16], settle]) : [0, 0, 0]}
      rotation={open ? path([0, [0, 0, 0]], [0.58, [0, -155, 0]], [1.6, [0, -210, -18]]) : [0, 0, 0]}>
      <Shape geometry="capsule" size={[0.055, 0.99, 0.055]} position={[0, -0.46, 0]}
        material={{ color: "#fff2d9", transmission: 0.96, thickness: 0.044, ior: 1.43, roughness: 0.07, attenuation: "#e4c39a" }} />
    </Part>
  </Model>;
}

export const matrixShots = [
  shot(<Shot id="matrix-gold-hour" seconds={2.65}>
    <Cinder reflection={0.32} />
    <Camera at={orbit({ from: -24, to: 6, radius: [4.8, 4.1], height: [1.52, 1.28] })}
      target={[0, 1.02, 0]} fov={36} shift={[-0.215, 0]} aperture={0.006} />
    <Dropper position={path([0, [0, 0.31, 0]], [1.35, [0, 0.035, 0], settle], [2.2, [0, 0, 0]])}
      rotation={path([0, [1, -16, -8]], [1.5, [0, 2, 1]], [2.6, [0, 0, 0]])} />
    <Dust color="#ffd1a0" count={76} seed={19} extent={[5, 2.7, 3]} />
    <Title title={"Matrix\nSupport"} detail="DESBIO  /  AMBER GLASS" y={0.42} size={0.127} />
  </Shot>),
  shot(<Shot id="matrix-thread-and-glass" seconds={2.35} dissolve={0.17}>
    <Pearl />
    <Camera at={orbit({ from: 31, to: 10, radius: [2.8, 2.55], height: [2.16, 2.44] })}
      target={pan([0, 1.43, 0], [0.16, 1.84, 0])} fov={36} focus={[0.08, 1.67, 0.22]} aperture={0.032} />
    <Dropper open />
  </Shot>),
  shot(<Shot id="matrix-liquid-suspension" seconds={2.15}>
    <Cinder />
    <Camera at={orbit({ from: -17, to: 12, radius: [1.86, 1.47], height: [1.46, 1.27] })}
      target={[0, 1.19, 0]} fov={36} focus={[0, 1.05, 0.09]} aperture={0.032} shutter={0.7} />
    <Shape geometry="capsule" size={[0.063, 0.62, 0.063]} position={[0, 1.5, 0]}
      material={{ color: "#ffeece", transmission: 0.94, thickness: 0.075, ior: 1.43, roughness: 0.08 }} />
    <Shape geometry="sphere" size={[0.16, 0.205, 0.16]} position={path([0, [0, 1.15, 0]], [0.85, [0, 1.11, 0]], [1.75, [0, 0.55, 0], smoother])}
      scale={keys([0, 0.31], [0.68, 1], [1.21, 0.88], [1.78, 1])}
      material={{ color: "#ffce82", transmission: 0.84, thickness: 0.18, ior: 1.333, roughness: 0.04, attenuation: "#c68137" }} />
    <Softbox at={[-0.3, 1.2, -1]} strength={12} tint="#ffc079" size={[0.4, 2]} />
  </Shot>),
  shot(<Shot id="matrix-water-contact" seconds={2.2}>
    <Meadow reflection={0.35} />
    <Camera at={orbit({ from: 10, to: -19, radius: [3.55, 3.15], height: [0.65, 0.91] })}
      target={[0, 0.46, 0.12]} fov={37} focus={[0.43, 0.18, 0.25]} shutter={0.76} aperture={0.018} />
    <Dropper position={[-0.54, 0, -0.54]} rotation={[0, 18, 0]} />
    <Shape geometry="sphere" size={[0.123, 0.166, 0.123]} position={path([0, [0.42, 1.56, 0.27]], [0.72, [0.42, 0.78, 0.27]], [0.92, [0.42, 0.027, 0.27]])}
      scale={keys([0, 1], [0.9, 1], [0.94, 0.01])} material={{ color: "#f3b66b", transmission: 0.8, clearcoat: 0.85, thickness: 0.13, ior: 1.333 }} />
    <Ripples at={[0.42, 0.007, 0.27]} start={0.91} radius={1.04} color="#d3e2cb" count={6} />
  </Shot>),
  shot(<Shot id="matrix-architecture" seconds={2.4} dissolve={0.21}>
    <Pearl />
    <Camera at={orbit({ from: -20, to: 14, radius: [5.8, 5.0], height: [2.17, 1.92] })}
      target={[0, 0.9, 0]} fov={36} shift={[-0.08, 0]} aperture={0.019} />
    <Group rotation={pan([0, -8, 0], [0, 7, 0])}>
      <Plinth diameter={2.05} height={0.21} color="#ccbda8" />
      <Plinth diameter={0.91} height={0.38} position={[-1.02, 0.19, -0.64]} />
      <Plinth diameter={0.81} height={0.12} position={[1.04, 0.06, 0.02]} />
      <Model asset={bottle} size={1.81} position={[0.04, 0.21, 0.02]} rotation={[0, -7, 0]} />
      <Model asset={bottle} size={1.45} position={[-1.02, 0.38, -0.64]} rotation={[0, 48, 0]} />
      <Model asset={bottle} size={1.55} position={[1.04, 0.12, 0.02]} rotation={[0, -41, 0]} />
    </Group>
  </Shot>),
  shot(<Shot id="matrix-final-portrait" seconds={2.8} dissolve={0.28}>
    <Cinder reflection={0.35} />
    <Camera at={orbit({ from: 13, to: 0, radius: [4.72, 4.1], height: [1.2, 1.23] })}
      target={[0, 0.98, 0]} fov={35} shift={[-0.21, 0]} aperture={0.009} />
    <Plinth diameter={1.32} height={0.14} color="#815033" />
    <Model asset={bottle} size={1.87} position={[0, 0.14, 0]} rotation={pan([0, -15, 0], [0, 0, 0])} />
    <Title title={"Matrix\nSupport"} detail="DESBIO" y={0.39} size={0.122} />
  </Shot>),
];
