import { Clip, Film, Track, Transition } from "@tongue-core/film";
import { sound } from "./assets.ts";
import Dial from "./scenes/dial.tsx";

export default (
  <Film width={1080} height={1080} fps={30}>
    <Track id="timepieces">
      <Clip id="clock" scene={Dial} props={{ watch: false, length: 18 }} />
      <Transition.Morph frames={23} ease="glide" />
      <Clip id="wristwatch" scene={Dial} props={{ watch: true, length: 58 }} />
      <Transition.Morph frames={23} ease="glide" />
      <Clip id="clock-return" scene={Dial} props={{ watch: false, length: 32 }} />
    </Track>
    <Track id="sound">
      <Clip audio={sound} in={0} out={3.6} />
    </Track>
  </Film>
);
