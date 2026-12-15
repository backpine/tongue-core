// Independent frame IDs in seven black/white cells. A repeated frame still has the wrong ID at a valid PTS.
import { Clip, Film, now, scene, Stage, Track } from "@tongue-core/film";

const Clock = scene({ name: "clock", duration: 30, render: () => {
  const n = now().frame;
  return <Stage>
    {Array.from({ length: 7 }, (_, i) =>
      <div style={{ position: "absolute", left: 16 + 40*i, top: 16, width: 32, height: 32, background: (n >> i) & 1 ? "#ffffff" : "#000000" }}/>)}
    <div style={{ position: "absolute", left: 10*n, top: 92, width: 24, height: 48, background: "#ff5b24" }}/>
  </Stage>;
}});
export default <Film width={320} height={180} fps={30} background="#123450">
  <Track id="clock"><Clip scene={Clock} props={{}} id="count" /></Track>
</Film>;
