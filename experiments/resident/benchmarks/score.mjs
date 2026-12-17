// Eight seconds of stereo PCM. Grid = 15 frames per beat at 30 fps.
import { writeFileSync } from "node:fs";
const rate = 48_000;
const sound = Buffer.alloc(8 * rate * 4);
const notes = [
  62, 69, 74, 78, 81, 78, 74, 69, 59, 66, 71, 74, 78, 74, 71, 66, 55, 62, 67, 71, 74, 78, 71, 67, 57, 64, 69, 73, 76,
  73, 69, 64,
];
const tau = Math.PI * 2;
function tone(key, t) {
  const phase = tau * 440 * 2 ** ((key - 69) / 12) * t;
  return (
    (Math.sin(phase) + 0.3 * Math.sin(2.001 * phase) + 0.14 * Math.sin(4 * phase) * Math.exp(-10 * t)) *
    Math.min(t * 250, 1) *
    Math.exp(-5 * t)
  );
}
let seed = 1;
for (let i = 0; i < rate * 8; i++) {
  const t = i / rate,
    idx = Math.floor(t * 4),
    step = t % 0.25,
    beat = t % 0.5;
  const boom =
    0.52 * Math.sin(tau * (48 * beat - 2.2 * Math.exp(-beat * 32))) * Math.exp(-11 * beat) * Math.min(1, beat * 120);
  const bass = 0.25 * tone(notes[idx - (idx % 8)] - 24, beat);
  seed = (seed * 16807) % 2147483647;
  const hat = (seed / 2147483647 - 0.5) * Math.exp(-step * 57) * (idx % 4 === 2 ? 0.4 : 0.09);
  for (let c = 0; c < 2; c++) {
    let note = 0;
    for (let j = 0; j < 6 && idx >= j; j++) {
      const age = step + j * 0.25;
      note += 0.32 * tone(notes[idx - j], age) * ((idx - j) % 2 === c ? 1 : 0.65);
      if (age >= 0.375) note += 0.115 * tone(notes[idx - j], age - 0.375);
    }
    const fade = Math.min(1, t * 250, (8 - t) * 3);
    sound.writeInt16LE(Math.round(28500 * fade * Math.tanh(note + boom + bass + hat)), 4 * i + c * 2);
  }
}
writeFileSync(process.argv[2], sound);
