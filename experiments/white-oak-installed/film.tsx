import { Clip, Film, Track } from "@tongue-core/film";
import { adobe, cabinet, kyoto, paris } from "./assets.ts";
import Place from "./scenes/place.tsx";
import Edition from "./scenes/edition.tsx";

// Keep the background's source clock running across every match cut.
function room(video: typeof paris, id: string, start: number, end: number) {
  return <Clip id={id} video={video} from={start} in={start / 30} duration={end - start} />;
}

export default <Film width={1080} height={1350} fps={30} background="#302822">
  <Track id="house-plates">
    {room(paris, "townhouse", 0, 112)}
    {room(adobe, "courtyard-glimpse", 112, 116)}
    {room(paris, "townhouse-echo", 116, 120)}
    {room(adobe, "courtyard", 120, 232)}
    {room(kyoto, "machiya-glimpse", 232, 236)}
    {room(adobe, "courtyard-echo", 236, 240)}
    {room(kyoto, "machiya", 240, 360)}
  </Track>
  <Track id="type-behind">
    <Clip id="paris-type" scene={Place} props={{ city: "PARIS", size: 298 }} />
    <Clip id="adobe-type" scene={Place} props={{ city: "SANTA FE", size: 199 }} />
    <Clip id="kyoto-type" scene={Place} props={{ city: "KYOTO", size: 262 }} />
  </Track>
  <Track id="cabinet"><Clip id="installed-pantry" video={cabinet} duration={360} /></Track>
  <Track id="type-in-front">
    <Clip id="paris-edition" scene={Edition} props={{ setting: "PARIS  /  TOWNHOUSE", line: "Grace in the grain.", detail: "White oak veneer. Slim Shaker frames." }} />
    <Clip id="adobe-edition" scene={Edition} props={{ setting: "SANTA FE  /  ADOBE", line: "Open to possibility.", detail: "Tall doors open onto three oak shelves." }} />
    <Clip id="kyoto-edition" scene={Edition} props={{ setting: "KYOTO  /  MACHIYA", line: "Everything in place.", detail: "Deep dovetail drawers. Concealed runners." }} />
  </Track>
</Film>;
