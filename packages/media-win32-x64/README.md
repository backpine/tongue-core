# Tongue native media tools for Windows x64

The audio and inspect helpers used by the Windows renderer packages: the same sources as
[`@tongue-core/media-linux-x64`](../media-linux-x64/README.md), built with MSVC against
libsndfile, soxr and fdk-aac from vcpkg. The libraries sit beside the helpers. Build with
`bun run build:native media-win32-x64` on Windows x64 (Visual Studio Build Tools 2022, Rust
for MSVC and vcpkg via `VCPKG_ROOT`).
