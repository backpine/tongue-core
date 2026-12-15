# Renderer qualification

Run from the repository root with the workspace installed and the native rasters built. Use Bun, FFmpeg with x264, and FFprobe for the reference path. The runner uses the public SDK. Each bundle contains actual film modules. Only execute trusted bundles and obtain the digest independently from the builder.

```sh
mkdir -p .bench/certify
base=$(mktemp -d .bench/certify/run.XXXXXX)
digest=$(bun tools/certify/run.ts pack "$base/bundle")
build=$(git rev-parse HEAD)
bun tools/certify/run.ts run "$base/bundle" "$digest" "$base/reference" "$build" native
bun tools/certify/run.ts run "$base/bundle" "$digest" "$base/candidate" "$build" gpu
```

Copy the entire bundle to a second checkout to test a different machine. Supply that checkout's build ID. Keep output under the checkout so the modules resolve the same film package. A final case ID restricts a run to a single studio. Use a new output directory on every run. Each run verifies the manifest and pinned source bytes, materializes isolated projects, then writes MP4s, per-case profiles and a final versioned run.json. A missing report means the run failed or was interrupted. The native, wasm and gpu names refer to the SDK raster used with lossless software x264. They provide controlled comparisons and make no claim of GPU residency.

Keep production GPU changes on hold through the qualification, SDK contract and shared native media phases. The experiment at 9abbc19 is the initial device-specific comparison.
