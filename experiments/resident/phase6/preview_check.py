"""Decode all review media independently. Verify streams, timing and bit-exact AAC."""

import json
import subprocess as sp

from verify import audio, dest, hashfile, out, read

reference = read(dest / "renders.json")
results = {}
for path in sorted([*out.glob("*-view.mp4"), *out.glob("*-mask.mp4")]):
    key, kind = path.stem.split("-")
    r = reference[key]
    streams = json.loads(sp.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", path]))[
        "streams"
    ]
    video, sound = streams
    assert video["codec_name"] == "h264" and (video["width"], video["height"]) == (1024, 576)
    assert sound["codec_name"] == "aac" and sound["channels"] == 2
    assert (
        int(video["nb_frames"]) == r["frames"] and abs(float(video["duration"]) - r["frames"] / 30) < 0.00001
    )
    assert audio(path) == r["audio"]
    sp.run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-threads",
            "3",
            "-i",
            path,
            "-map",
            "0:v",
            "-map",
            "0:a",
            "-f",
            "null",
            "-",
        ],
        check=True,
    )
    results[path.name] = dict(frames=r["frames"], aac=r["audio"], sha256=hashfile(path))
assert len(results) == 19
(dest / "previews.json").write_text(json.dumps(results, indent=2) + "\n")
print("Verified all 15 primary and 4 mask videos, full decodes, frame counts and AAC hashes")
