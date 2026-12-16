# Tongue release notes

## 0.1.0-rc.16

This candidate updates `@tongue-core/renderer`, `@tongue-core/renderer-amd` and
`@tongue-core/raster-linux-x64`. It works with the RC.15 CLI and SDK.

- Render H.264 and HEVC on AMD at 24, 25, 30, 50 or 60 fps. The renderer keeps
  square, portrait and custom even dimensions through 4K on the device. For example,
  a 1080×1920 timeline can export at 2160×3840 with `--scale 2`.
- Select the encoder using its reported hardware limits and size the memory
  reserve for the output and source footage. Preserve the requested visible
  rectangle when the hardware needs extra columns or rows.
- Import portrait 4K footage and retain supported integer clocks during
  AMD preparation and scrubbing. Use `maxSize: 4096` on a video asset to keep
  full 4K input detail.
- Run `bun run verify:amd` after the AMD build for a focused hardware check.
  See [native output tests](tools/certify/README.md#local-native-regressions).

## 0.1.0-rc.15

All twelve `@tongue-core` packages share this release candidate. Install the CLI on its
own to use the existing FFmpeg workflow. On a supported Linux x64 host, install the CLI
and renderer together to enable automatic AMD selection and native software fallback.

```sh
bun add @tongue-core/cli@0.1.0-rc.15 @tongue-core/renderer@0.1.0-rc.15
bun run tongue doctor --json
```

- The new renderer host manages media, device qualification and workers. Separate
  AMD and CPU packages supply the native backends. A pinned GPU request fails if the
  device cannot satisfy it. Render reports include the selected backend and digest.
- The tested AMD profile supports SDR at 30 fps up to 1080p. It requires compatible
  Mesa and VA drivers and access to the GPU render node. See the renderer README for
  system libraries and supported formats.
- The SDK adds provider selection, resource limits, cache repair and export recovery.
  The engine uses presentation timestamps for variable-rate sources.
- Use Effect 4.0.6 and, for the UI, `@effect/atom-react` 4.0.6. This keeps npm
  installations compatible with the platform adapters used in this release.
- The offline kit verifies its bundled backend archives and supports rollback.
  npm installations use the package manager's dependencies and lockfile instead.
