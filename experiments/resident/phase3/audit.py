"""Verify libva events for every direct worker and rejection of the legacy path."""
from pathlib import Path
from collections import Counter
import hashlib,json,re
r=Path(__file__).resolve().parents[1]
lab=r/'.lab/p3'
dest=r/'phase3/results'
def digest(f):
    with f.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()
trace=(lab/'calls.log').read_text()
calls=Counter(Path(p).name for p in re.findall(r'execve\("([^"]+)"',trace))
assert set(calls)=={'bun','audio'} and calls['audio']==14 and 'execveat(' not in trace
assert 'PHASE3_GUARD avcodec_find_encoder_by_name' in (lab/'control.log').read_text()
assert not re.search(r'FAILED|cannot be preloaded|PHASE3_GUARD', (lab/'verified.log').read_text())
symbols=(lab/'symbols.txt').read_text().splitlines()
assert not any(sym.startswith('av') for sym in symbols)
report={'programs':dict(calls),'legacyControl':'avcodec_find_encoder_by_name rejected','encoderImports':symbols,'cases':{}}
for status in sorted((lab/'audit').glob('*-c.json')):
    key=status.stem[:-2]
    run=json.loads(status.read_text())
    ref=json.loads((dest/(key+'.json')).read_text())
    workers=0
    pics=0
    for t in status.parent.glob(status.stem+'.trace.*'):
        data=t.read_text()
        if 'VAEntrypointEncSlice' not in data:continue
        workers+=1
        enc='HEVC' if key=='hevc' else 'H264'
        events=Counter(re.findall(r'=(va\w+) ret = VA_STATUS_SUCCESS',data))
        assert not re.search(r' ret = (?!VA_STATUS_SUCCESS)',data)
        n=data.count('--VAEncPictureParameterBuffer'+enc)
        assert n>0 and data.count('--VAEncSliceParameterBuffer'+enc)==n
        for func in ['vaBeginPicture','vaRenderPicture','vaEndPicture','vaSyncSurface']:assert events[func]==n
        assert events['vaCreateConfig']==events['vaDestroyConfig']==events['vaCreateContext']==events['vaDestroyContext']==1
        assert events['vaExportSurfaceHandle']==3 and events['vaCreateSurfaces']==events['vaDestroySurfaces']==7
        assert events['vaCreateBuffer']==events['vaDestroyBuffer'] and events['vaMapBuffer']==events['vaUnmapBuffer']
        assert not any(events[fn] for fn in ['vaGetImage','vaPutImage','vaDeriveImage'])
        assert events['vaTerminate']==1
        pics+=n
    assert pics==run['frames']==ref['frames'] and workers==run['workers']
    report['cases'][key]=dict(workers=workers,pictures=pics,exportedSurfaces=3*workers,
       sameFile=digest(status.with_suffix('.mp4'))==ref['c']['sha256'])
assert len(report['cases'])==14
(dest/'audit.json').write_text(json.dumps(report,indent=2)+'\n')
print('Frames',sum(s['pictures'] for s in report['cases'].values()),'workers',sum(s['workers'] for s in report['cases'].values()))
print('File differences',[k for k,v in report['cases'].items() if not v['sameFile']])
