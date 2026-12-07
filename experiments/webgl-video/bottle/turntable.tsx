import { environment, model } from "../src/assets.ts";
import { Camera, Film, Look, Model, Shot } from "../src/markup.ts";
import { degrees } from "../src/motion.ts";
import { film, planFilm } from "../src/plan.ts";

export const turntable = planFilm(film(
  <Film id="matrix-support-optical-turntable" title="Matrix Support · Optical turntable"
    width={1920} height={1080} fps={30}>
    <Shot id="closed-bottle" seconds={10}>
      <Look environment={environment("softbox")} backdrop="#e5d7c6" horizon="#cac0b4"
        floor="#d6cab9" exposure={1.24} reflection={0.043} grain={0.004} />
      <Camera
        at={({ sec }) => {
          const angle = degrees(-5 + 360 * sec / 10);
          const radius = 2.52 + 0.055 * Math.cos(sec * Math.PI / 5);
          return [radius * Math.sin(angle), 0.66 + 0.065 * Math.sin(sec * Math.PI / 5), radius * Math.cos(angle)];
        }}
        target={[0, 0.479, 0]}
        fov={28}
      />
      <Model asset={model("matrix-support-optical")} size={1} />
    </Shot>
  </Film>,
));
