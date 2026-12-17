"""Package the two self-contained comparison sets. Run after page.mjs."""
from pathlib import Path
import hashlib,json,os,sys,zipfile
root=Path(__file__).resolve().parents[1]
folder=root/'out/av'
dest=Path(sys.argv[1] if len(sys.argv)>1 else folder)
for num in [1,2]:
    page=folder/f'pack-{num}.html'
    keys=[e['key'] for e in json.loads(page.read_text().split("const examples=",1)[1].split(",audioFiles=",1)[0])]
    name=dest/f'tongue-native-av-{num}.zip'
    with zipfile.ZipFile(name,'w',zipfile.ZIP_STORED) as pack:
        pack.write(page,'index.html',compress_type=zipfile.ZIP_DEFLATED,compresslevel=1)
        for key in keys:
            metrics=root/'av/results'/f'{key}.json'
            info=json.loads(metrics.read_text())
            pack.write(metrics,'checks/'+metrics.name)
            for mode in ['a','b']:
                movie=folder/f'{key}-{mode}.mp4'
                assert hashlib.sha256(movie.read_bytes()).hexdigest()==info[mode]['sha256']
                pack.write(movie,movie.name)
                timing=movie.with_suffix('.json')
                pack.write(timing,'timings/'+timing.name)
    with zipfile.ZipFile(name) as pack:
        assert pack.testzip() is None
    print(name,name.stat().st_size,keys)
