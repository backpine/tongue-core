# Transparent VP9 in Tongue

[Open the synchronized comparisons](https://idea.backpine.com/files/f0011efa-e15b-49c2-a032-79ba388499a2/content) · [Studio revisions](studios.json) · [48 timing runs](results/runs.json) · [Surface audit](results/audit.json) · [Frame and audio checks](results/quality.json)

Everything here runs in the isolated resident experiment. The comparison uses the original CLI in this worktree for A and the private CLI for B. The original studio, production packages and main checkout remain unchanged.

## Recorded results

AMD Ryzen 7 7730U with integrated Radeon graphics, Linux, Mesa 25.2.8 and FFmpeg 6.1.1. Median SDK wall time across six renders per pipeline, alternating the starting pipeline. The benchmark uses eight native workers for A and one GPU worker for B. Both encode 1080p30 H.264 via VAAPI at QP 8 with stereo AAC. This measures the full pipeline change including audio and assembly. Media preparation, CLI startup and publication are excluded. Other workloads shared the machine.

| Film | Frames | Current | Resident | Speedup | Mean SSIM | Lowest frame SSIM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| One Coherent Thought — Orbit | 294 | 9.15 s | 5.20 s | 1.76× | 0.997238 | 0.995407 |
| Iris | 180 | 4.07 s | 2.60 s | 1.57× | 0.998679 | 0.998191 |
| Opacity | 180 | 2.93 s | 2.31 s | 1.27× | 0.998212 | 0.998073 |
| On air | 180 | 4.71 s | 2.58 s | 1.83× | 0.996092 | 0.995350 |

The comparison uses saved preview pairs. All 834 output timestamps per path agreed with the 30 Hz clock within one microsecond. Decoded audio was sample-identical within each pair. All measured and audited B files matched the published B hashes. A may change segment boundaries. The first three rounds for Iris, Opacity and On air saw higher system load. The [summary](results/summary.json) includes individual samples.

[Orbit](https://tongue.dev/accounts/52bg3j69fq7y/studios/arr5v5bsawyj) uses the original timeline at 5e7499f. Its local snapshot lives in ../films/flight to distinguish it from the older motion benchmark. As with the camera study, we stripped preview URLs from the cut module for local preparation of the same pinned originals. Both the camera and the 244-frame subject hold the last picture for 50 frames. The captions cross behind the speaker and continue through the hold. The room appears in slices during the blackout transitions. On air uses an additional GPU resize on the overlay. [sources.py](sources.py) generates the three synthetic overlays using Python, Cairo and FFmpeg. Pinned media URLs and hashes in the film modules are the reproducible benchmark inputs.

## Implementation and limits

The native demuxer sends the main VP9 packet and WebM BlockAdditional ID 1 to independent hardware decoders. Only compressed bytes pass through CPU buffers here. The decoder pairs matching timestamps and retains both surfaces together for holds, reverse playback, seeks and eviction. The GPU imports NV12 via DRM PRIME and EGL. The auxiliary luma stores full 8-bit opacity. The resize shader filters it at luma resolution. Both import shaders match the native premultiplication rounding before mipmap generation. The output MP4 is a finished composite.

The trace recorded two VP9 decode contexts per film, each with exactly the expected number of source pictures. The guard caught the staged control. Across 2,846 direct exports in the four audited resident renders it detected no application-level raw-frame transfers. This does not establish what the driver copies internally. Audio, layout, compressed packets, MP4 assembly and optional preparation of preview media still use the CPU. Mask creation from the original camera was already complete before this benchmark.

This test covers even-sized 8-bit VP9 Profile 0 WebM sources with matching alpha blocks and limited-range SDR color compatible with the existing BT.709 path. This Radeon exposes no VP8 decoder through VAAPI. Missing alpha data, unsupported transparency and mismatched surfaces fail explicitly. The independent [marker tests](results/markers.json) checked 11,648 patch means across 364 frames on black and white, including reversing, resizing, partial ranges and multiple workers. Maximum absolute error was 0.318 luma code values after encoding.

## Reproduce

Run from experiments/resident after the parent README build steps on a machine with suitable VAAPI and GLES access. Use a fresh directory for timing files. The two test programs generate local fixtures. The benchmark downloads pinned media on a cache miss.

```sh
export TONGUE_SUITE=alpha
bun tests/alpha.mjs
bun tests/alpha-reject.mjs
bun features/run.mjs .lab/alpha/check preview
bun features/verify.mjs .lab/alpha/check
bash features/audit.sh
bun features/run.mjs .lab/alpha/timing measure
```

For Orbit alone append `flight` to the preview or measurement command. To inspect the saved comparison without uploading anything, run the following from the same directory.

```sh
export TONGUE_SUITE=alpha
bash features/check-links.sh
bun report/build.mjs --alpha
bun report/test.mjs "file://$PWD/out/alpha/index.html"
bun report/test.mjs "$(jq -r .url alpha/results/publication.json)"
```

The summary script takes the timing directory, audit directory and marker directory, in that order. It is for a new publication and checks the exact preview files under out/alpha against the matching upload receipts. The offline packager uses the downloaded MP4s and the four original WebMs in .lab/alpha/media/originals keyed by SHA-256.
