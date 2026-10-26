import { Fill, scene, Stage } from "@tongue-core/film";

/** In the project but not on the timeline: still built, still listed. */
export default scene({
  name: "unused",
  duration: 10,
  render: () => <Stage><Fill color="#222222" /></Stage>,
});
