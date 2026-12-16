# Adding a native GPU renderer to Tongue

Start with one operating system, CPU architecture and GPU family. Get a short film with
real footage through **hardware decode, GPU composition and hardware encode** on that
device. Verify the resulting MP4 independently. Keep the new renderer opt-in until it
passes the same tests as the existing renderers on installed packages.

AMD on Linux x64 is the working example. The macOS and NVIDIA paths below are proposed
ports. Adding an encoder name alone leaves import, Studio previews and composition
unverified.

## Where a platform fits

```mermaid
flowchart TD
    A["CLI or SDK application"] --> B["Select and qualify a provider before import"]
    B --> C["Prepare assets, posters and Studio proxies"]
    C --> D["Plan the export and divide frame ranges"]
    D --> E["Video worker per range"]
    D --> F["Shared audio mix and AAC encode"]
    E --> G["Device decodes footage and draws the engine display list"]
    G --> H["Device encodes each range"]
    H --> I["Host packages and validates the MP4"]
    F --> I
```

| Owner | Responsibility |
| --- | --- |
| [CLI](../packages/cli/src/renderer.ts) and [SDK](../packages/sdk/src/render/provider.ts) | Resolve the request and apply one `RendererProvider` and its media preparation service around the program, including film import. |
| [Engine](display-list.md) | Evaluate the same film at the same frame and scale on every platform. Emit drawing commands and image references. |
| [Native host](../packages/renderer/src/video/render.ts) | Inspect inputs, budget workers, mix audio, collect compressed video, validate streams and atomically replace the destination. |
| [Device implementation](../packages/renderer/src/video/device.ts) | Own the hardware context, surface lifetime, preview jobs, decoding, rasterization, encoding and measurements. |

Keep vendor APIs behind the device interface. Film authors should be able to change
renderers without changing a film. The standalone CLI can still use FFmpeg when the
native runtime is absent. Native GPU and native CPU are separate providers.

## 1. Define the target and its first test

Record the target OS and architecture, hardware and driver versions, device identifier,
input codecs, output codecs, color range, dimensions, frame rates and concurrency.
List unsupported cases and the expected error or fallback for each. Use one named
machine for the first reproducible run.

| Proposed target | First engineering question |
| --- | --- |
| NVIDIA on Linux x64 | Can [NVDEC and NVENC](https://developer.nvidia.com/video-codec-sdk) share device-resident frames with the chosen rasterizer? Prove the transfer and synchronization path. The SDK's existing [NVENC options](../packages/sdk/src/encode/encoders.ts) belong to the FFmpeg path. |
| Apple silicon on macOS | Can [VideoToolbox](https://developer.apple.com/documentation/videotoolbox) decode and encode in hardware while Metal draws into [Core Video buffers](https://developer.apple.com/documentation/corevideo/cvmetaltexturecache-q3j)? Check actual hardware use. Budget separately for porting the host tools and package installation. |

**Write the failing test first.** Start with a pinned provider, a 320×180, 30 fps
H.264 clip, a visible overlay and a known audio duration. Assert the selected provider,
device and backend package, decoded and encoded frame counts, visible pixels and audio
timing. A CPU fallback must fail this test. Start with one worker and add a second
once the first file decodes correctly.

## 2. Make platform selection explicit

Today the host knows `amd` and `cpu`. Several branches assume that every GPU is AMD
or that every other backend is software. Replace those assumptions as you add the
new ID. Keep the existing defaults covered by [selection tests](../packages/renderer/test/selection.test.ts).

1. Extend the [backend schema](../packages/renderer/src/video/protocol.ts), the
   [native selector](../packages/renderer/src/native.ts) and the CLI's
   [renderer flags](../packages/cli/src/renderer.ts), [install command](../packages/cli/src/commands/renderer.ts)
   and [doctor report](../packages/cli/src/commands/doctor.ts). Separate a generic GPU
   request from a vendor-specific encoder or device pin. Reject conflicting settings.
2. Implement a provider alongside the [AMD provider](../packages/renderer/src/gpu/provider.ts).
   Give it a stable profile ID and platform-specific device discovery. Keep
   [AMD render-node checks](../packages/renderer/src/gpu/access.ts) scoped to AMD.
   Report device access, package version and digest, tested codecs and why a device
   was rejected.
3. Keep explicit renderer and device requests strict. For `auto`, define a deterministic
   order among compatible devices. Allow native software fallback only when available
   and permitted, and report `fallbackReason`. If import must restart, use the new
   provider's cache revision. Commit to a device before launching export workers.
   A failed or cancelled export must never trigger a second render.

Use Effect schemas or type guards at JSON, worker and native boundaries. Follow the
[no-casts rule](../CONTRIBUTING.md#rules-the-code-follows) throughout.

## 3. Build the smallest working backend

- **Package and load it.** Follow [renderer-amd](../packages/renderer-amd/package.json)
  and its [build script](../packages/renderer/build-amd.sh). Add a
  `@tongue-core/renderer-<id>` package, platform metadata, native libraries and a
  checksum manifest. Extend the [installer](../packages/renderer/src/install.ts)
  with compatible API, media and render revisions and a file allowlist. AMD's
  output revision is specific to AMD. Keep native code selection outside film projects.
- **Implement the device.** Use [AMD's adapter](../packages/renderer/src/gpu/device.ts)
  as the example for `VideoDevice` and `VideoSession`. On AMD the
  [native codec code](../packages/renderer-amd/native) and [GPU rasterizer](../crates/gpu-raster)
  share a graphics context. Prove that decoded surfaces can become textures and that
  the encoder can consume the rendered image before porting every drawing operation.
  Wire the new device into the [worker](../packages/renderer/src/video/worker.ts).
  Each job owns one context.
  Resolve the frame's image references, draw the display list, encode, drain and
  release resources on success, error and cancellation.
- **Match the shared output format.** The [MP4 packager](../packages/renderer/src/mp4.ts)
  expects constant-rate Annex B pictures in presentation order, a keyframe at the
  start of each range and stable codec parameters across ranges. Adapt the device's
  packets to that contract. Test a join across a transition and check the first
  frame on both sides.
- **Prove hardware use.** Extend [qualification](../packages/renderer/src/video/probe.ts)
  to run a real decode and encode, package the result and inspect it. The current
  probe requires both H.264 and HEVC. For a narrower first release, make qualification
  codec-specific and reject unqualified codecs. Invalidate cached results when the
   device, driver, runtime or backend changes. Reprobe when identity is uncertain.
   Check that `tongue doctor --json` reports the expected device and codecs.

## 4. Cover Studio, custom sizes and resource limits

Implement posters and segmented proxies through [media preparation](../packages/renderer/src/video/prepare.ts).
Check source timing, seeks across a four-second segment boundary, a short final segment,
portrait footage and alpha. A poster can return one image to the host. Video export
must keep full frames on the device.

Use one platform capability check in both automatic selection and [export planning](../packages/renderer/src/video/profile.ts).
Start from the **scaled visible size**, then check alignment, padded area, codec limits
and the actual device. Preserve the visible rectangle when padding. The
[AMD rules](../packages/renderer/src/gpu/output.ts) illustrate the approach. Measure
the new device's limits independently.

Budget decoder surfaces, overlapping clips, render targets and encoder queues per
worker. Set a measured concurrency cap in the [worker supervisor](../packages/renderer/src/video/run.ts).
Test reduced concurrency under memory pressure and explicit requests that cannot fit.
Validate progress, frame counts, device identity, peak memory and complete cleanup.

## 5. Qualify on real hardware

Reuse the [output cases](../packages/renderer/test/output-cases.ts) and
[reference films](../tools/certify/catalog.ts). Parameterize the [output runner](../tools/certify/output.ts)
by provider, encoder and expected capabilities. Keep the same inputs and reference
thresholds across devices. Record unsupported cases explicitly.

| Test first | Evidence required |
| --- | --- |
| Planning without hardware | Missing package, inaccessible device, incompatible revision, conflicting flags, scaled sizes, strict rejection and automatic fallback. |
| Pinned and automatic hardware runs | Correct package and device, no unexpected fallback, zero export `hostFrames`, zero `retainedSurfaces` and complete frame accounting. |
| Output and round trips | Independently decode every frame. Check corners, cadence, color, audio sync, custom sizes, square, portrait and 4K. Reimport output and test mixed-codec transitions across workers. |
| Failure and recovery | Exercise damaged caches, device loss, worker crash, cancellation and disk pressure. Preserve the previous destination and prove that the next render works. |
| Installed system | Exercise the CLI and Studio outside the checkout. Verify the actual libraries and device used with a platform equivalent of [native evidence](../tools/certify/native-evidence.ts). |

### Existing AMD baseline

Run from the repository root on a supported Linux x64 AMD machine with
[build dependencies](../packages/renderer/README.md#build-and-verify) and
[regression prerequisites](../tools/certify/README.md#local-native-regressions).
These are local commands.

```sh
# Focused development loop
bun test packages/renderer/test/output.test.ts packages/renderer/test/selection.test.ts
bash packages/renderer/build-amd.sh
bun run verify:amd

# Before release
bun run verify:native
TONGUE_TEST_AMD=1 bun run verify:full
```

The native suite rebuilds the kit, checks the installed CLI and compares AMD and CPU
against 47 reference films. Add a focused command for the new device and an installed
regression run on its own hardware. Adapt the [Linux test harness](../tools/certify/regress.sh)
where necessary. Keep AMD and CPU runs as regression checks. Run timing checks separately
from heavy renders. Compare cold startup, sustained export speed and peak memory on
the same films against the software path where available. Save the commit, device,
driver, package digest, reports, timings and sample MP4 with the results.

## 6. Ship the same code that passed

1. **Check the host OS.** The [renderer package](../packages/renderer/package.json)
   currently targets Linux x64 and depends on both Linux backends. A macOS port needs
   compatible [media and audio tools](../packages/renderer/build.sh), platform-specific
   dependencies and an explicit decision about software fallback. Test installation
   on a clean Mac without Linux packages.
2. **Test both delivery paths.** Verify normal npm dependency resolution and the
   [offline catalog](../scripts/pack-native.ts). Update [release staging](../scripts/release/workspace.ts),
   platform build scripts and [installed smoke tests](../scripts/release/smoke.ts).
   Confirm a missing or corrupt binary fails clearly and unrelated hosts still install.
3. **Enable automatic selection last.** Require the pinned and automatic runs to
   pass with independent hardware evidence. Document the tested limits, access setup
   and troubleshooting. Follow [the release guide](../RELEASING.md) for every changed
   package, including packages that ship rebuilt shared libraries. If a platform
   regresses, remove it from automatic selection while preserving explicit diagnostics.
