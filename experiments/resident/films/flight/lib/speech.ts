// Frame onsets checked against the microphone recording. The supplied transcript
// omits two short words in the first second and stretches entries across pauses.
function phrase(leave: number, size: number, ...beats: [number, string][]) {
  const words = beats.map(([at, text]) => ({ at, text }));
  return { leave, size, words };
}

export const phrases = [
  phrase(8, 110, [0,"were"], [3,"to"], [6,"start"]),
  phrase(24, 105, [11,"like"], [18,"recording"]),
  phrase(48, 122, [32,"like"], [38,"this"]),
  phrase(88, 121, [74,"and"], [78,"then"]),
  phrase(111, 132, [100,"if"]),
  phrase(149, 105, [134,"you"], [139,"have"], [144,"like"]),
  phrase(170, 133, [158,"one"]),
  phrase(186, 119, [181,"full"]),
  phrase(211, 96, [191,"coherent"], [202,"thought"]),
  phrase(242, 95, [222,"and"], [225,"then"], [228,"you"], [233,"stop."]),
];

export const transcript = {
  words: phrases.flatMap(({ words }) => words).map(({ text,at },i,all) => ({
    text, start: at / 30, end: Math.min(all[i+1]?.at ?? 242, at+14) / 30,
  })),
};
