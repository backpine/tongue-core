import base from "../av/cases.mjs";
export default [
  ...base,
  {
    key: "loop",
    film: "loop",
    name: "HEVC return",
    type: "HEVC decoding",
    detail:
      "The previous HEVC export is the input here. Check the word highlights and lips as the decoder crosses each two-second keyframe.",
    workers: 1,
    frames: 244,
    codec: "h264",
    qp: 8,
  },
];
