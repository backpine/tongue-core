"""Audit the clean isolated run with native packet inspection and an independent AAC decode."""

import json
import os
import re
import struct
import subprocess
from collections import Counter
from hashlib import sha256
from pathlib import Path

os.chdir(Path(__file__).resolve().parent.parent)
jobs = Path(".lab/p78/jobs")
out = Path("out/p78/suite")
dest = Path("phase78/results")


def load(file):
    return json.loads(Path(file).read_bytes())


def digest(file):
    return sha256(Path(file).read_bytes()).hexdigest()


def streams(file):
    return json.loads(subprocess.check_output([".deps/inspect", file, "--packets"]))[
        "streams"
    ]


def check_audio(file):
    a = streams(file)[1]
    data = file.read_bytes()
    asc = data[a["config_offset"] :][: a["config_length"]]
    units = [data[p["offset"] : p["offset"] + p["size"]] for p in a["packets"]]
    payload = b"".join(struct.pack(">I", len(x)) + x for x in [asc, *units])
    info = json.loads(subprocess.check_output([".deps/check-aac"], input=payload))
    assert info["packets"] == len(units)
    info["payload"] = sha256(b"".join(units)).hexdigest()
    return info


def check_imports():
    cache = jobs / "suite/cache"
    folders = sorted((cache / "prepared").glob("*/files/video/asset/info.json"))
    folders += sorted(
        x
        for x in (cache / "projects").glob("*/assets/video/*/info.json")
        if not x.is_symlink()
    )
    assert len(folders) == 12, folders
    result = []
    for f in folders:
        info = load(f)
        qoi = (f.parent / "poster.qoi").read_bytes()
        assert qoi[:4] == b"qoif" and qoi[-8:] == bytes(7) + b"\1"
        assert struct.unpack(">II", qoi[4:12]) == (info["width"], info["height"])
        proxy = info["proxy"]
        pts = 0
        hashes = []
        for j, seg in enumerate(proxy["segments"]):
            mp4 = f.parent / "proxy" / f"{j:05}.mp4"
            (video,) = streams(mp4)
            assert (
                video["codec_name"] == "h264"
                and video["width"] == proxy["width"]
                and video["height"] == proxy["height"]
            )
            assert video["time_base"] == "1/48000"
            assert seg["first"] == pts and 0 < seg["frames"] <= 120
            assert len(video["packets"]) == seg["frames"]
            for n, packet in enumerate(video["packets"]):
                assert packet["key"] == (n % 15 == 0) and packet["size"] > 0
                assert (
                    packet["pts"] == packet["dts"] == n * 1600
                    and packet["duration"] == 1600
                )
            pts += seg["frames"]
            hashes.append(digest(mp4))
        assert pts == round(info["duration"] * 30)
        result.append(
            {
                "info": info,
                "proxyFrames": pts,
                "segments": hashes,
                "poster": sha256(qoi).hexdigest(),
            }
        )
    assert sum(r["info"]["proxy"].get("alphaLayout") == "below" for r in result) == 5
    return result


def trace():
    deny = re.compile(
        r'(?:^|/|")(?:ffmpeg|ffprobe|ffplay)(?:["\s]|$)|lib(?:avcodec|avformat|avutil|avfilter|avdevice|swscale|swresample|postproc)\.so',
        re.IGNORECASE | re.MULTILINE,
    )
    assert not deny.search((dest / "runtime.txt").read_text())
    records = {}
    for stage in ["base", "made", "review"]:
        f = jobs / ("final-" + stage + ".trace")
        log = f.read_text()
        matches = deny.findall(log)
        assert not matches, matches[:10]
        execs = Counter(Path(x).name for x in re.findall(r'execve\("([^"]+)"', log))
        assert (
            "execveat(" not in log
            and execs["bun"]
            and set(execs) <= {"bun", "inspect", "prepare", "audio"}
        )
        assert "radeonsi_drv_video.so" in log and "vld.so" in log
        records[stage] = {
            "execs": execs,
            "opens": log.count("openat("),
            "deniedMatches": len(matches),
            "sha256": digest(f),
        }
    return records


def main():
    runs = trace()
    inputs = check_imports()
    baseline = load("phase6/results/renders.json")
    variants = load("phase6/results/variants.json")
    films = {}
    for f in sorted(out.glob("*.json")):
        k = f.stem
        report = load(f)
        check = load(f.with_suffix(".verified"))
        master = f.with_suffix(".mp4")
        assert (
            report["ok"]
            and report["raster"] == "gpu"
            and report["encoder"].startswith("vaapi-")
        )
        assert report["sha256"] == check["original"] == digest(master)
        assert digest(out / (k + "-web.mp4")) == check["preview"]
        assert f.with_suffix(".webp").read_bytes()[8:12] == b"WEBP"
        assert (
            check["frames"]
            == report["profile"]["surfaces"]["outputs"]
            == report["frames"]
        )
        sound = check_audio(master)
        assert sound["packets"] == check["aacPackets"]
        if k in baseline:
            assert sound["payload"] == baseline[k]["audio"], k
            if report["sha256"] != baseline[k]["sha256"]:
                assert k == "flight" and report["sha256"] in variants
                check["difference"] = variants[report["sha256"]]
            else:
                check["difference"] = []
        else:
            assert (
                min(sound["peak"]) > 500
                and sound["rms"] > 0.003
                and sound["stereoDifferences"] > 1000
            ), (k, sound)
        films[k] = dict(
            **check,
            audio=sound,
            encoder=report["encoder"],
            workers=report["workers"],
            gpuOutputs=report["profile"]["surfaces"]["outputs"],
            renderSeconds=report["seconds"],
            wallSeconds=report["elapsed"],
            alphaImports=report["profile"]["surfaces"]["alphaImports"],
        )
    new = set(films) - set(baseline)
    assert (
        len(films) == 51 and len(new) == len({films[k]["original"] for k in new}) == 36
    )
    assert len({films[k]["audio"]["payload"] for k in new}) == 36
    totals = {
        "frames": sum(m["frames"] for m in films.values()),
        "audioPackets": sum(m["aacPackets"] for m in films.values()),
        "exact": sum(not films[k]["difference"] for k in baseline),
        "segments": sum(len(r["segments"]) for r in inputs),
        "elapsed": sum(m["wallSeconds"] for m in films.values()),
        "renderSeconds": sum(m["renderSeconds"] for m in films.values()),
    }
    print(totals)
    (dest / "audit.json").write_text(
        json.dumps(
            {"totals": totals, "traces": runs, "inputs": inputs, "films": films},
            indent=2,
        )
        + "\n"
    )


if __name__ == "__main__":
    main()
