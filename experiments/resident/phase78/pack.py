"""Package only tested exports and lab sources, excluding run caches and pinned source videos."""

import json
import os
import shutil
import subprocess
import sys
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

os.chdir(Path(__file__).resolve().parent.parent)
target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("out/p78")
target.mkdir(exist_ok=True, parents=True)
results = Path("phase78/results")
out = Path("out/p78")
movies = json.loads((results / "audit.json").read_text())["films"]
base = json.loads(Path("phase6/results/renders.json").read_text())
names = json.loads(
    subprocess.check_output(
        [
            "bun",
            "-e",
            'import catalog from "./phase78/catalog.mjs"; import base from "./phase6/cases.mjs";console.log(JSON.stringify([...catalog,...base].map(x=>x.key)))',
        ]
    )
)
assert len(movies) == len(names) == len(set(names)) == 51
for name in ("online", "offline"):
    data = json.loads((results / (name + ".json")).read_text())
    assert data["sha256Matches"] == 51 and not data["errors"]
shutil.copyfile(out / "offline.html", target / "tongue-studios.html")
for label, keys in [
    ("studios", [k for k in names if k not in base]),
    ("benchmarks", [k for k in names if k in base]),
]:
    archive = target / ("tongue-" + label + "-1080p.zip")
    manifest = []
    with ZipFile(archive, "w", ZIP_STORED) as z:
        for key in keys:
            path = out / "suite" / (key + ".mp4")
            name = f"{names.index(key) + 1:02d}-{key}.mp4"
            digest = sha256(path.read_bytes()).hexdigest()
            assert digest == movies[key]["original"]
            manifest.append(f"{digest}  {name}\n")
            z.write(path, name)
        z.writestr("SHA256SUMS", "".join(manifest))
        for file in sorted(results.glob("*.json")):
            z.write(file, "checks/" + file.name, compress_type=ZIP_DEFLATED)
        z.write("phase78/README.md", "README.md")
    with ZipFile(archive) as z:
        assert not z.testzip()
        print(archive, archive.stat().st_size)
files = (
    subprocess.check_output(
        ["git", "ls-files", "-co", "--exclude-standard", "-z", "--", "."]
    )
    .decode()
    .split("\0")
)
archive = target / "tongue-studios-source.zip"
with ZipFile(archive, "w", ZIP_DEFLATED) as z:
    for name in sorted(set(files)):
        path = Path(name)
        if not name or not path.is_file() or path.is_symlink() or path.suffix == ".pyc":
            continue
        assert (
            not name.startswith((".lab/", ".deps/", "out/")) and "/.tongue/" not in name
        )
        z.write(path, "experiments/resident/" + name)
    assert "experiments/resident/phase78/results/audit.json" in z.namelist()
with ZipFile(archive) as z:
    assert not z.testzip()
    print(archive, archive.stat().st_size)
