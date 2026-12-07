import { environment, model } from "../src/assets.ts";
import { Camera, Film, Light, Look, Model, Part, Shot } from "../src/markup.ts";
import { keys, orbit, pan, path, read, smoother } from "../src/motion.ts";
import type { Timed } from "../src/motion.ts";
import { film, planFilm } from "../src/plan.ts";
import { cabinet, doorTransform, linkYaw } from "./dimensions.ts";
import type { Side } from "./dimensions.ts";

function Joinery({ side, open }: { readonly side: Side; readonly open: Timed<number> }) {
  const name = side === "left" ? "Left" : "Right";
  return <>
    <Part names={[name + " door"]}
      position={beat => doorTransform(side, read(open, beat)).position}
      rotation={beat => [0, doorTransform(side, read(open, beat)).yaw, 0]} />
    <Part names={[name + " hinge link 1"]} rotation={beat => [0, linkYaw(side, 0, read(open, beat)), 0]} />
    <Part names={[name + " hinge link 2"]} rotation={beat => [0, linkYaw(side, 1, read(open, beat)), 0]} />
  </>;
}

export function Pantry({ left = 0, right = 0, upper = 0, lower = 0 }: {
  readonly left?: Timed<number>; readonly right?: Timed<number>;
  readonly upper?: Timed<number>; readonly lower?: Timed<number>;
}) {
  return <Model asset={model("white-oak-pantry")} size={cabinet.height}>
    <Joinery side="left" open={left} />
    <Joinery side="right" open={right} />
    <Part names={["Upper drawer"]} position={beat => [0, 0, read(upper, beat) * cabinet.drawerTravel]} />
    <Part names={["Lower drawer"]} position={beat => [0, 0, read(lower, beat) * cabinet.drawerTravel]} />
    <Part names={["Upper intermediate runner"]} position={beat => [0, 0, read(upper, beat) * cabinet.drawerTravel * 0.5]} />
    <Part names={["Lower intermediate runner"]} position={beat => [0, 0, read(lower, beat) * cabinet.drawerTravel * 0.5]} />
  </Model>;
}

function Daylight() {
  return <>
    <Look environment={environment("natural")} backdrop="#e1dbd0" floor="#b9aea0" exposure={1.01} ambient={0.38} />
    <Light type="softbox" at={[-2.0, 2.0, 1.48]} target={[0, 1.2, 0.23]} color="#fff4e6" intensity={5.4} size={[1.8, 2.25]} />
    <Light type="softbox" at={[2.8, 2.66, 2.7]} target={[0, 1.44, 0]} color="#f4f8ff" intensity={1.74} size={[2.6, 2.7]} />
    <Light type="sun" at={[-4.9, 4.7, 3.4]} target={[0, 0.78, 0.3]} color="#fff0da" intensity={0.99} shadow />
  </>;
}

export const pantryFilm = planFilm(film(
  <Film id="white-oak-pantry-film" title="White Oak Pantry" width={1440} height={1920} fps={30}>
    <Shot id="closed-cabinet" seconds={3.1}>
      <Daylight />
      <Camera at={orbit({ from: 23, to: 10, radius: [4.55, 4.22], height: [1.48, 1.41] })}
        target={pan([0, 1.22, 0], [0, 1.23, 0.04])} fov={39} />
      <Pantry />
    </Shot>
    <Shot id="concealed-hinge-sweep" seconds={3.55}>
      <Daylight />
      <Camera at={orbit({ from: 13, to: 17, radius: [4.44, 4.36], height: [1.49, 1.51] })}
        target={[-0.06, 1.25, 0.09]} fov={40} />
      <Pantry left={keys([0, 0], [0.25, 0], [2.45, 102, smoother])}
        right={keys([0, 0], [0.51, 0], [2.76, 97, smoother])} />
    </Shot>
    <Shot id="dovetail-and-travel" seconds={3.0}>
      <Daylight />
      <Camera at={path([0, [1.83, 0.96, 1.34]], [2.98, [1.76, 0.87, 1.21], smoother])}
        target={pan([0.33, 0.565, 0.33], [0.54, 0.558, 0.77])} fov={36} />
      <Pantry left={102} right={97} upper={keys([0, 0], [0.2, 0], [2.3, 0.99, smoother])} />
    </Shot>
    <Shot id="open-cabinet-portrait" seconds={3.35}>
      <Daylight />
      <Camera at={orbit({ from: 22, to: 14, radius: [4.63, 4.56], height: [1.38, 1.46] })}
        target={[-0.06, 1.25, 0.16]} fov={42} />
      <Pantry left={102} right={97}
        upper={keys([0, 0.56], [1.78, 0.24, smoother])}
        lower={keys([0, 0], [0.44, 0], [2.67, 0.92, smoother])} />
    </Shot>
  </Film>,
));

export const continuousFilm = planFilm(film(
  <Film id="pantry-window-orbit" title="White oak in window light" width={1280} height={1600} fps={30}>
    <Shot id="window-orbit" seconds={12}>
      <Daylight />
      <Camera at={orbit({ from: -6, to: 40, radius: [4.72, 4.35], height: [1.62, 1.30],
        ease: t => t * 0.5 + smoother(t) * 0.5 })}
        target={pan([0, 1.21, 0.02], [-0.035, 1.22, 0.29])} fov={41} />
      <Pantry left={keys([0, 0], [1.65, 0], [5.8, 103, smoother])}
        right={keys([0, 0], [2.1, 0], [6.35, 101, smoother])}
        upper={keys([0, 0], [4.85, 0], [8.55, 0.98, smoother])}
        lower={keys([0, 0], [6.55, 0], [10.25, 0.73, smoother])} />
    </Shot>
  </Film>,
));
