"""Package the HTML viewer, direct MP4s and checks. Run from experiments/resident."""
import hashlib,json,subprocess as sp,sys,zipfile
from pathlib import Path
dest=Path(sys.argv[1]) if len(sys.argv)>1 else Path('out/p3')
movies=dest/'tongue-phase-3-1080p.zip'
source=dest/'tongue-phase-3-source.zip'
with zipfile.ZipFile(movies,'w',zipfile.ZIP_STORED) as z:
    z.write('out/p3/index.html','index.html',compress_type=zipfile.ZIP_DEFLATED,compresslevel=1)
    z.write('phase3/README.md','README.md')
    clips=sorted(Path('out/p3').glob('*-c.mp4'))
    assert len(clips)==14
    for f in clips:
        stats=json.loads(Path('phase3/results',f.stem[:-2]+'.json').read_text())
        with f.open('rb') as stream:assert hashlib.file_digest(stream,'sha256').hexdigest()==stats['c']['sha256']
        z.write(f,f.name)
    for f in sorted(Path('phase3/results').glob('*.json')):z.write(f,'checks/'+f.name)
files=sp.check_output(['git','ls-files','-co','--exclude-standard','-z','--','.']).decode().split('\0')
with zipfile.ZipFile(source,'w',zipfile.ZIP_DEFLATED) as z:
    for f in sorted(set(files)):
        if not f or not Path(f).is_file() or Path(f).is_symlink() or f.endswith('.pyc'):continue
        assert not f.startswith(('.lab/','.deps/','out/')) and '/.tongue/' not in f
        z.write(f,'experiments/resident/'+f)
for file in [source,movies]:
    with zipfile.ZipFile(file) as z:
        assert z.testzip() is None
        print(file,file.stat().st_size,len(z.namelist()))
