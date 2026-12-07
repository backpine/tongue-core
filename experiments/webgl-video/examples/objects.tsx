import { Camera, Dust, Group, Look, Model, Part, Shape, Shot, Text } from "../src/markup.ts";
import { keys, orbit, pan, path, reveal, settle } from "../src/motion.ts";
import type { Timed, Vec3 } from "../src/motion.ts";
import { shot } from "../src/plan.ts";
import { car, chair, Cinder, dawn, Meadow, Night, Pearl, Plinth, Softbox, studio, Sun, Title, watch } from "./rigs.tsx";

function Chronograph({ position = [0, 0, 0], rotation = [0, 0, 0], size = 1.75 }: {
  readonly position?: Timed<Vec3>; readonly rotation?: Timed<Vec3>; readonly size?: number;
}) {
  return <Model asset={watch} size={size} position={position} rotation={rotation} animation="Anim_0" speed={12} />;
}

export const watchShots = [
  shot(<Shot id="watch-blue-hour" seconds={2.35}>
    <Night />
    <Camera at={orbit({ from: -22, to: 12, radius: [4.3, 3.7], height: [1.44, 1.56] })}
      target={[0, 0.96, 0]} fov={35} shift={[-0.21, 0]} aperture={0.025} />
    <Chronograph position={[0, 0.12, 0]} rotation={[0, -7, 0]} />
    <Plinth diameter={1.6} height={0.12} color="#243449" />
    <Title title={"CHRONO\nGRAPH"} detail="CARBON  /  STEEL  /  GLASS" font="sans" y={0.36} size={0.155} />
  </Shot>),
  shot(<Shot id="watch-second-hand" seconds={2.05} dissolve={0.14}>
    <Night rotation={keys([0, -60], [2, 65])} />
    <Camera at={pan([-0.38, 1.5, 2.66], [0.23, 1.19, 2.24])} target={[0, 1.15, 0]}
      focus={[0, 1.1, 0.43]} fov={29} aperture={0.026} />
    <Chronograph rotation={[0, 9, -10]} />
  </Shot>),
  shot(<Shot id="watch-carbon-clasp" seconds={2.2}>
    <Pearl />
    <Camera at={orbit({ from: 156, to: 127, radius: [2.71, 2.38], height: [1.89, 1.54] })}
      target={[0, 0.82, 0]} fov={35} aperture={0.033} />
    <Chronograph rotation={[0, 0, -11]} />
  </Shot>),
  shot(<Shot id="watch-fall-and-catch" seconds={2.18}>
    <Night />
    <Camera at={orbit({ from: 32, to: -16, radius: [4.12, 3.66], height: [1.75, 1.24] })}
      target={[0, 1.23, 0]} fov={36} shutter={0.67} aperture={0.027} />
    <Chronograph position={path([0, [0, 0.94, 0]], [0.92, [0, 0.43, 0], settle], [2.18, [0, 0.29, 0]])}
      rotation={path([0, [-14, -29, 28]], [2.18, [0, 20, -7]])} />
    <Plinth height={0.25} diameter={1.42} color="#232f42" />
    <Dust color="#bbd6fa" count={79} size={0.013} extent={[4.4, 3.2, 3]} seed={85} />
  </Shot>),
  shot(<Shot id="watch-travelling-softbox" seconds={2.2} dissolve={0.17}>
    <Look environment={studio} backdrop="#252937" horizon="#0f1523" floor="#0d1320" grain={0.024}
      exposure={0.84} ambient={0.77} bloom={0.22} environmentYaw={keys([0, -159], [2.2, 35])} />
    <Softbox at={orbit({ from: -77, to: 65, radius: 2.67, height: 2.34 })} tint="#c4e1ff" strength={14} size={[0.47, 2.7]} />
    <Softbox at={[1, 2.4, -2]} tint="#ecb49d" strength={7} size={[1.6, 1.7]} />
    <Camera at={pan([0.75, 1.22, 3.2], [0.2, 1.36, 2.8])} target={[0, 1.03, 0]} fov={32} aperture={0.023} />
    <Chronograph position={[0, 0.13, 0]} />
  </Shot>),
  shot(<Shot id="watch-hours-of-light" seconds={2.62} dissolve={0.22}>
    <Night reflection={0.28} />
    <Camera at={orbit({ from: -6, to: 8, radius: [4.08, 3.73], height: 1.33 })}
      target={[0, 0.93, 0]} fov={36} shift={[-0.19, 0]} aperture={0.015} />
    <Chronograph position={[0, 0.18, 0]} />
    <Plinth height={0.18} diameter={1.4} color="#29374b" />
    <Title title="Hours of light" detail="A CHRONOGRAPH STUDY" y={0.66} size={0.10} />
  </Shot>),
];

function Louvers() {
  return <Group position={[0, 0, -1.75]} rotation={[0, -13, 0]}>
    {Array.from({ length: 16 }, (_, index) => <Shape geometry="box" size={[0.085, 4, 0.19]} position={[-3.7 + index * 0.49, 2, 0]}
      material={{ color: index % 3 === 0 ? "#705039" : "#805e44", roughness: 0.7 }} shadows />)}
    <Shape geometry="box" size={[7.6, 0.105, 0.26]} position={[0, 0.12, 0]}
      material={{ color: "#74533a", roughness: 0.72 }} />
  </Group>;
}

export const chairShots = [
  shot(<Shot id="chair-the-quiet-room" seconds={2.55}>
    <Pearl />
    <Louvers />
    <Camera at={orbit({ from: 26, to: 11, radius: [5.65, 5.05], height: [1.74, 1.62] })}
      target={[0, 0.98, 0]} fov={37} shift={[-0.19, 0]} aperture={0.021} />
    <Model asset={chair} size={2.04} rotation={[0, -14, 0]} />
    <Title title={"The quiet\nroom"} detail="VELVET  /  ASH  /  LIGHT" y={0.42} size={0.139} dark />
  </Shot>),
  shot(<Shot id="chair-velvet-macro" seconds={2.2}>
    <Cinder />
    <Camera at={orbit({ from: -12, to: 28, radius: [2.33, 1.85], height: [1.6, 1.37] })}
      target={[0, 1.02, 0]} fov={33} focus={[0.08, 1.04, 0.3]} aperture={0.04} />
    <Model asset={chair} size={2.02} />
    <Softbox at={[1, 1.34, 1.92]} tint="#ffd88d" strength={4.7} size={[0.82, 0.28]} />
  </Shot>),
  shot(<Shot id="chair-side-grain" seconds={2.12}>
    <Meadow />
    <Camera at={orbit({ from: 56, to: 103, radius: [3.24, 3.05], height: [1.04, 0.62] })}
      target={[0, 0.65, 0]} focus={[0.32, 0.55, 0.18]} fov={34} aperture={0.027} />
    <Model asset={chair} size={1.84} />
    <Shape geometry="box" size={[1.44, 1.65, 0.06]} position={[-1.4, 0.825, -0.9]} rotation={[0, 27, 0]}
      material={{ color: "#738b78", roughness: 0.64 }} shadows />
  </Shot>),
  shot(<Shot id="chair-pairing" seconds={2.5} dissolve={0.19}>
    <Pearl />
    <Camera at={orbit({ from: -17, to: 8, radius: [6.33, 5.65], height: [2.14, 2.06] })}
      target={[0, 1, 0]} fov={38} aperture={0.022} />
    <Louvers />
    <Model asset={chair} size={1.91} rotation={[0, 17, 0]} position={[-0.96, 0, 0.17]} />
    <Model asset={chair} size={1.91} rotation={[0, -36, 0]} position={[0.96, 0, -0.28]} />
  </Shot>),
  shot(<Shot id="chair-gallery-silhouette" seconds={2.2}>
    <Look environment={dawn} backdrop="#65736a" horizon="#333e37" floor="#414e45" ambient={0.61}
      haze={0.088} exposure={0.88} bloom={0.18} environmentYaw={102} />
    <Sun at={[-4, 6, -1]} tint="#ffdaab" strength={2.4} />
    <Softbox at={[0, 2.6, -2.7]} tint="#e9ece4" strength={10} size={[3.3, 3.8]} />
    <Camera at={orbit({ from: 153, to: 195, radius: [4.42, 4.0], height: [1.29, 1.65] })}
      target={[0, 1.06, 0]} fov={36} aperture={0.016} />
    <Model asset={chair} size={1.95} />
    <Dust color="#fff1d7" count={42} size={0.014} seed={62} extent={[4, 3, 2.6]} />
  </Shot>),
  shot(<Shot id="chair-form-and-feeling" seconds={2.62} dissolve={0.23}>
    <Cinder />
    <Camera at={orbit({ from: 24, to: 3, radius: [5.4, 4.86], height: [1.61, 1.44] })}
      target={[0, 0.98, 0]} fov={36} shift={[-0.21, 0]} aperture={0.018} />
    <Model asset={chair} size={1.92} position={[0, 0.14, 0]} rotation={[0, -13, 0]} />
    <Plinth diameter={2.34} height={0.14} color="#635044" />
    <Title title={"Form and\nfeeling"} detail="A MATERIAL STUDY" y={0.42} size={0.132} />
  </Shot>),
];

function Runway() {
  return <Group>
    {[-1, 1].map(side => <Group position={[side * 1.19, 0.035, 0]}>
      {Array.from({ length: 11 }, (_, index) => <Shape geometry="box" size={[0.021, 0.028, 0.35]} position={[0, 0, -3.1 + index * 0.64]}
        material={{ color: side === 1 ? "#ed697b" : "#8ccaff", emission: 2.8, roughness: 0.34 }} />)}
    </Group>)}
  </Group>;
}

export const carShots = [
  shot(<Shot id="coupe-after-hours" seconds={2.55}>
    <Night reflection={0.31} />
    <Runway />
    <Camera at={orbit({ from: -32, to: -14, radius: [4.75, 4.2], height: [1.06, 0.88] })}
      target={[0, 0.39, 0]} fov={35} shift={[-0.18, 0]} aperture={0.019} />
    <Model asset={car} omit={["Fabric"]} size={2.58} position={pan([0, 0, -0.32], [0, 0, 0.15])} rotation={[0, 23, 0]} />
    <Softbox at={[2, 0.85, -0.5]} tint="#ff6b81" strength={12} size={[0.25, 3.4]} />
    <Title title={"AFTER\nHOURS"} detail="COUPÉ  /  LIGHT STUDY" font="sans" y={0.25} size={0.158} />
  </Shot>),
  shot(<Shot id="coupe-clearcoat-sweep" seconds={2.12}>
    <Night rotation={keys([0, -105], [2.12, 52])} />
    <Camera at={orbit({ from: -53, to: 10, radius: [2.62, 2.42], height: [0.89, 1.06] })}
      target={[0.05, 0.51, 0.24]} fov={32} focus={[0.27, 0.52, 0.4]} aperture={0.024} />
    <Softbox at={orbit({ from: -92, to: 35, radius: 2.3, height: 1.6 })} tint="#e8f8ff" strength={15} size={[0.3, 3.4]} />
    <Model asset={car} omit={["Fabric"]} size={2.42} />
  </Shot>),
  shot(<Shot id="coupe-studio-sectional" seconds={2.5} dissolve={0.15}>
    <Pearl />
    <Camera at={orbit({ from: 37, to: 14, radius: [4.35, 4.07], height: [1.69, 1.52] })}
      target={[0.0, 0.7, 0]} fov={37} aperture={0.017} />
    <Model asset={car} size={2.44} rotation={[0, 17, 0]}>
      <Part names={["Fabric"]} position={path([0, [0, 0, 0]], [0.38, [0, 0, 0]], [2.3, [-0.3, 0.52, 0]])} />
      <Part names={["Glass"]} position={path([0, [0, 0, 0]], [0.25, [0, 0, 0]], [2.3, [0.31, 0.89, 0]])} />
    </Model>
  </Shot>),
  shot(<Shot id="coupe-rolling-track" seconds={2.15}>
    <Night />
    <Runway />
    <Camera at={pan([-2.44, 0.73, 2.7], [-2.05, 0.86, 3.1])}
      target={pan([0, 0.43, -0.6], [0, 0.39, 0.8])} fov={35} shutter={0.9} aperture={0.017} />
    <Model asset={car} omit={["Fabric"]} size={2.35} position={pan([0, 0, -1.1], [0, 0, 1.08])} rotation={[0, 18, 0]} />
    <Softbox at={pan([2, 1.5, -2], [2, 1.5, 2])} tint="#ffa0a4" strength={10} size={[1, 3]} />
  </Shot>),
  shot(<Shot id="coupe-roofline" seconds={2.25}>
    <Cinder />
    <Camera at={orbit({ from: 110, to: 152, radius: [3.4, 3.04], height: [3.25, 3.4] })}
      target={[0, 0.29, 0]} fov={33} roll={keys([0, -9], [2.25, 7])} aperture={0.021} />
    <Model asset={car} omit={["Fabric"]} size={2.61} />
    <Softbox at={[0, 3, -0.9]} tint="#fff6e6" strength={14} size={[4, 0.35]} />
  </Shot>),
  shot(<Shot id="coupe-last-light" seconds={2.65} dissolve={0.25}>
    <Night reflection={0.4} />
    <Camera at={orbit({ from: 14, to: -11, radius: [4.77, 4.4], height: [1.05, 1.17] })}
      target={[0, 0.52, 0]} fov={34} shift={[-0.17, 0.02]} aperture={0.02} />
    <Model asset={car} omit={["Fabric"]} size={2.65} rotation={[0, 42, 0]} />
    <Softbox at={[2.15, 1.2, -1.2]} tint="#e15986" strength={13} size={[1, 2.5]} />
    <Text title="LAST LIGHT" detail="COUPÉ" x={0.08} y={0.64} color="#eaf3ff" accent="#a8cedf"
      size={0.139} font="sans" opacity={reveal(0.23, 0.58)} />
  </Shot>),
];
