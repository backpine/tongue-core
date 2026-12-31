# Tongue Apple silicon renderer

Hardware-only VideoToolbox decode and encode with a Metal display-list renderer for
macOS arm64. Install through the Tongue CLI or renderer host. Use
`tongue doctor --renderer apple --json` to check the selected Metal device and codecs.

Requires macOS 14 or later, native arm64 Bun 1.4.5 or later and a unified-memory
Metal GPU supporting Apple family 7. The host qualifies AVC and HEVC sessions
before import. Use `--renderer apple` for a strict pin. With the default `auto`,
software encoder settings on macOS request the separate FFmpeg path.
Use `--renderer ffmpeg` for unsupported media or output sizes.

For H.264, `--apple-h264-quality standard` selects a resolution and frame rate dependent
average bitrate. Maximum and omitted quality retain the original VideoToolbox Quality 1.0
setting. The SDK option is `appleH264Quality`. See the [Apple guide](../../docs/apple-renderer.md)
for targets, the output protocol and verification.

The qualified profile is limited-range Rec.709 SDR. Use even dimensions of at
least 128 pixels per side, up to 4096 on either axis and a total of 34,560
16×16 blocks after rounding up. The supported rates are 24, 25, 30, 50 and
60 fps with one or two workers. Reinstall optional dependencies if doctor
reports a missing package. Run doctor again after an OS or hardware change.
