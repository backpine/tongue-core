"""Compare the traced rerenders with their untraced review copies."""
from pathlib import Path
from collections import Counter
import hashlib, json, re, subprocess as sp
import numpy as np
from scipy.signal import correlate

root=Path(__file__).resolve().parents[1]
lab=root/'.lab/av'
movies=root/'out/av'
def run(*args):
    return sp.check_output(['ffmpeg','-v','error','-xerror',*args])
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
def launches(path):
    calls=Counter(Path(p).name for p in re.findall(r'execve\("([^"]+)"',path.read_text()))
    assert set(calls)=={'bun','audio'} and 'execveat(' not in path.read_text()
    return calls
counts=launches(lab/'processes.trace')
assert counts['audio']==14
report={'executables':counts,'matches':{},'differentVideo':{}}
for p in sorted((lab/'verified').glob('*-b.mp4')):
    key=p.stem[:-2]
    base=movies/p.name
    same=digest(base)==digest(p)
    report['matches'][key]=same
    if same:continue
    def audio_sha(path):
        return run('-i',path,'-map','0:a','-c','copy','-f','hash','-hash','sha256','-').decode().strip()
    assert audio_sha(p)==audio_sha(base)
    lines=run('-i',base,'-i',p,'-lavfi','ssim=stats_file=-','-an','-f','null','-').decode()
    scores=[float(s) for s in re.findall(r'All:([.0-9]+)',lines)]
    assert len(scores)==json.loads(base.with_suffix('.json').read_text())['frames']
    extra=lab/'repeat'/p.name
    report['differentVideo'][key]={'aacIdentical':True,'verifiedHash':digest(p),'minimumSSIM6dp':min(scores),'extraRunMatchedOriginal':extra.exists() and digest(extra)==digest(base)}
assert len(report['matches'])==14
def samples(path):
    return np.frombuffer(run('-i',path,'-map','0:a','-f','s16le','-'),dtype='<i2').reshape(-1,2).astype(float)
n=77*1600
expected=samples(movies/'signal-b.mp4')[17*1600:94*1600]
clip=samples(lab/'range.mp4')[:n]
assert clip.shape==expected.shape==(n,2)
lag=[int(np.argmax(correlate(clip[:,ch],expected[:,ch],method='fft'))-n+1) for ch in [0,1]]
assert lag==[0,0]
trace=lab/'range.trace'
assert '"decode"' in trace.read_text() and '"encode"' in trace.read_text()
report['freshAudioImport']={'launches':launches(trace),'firstFrame':17,'endExclusive':94,'lagSamples':lag}
(root/'av/results/audit.json').write_text(json.dumps(report,indent=2)+'\n')
print(report)
