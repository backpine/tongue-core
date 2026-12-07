import { Film } from "../src/markup.ts";
import type { FilmNode, ShotNode } from "../src/markup.ts";
import { film, planFilm } from "../src/plan.ts";
import { matrixShots } from "./matrix.tsx";
import { carShots, chairShots, watchShots } from "./objects.tsx";
import { emberShots, lampShots } from "./light.tsx";
import { verticalShots } from "./vertical.tsx";

export type Program = {
  readonly id: string;
  readonly title: string;
  readonly score: FilmNode["props"]["score"];
  readonly shots: readonly ShotNode[];
  readonly portrait?: boolean;
};

export const programs: readonly Program[] = [
  { id: "matrix", title: "Matrix Support", score: "amber", shots: matrixShots },
  { id: "watch", title: "Hours of Light", score: "pulse", shots: watchShots },
  { id: "chair", title: "The Quiet Room", score: "room", shots: chairShots },
  { id: "coupe", title: "After Hours", score: "velocity", shots: carShots },
  { id: "lamp", title: "Chromatic Nocturne", score: "glass", shots: lampShots },
  { id: "ember", title: "A Light Within", score: "ember", shots: emberShots },
  { id: "vertical", title: "Matrix Support in Portrait", score: "amber", shots: verticalShots, portrait: true },
];

function dimensions(portrait?: boolean): readonly [number, number] {
  return portrait ? [1080, 1920] : [1920, 1080];
}

export const films = programs.map(program => {
  const [width, height] = dimensions(program.portrait);
  return planFilm(film(<Film id={program.id + "-film"} title={program.title} width={width} height={height} score={program.score}>
    {program.shots}
  </Film>));
});

export const studies = programs.flatMap(program => program.shots.map(current => {
  const [width, height] = dimensions(program.portrait);
  return planFilm(film(<Film id={current.props.id} title={current.props.id.replaceAll("-", " ")} width={width} height={height}>
    {{ kind: "shot", props: { ...current.props, dissolve: 0 } }}
  </Film>));
}));

export const catalogue = [...films, ...studies];
