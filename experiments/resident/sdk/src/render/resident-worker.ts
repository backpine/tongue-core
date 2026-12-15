import { muxHevc } from "../encode/encoders.ts";
import { join } from "node:path";
import { FilmRenderer, loadAssets } from "@tongue-core/engine";
import { Resident, timelineAssets } from "./resident.ts";
import { loadPlan } from "./film-loader.ts";
import { formatReport, parseJob, parseSegment, type WorkerReport } from "./protocol.ts";
import { Stopwatch } from "./stopwatch.ts";

const say = (report: WorkerReport) => console.log(formatReport(report));
let frame: number | null = null;
async function run() {
  const started = performance.now();
  const job = parseJob(process.argv[2] ?? "");
  const hevc = job.encoder === "vaapi-hevc";
  if (job.raster !== "gpu" || (!hevc && job.encoder !== "vaapi-h264")) throw new Error("Expected GPU and VAAPI");
  const id = process.argv[3];
  if (id === undefined || !/^\d+$/.test(id)) throw new Error("Missing worker index");
  const plan = await loadPlan(job.source, job.assetsDir);
  const assets = await loadAssets(plan.assets, (path) => Bun.file(join(job.assetsDir, path)).bytes(), { audio: false });
  const loaded = timelineAssets(assets, job.videos);
  const session = await Resident.create(loaded, job.videos);
  try {
    const renderer = await FilmRenderer.create(plan, loaded, session);
    const { width, height } = renderer.sizeAt(job.scale);
    const out = join(job.work, `resident-${id}.mp4`);
    const remux = hevc && process.env["TONGUE_NATIVE_AV"] !== "1";
    const path = remux ? out + ".hevc" : out;
    session.start(path, width, height, plan.fps, job.settings.qp ?? 8, hevc);
    say({ kind: "ready", ms: performance.now() - started });
    let from: number | undefined,
      to = 0;
    const clock = new Stopwatch();
    for await (const line of console) {
      if (!line.trim()) continue;
      const segment = parseSegment(line);
      const start = performance.now();
      if (from === undefined) {
        from = segment.from;
        to = from;
      }
      if (segment.from !== to) throw new Error("Non-contiguous resident stream");
      for (let f = segment.from; f < segment.to; f++) {
        frame = f;
        let at = performance.now();
        const drawn = renderer.displayList(f, { scale: job.scale, video: session });
        at = clock.lap("compose", at);
        const list = renderer.upload(drawn);
        at = clock.lap("upload", at);
        session.render(list);
        at = clock.lap("raster", at);
        session.encode();
        clock.lap("encode", at);
        to++;
        frame = null;
      }
      say({ kind: "drawn", id: segment.id, ms: performance.now() - start });
    }
    if (from === undefined) throw new Error("No resident frames");
    const t = performance.now();
    session.finish();
    if (remux) await muxHevc(job, path, { width, height, fps: plan.fps, out });
    clock.lap("finish", t);
    const { starts, skipped, outputs } = session.stats;
    if (outputs !== to - from) throw new Error("Resident frame count mismatch");
    await Bun.write(out + ".json", JSON.stringify(session.stats));
    say({ kind: "piece", from, to, out });
    say({ kind: "stats", stats: { frames: outputs, times: clock.take(), decoderStarts: starts, framesSkipped: skipped } });
  } finally {
    session.dispose();
  }
}
run().catch((e: unknown) => {
  say({ kind: "failed", frame, message: e instanceof Error ? e.message : String(e) });
  process.exitCode = 1;
});
