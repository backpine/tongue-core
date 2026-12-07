import { registerAacEncoder } from "@mediabunny/aac-encoder";
import {
  AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, canEncodeAudio,
} from "mediabunny";
import { catalogue } from "../examples/catalogue.tsx";
import type { RenderJob, RenderMetrics } from "./contracts.ts";
import type { Plan } from "./plan.ts";
import { loadFonts, Renderer } from "./render.ts";
import { score } from "./score.ts";

let renderer: Renderer | undefined;
let audioReady: Promise<void> | undefined;
const fonts = loadFonts();

function instance(width: number, height: number): Renderer {
  if (renderer?.width !== width || renderer?.height !== height) {
    renderer?.dispose();
    renderer = new Renderer(width, height);
    document.body.replaceChildren(renderer.canvas);
  }
  return renderer;
}

async function encode(plan: Plan, engine: Renderer, samples: number): Promise<ArrayBuffer> {
  const target = new BufferTarget();
  const output = new Output({ target, format: new Mp4OutputFormat({ fastStart: "in-memory" }) });
  const video = new CanvasSource(engine.canvas, {
    codec: "avc", quality: QUALITY_HIGH, keyFrameInterval: 1, hardwareAcceleration: "prefer-software",
  });
  output.addVideoTrack(video, { frameRate: plan.fps });
  let audio: AudioBufferSource | undefined;
  if (plan.score) {
    audioReady ??= canEncodeAudio("aac").then(native => { if (!native) registerAacEncoder(); });
    await audioReady;
    audio = new AudioBufferSource({ codec: "aac", bitrate: 160_000 });
    output.addAudioTrack(audio);
  }
  await output.start();
  const audioTrack = audio;
  const audioStyle = plan.score;
  const writeAudio = async () => {
    if (!audioTrack || !audioStyle) return;
    await audioTrack.add(score(plan, audioStyle));
    audioTrack.close();
  };
  const writeVideo = async () => {
    for (let frame = 0; frame < plan.frames; frame++) {
      await engine.draw(plan, frame, samples);
      await video.add(frame / plan.fps, 1 / plan.fps);
      if (frame % (plan.fps * 4) === 0) console.log(plan.id + " · frame " + frame + "/" + plan.frames);
    }
    video.close();
  };
  try {
    await Promise.all([writeVideo(), writeAudio()]);
    await output.finalize();
    if (!target.buffer) throw new Error("Encoder returned no MP4");
    return target.buffer;
  } catch (error) {
    await output.cancel();
    throw error;
  }
}

async function capture(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode PNG"));
    }, "image/png");
  });
}

async function run(job: RenderJob): Promise<RenderMetrics> {
  const plan = catalogue.find(candidate => candidate.id === job.id);
  if (!plan) throw new Error("Unknown film: " + job.id);
  const started = performance.now();
  await fonts;
  const engine = instance(job.width, job.height);
  let blob: Blob;
  if (job.frame !== undefined) {
    await engine.draw(plan, job.frame, job.samples);
    blob = await capture(engine.canvas);
  } else {
    blob = new Blob([await encode(plan, engine, job.samples)], { type: "video/mp4" });
  }
  const response = await fetch(job.result, { method: "POST", body: blob });
  if (!response.ok) throw new Error("Could not write render: " + await response.text());
  return {
    id: plan.id, frames: job.frame === undefined ? plan.frames : 1,
    width: job.width, height: job.height, samples: job.samples, fps: plan.fps,
    seconds: job.frame === undefined ? plan.frames / plan.fps : 0,
    renderer: engine.rendererName(), milliseconds: Math.round(performance.now() - started),
    bytes: blob.size, audio: !!plan.score && job.frame === undefined,
  };
}

window.videoExperiment = {
  run,
  close() {
    renderer?.dispose();
    renderer = undefined;
  },
};
