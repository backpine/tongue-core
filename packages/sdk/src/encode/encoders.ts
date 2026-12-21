// Video encoders: ffmpeg children fed raw I420 frames on stdin. Software (x264) and hardware
// (VAAPI on AMD and Intel under Linux, NVENC on NVIDIA, Quick Sync on Intel) differ only in the
// arguments around the input. `available()` runs a short encode through the exact same arguments,
// so it proves the ffmpeg build, the device and the driver all work. Plain TypeScript: encoders run
// in the render loop. The settings are the ones measured in docs/render-performance.md.

export type VideoCodec = "h264" | "hevc";

export interface EncodeTarget {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** The video-only file to write; audio is muxed in afterwards. */
  readonly out: string;
}

/** An open encode. A frame's buffer may be reused once the next `write` has resolved. */
export interface Encoder {
  write(frame: Uint8Array): Promise<void>;
  finish(): Promise<void>;
}

export interface EncoderSpec {
  /** With its settings: "x264 veryfast crf 14", "vaapi-hevc qp 18". */
  readonly name: string;
  readonly codec: VideoCodec;
  readonly hardware: boolean;
  /** False for settings written from vendor documentation and never run on a machine of ours. */
  readonly tested: boolean;
  /** Options before the raw input (hardware devices). */
  readonly device: ReadonlyArray<string>;
  /** The filter from the raw input to what the encoder takes (uploads to the GPU). */
  readonly filter: string | null;
  readonly encode: ReadonlyArray<string>;
  /** AMD's HEVC encoder pads the picture and writes no conformance window, or a wrong one, so 1080
   *  rows decode as 1088 and 540 columns as 572: the window is set again when muxing. */
  readonly fixCrop: boolean;
}

/** Where ffmpeg and ffprobe are. */
export interface Tools {
  readonly ffmpeg: string;
  readonly ffprobe: string;
}

export class EncoderError extends Error {
  override readonly name = "EncoderError";
}

/** BT.709 limited range: what every raster produces. */
const COLOR_TAGS = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"];

function command(ffmpeg: string, spec: EncoderSpec, input: ReadonlyArray<string>, out: ReadonlyArray<string>): Array<string> {
  return [
    ffmpeg, "-hide_banner", "-v", "error", "-y", ...spec.device, ...input,
    ...(spec.filter ? ["-vf", spec.filter] : []),
    ...spec.encode, ...(spec.codec === "hevc" && !spec.fixCrop ? ["-tag:v", "hvc1"] : []), ...COLOR_TAGS, "-an", ...out,
  ];
}

async function run(cmd: ReadonlyArray<string>): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  const proc = Bun.spawn([...cmd], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, stdout, stderr };
}

/** Muxes a raw HEVC stream into the MP4, setting the conformance window (no re-encode) when the
 *  driver padded the picture. Done on the raw stream: an MP4 already carries the unpadded size. */
async function muxHevc(tools: Tools, raw: string, target: EncodeTarget): Promise<void> {
  // From the coded size, not the decoded one: hevc_metadata replaces the stream's window, and the
  // driver sometimes writes part of one (540 across is coded as 576 and windowed to 572).
  const probe = await run([tools.ffprobe, "-v", "error", "-select_streams", "v", "-show_entries", "stream=coded_width,coded_height", "-of", "csv=p=0", raw]);
  const [width = 0, height = 0] = (probe.stdout.trim().split(/\r?\n/)[0] ?? "").split(",").map(Number);
  if (width < target.width || height < target.height) throw new EncoderError(`${raw} is coded at ${width}×${height}, smaller than ${target.width}×${target.height}.`);
  const crop = width !== target.width || height !== target.height ? ["-bsf:v", `hevc_metadata=crop_right=${width - target.width}:crop_bottom=${height - target.height}`] : [];
  const mux = await run([tools.ffmpeg, "-hide_banner", "-v", "error", "-y", "-framerate", String(target.fps), "-i", raw, "-c", "copy", ...crop, "-tag:v", "hvc1", target.out]);
  if (mux.code !== 0) throw new EncoderError(`Could not mux ${raw}: ${mux.stderr.trim().slice(-600)}`);
  await Bun.file(raw).delete();
}

/** Opens an encode: frames go to ffmpeg's stdin, one in flight while the next is drawn. */
export function openEncoder(tools: Tools, spec: EncoderSpec, target: EncodeTarget): Encoder {
  const raw = `${target.out}.hevc`;
  const input = ["-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${target.width}x${target.height}`, "-r", String(target.fps), "-i", "-"];
  const proc = Bun.spawn(command(tools.ffmpeg, spec, input, [spec.fixCrop ? raw : target.out]), { stdin: "pipe", stdout: "ignore", stderr: "pipe" });
  const errors = new Response(proc.stderr).text();
  const failure = async (cause: string) => {
    const code = await proc.exited;
    return new EncoderError(`${spec.name} failed (exit ${code}): ${(await errors).trim().slice(-1200) || cause}`);
  };
  // write() and flush() are awaited together inside try: if ffmpeg dies, the rejection becomes an
  // EncoderError here instead of an unhandled EPIPE that would kill the process.
  let inFlight: Promise<string | null> = Promise.resolve(null);
  return {
    async write(frame) {
      const previous = await inFlight;
      if (previous) throw await failure(previous);
      inFlight = (async () => {
        try {
          await proc.stdin.write(frame);
          await proc.stdin.flush();
          return null;
        } catch (e) {
          return e instanceof Error ? e.message : String(e);
        }
      })();
    },
    async finish() {
      const previous = await inFlight;
      if (previous) throw await failure(previous);
      try {
        await proc.stdin.end();
      } catch (e) {
        throw await failure(e instanceof Error ? e.message : String(e));
      }
      if ((await proc.exited) !== 0) throw await failure("ffmpeg exited");
      if (spec.fixCrop) await muxHevc(tools, raw, target);
    },
  };
}

/** Whether this machine can run an encoder: a 0.2 s encode of a test pattern through its arguments,
 *  at the size it will encode (hardware encoders have a smallest size; VAAPI's is about 130×128). */
export async function encoderWorks(ffmpeg: string, spec: EncoderSpec, size: { readonly width: number; readonly height: number } = { width: 320, height: 240 }): Promise<boolean> {
  try {
    const source = ["-f", "lavfi", "-i", `testsrc2=s=${size.width}x${size.height}:r=30:d=0.2,format=yuv420p`];
    return (await run(command(ffmpeg, spec, source, ["-f", "null", "-"]))).code === 0;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- the encoders

export interface EncoderSettings {
  /** x264: preset and constant rate factor. */
  readonly preset: string;
  readonly crf: number;
  /** x264: threads per encoder (two keeps x264 efficient when many encoders share the machine). */
  readonly threads: number;
  /** Hardware: constant QP (lower is better and bigger); null takes each codec's default. */
  readonly qp: number | null;
  /** Frames between keyframes (default: two seconds). */
  readonly gop: number | null;
  /** x264: extra settings, `key=value:key=value`. */
  readonly x264Params: string;
}

export const DEFAULT_SETTINGS: EncoderSettings = { preset: "veryfast", crf: 14, threads: 2, qp: null, gop: null, x264Params: "" };

export const X264_PRESETS: ReadonlyArray<string> = ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow"];

/** Constant QP that clears the master-quality bar on our films. */
const HARDWARE_QP: Readonly<Record<VideoCodec, number>> = { h264: 16, hevc: 18 };
const profile = (codec: VideoCodec) => (codec === "hevc" ? "main" : "high");
const vaapiDevice = () => process.env["TONGUE_VAAPI_DEVICE"] ?? "/dev/dri/renderD128";

/** How frames reach a VAAPI encoder: I420 uploaded and turned into NV12 on the GPU (bit-identical
 *  to ffmpeg's CPU conversion, a fraction of the CPU), or converted on the CPU for drivers that
 *  can't upload I420. */
type Upload = "gpu" | "cpu";

export type EncoderName =
  | "videotoolbox-h264" | "videotoolbox-hevc"
  | "x264" | "x265" | "vaapi-hevc" | "vaapi-h264" | "vaapi-hevc-cpuconv" | "vaapi-h264-cpuconv"
  | "nvenc-hevc" | "nvenc-h264" | "qsv-hevc" | "qsv-h264";

export const ENCODER_NAMES: ReadonlyArray<EncoderName> = ["x264", "x265", "videotoolbox-h264", "videotoolbox-hevc", "vaapi-hevc", "vaapi-h264", "vaapi-hevc-cpuconv", "vaapi-h264-cpuconv", "nvenc-hevc", "nvenc-h264", "qsv-hevc", "qsv-h264"];
export const isEncoderName = (v: string): v is EncoderName => ENCODER_NAMES.some((n) => n === v);

/** What "auto" tries, in order: a GPU's encoder when one works, else x264. */
export const AUTO_ENCODERS: ReadonlyArray<EncoderName> = ["nvenc-hevc", "vaapi-hevc", "vaapi-hevc-cpuconv", "qsv-hevc", "x264"];

export const ENCODER_SUMMARIES: Readonly<Record<EncoderName, string>> = {
  "x265": "HEVC in software",
  "x264": "H.264 in software; veryfast at crf 14 matches preset slow at crf 16 for a quarter of the CPU",
  "videotoolbox-h264": "Apple VideoToolbox H.264",
  "videotoolbox-hevc": "Apple VideoToolbox HEVC",
  "vaapi-hevc": "HEVC on an AMD or Intel GPU (Linux VAAPI)",
  "vaapi-h264": "H.264 on an AMD or Intel GPU (Linux VAAPI); prefer HEVC, which holds quality at a smaller size",
  "vaapi-hevc-cpuconv": "vaapi-hevc for drivers that can't upload I420",
  "vaapi-h264-cpuconv": "vaapi-h264 for drivers that can't upload I420",
  "nvenc-hevc": "HEVC on an NVIDIA GPU (settings from NVIDIA's documentation, untested)",
  "nvenc-h264": "H.264 on an NVIDIA GPU (untested)",
  "qsv-hevc": "HEVC on Intel Quick Sync (untested)",
  "qsv-h264": "H.264 on Intel Quick Sync (untested)",
};

function vaapi(codec: VideoCodec, upload: Upload, qp: number, gop: number): EncoderSpec {
  return {
    name: `vaapi-${codec}${upload === "cpu" ? "-cpuconv" : ""} qp ${qp}`, codec, hardware: true, tested: true,
    device: ["-init_hw_device", `vaapi=va:${vaapiDevice()}`, "-filter_hw_device", "va"],
    filter: upload === "gpu" ? "hwupload,scale_vaapi=format=nv12" : "format=nv12,hwupload",
    // Only constant QP holds the photo-heavy frames on AMD (Mesa offers CQP, CBR and VBR).
    encode: ["-c:v", `${codec}_vaapi`, "-rc_mode", "CQP", "-qp", String(qp), "-g", String(gop), "-profile:v", profile(codec)],
    fixCrop: codec === "hevc",
  };
}

const nvenc = (codec: VideoCodec, qp: number, gop: number): EncoderSpec => ({
  name: `nvenc-${codec} cq ${qp}`, codec, hardware: true, tested: false, device: [], filter: null, fixCrop: false,
  encode: ["-c:v", `${codec}_nvenc`, "-preset", "p6", "-tune", "hq", "-rc", "vbr", "-cq", String(qp), "-b:v", "0", "-spatial_aq", "1", "-bf", "3", "-rc-lookahead", "20", "-g", String(gop), "-profile:v", profile(codec), "-pix_fmt", "yuv420p"],
});

const qsv = (codec: VideoCodec, qp: number, gop: number): EncoderSpec => ({
  name: `qsv-${codec} q ${qp}`, codec, hardware: true, tested: false, fixCrop: false,
  device: ["-init_hw_device", `qsv=qs:${vaapiDevice()}`, "-filter_hw_device", "qs"], filter: "format=nv12,hwupload=extra_hw_frames=16",
  encode: ["-c:v", `${codec}_qsv`, "-preset", "slower", "-global_quality", String(qp), "-g", String(gop), "-profile:v", profile(codec)],
});

/** The encoder `name` with `settings`. Throws EncoderError for settings that can't work. */
export function encoderSpec(name: EncoderName, settings: EncoderSettings, fps: number): EncoderSpec {
  const gop = settings.gop ?? Math.round(fps * 2);
  switch (name) {
    case "x265": {
      if (!X264_PRESETS.includes(settings.preset)) throw new EncoderError("Unknown HEVC preset");
      return {
        name: "x265 " + settings.preset + " crf " + settings.crf, codec: "hevc", hardware: false, tested: true, device: [], filter: null, fixCrop: false,
        encode: ["-c:v", "libx265", "-preset", settings.preset, "-crf", String(settings.crf), "-g", String(gop), "-x265-params", "pools=none:frame-threads=1"],
      };
    }
    case "x264": {
      if (!X264_PRESETS.includes(settings.preset)) throw new EncoderError(`Unknown x264 preset "${settings.preset}" (one of ${X264_PRESETS.join(", ")}).`);
      if (!/^([a-z0-9-]+=[a-z0-9.,-]+(:|$))*$/.test(settings.x264Params)) throw new EncoderError(`x264 params must look like "subme=1:partitions=none" (got "${settings.x264Params}").`);
      return {
        name: `x264 ${settings.preset} crf ${settings.crf}${settings.x264Params ? ` ${settings.x264Params}` : ""}`, codec: "h264", hardware: false, tested: true, device: [], filter: null, fixCrop: false,
        encode: ["-c:v", "libx264", "-preset", settings.preset, "-crf", String(settings.crf), "-pix_fmt", "yuv420p", "-g", String(gop), "-threads", String(settings.threads), ...(settings.x264Params ? ["-x264-params", settings.x264Params] : [])],
      };
    }
    case "videotoolbox-hevc":
    case "videotoolbox-h264": {
      const codec = name === "videotoolbox-hevc" ? "hevc" : "h264";
      return { name, codec, hardware: true, tested: false, device: [], filter: null, fixCrop: false,
        encode: ["-c:v", codec + "_videotoolbox", "-allow_sw", "0", "-q:v", "80", "-g", String(gop), "-bf", "0"] };
    }
    case "vaapi-hevc": return vaapi("hevc", "gpu", settings.qp ?? HARDWARE_QP.hevc, gop);
    case "vaapi-h264": return vaapi("h264", "gpu", settings.qp ?? HARDWARE_QP.h264, gop);
    case "vaapi-hevc-cpuconv": return vaapi("hevc", "cpu", settings.qp ?? HARDWARE_QP.hevc, gop);
    case "vaapi-h264-cpuconv": return vaapi("h264", "cpu", settings.qp ?? HARDWARE_QP.h264, gop);
    case "nvenc-hevc": return nvenc("hevc", settings.qp ?? HARDWARE_QP.hevc, gop);
    case "nvenc-h264": return nvenc("h264", settings.qp ?? HARDWARE_QP.h264, gop);
    case "qsv-hevc": return qsv("hevc", settings.qp ?? HARDWARE_QP.hevc, gop);
    case "qsv-h264": return qsv("h264", settings.qp ?? HARDWARE_QP.h264, gop);
  }
}
