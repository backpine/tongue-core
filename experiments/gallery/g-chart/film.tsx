import { Clip, Film, Track } from "@tongue-core/film";
import { sound } from "./assets.ts";
import samples from "./lib/elevation.json";
import Profile from "./scenes/profile.tsx";

export default (
  <Film width={1080} height={1080} fps={30}>
    <Track id="profile">
      <Clip scene={Profile} props={{ samples }} />
    </Track>
    <Track id="sound">
      <Clip audio={sound} in={0} out={3.6} />
    </Track>
  </Film>
);
