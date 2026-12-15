# Phases 4 and 5 · Native media input

The experiment lives under experiments/resident on experiment/gpu-resident. Open index.html from the review archive to watch the 14 scenes. Select a scene, then select a source or the output in Media inspection. The source charts show each original file before editing. The output chart follows the player and supports frame selection. Each preview uses 1024 × 576 AVC video with the original stereo AAC packets. The separate MP4 files in the archive are the full 1080p renders, including the HEVC version of Portrait.

## Scope

Enable TONGUE_NATIVE_INPUT=1 alongside TONGUE_NATIVE_AV=1, TONGUE_DIRECT_VA=1 and --resident. The Phase 3 reader remains available with TONGUE_NATIVE_INPUT unset. New video imports have a separate cache key. Unsupported inputs produce errors in the native path.

- Phase 4 reads stream information and timing from MP4, WebM, FLAC STREAMINFO and PCM16 WAV. It uses the same Rust index for the standalone inspector and the resident decoder.
- Phase 5 reads unfragmented H.264 and HEVC MP4 with sample tables, composition offsets, simple edits, sync samples and optional AAC-LC. It also reads finite, unlaced VP9 WebM with a default frame period and separate BlockAdditional alpha data. The renderer accepts transparent VP9. It feeds matching colour and opacity packets to two hardware decoders. The WebM index covers video only. Phase 2 still handles the original FLAC and WAV soundtracks.
- Each open file is read into memory with a 256 MiB limit and up to one million indexed samples. This targets the lab fixtures. It has no streaming, fragmentation or general edit-list support. Container parsing and packet copying use the CPU. Pixel processing stays on the GPU.
- Video decoding still uses FFmpeg's libavcodec and VA-API. The legacy branch still links libavformat. First-time poster and editing proxy generation still uses the FFmpeg executable. Verification and preview conversion also use external FFmpeg tools outside the timed renders.

## Evidence

All 14 original MP4s matched their Phase 3 SHA-256 hashes across three paired runs. The original files contain 3,182 video frames. Verification also hashes each AAC stream separately. Preview creation decodes every output frame and copies the AAC track. The package check compares the preview AAC payload hashes to the originals.

The sum of three-run scene medians on AMD Renoir was 43.63 seconds for Phase 3 and 43.64 seconds for Phases 4 and 5. Worker counts and encoder settings were unchanged. Both pipelines used prepared sources. Preparation, checks and previews are excluded.

The source checks cover 1,943 video packets across nine original files, 784 alpha payloads and 752 embedded AAC packets. They also cover two FLAC files, the Prism WAV, a Phase 3 HEVC movie and each finished render. Independent checks compare metadata, decoder configuration, key flags, timestamps and payload hashes. Cadence contains 190 pictures spread over 240 presentation ticks. The renderer uses the track duration for its clock.

On a fresh video cache the trace recorded 10 native inspector calls, zero FFprobe calls and 20 FFmpeg calls for posters and proxies. During the prepared replay, ffmpeg and ffprobe were disabled, and a preload guard rejected key libavformat input and output functions, FFmpeg encoding and GPU readback. The Phase 3 camera control tripped the guard on avformat_open_input. The new reader completed all 14 cases. Traced outputs matched the traced Phase 3 references byte for byte. In each pipeline, the traced and timed versions of Flight differed on frame zero by at most two levels in 182 YUV samples. All remaining frames and audio matched.

The JSON files under results (checks in the review archive) record the actual measurements. In renders.json, p is Phase 3 and n is the native reader. The packet timeline arrays contain presentation time, decode time, byte size, key flag and alpha size. Times use the track time base.

## Reproduction

Run from experiments/resident with the parent lab, av and phase3 prerequisites, AMD render device access, Rust, Bun, Python 3.11+, strace, Chrome, system FFmpeg and its development headers. The Phase 3 prepared cache and its timed and traced reference files must already exist. The archives omit private source media and build caches. Use fresh Phase 4 and 5 output directories for new measurements. Completed cases are reused on rerun.

```sh
set -eu
export TONGUE_MEDIA_CACHE="$PWD/.lab/alpha/media"
mkdir -p .lab/p45/media/originals phase45/results
while read -r hash; do
  cp "$TONGUE_MEDIA_CACHE/originals/$hash" .lab/p45/media/originals/
done <phase45/sources.txt
bash build.sh
bash av/build.sh
bash phase45/guard.sh
python3 -B phase45/verify_inputs.py
python3 -B phase45/reject.py
strace -f -qq -s 260 -e trace=execve,execveat -o .lab/p45/prep.trace bun phase45/run.mjs warm flight cadence iris ladder broadcast mosaic camera detail rewind
for round in review second third; do bun phase45/run.mjs "$round"; done
bash phase45/audit.sh
python3 -B phase45/verify.py
python3 -B phase45/verify.py audit
bash phase45/preview.sh
bun phase45/page.mjs
bun phase45/test.mjs
python3 -B phase45/pack.py
```

The page is self-contained. Running phase45/publish.mjs separately uploads it to the dedicated idea.backpine.com study. The script reuses a matching file hash.
