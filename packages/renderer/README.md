# Native media runtime

This private workspace is the shared part of the renderer. It reads compressed packets, prepares audio, mixes aligned stems, encodes AAC and writes MP4. Video decoding, rasterization and video encoding belong to a device provider. The SDK keeps its existing default and has no dependency on this package.

## Build and verify

The first supported build host is Ubuntu 24.04 on x86-64 with the workspace installed, Bun, Rust, a C17 compiler, apt, dpkg and the standard codec library dependencies. Use the Ubuntu repositories including Universe and Multiverse. No root install is needed. Run from the repository root.

```sh
bun install --frozen-lockfile
bash packages/renderer/build.sh
cargo test --locked --manifest-path crates/media/Cargo.toml
bun test packages/renderer/test
bash packages/renderer/qualify.sh
```

The build uses the Cargo lockfile and the exact Ubuntu package versions and SHA-256 values in audio.sha256. If a pinned build is retired from a mirror, provide the matching .deb in packages/renderer/target/.deps or review an update to the lock. Binaries and libraries stay in target/bin. A local manifest detects damaged installations and also versions the PCM cache. It is generated on the build host. Distribution will need an independently trusted artifact digest and a review of codec redistribution terms.

The qualification script requires Docker and strace. It mounts the tools and their library dependencies into a pinned image, disables external networking, makes the workspace read-only, limits memory to 768 MiB and audits process launches and library loads. It prints an evidence directory. The default workspace tests skip native execution when the tools are absent. The qualification script always builds them and requires the two packaged outputs.

Independently check the resulting movies on a verifier host with FFmpeg and FFprobe. The following command runs outside the native environment.

```sh
bun tools/certify/packaging.ts "$EVIDENCE_DIR"
```

## Effect API

```ts
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { NativeMedia } from "@tongue-core/renderer";

const inspect = Effect.gen(function* () {
  const media = yield* NativeMedia;
  const index = yield* media.inspect("clip.webm", 0);
  const unit = index.streams[0]?.packets?.[0];
  if (unit) return yield* media.demux("clip.webm", unit);
  return undefined;
});
await Effect.runPromise(inspect.pipe(
  Effect.provide(NativeMedia.layer({ cache: ".tongue/media" })),
  Effect.provide(BunServices.layer),
));
```

- Call inspect without a start index for metadata or with an index for up to 1,024 packets per track in decode order. Offsets refer to the same immutable source. Use readRange for decoder configuration. Demux returns compressed bytes and an optional VP9 mask.
- Prepare normalizes supported sound to stereo 48 kHz PCM16. The cache key includes the source digest and runtime identity. A hit verifies the WAV digest. The caller owns cache retention and disk quotas.
- Mix takes aligned stereo WAV stems and linear gains. A short stem contributes trailing silence. The engine retains ownership of timeline, fades and processor semantics. Encode accepts a start and length in stereo sample frames and writes length-prefixed AAC access units with the priming delay and presentation length.
- PackageMovie takes ordered video segments and the audio spool. Each video packet begins with a big-endian 32-bit length and a one-byte key flag followed by an Annex B access unit. The result is an interleaved fast-start MP4 with 64-bit media offsets. Each job stages in the output filesystem and publishes by rename. Allow space for a copy of the interleaved compressed payload during packaging.

## Qualified boundaries

| Path | Current limits |
| --- | --- |
| Inspection | Regular files up to 1 TiB, MP4 metadata up to 64 MiB, one million indexed samples, 32 MiB per packet read. MP4 payloads are skipped when indexing. WebM is buffered and capped at 256 MiB. |
| Demux | Non-fragmented AVC, HEVC and AAC-LC MP4 with simple edits, VP9 WebM with optional paired alpha. Additional codecs, orientations and complex edits need separate support. |
| Audio | PCM16 WAV and FLAC mono or stereo, 8–192 kHz. AAC-LC from one 48 kHz MP4 audio track. Up to two hours, 64 aligned stems. AAC export is 48 kHz stereo. |
| Packaging | Closed segments with fixed parameter sets, no reordered pictures, even dimensions, integral frame rates that divide 48,000, up to two hours and one million combined packets. The tested fixtures use 30 fps SDR. |

An 8 GiB sparse MP4 exercises seek and extent handling. A six-minute WAV exercises streaming beyond the previous five-minute limit. The upper bounds are rejection limits. They do not certify sustained operation at the maximum. The source for the shared reader, audio encoder and box writer originated in the experimental branch at 9abbc19.
