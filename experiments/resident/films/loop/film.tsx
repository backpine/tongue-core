import { audio, video, Film, Clip, Track, scene, Stage } from "@tongue-core/film";
const source = video("input.mp4", { name: "portrait", maxSize: 1920 });
const speech = audio(
  "https://media.tongue.dev/accounts/52bg3j69fq7y/recordings/d02ea6rqqafg/cuts/mqd847pgb9jk/microphone.flac",
  {
    name: "microphone",
    sha256: "41bea7aa7a1f622846e059c71f5282163676b09d01180898272ec36a10132413",
  },
);
const Picture = scene({
  name: "main",
  duration: 244,
  render: () => (
    <Stage>
      <video src={source} style={{ position: "absolute", width: 1920, height: 1080, left: 0, top: 0 }} />
    </Stage>
  ),
});
export default (
  <Film width={1920} height={1080} fps={30} background="#131518">
    <Track id="main">
      <Clip id="picture" scene={Picture} props={{}} />
    </Track>
    <Track id="speech">
      <Clip audio={speech} from={0} id="voice" />
    </Track>
  </Film>
);
