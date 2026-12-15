import { Clip, Film, Track, voiceover } from "@tongue-core/film";
import { camera, CUT_FRAMES, microphone } from "./lib/cut.ts";
import { subject } from "./assets.ts";
import { transcript } from "./lib/speech.ts";
import Captions from "./scenes/captions.tsx";
import Dropout from "./scenes/dropout.tsx";

const fps = 30;
const duration = 294;
const hold = duration - CUT_FRAMES;
const last = (CUT_FRAMES - 1) / fps;
const voice = voiceover({ audio:microphone, transcript, fps, to:CUT_FRAMES/fps });

export default (
  <Film width={1920} height={1080} fps={fps} background="#090a0b">
    <Track id="camera">
      <Clip id="take" video={camera} duration={CUT_FRAMES} />
      <Clip id="room-hold" video={camera} freeze in={last} duration={hold} />
    </Track>
    <Track id="background">
      <Clip scene={Dropout} from={84} props={{length:92}} />
    </Track>
    <Track id="behind">
      <Clip id="orbit" scene={Captions} props={{behind:true}} duration={duration} />
    </Track>
    <Track id="speaker">
      <Clip id="cutout" video={subject} duration={CUT_FRAMES} />
      <Clip id="speaker-hold" video={subject} freeze in={last} duration={hold} />
    </Track>
    <Track id="chest">
      <Clip id="pop" scene={Captions} props={{behind:false}} duration={duration} />
    </Track>
    <Track id="speech">
      <Clip voice={voice} gain={12.5} />
    </Track>
  </Film>
);
