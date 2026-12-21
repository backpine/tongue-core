---
"@tongue-core/film": patch
"@tongue-core/sdk": patch
"@tongue-core/cli": patch
---

Support FFmpeg video decoding, rendering, and Windows paths on win32:

- `@tongue-core/film`: accept Windows drive paths (`C:\...`) in asset sources and extract asset names across both `/` and `\` separators.
- `@tongue-core/sdk`: decode video frames through Windows named pipes (`\\.\pipe\...`) with pull-based backpressure on win32 (leaving POSIX FIFOs unchanged), await decoder exit on close to prevent `EBUSY` cleanup races, tolerate concurrent content-addressed bundle renames on Windows, format Windows paths for FFmpeg concat lists and template resolution, normalize CRLF output from `ffmpeg`/`ffprobe`, and fail deterministically when a portable remote-media build has no media store.
- `@tongue-core/cli`: treat `--device` or `--hardware-decode` without an explicit `--renderer` as requesting native `auto` rather than conflicting with the win32 `ffmpeg` default.
