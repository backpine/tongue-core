"""Verify timed files and guarded replays independently of the resident process."""

import json
import hashlib
import re
import statistics
import subprocess as sp
import sys
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "phase45"))
from verify_inputs import compare


def audio(f):
    return (
        sp.check_output(
            [
                "ffmpeg",
                "-v",
                "error",
                "-xerror",
                "-i",
                f,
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


def hashfile(f):
    with f.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


lab = root / ".lab/p6"
out = root / "out/p6"
dest = root / "phase6/results"


def read(path):
    return json.loads(path.read_text())


baseline = read(root / "phase45/results/renders.json")
traced = read(root / "phase45/results/audit.json")["replay"]
keys = [*baseline, "loop"]


def ref(key):
    return root / "out/p45" / (key + "-n.mp4") if key != "loop" else lab / "prep/loop-p.mp4"


def validate_variant(path, expected):
    # Decode each unequal pair to distinguish the known first-frame variance
    # from timing drift, audio changes or an unexpected frame mismatch.
    assert audio(path) == audio(expected)
    args = ["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-threads", "2", "-i"]
    procs = [
        sp.Popen([*args, f, "-map", "0:v", "-pix_fmt", "yuv420p", "-f", "rawvideo", "-"], stdout=sp.PIPE)
        for f in [path, expected]
    ]
    count = 0
    delta = []
    try:
        while True:
            a, b = [p.stdout.read(1920 * 1080 * 3 // 2) for p in procs]
            assert len(a) == len(b)
            if not a:
                break
            if a != b:
                changes = [abs(x - y) for x, y in zip(a, b) if x != y]
                delta.append({"frame": count, "samples": len(changes), "maximum": max(changes)})
            count += 1
        assert all(p.wait() == 0 for p in procs)
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()
                p.wait()
    assert count == 294 and delta == [{"frame": 0, "samples": 182, "maximum": 2}], delta[:2]
    return delta


def check_hash(k, movie, ref_hash, variants):
    sha = hashfile(movie)
    if sha != ref_hash:
        assert k == "flight" and sha == traced[k]["sha256"], (k, movie, sha)
        if sha not in variants:
            variants[sha] = validate_variant(movie, ref(k))
    return sha


def timed():
    summary = {}
    variants = {}
    for k in keys:
        movie = out / (k + "-n.mp4")
        expected = hashfile(ref(k))
        frames = 244 if k == "loop" else baseline[k]["frames"]
        if k != "loop":
            assert expected == baseline[k]["sha256"]
        r = {"referenceHash": expected, "frames": frames, "bytes": movie.stat().st_size}
        for m in "pn":
            times = []
            hashes = []
            for folder in [out, lab / "second", lab / "third"]:
                f = folder / (k + "-" + m + ".mp4")
                hashes.append(check_hash(k, f, expected, variants))
                rec = read(f.with_suffix(".json"))
                assert rec["ok"] and rec["frames"] == frames == rec["profile"]["surfaces"]["outputs"]
                assert (rec["width"], rec["height"]) == (1920, 1080)
                times.append(rec["seconds"])
            r[m] = dict(
                seconds=statistics.median(times),
                times=times,
                hashes=hashes,
                surfaces=rec["profile"]["surfaces"],
            )
        assert r["p"]["surfaces"]["imports"] == r["n"]["surfaces"]["imports"]
        r["sha256"] = r["n"]["hashes"][0]
        r["audio"] = audio(movie)
        assert r["audio"] == audio(ref(k)) == audio(out / (k + "-p.mp4"))
        r["output"] = compare(movie)
        assert r["output"]["count"] == frames and r["output"]["codec"] == ("hevc" if k == "hevc" else "h264")
        summary[k] = r
        print(
            k,
            frames,
            round(r["p"]["seconds"], 3),
            round(r["n"]["seconds"], 3),
            r["n"]["hashes"].count(expected),
            flush=True,
        )
    (dest / "renders.json").write_text(json.dumps(summary, separators=(",", ":")) + "\n")
    (dest / "variants.json").write_text(json.dumps(variants, indent=2) + "\n")
    for group in [list(baseline), keys]:
        print(len(group), [sum(summary[k][m]["seconds"] for k in group) for m in "pn"])


def events(path):
    displays = {}
    pictures = Counter()
    exports = Counter()
    contexts = Counter()
    for row in path.read_text().splitlines():
        pid, d, op, x, y = row.split()
        if op in ["h264", "hevc", "vp9"]:
            assert x in ["1", "2"]
            name = ("decode-" if x == "1" else "encode-") + op
            displays[pid, d] = name
            contexts[name] += 1
        elif op == "picture":
            pictures[displays[pid, d]] += 1
        elif op == "export":
            exports[displays[pid, d]] += 1
        else:
            raise ValueError(op)
    return dict(contexts=contexts, pictures=pictures, exports=exports)


def audit():
    summary = read(dest / "renders.json")
    variants = read(dest / "variants.json")
    text = (lab / "exec.trace").read_text()
    assert "execveat(" not in text
    calls = Counter(Path(x).name for x in re.findall(r'execve\("([^"]+)"', text))
    assert set(calls) == {"bun", "audio"} and calls["audio"] == len(keys), calls
    libav = re.compile(r"lib(?:avcodec|avformat|avutil|avfilter|avdevice|swresample|swscale)\.so")
    deps = sp.check_output(["ldd", root / ".deps/vld.so"], text=True)
    assert not libav.search(deps) and "not found" not in deps
    matches = [l[:200] for l in text.splitlines() if libav.search(l) and "ENOENT" not in l]
    assert not matches, matches[:2]
    assert "DECODE_GUARD av_hwdevice_ctx_create" in (lab / "control.log").read_text()
    assert not re.search(r"FAILED|cannot be preloaded|_GUARD", (lab / "audit.log").read_text())
    result = {"processes": calls, "libav": False, "control": "av_hwdevice_ctx_create rejected", "replay": {}}
    total = Counter()
    for k in keys:
        v = summary[k]
        f = lab / "audit" / (k + "-n.mp4")
        entry = events(f.with_suffix(".trace"))
        stats = read(f.with_suffix(".json"))["profile"]["surfaces"]
        pics = entry["pictures"]
        assert pics["encode-hevc" if k == "hevc" else "encode-h264"] == v["frames"]
        assert pics["decode-vp9"] == 2 * stats["alphaDecoded"]
        assert (
            pics["decode-hevc" if k == "loop" else "decode-h264"] == stats["decoded"] - stats["alphaDecoded"]
        )
        assert sum(pics.values()) == stats["decoded"] + stats["alphaDecoded"] + v["frames"]
        assert not stats["imports"] or stats["decoded"] > 0
        entry["sha256"] = check_hash(k, f, v["referenceHash"], variants)
        entry["stats"] = stats
        result["replay"][k] = entry
        total.update(pics)
    result["pictures"] = total
    print(calls, total)
    (dest / "audit.json").write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    audit() if "audit" in sys.argv else timed()
