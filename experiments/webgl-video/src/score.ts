import type { Plan } from "./plan.ts";

type Score = NonNullable<Plan["score"]>;

const notes: Record<Score, readonly number[]> = {
  amber: [45, 52, 57, 64, 69],
  pulse: [38, 45, 50, 57, 62],
  room: [43, 50, 57, 59, 62],
  velocity: [40, 47, 52, 59, 64],
  glass: [48, 55, 62, 67, 71],
  ember: [41, 48, 55, 60, 64],
};

const tau = Math.PI * 2;
const rate = 48_000;
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const env = (t: number, attack: number, release: number) => (1 - Math.exp(-t / attack)) * Math.exp(-t / release);

export function score(plan: Plan, style: Score): AudioBuffer {
  const span = plan.frames / plan.fps;
  const audio = new AudioBuffer({ length: Math.ceil(span * rate), numberOfChannels: 2, sampleRate: rate });
  const chord = notes[style].map(hz);
  const cuts = plan.shots.map(shot => shot.start / plan.fps);
  const tempo = style === "velocity" ? 0.32 : style === "pulse" ? 0.5 : 0.78;
  const steps = Array.from({ length: Math.ceil(span / tempo) }, (_, index) => ({
    time: index * tempo + 0.22,
    pitch: chord[(index * 3 + 2) % chord.length] ?? 220,
    accent: index % 4 === 0 ? 0.88 : 0.5,
  }));
  for (let index = 0; index < 2; index++) {
    const samples = audio.getChannelData(index);
    let step = 0;
    let cut = 0;
    for (let sample = 0; sample < samples.length; sample++) {
      const t = sample / rate;
      const phase = index * 0.32;
      const first = chord[0] ?? 55;
      let frame = 0.064 * Math.sin(tau * first * t + phase * 0.1);
      for (const [n, frequency] of chord.entries()) {
        const sway = Math.sin(t * (0.47 + n * 0.15) + phase);
        frame += Math.sin(tau * frequency * t + sway * 0.8 + phase) * (0.018 / (1 + n * 0.3));
      }
      while (steps[step + 1] && t - (steps[step + 1]?.time ?? Infinity) > 0.64) step++;
      for (let current = step; current < Math.min(steps.length, step + 4); current++) {
        const note = steps[current];
        if (!note || t < note.time) break;
        const age = t - note.time;
        if (age > 1.15) continue;
        const bell = Math.sin(tau * note.pitch * age + phase)
          + 0.23 * Math.sin(tau * note.pitch * 2.01 * age);
        frame += bell * env(age, 0.012, 0.27) * 0.105 * note.accent;
      }
      while (cuts[cut + 1] !== undefined && t >= (cuts[cut + 1] ?? Infinity)) cut++;
      const age = t - (cuts[cut] ?? 0);
      if (age >= 0 && age < 0.6) {
        const kick = Math.sin(tau * (40 * age + 2.1 * (1 - Math.exp(-age * 22))));
        frame += kick * env(age, 0.014, 0.094) * 0.115;
      }
      const fade = Math.min(1, t / 0.14, Math.max(0, (span - t) / 0.52));
      samples[sample] = Math.tanh(frame * 1.2) * fade;
    }
  }
  return audio;
}
