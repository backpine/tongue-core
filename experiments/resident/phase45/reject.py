"""Regression tests for unsupported and damaged containers. Original assets stay read-only."""

import json
import subprocess
import tempfile
from pathlib import Path

from verify_inputs import dest, lab, root


def original(key):
    return next((lab / "media/originals").glob(key + "*")).read_bytes()


def change(data, tag, offset, patch):
    at = data.index(tag) + offset
    assert at >= 0 and at + len(patch) <= len(data)
    return data[:at] + patch + data[at + len(patch) :]


mp4 = original("c5783c30f")
webm = original("95dcb856d")
fixtures = {
    "empty": b"",
    "short MP4": mp4[:-4],
    "box shorter than header": b"\0\0\0\x05" + mp4[4:],
    "zero timescale": change(mp4, b"mdhd", 16, bytes(4)),
    "outside mdat": change(mp4, b"stco", 12, bytes(4)),
    "excessive sample count": change(mp4, b"stsz", 12, b"\xff" * 4),
    "empty timing run": change(mp4, b"stts", 12, bytes(4)),
    "broken keyframe index": change(mp4, b"stss", 12, bytes(4)),
    "short WebM": webm[:-2],
    "invalid EBML length": change(webm, b"\x1a\x45\xdf\xa3", 4, b"\0"),
    "undeclared alpha": change(webm, b"\x53\xc0\x81\x01", 3, b"\0"),
    "unknown codec": change(webm, b"V_VP9", 4, b"8"),
    "truncated FLAC header": original("41bea7aa7")[:35],
    "truncated RIFF": (root / "films/prism/assets/prism.wav").read_bytes()[:45],
}
rejections = {}
with tempfile.TemporaryDirectory(dir=lab) as folder:
    path = Path(folder) / "copy"
    for label, contents in fixtures.items():
        path.write_bytes(contents)
        proc = subprocess.run([root / ".deps/inspect", path], timeout=4, capture_output=True, text=True)
        assert proc.returncode == 1 and not proc.stdout and proc.stderr.strip(), (label, proc.returncode)
        rejections[label] = proc.stderr.strip()
        print(label, rejections[label])
(dest / "rejected.json").write_text(json.dumps(rejections, indent=2) + "\n")
