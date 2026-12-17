// A small deterministic stereo percussion and mallet synthesizer.
// Work in sample time so every sixteenth lands exactly on the studio clock.
import { writeFileSync } from "node:fs";
export function score(path, frames, id) {
  const sr = 48000,
    n = frames * 1600,
    l = new Float32Array(n),
    r = new Float32Array(n);
  let seed = 523 + id * 91;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1;
  const tau = 2 * Math.PI,
    freq = (m) => 440 * 2 ** ((m - 69) / 12);
  function note(at, hz, damp, vol, pan, kind) {
    const left = vol * Math.sqrt(0.5 - pan * 0.5),
      right = vol * Math.sqrt(0.5 + pan * 0.5);
    const begin = Math.round(at * sr),
      end = Math.min(n, begin + Math.round(sr * damp * 6));
    let prev = 0;
    for (let j = begin; j < end; j++) {
      const t = (j - begin) / sr,
        phase = tau * hz * t;
      let x = 0;
      if (kind === 1) x = Math.sin(phase + 20 * (1 - Math.exp(-43 * t)));
      else if (kind === 2) {
        const b = rand();
        x = b - prev * 0.93;
        prev = b;
      } else if (kind === 3) x = 0.78 * Math.sin(phase) + 0.22 * Math.sin(phase * 2 + 0.45);
      else
        x =
          Math.sin(phase + 0.9 * Math.sin(phase * 2.01) * Math.exp(-24 * t)) +
          0.19 * Math.sin(phase * 4.003) * Math.exp(-7 * t);
      const env = Math.min(1, t * (kind === 2 ? 3000 : kind === 3 ? 70 : 550)) * Math.exp(-t / damp);
      l[j] += left * x * env;
      r[j] += right * x * env;
    }
  }
  const base = [46, 48, 50, 51, 53, 55][id % 6],
    scales = [
      [0, 2, 4, 7, 9, 12, 14, 16],
      [0, 3, 5, 7, 10, 12, 15, 17],
      [0, 2, 4, 6, 7, 9, 11, 14],
    ];
  const scale = scales[id % 3],
    pattern = [0, 2, 4, 1, 5, 3, 2, 6, 4, 2, 7, 0, 5, 4, 1, 3];
  for (let i = 0; i < (n / sr) * 2; i++) {
    const t = i / 2,
      root = base + [0, -5, -3, -7][Math.floor(i / 4) % 4];
    if (i % 2 === 0 || (id % 3 === 0 && i % 4 === 3)) note(t, 52, 0.112, 0.67, 0, 1);
    if (i % 2 === 1) {
      note(t, 170, 0.058, 0.2, 0.07, 1);
      note(t, 1, 0.064, 0.19, -0.1, 2);
    }
    note(t + 0.25, 1, 0.029, 0.082, 0.55 * Math.sin(i), 2);
    if (id % 2 === 0) note(t + 0.375, 1, 0.012, 0.043, -0.48, 2);
    note(t, freq(root - 12), 0.235, 0.36, 0, 3);
    if (i % 4 === 0)
      for (const d of [0, 7, id % 3 === 1 ? 15 : 16]) note(t, freq(root + d), 0.89, 0.098, (d - 8) / 12, 3);
    for (let j = 0; j < 2; j++) {
      const k = 2 * i + j;
      if (j && (k + id) % 3 === 0) continue;
      const degree = pattern[(k + id * 3) % 16];
      note(
        t + j * 0.25,
        freq(base + 12 + scale[degree]),
        0.122 + 0.025 * (id % 5),
        j ? 0.176 : 0.26,
        0.72 * Math.sin(k * 1.7 + id),
        0,
      );
    }
  }
  const pcm = Buffer.alloc(44 + 4 * n);
  pcm.write("RIFF");
  pcm.writeUInt32LE(36 + 4 * n, 4);
  pcm.write("WAVEfmt ", 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(sr, 24);
  pcm.writeUInt32LE(sr * 4, 28);
  pcm.writeUInt16LE(4, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36);
  pcm.writeUInt32LE(4 * n, 40);
  for (let i = 0; i < n; i++) {
    if (i >= 18000) {
      l[i] += 0.19 * r[i - 18000];
      r[i] += 0.16 * l[i - 18000];
    }
    const fade = Math.min(1, i / 200, (n - 1 - i) / (sr * 0.36));
    pcm.writeInt16LE(Math.round(29200 * fade * Math.tanh(l[i] * 1.24)), 44 + 4 * i);
    pcm.writeInt16LE(Math.round(29200 * fade * Math.tanh(r[i] * 1.24)), 46 + 4 * i);
  }
  writeFileSync(path, pcm);
}
