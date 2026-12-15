# Native MP4 and audio experiment

The switch is `TONGUE_NATIVE_AV=1` with `--resident` in the experimental SDK. The normal CLI and project are unchanged. All work here is local to experiments/resident.

## Results

All 13 existing scenarios and the new Prism studio completed at 1920 × 1080, 30 fps. The two pipelines each rendered 3,182 frames. The review runs took 129.94 s for A and 45.42 s for B. The 13 earlier scenarios alone took 73.96 s and 35.16 s. The median per-case speedup across all 14 was 1.78×. These are single SDK render times with different worker counts and different raster paths. They measure the complete pipelines and cannot isolate a speedup from changing the audio encoder or MP4 writer.

A uses the reference native raster with eight workers except Cadence with one. B uses the resident GPU path with one worker except Parallel with four. Both use the same hardware, H.264 QP 8 or HEVC QP 6, and a stereo AAC-LC target of 320 kb/s at 48 kHz. Each side uses the same scenes and media. Profiling and comparison exports are separate from timed renders.

The per-case JSON under results has file hashes, wall times, mean and worst decoded-frame SSIM, sample peak and RMS in dBFS, and signed audio offset in samples. Each lag array contains left and right offsets for the first, middle and last thirds. All 13 audible examples had zero measured offset in each channel and less than 0.053 dB difference in RMS level. Orbit is a near-silent graphics control around −96 dBFS and is excluded from audible level and correlation comparisons. AAC implementations differ, so listening is still important. Every compared frame had SSIM above 0.9939.

The traced replay used prepared video inputs. It launched only Bun and the audio helper. Thirteen B files were byte-identical to their untraced review copies. The flight video differed slightly in one traced rerender. All of its frames rounded to 1.000000 SSIM against the B review file, the AAC matched exactly and an extra untraced rerun matched the entire review file. A separate fresh-cache FLAC test rendered frames 17 through 93 of Signal with zero measured offset against the corresponding section of the full B soundtrack.

## Scope

- The native video spool stores length, key flag and Annex B bytes for each presentation-ordered VAAPI picture. The TS MP4 writer builds fast-start sample tables, H.264 or HEVC configuration, HEVC crop, BT.709 metadata, multi-worker ordering and the AAC priming edit. It rejects unexpected frame counts and codec changes.
- libsndfile decodes the original WAV and FLAC audio. libsoxr handles rate conversion, exercised by Prism's original 44.1 kHz stereo WAV. Tongue mixes at 48 kHz. FDK AAC produces raw stereo access units. The helper uses the encoder's reported delay, 2,048 samples here.
- The short-clip writer uses memory, 32-bit offsets, integer 48 kHz clock steps, no reordered video and 8-bit 4:2:0. The audio helper limits inputs to five minutes. The tested path uses mono or stereo input and stereo output. No production compatibility or licensing review was performed.
- Compressed video still uses FFmpeg libraries for demux, decode and VAAPI encoding. Cold video asset preparation can call the external tools. Audio, MP4 writing and validation run on CPU. The test harness independently uses FFmpeg and FFprobe to check finished files and generate the offline video previews and PCM for listening.
- Prism caused the old exact-size texture pool to retain changing layer sizes until memory was exhausted. The first B attempt was stopped. The resident raster now deletes old unused textures and framebuffers as the pool crosses 48 entries or an estimated 192 MiB per worker. This limit excludes live layers and driver allocations. The successful B run took 10.26 s against 55.98 s for A.

## Reproduce

Use the hardware and SDK prerequisites in the parent README. On this Ubuntu host the additional headers and FDK library were extracted locally from libfdk-aac-dev, libfdk-aac2, libsndfile1-dev and libsoxr-dev under .deps. The system provides libsndfile.so.1 and libsoxr.so.0. For validation install NumPy and SciPy and make playwright-core and Chrome available. Use the lab folder as the working directory.

```sh
bash build.sh
bash av/build.sh
python3 av/score.py
bun av/run.mjs a
bun av/run.mjs b
keys=$(bun -e 'import cases from "./av/cases.mjs";console.log(cases.map(x=>x.key).join(" "))')
python3 av/check.py $keys
bash av/preview.sh $keys
bun av/page.mjs
bun av/test.mjs
bun av/page.mjs --pack=1
bun av/page.mjs --pack=2
python3 av/pack.py
```

The launcher skips completed output pairs. Use a fresh output folder to rerun. A prepares video inputs first. B sets both tool paths to disabled locations. Open out/av/listening-room.html for a single offline player, or extract the two ZIPs separately and open each index.html to access the full MP4s. The player uses synchronized decoded PCM with no loudness normalization and a 6 ms gain transition. Each paired video preview is 1664 × 468.

For a process audit add strace and run with the same prepared video cache. Use an empty folder for each trace. The fresh import copies only the score original. The optional repeat is used for the flight determinism check.

```sh
mkdir -p .lab/av/fresh/originals
cp "$TONGUE_MEDIA_CACHE"/originals/b35898995* .lab/av/fresh/originals/
TONGUE_AV_OUTPUT=.lab/av/verified strace -f -q -e trace=execve,execveat -s 180 -o .lab/av/processes.trace bun av/run.mjs b
TONGUE_AV_OUTPUT=.lab/av/repeat bun av/run.mjs b flight
TONGUE_NATIVE_AV=1 TONGUE_MEDIA_CACHE="$PWD/.lab/av/fresh" TONGUE_FFMPEG=/disabled/ffmpeg TONGUE_FFPROBE=/disabled/ffprobe strace -f -e trace=execve,execveat -s 220 -o .lab/av/range.trace bun cli/src/bin.ts render films/signal/film.tsx --resident --from 17 --to 94 --workers 1 --encoder vaapi-h264 --qp 8 --out "$PWD/.lab/av/range.mp4" --json
python3 av/audit.py
```
