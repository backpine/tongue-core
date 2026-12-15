"""Bundle the self-contained page, original files and verification records."""

import json
import subprocess as sp
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from verify import audio, dest, hashfile, out, root

folder = Path(sys.argv[1]) if len(sys.argv) > 1 else out
movies = folder / "tongue-phase-6-1080p.zip"
source = folder / "tongue-phase-6-source.zip"
report = json.loads((dest / "renders.json").read_text())
assert len(report) == 15
with ZipFile(movies, "w", ZIP_STORED) as z:
    z.write(out / "index.html", "index.html", compress_type=ZIP_DEFLATED, compresslevel=1)
    z.write(dest.parent / "README.md", "README.md")
    for key, entry in report.items():
        clip = out / (key + "-n.mp4")
        assert hashfile(clip) == entry["sha256"]
        assert audio(out / (key + "-view.mp4")) == entry["audio"], key
        if key in ["flight", "iris", "ladder", "broadcast"]:
            assert audio(out / (key + "-mask.mp4")) == entry["audio"], key
        z.write(clip, key + ".mp4")
    for path in sorted(dest.glob("*.json")):
        z.write(path, "checks/" + path.name)
files = (
    sp.check_output(["git", "ls-files", "-co", "--exclude-standard", "-z", "--", "."], cwd=root)
    .decode()
    .split("\0")
)
with ZipFile(source, "w", ZIP_DEFLATED) as z:
    for name in sorted(set(files)):
        path = root / name
        if not name or not path.is_file() or path.is_symlink() or name.endswith(".pyc"):
            continue
        assert not name.startswith((".lab/", ".deps/", "out/")) and "/.tongue/" not in name
        z.write(path, "experiments/resident/" + name)
for file in [source, movies]:
    with ZipFile(file) as z:
        assert z.testzip() is None
        print(file, file.stat().st_size, len(z.namelist()))
