import {
  BlobSource, BufferTarget, EncodedPacketSink, EncodedVideoPacketSource, Input, MP4, Mp4OutputFormat, Output,
} from "mediabunny";
import { rename, unlink } from "node:fs/promises";

export type Segment = { readonly start: number; readonly frames: number };
export async function inspectVideo(file: string, frames: number, width: number, height: number, fps = 30) {
  const blob = Bun.file(file);
  using input = new Input({ source: new BlobSource(blob), formats: [MP4] });
  const track = await input.getPrimaryVideoTrack();
  if (!track || await track.getCodec() !== "avc") throw new Error(file + " has no H.264 track");
  const [w, h, stats, duration] = await Promise.all([
    track.getDisplayWidth(), track.getDisplayHeight(), track.computePacketStats(), input.computeDuration([track]),
  ]);
  if (width !== w || height !== h || stats.packetCount !== frames || Math.abs(duration - frames / fps) > 0.001
    || Math.abs(stats.averagePacketRate - fps) > 0.01) throw new Error(file + " has incorrect dimensions or frame timing");
  return { width, height, frames, fps, duration, bytes: blob.size };
}

export async function joinSegments(ranges: readonly { readonly file: string; readonly range?: Segment }[], output: string, width: number, height: number, fps = 30) {
  const target = new BufferTarget();
  const video = new EncodedVideoPacketSource("avc");
  const muxer = new Output({ target, format: new Mp4OutputFormat({ fastStart: "in-memory" }) });
  muxer.addVideoTrack(video, { frameRate: fps });
  await muxer.start();
  let frame = 0;
  try {
    for (const { file, range } of ranges) {
      if (!range || range.start !== frame) throw new Error("Unexpected video segment order");
      using input = new Input({ source: new BlobSource(Bun.file(file)), formats: [MP4] });
      const track = await input.getPrimaryVideoTrack();
      const decoderConfig = await track?.getDecoderConfig();
      if (!track || !decoderConfig) throw new Error("Missing H.264 configuration for " + file);
      let local = 0;
      for await (const packet of new EncodedPacketSink(track).packets()) {
        if (local === 0 && packet.type !== "key") throw new Error(file + " needs an opening keyframe");
        await video.add(packet.clone({
          timestamp: packet.timestamp + range.start / fps,
          sequenceNumber: frame,
        }), local === 0 ? { decoderConfig } : undefined);
        local++;
        frame++;
      }
      if (local !== range.frames) throw new Error(file + " has missing frames");
    }
    video.close();
    await muxer.finalize();
  } catch (error) {
    await muxer.cancel();
    throw error;
  }
  if (!target.buffer) throw new Error("Could not write MP4");
  const temporary = output + "." + crypto.randomUUID() + ".tmp";
  try {
    await Bun.write(temporary, target.buffer);
    const verification = await inspectVideo(temporary, frame, width, height, fps);
    await rename(temporary, output);
    return verification;
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}
