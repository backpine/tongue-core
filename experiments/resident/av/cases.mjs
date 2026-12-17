import base from "../benchmarks/studios.json" with { type: "json" };
import features from "../features/cases.json" with { type: "json" };
import alpha from "../alpha/cases.json" with { type: "json" };
export default [
  ...base,
  ...features,
  ...alpha,
  {
    key: "prism",
    name: "Prism",
    type: "Stereo score",
    frames: 240,
    detail:
      "Listen for the left and right mallets, bass and echoes. Each beat lights one step. The stereo WAV starts at 44.1 kHz.",
  },
].map((c) => ({ ...c, film: c.film || c.key, codec: c.codec || "h264", workers: c.workers || 1, qp: c.qp || 8 }));
