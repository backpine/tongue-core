"""One fresh media cache and three warm exports per configuration on the same Mac."""
import json
import os
import shutil
import statistics
import subprocess
import tempfile
import time
from pathlib import Path

Path(".bench").mkdir(exist_ok=True)
root = Path(tempfile.mkdtemp(prefix="apple-speed-", dir=".bench")).resolve()
print(root, flush=True)
(root / "package.json").write_text('{"private":true,"type":"module"}')
shutil.copyfile("tools/render-bench/films/everything/assets/media/camera.mp4", root / "camera.mp4")
film = root / "film.tsx"
film.write_text('''import { Film, Clip, Track, scene, Stage, video } from "@tongue-core/film";
const camera = video("camera.mp4");
const title = scene({ name: "title", duration: 360, render: () =>
  <Stage><div style={{width:400,height:72,background:"#2354ab",borderRadius:16}}/></Stage> });
export default <Film width={1920} height={1080} fps={30}>
  <Track id="camera"><Clip video={camera} in={0} out={12}/></Track>
  <Track id="title"><Clip scene={title} props={{}}/></Track>
</Film>''')
cli = ["bun", "packages/cli/src/bin.ts"]
(root / "doctor.json").write_bytes(subprocess.check_output(cli + ["doctor", "--json"]))
for name, workers, flags in [
    ("auto", 2, []),
    ("standard", 2, ["--renderer", "apple", "--apple-h264-quality", "standard"]),
    ("apple", 1, ["--renderer", "apple"]),
    ("hevc", 2, ["--renderer", "apple", "--encoder", "videotoolbox-hevc"]),
    ("x264", 2, ["--renderer", "ffmpeg", "--raster", "native", "--encoder", "x264"]),
]:
    env = dict(os.environ, TONGUE_MEDIA_CACHE=str(root / name))
    rows = []
    for i in range(4):
        movie = root / (name + ".mp4")
        start = time.perf_counter()
        data = subprocess.check_output(cli + ["render", str(film), "--out", str(movie), "--json",
                                               "--workers", str(workers)] + flags, env=env)
        wall = time.perf_counter() - start
        result = json.loads(data)
        assert result["frames"] == 360 and result["workers"] == workers
        assert result["raster"] == ("native" if name == "x264" else "gpu")
        if name != "x264":
            device = result["profile"]["device"]
            if name == "standard":
                assert device["appleH264"] == {"quality": "standard", "targetBps": 12000000}
            assert device["provider"] == "apple-macos-sdr" and not device.get("fallbackReason")
            assert sum(w["encoded"] for w in device["workers"]) == 360
            assert all(w["decoded"] and not w["hostFrames"] and not w["retainedSurfaces"] for w in device["workers"])
        rows.append(dict(wall=wall, result=result))
        (root / (name + ".json")).write_text(json.dumps(rows, indent=2))
    med = statistics.median(r["result"]["seconds"] for r in rows[1:])
    wall = statistics.median(r["wall"] for r in rows[1:])
    peak = max((w["maxRssKiB"] for r in rows for w in r["result"]["profile"].get("device", {}).get("workers", [])), default=0)
    print(f'{name} {workers} workers, cold {rows[0]["wall"]:.2f}s, warm {wall:.2f}s, '
          f'export {med:.2f}s, {360/med:.1f} fps, {movie.stat().st_size/1e6:.1f} MB, peak native worker RSS {round(peak/1024,1) if peak else "unavailable"} MiB', flush=True)
