"""Run after the three timed pairs and the guarded replay, outside the renderer."""

import hashlib
import json
import re
import statistics
import subprocess as sp
from collections import Counter
from pathlib import Path

from verify_inputs import compare, dest, lab, root

out = root / "out/p45"


def read(f):
    return json.loads(f.read_text())


def hashfile(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def calls(path):
    t = path.read_text()
    assert "execveat(" not in t
    return Counter(Path(x).name for x in re.findall(r'execve\("([^"]+)"', t))


def audio(path):
    return (
        sp.check_output(
            [
                "ffmpeg",
                "-v",
                "error",
                "-xerror",
                "-i",
                path,
                "-map",
                "0:a",
                "-c",
                "copy",
                "-f",
                "hash",
                "-hash",
                "sha256",
                "-",
            ],
            text=True,
        )
        .strip()
        .split("=")[1]
    )


def run():
    summary = {}
    for f in sorted(out.glob("*-n.mp4")):
        k = f.stem[:-2]
        ref = read(root / "phase3/results" / (k + ".json"))
        sha = hashfile(f)
        assert sha == ref["c"]["sha256"], (k, "phase 3 mismatch")
        item = {"sha256": sha, "frames": ref["frames"], "bytes": f.stat().st_size}
        for m in "pn":
            times = []
            for d in [out, lab / "second", lab / "third"]:
                movie = d / (k + "-" + m + ".mp4")
                assert hashfile(movie) == sha, (movie, "repeat mismatch")
                j = read(movie.with_suffix(".json"))
                assert j["frames"] == item["frames"] == j["profile"]["surfaces"]["outputs"]
                times.append(j["seconds"])
            item[m] = dict(seconds=statistics.median(times), times=times, surfaces=j["profile"]["surfaces"])
        assert audio(f) == ref["c"]["aac"]
        item["audio"] = ref["c"]["aac"]
        # The same byte stream as both review renders is decoded by the independent preview export.
        test = compare(f)
        assert test["count"] == ref["frames"] and test["keys"] == len(ref["c"]["keys"])
        item["output"] = test
        summary[k] = item
        print(k, ref["frames"], round(item["p"]["seconds"], 3), round(item["n"]["seconds"], 3), flush=True)
    assert len(summary) == 14
    (dest / "renders.json").write_text(json.dumps(summary, separators=(",", ":")) + "\n")


def audit():
    summary = read(dest / "renders.json")
    cold = calls(lab / "prep.trace")
    warm = calls(lab / "exec.trace")
    assert "ffprobe" not in cold and cold["inspect"] >= 9
    assert set(warm) == {"bun", "audio"} and warm["audio"] == 14
    assert "INPUT_GUARD avformat_open_input" in (lab / "control.log").read_text()
    assert not re.search(r"FAILED|cannot be preloaded|_GUARD", (lab / "audit.log").read_text())
    report = {
        "freshCache": cold,
        "guarded": warm,
        "phase3Control": "avformat_open_input rejected",
        "replay": {},
    }
    for key, s in summary.items():
        movie = lab / "audit" / (key + "-n.mp4")
        rec = read(movie.with_suffix(".json"))
        assert rec["frames"] == s["frames"]
        filehash = hashfile(movie)
        assert filehash == hashfile(root / ".lab/p3/audit" / (key + "-c.mp4")), (
            key,
            "guarded output differs from guarded reference",
        )
        report["replay"][key] = dict(
            sha256=filehash, equalsTimed=filehash == s["sha256"], equalsTracedPhase3=True
        )
    report["seconds"] = {m: sum(x[m]["seconds"] for x in summary.values()) for m in "pn"}
    print(report["seconds"], warm)
    (dest / "audit.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    import sys

    if "audit" in sys.argv:
        audit()
    else:
        run()
