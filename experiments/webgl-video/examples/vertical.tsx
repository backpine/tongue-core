import { Camera, Dust, Model, Ripples, Shape, Shot, Text } from "../src/markup.ts";
import { keys, orbit, pan, path, reveal } from "../src/motion.ts";
import { shot } from "../src/plan.ts";
import { bottle, Cinder, Meadow, Pearl, Plinth } from "./rigs.tsx";

export const verticalShots = [
  shot(<Shot id="vertical-amber-descent" seconds={2.5}>
    <Cinder reflection={0.31} />
    <Camera at={orbit({ from: -21, to: 8, radius: [4.7, 4.2], height: [1.17, 1.13] })}
      target={[0, 1.08, 0]} shift={[0, -0.07]} fov={34} aperture={0.023} />
    <Model asset={bottle} size={1.83} position={path([0, [0, 0.43, 0]], [1.34, [0, 0.01, 0]], [2.5, [0, 0, 0]])}
      rotation={pan([0, -26, -8], [0, 0, 0])} />
    <Dust color="#ffcea1" count={46} extent={[2.7, 3, 3]} seed={64} />
    <Text title="Matrix Support" detail="DESBIO" x={0.5} y={0.115} align="center" font="serif"
      color="#fff1da" accent="#d3b48b" size={0.125} opacity={reveal(0.13, 0.57)} />
  </Shot>),
  shot(<Shot id="vertical-label-macro" seconds={2.05} dissolve={0.19}>
    <Pearl />
    <Camera at={orbit({ from: -33, to: 23, radius: [1.83, 1.56], height: [1.64, 0.86] })}
      target={pan([0, 1.47, 0], [0, 0.79, 0])} focus={[0, 0.93, 0.24]} fov={32} aperture={0.032} />
    <Model asset={bottle} size={1.85} />
  </Shot>),
  shot(<Shot id="vertical-drop-and-ripple" seconds={2.25}>
    <Meadow reflection={0.33} />
    <Camera at={pan([0.48, 0.91, 2.89], [0.15, 0.99, 2.51])}
      target={pan([0, 0.81, 0.1], [0, 0.49, 0.1])} fov={36} aperture={0.025} shutter={0.8} />
    <Model asset={bottle} size={1.65} position={[-0.39, 0, -0.54]} />
    <Shape geometry="sphere" size={[0.13, 0.18, 0.13]}
      position={path([0, [0.24, 1.26, 0.36]], [0.85, [0.24, 0.83, 0.36]], [1.02, [0.24, 0.045, 0.36]])}
      scale={keys([0, 0.7], [0.98, 1], [1.055, 0.01])}
      material={{ color: "#ffd18b", transmission: 0.87, ior: 1.333, thickness: 0.16, roughness: 0.04 }} />
    <Ripples at={[0.24, 0.011, 0.36]} start={0.99} radius={0.64} color="#cde4d4" count={6} />
  </Shot>),
  shot(<Shot id="vertical-amber-portrait" seconds={2.55} dissolve={0.24}>
    <Cinder reflection={0.28} />
    <Camera at={orbit({ from: 15, to: 0, radius: [4.38, 4.06], height: [1.16, 1.35] })}
      target={[0, 1.03, 0]} fov={34} aperture={0.018} />
    <Plinth diameter={0.99} height={0.14} color="#5f3c27" />
    <Model asset={bottle} size={1.77} position={[0, 0.14, 0]} rotation={pan([0, -12, 0], [0, 0, 0])} />
    <Text title="Amber glass" detail="MATRIX SUPPORT  /  DESBIO" x={0.5} y={0.807} align="center"
      color="#ffe9ca" accent="#e3bb83" font="serif" size={0.114} opacity={reveal(0.23, 0.5)} />
  </Shot>),
];
