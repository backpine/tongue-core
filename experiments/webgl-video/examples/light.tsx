import { Camera, Dust, Group, Light, Look, Model, Part, Shape, Shot, Text } from "../src/markup.ts";
import { keys, orbit, pan, path, reveal } from "../src/motion.ts";
import type { Timed, Vec3 } from "../src/motion.ts";
import { shot } from "../src/plan.ts";
import { Cinder, hurricane, lamp, Meadow, Night, Pearl, Plinth, Softbox, studio, Sun, Title, workshop } from "./rigs.tsx";

function Prism({ yaw = 0, floor = "#241c31", reflection }: {
  readonly yaw?: Timed<number>; readonly floor?: string; readonly reflection?: number;
}) {
  return <>
    <Look environment={studio} backdrop="#352b49" horizon="#1f1928" floor={floor} ambient={0.58}
      bloom={0.24} exposure={0.91} reflection={reflection} environmentYaw={yaw} haze={0.053} />
    <Sun at={[2, 5, 3]} tint="#f7d0ff" strength={1.24} />
    <Softbox at={[-2.1, 2.3, -0.26]} tint="#ff8fc3" strength={9.2} size={[0.5, 3.3]} />
    <Softbox at={[2.2, 1.67, -1.24]} tint="#93b5ff" strength={12.5} size={[0.8, 3.8]} />
    <Softbox at={[0, 2.65, 2.45]} tint="#fff2ee" strength={4.3} size={[2.4, 1.7]} />
  </>;
}

export const lampShots = [
  shot(<Shot id="lamp-chromatic-nocturne" seconds={2.55}>
    <Prism reflection={0.37} />
    <Camera at={orbit({ from: -17, to: 15, radius: [5.05, 4.55], height: [1.25, 1.42] })}
      target={[0, 1.18, 0]} fov={34} shift={[-0.19, 0]} aperture={0.02} />
    <Model asset={lamp} size={2.3} position={[0, 0.11, 0]} rotation={pan([0, -22, 0], [0, 7, 0])} />
    <Plinth diameter={1.5} height={0.11} color="#483450" />
    <Title title={"Chromatic\nnocturne"} detail="IRIDESCENT GLASS" size={0.132} y={0.43} />
  </Shot>),
  shot(<Shot id="lamp-thin-film-macro" seconds={2.2} dissolve={0.17}>
    <Prism yaw={keys([0, -128], [2.2, 75])} />
    <Camera at={orbit({ from: 28, to: 82, radius: [2.49, 1.99], height: [1.84, 1.52] })}
      target={[0, 1.37, 0]} fov={36} focus={[0, 1.28, 0.28]} aperture={0.037} />
    <Model asset={lamp} size={2.26} />
    <Softbox at={orbit({ from: -80, to: 67, radius: 2.2, height: 2.4 })} tint="#eafffb" strength={10} size={[0.29, 1.95]} />
  </Shot>),
  shot(<Shot id="lamp-chandelier-exploded" seconds={2.55}>
    <Pearl />
    <Camera at={orbit({ from: 33, to: 4, radius: [5.31, 5.02], height: [2.23, 1.87] })}
      target={pan([0, 1.16, 0], [0, 1.48, 0])} fov={36} aperture={0.018} />
    <Model asset={lamp} size={1.87}>
      <Part names={["lamp_transmission"]} position={path([0, [0, 0, 0]], [0.43, [0, 0, 0]], [2.3, [0.57, 0.62, 0]])}
        rotation={pan([0, 0, 0], [0, -30, -12])} />
      <Part names={["lamp_iridescence"]} position={path([0, [0, 0, 0]], [0.55, [0, 0, 0]], [2.3, [-0.55, 0.79, 0]])}
        rotation={pan([0, 0, 0], [0, 23, 14])} />
    </Model>
  </Shot>),
  shot(<Shot id="lamp-color-temperature" seconds={2.24}>
    <Look environment={workshop} backdrop="#635a57" horizon="#443b39" floor="#4e433f" bloom={0.19}
      exposure={0.84} ambient={0.56} haze={0.038} environmentYaw={40} />
    <Softbox at={[-2.4, 2.2, 0.3]} tint="#ffad63" strength={keys([0, 11], [2.24, 1.1])} />
    <Softbox at={[2.4, 2.17, 0.35]} tint="#87b9ff" strength={keys([0, 1.1], [2.24, 13])} />
    <Sun strength={1.08} />
    <Camera at={orbit({ from: -19, to: 17, radius: 4.17, height: [1.37, 1.71] })} target={[0, 1.09, 0]} fov={34} aperture={0.029} />
    <Model asset={lamp} size={2.22} />
  </Shot>),
  shot(<Shot id="lamp-halo-gallery" seconds={2.36} dissolve={0.2}>
    <Prism reflection={0.3} />
    <Camera at={orbit({ from: 9, to: -15, radius: [4.6, 4.14], height: [1.7, 1.21] })}
      target={[0, 1.28, 0]} fov={35} focus={[0, 1.15, 0]} aperture={0.033} />
    <Model asset={lamp} size={2.18} position={[0, 0.12, 0]} />
    <Plinth diameter={1.68} height={0.12} color="#553c5a" />
    <Shape geometry="torus" size={[1.22, 0.012, 0]} position={[0, 1.4, -1.08]} rotation={pan([4, -11, 0], [-12, 27, 0])}
      material={{ color: "#bac1ff", emission: 5.4, roughness: 0.22 }} />
    <Shape geometry="torus" size={[1.38, 0.009, 0]} position={[0, 1.4, -1.1]} rotation={pan([4, -11, 0], [-12, 27, 0])}
      material={{ color: "#ffa6c6", emission: 3.8, roughness: 0.24 }} />
  </Shot>),
  shot(<Shot id="lamp-spectrum-portrait" seconds={2.8} dissolve={0.19}>
    <Prism reflection={0.29} />
    <Camera at={orbit({ from: 19, to: 0, radius: [5.25, 5.02], height: [1.28, 1.45] })}
      target={[0, 1.25, 0]} fov={34} shift={[-0.23, 0]} aperture={0.02} />
    <Model asset={lamp} size={2.21} position={[0, 0.16, 0]} />
    <Plinth diameter={1.51} height={0.16} color="#473758" />
    <Text title={"SPECTRUM\nAFTER DARK"} detail="GLASS  /  THIN FILM" x={0.075} y={0.53} color="#fff0f6" accent="#e4c7ec"
      size={0.119} font="sans" opacity={reveal(0.28, 0.55)} />
  </Shot>),
];

function Wick({ at = [0, 0.87, 0], strength = 13 }: { readonly at?: Vec3; readonly strength?: number }) {
  return <Group position={beat => [at[0] + 0.023 * Math.sin(beat.sec * 9.1), at[1], at[2]]}
    rotation={beat => [3 * Math.sin(beat.sec * 12), 0, 6 * Math.sin(beat.sec * 8.2)]}>
    <Shape geometry="sphere" size={[0.073, 0.22, 0.058]} position={[0, 0.065, 0]}
      scale={beat => 0.92 + 0.13 * Math.sin(beat.sec * 11) + 0.08 * Math.sin(beat.sec * 19)}
      material={{ color: "#ff932d", emission: 8, roughness: 0.19 }} />
    <Shape geometry="sphere" size={[0.038, 0.115, 0.051]} position={[0, 0.018, 0.007]}
      material={{ color: "#ffe6ab", emission: 16, roughness: 0.25 }} />
    <Light type="point" at={[0, 0.08, 0]} color="#ffb060"
      intensity={beat => strength * (1 + 0.22 * Math.sin(beat.sec * 13.2) + 0.12 * Math.sin(beat.sec * 24.6))} />
  </Group>;
}

export const emberShots = [
  shot(<Shot id="ember-a-light-within" seconds={2.65}>
    <Cinder reflection={0.29} />
    <Camera at={orbit({ from: -22, to: 7, radius: [4.8, 4.22], height: [1.24, 1.44] })}
      target={[0, 1.02, 0]} fov={35} shift={[-0.19, 0]} aperture={0.026} />
    <Model asset={hurricane} size={2.22} position={[0, 0.15, 0]} />
    <Plinth diameter={1.75} height={0.15} color="#4f3225" />
    <Wick at={[0, 0.95, 0]} />
    <Title title={"A light\nwithin"} detail="VOLUME  /  TRANSMISSION" y={0.45} size={0.139} />
  </Shot>),
  shot(<Shot id="ember-glass-thickness" seconds={2.2} dissolve={0.2}>
    <Meadow />
    <Camera at={orbit({ from: 36, to: -12, radius: [2.61, 2.2], height: [1.72, 1.51] })}
      target={[0, 1.04, 0.11]} focus={[0.12, 1.08, 0.32]} fov={31} aperture={0.038} />
    <Model asset={hurricane} size={2.2} />
    <Softbox at={[0.76, 1.45, -1.3]} tint="#ffeaa6" strength={13} size={[0.34, 3.1]} />
  </Shot>),
  shot(<Shot id="ember-floating-sleeve" seconds={2.55}>
    <Night />
    <Camera at={orbit({ from: -19, to: 25, radius: [4.3, 4.02], height: [1.71, 2.02] })}
      target={pan([0, 1.02, 0], [0.2, 1.22, 0])} fov={37} aperture={0.026} />
    <Model asset={hurricane} size={1.84}>
      <Part names={["GlassHurricaneCandleHolder-glass"]}
        position={path([0, [0, 0, 0]], [0.55, [0, 0.05, 0]], [2.37, [0.47, 0.83, 0.09]])}
        rotation={pan([0, 0, 0], [0, 0, -17])} pivot={[0, 0.76, 0]} />
    </Model>
    <Wick at={[0, 0.78, 0]} strength={8} />
  </Shot>),
  shot(<Shot id="ember-window-shadow" seconds={2.28} dissolve={0.16}>
    <Look environment={workshop} backdrop="#53433b" horizon="#2a201b" floor="#3b2c23" exposure={0.86}
      ambient={0.39} bloom={0.17} haze={0.055} />
    <Sun at={pan([-3.8, 4, -2], [-2.75, 4, 0.8])} strength={2.56} tint="#ffdbad" />
    <Softbox at={[1.85, 1.9, -2]} tint="#ffd09e" strength={10} size={[2.5, 2.9]} />
    <Camera at={orbit({ from: 7, to: 39, radius: [4.1, 3.58], height: [1.26, 1.43] })}
      target={[0, 0.98, 0]} fov={35} aperture={0.03} />
    <Model asset={hurricane} size={2.1} />
    <Wick at={[0, 0.91, 0]} />
    <Group position={[-1.5, 0, -0.63]} rotation={[0, -13, 0]}>
      {[0, 1, 2, 3].map(index => <Shape geometry="box" size={[0.075, 3.25, 0.11]} position={[0, 1.65, -1.15 + index * 0.77]}
        material={{ color: "#5f422a", roughness: 0.65 }} shadows />)}
    </Group>
  </Shot>),
  shot(<Shot id="ember-dust-and-smoke" seconds={2.3}>
    <Cinder />
    <Camera at={orbit({ from: -31, to: -8, radius: [3.3, 2.86], height: [1.75, 1.93] })}
      target={[0, 1.2, 0]} focus={[0, 1.2, 0.44]} fov={37} aperture={0.038} />
    <Model asset={hurricane} size={1.97} />
    <Wick at={[0, 0.82, 0]} strength={14} />
    <Dust color="#ffbc71" count={123} size={0.012} seed={25} extent={[3.4, 3.4, 3.05]} drift={[0.09, 0.32, -0.1]} />
  </Shot>),
  shot(<Shot id="ember-afterglow" seconds={2.8} dissolve={0.26}>
    <Cinder reflection={0.33} />
    <Camera at={orbit({ from: 17, to: 0, radius: [5.0, 4.48], height: [1.32, 1.49] })}
      target={[0, 1.12, 0]} fov={34} shift={[-0.19, 0]} aperture={0.017} />
    <Plinth diameter={1.55} height={0.15} color="#624032" />
    <Model asset={hurricane} size={2.17} position={[0, 0.15, 0]} />
    <Wick at={[0, 1.01, 0]} strength={15} />
    <Title title="Afterglow" detail="HURRICANE GLASS STUDY" y={0.56} size={0.123} />
  </Shot>),
];
