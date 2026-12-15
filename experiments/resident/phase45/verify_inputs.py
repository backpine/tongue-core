"""Compare native indexing against independent metadata and packet readouts."""

import hashlib
import json
import subprocess as sp
from pathlib import Path

root = Path(__file__).resolve().parents[1]
lab = root / ".lab/p45"
dest = root / "phase45/results"


def digest(b):
    return hashlib.sha256(b).hexdigest()


def read(path, *opts):
    return json.loads(sp.check_output([root / ".deps/inspect", path, *opts]))


def compare(path):
    data = path.read_bytes()
    native = read(path, "--packets")
    streams = native["streams"]
    reference = json.loads(
        sp.check_output(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", path])
    )
    assert len(streams) == len(reference["streams"])
    assert abs(float(native["format"]["duration"]) - float(reference["format"]["duration"])) < 0.000002, (
        path,
        "duration",
    )
    for a, b in zip(streams, reference["streams"]):
        for k in [
            "codec_name",
            "codec_type",
            "time_base",
            "width",
            "height",
            "sample_rate",
            "channels",
            "nb_frames",
        ]:
            if k in b:
                assert a[k] == b[k], (path, k, a.get(k), b[k])
        if a["codec_type"] == "video":
            assert a["r_frame_rate"] == b["r_frame_rate"]
            assert (a.get("tags", {}).get("alpha_mode") == "1") == any(
                k.lower() == "alpha_mode" and v == "1" for k, v in b.get("tags", {}).items()
            )
        if "duration_ts" in b:
            assert a["duration_ts"] == b["duration_ts"], (path, "duration_ts", a, b)
    out = {
        "container": native["format"]["format_name"],
        "duration": float(native["format"]["duration"]),
        "sha256": digest(data),
    }
    if out["container"] in ("wav", "flac"):
        a = streams[0]
        return dict(
            out,
            codec=a["codec_name"],
            sampleRate=int(a["sample_rate"]),
            channels=a["channels"],
            samples=a["duration_ts"],
        )
    packets = [[] for _ in streams]
    for line in sp.check_output([lab / "oracle", path], text=True).splitlines():
        tag, num, *fields = line.split()
        i = int(num)
        if tag == "track":
            a = streams[i]
            cfg = a["config_offset"]
            assert fields == [
                a["codec_name"],
                a["time_base"],
                digest(data[cfg : cfg + a["config_length"]]),
            ], (path, fields, a["codec_name"])
        else:
            packets[i].append(fields)
    for a, expected in zip(streams, packets):
        st = a["packets"]
        assert len(st) == len(expected)
        for i, (p, values) in enumerate(zip(st, expected)):
            pts, dts, ticks, key = map(int, values[:4])
            assert (p["pts"], p["dts"], int(p["key"])) == (pts, dts, key), (path, i, p, values[:4])
            # stts is the decode interval, even when a VFR decoder estimates a
            # fixed display interval. Compare with actual consecutive decode times.
            if i + 1 < len(st):
                assert p["duration"] == int(expected[i + 1][1]) - dts or out["container"] == "webm", (
                    path,
                    i,
                    p,
                    values,
                )
            if out["container"] == "webm":
                assert p["duration"] == ticks
            for j, name in enumerate(["", "mask_"]):
                at = p[name + "offset"]
                length = p[name + "size"]
                assert digest(data[at : at + length]) == values[4 + j], (path, i, name, "payload")
        if a["codec_type"] == "video":
            out.update(
                codec=a["codec_name"],
                width=a["width"],
                height=a["height"],
                rate=a["r_frame_rate"],
                count=len(st),
                keys=a["keyframes"],
                masks=a["masks"],
                timebase=a["time_base"],
                reordered=sum(p["pts"] != p["dts"] for p in st),
                timeline=[[p["pts"], p["dts"], p["size"], int(p["key"]), p["mask_size"]] for p in st],
            )
        else:
            out.update(audioPackets=len(st), audioCodec=a["codec_name"])
    return out


if __name__ == "__main__":
    checks = {}
    for key in (dest.parent / "sources.txt").read_text().split():
        checks[key[:9]] = compare(lab / "media/originals" / key)
    checks["prism"] = compare(root / "films/prism/assets/prism.wav")
    checks["hevc"] = compare(root / "out/p3/hevc-c.mp4")
    for key, a in checks.items():
        print(key, a["codec"], a.get("count"), a.get("masks"), a.get("audioPackets"))
    (dest / "inputs.json").write_text(json.dumps(checks, separators=(",", ":")) + "\n")
