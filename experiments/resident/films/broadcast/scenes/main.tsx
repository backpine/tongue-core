import { scene, Stage } from "@tongue-core/film";
import { overlay } from "../assets.ts";
import { camera } from "../lib/cut.ts";
export default scene({
  name: "main",
  duration: 180,
  render: () => (
    <Stage>
      <video src={camera} style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080 }} />
      <video src={overlay} style={{ position: "absolute", left: 34, top: 746, width: 1184, height: 336 }} />
    </Stage>
  ),
});
