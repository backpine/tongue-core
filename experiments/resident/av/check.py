"""Independent offline checks of completed movies. Never called by the renderer."""
import json,sys,subprocess as sp, re,os,hashlib,math
from pathlib import Path
import numpy as np
from scipy.signal import correlate
root=Path(__file__).resolve().parents[1]
os.chdir(root/'out/av')
def run(*cmd):
    return sp.check_output(cmd)
def db(n):
    return round(20*math.log10(max(1e-8,float(n))),4)
def decode(key,mode,frames):
    f=key+'-'+mode+'.mp4'
    data=Path(f).read_bytes()
    assert 0<data.find(b'moov')<data.find(b'mdat')
    v,a=json.loads(run('ffprobe','-v','error','-show_streams','-of','json',f))['streams']
    assert int(v['nb_frames'])==frames and (v['width'],v['height'])==(1920,1080)
    assert a['sample_rate']=='48000' and a['channels']==2 and a['codec_name']=='aac'
    if mode=='b':
        assert abs(float(a['duration'])-frames/30)<.00001 and float(a['start_time'])==0
        assert abs(float(v['duration'])-frames/30)<.00001 and float(v['start_time'])==0
        pk=json.loads(run('ffprobe','-v','error','-show_packets','-show_entries','packet=stream_index,pts,dts,duration,flags','-of','json',f))['packets']
        vp,ap=([p for p in pk if p['stream_index']==i] for i in range(2))
        assert len(vp)==frames and all(p['pts']==p['dts']==i*1600 and p['duration']==1600 for i,p in enumerate(vp))
        assert all(p['pts']==p['dts']==i*1024-2048 for i,p in enumerate(ap))
        assert ap[-1]['pts']+ap[-1]['duration']==frames*1600
        assert all('K' in vp[i]['flags'] for i in range(0,frames,60))
    pcm=run('ffmpeg','-v','error','-xerror','-i',f,'-map','0:a','-f','s16le','-')
    assert len(pcm)>=frames*6400,(key,mode,len(pcm),frames*6400)
    pcm=pcm[:frames*6400]
    digest=hashlib.sha256(pcm).hexdigest()[:16]
    Path(digest+'.pcm').write_bytes(pcm)
    x=np.frombuffer(pcm,'<i2').reshape(-1,2).astype(float)/32768
    return x,dict(pcm=digest,peak=db(np.max(np.abs(x))),rms=db(np.mean(x*x)**.5),sha256=hashlib.sha256(data).hexdigest(),duration=float(a['duration']),seconds=json.loads(Path(f[:-3]+'json').read_text())['seconds'])
def lag(x,y):
    return int(np.argmax(correlate(y,x,method='fft'))-len(x)+1)
def check(k):
    f=json.loads(Path(k+'-a.json').read_text())['frames']
    x,a=decode(k,'a',f)
    y,b=decode(k,'b',f)
    result=dict(a=a,b=b,frames=f)
    if a['rms']>-120:
        result.update(level=round(b['rms']-a['rms'],4),correlation=round(float(np.sum(x*y)/np.linalg.norm(x)/np.linalg.norm(y)),7),
        lag=[lag(xx[:,ch],yy[:,ch]) for xx,yy in zip(np.array_split(x,3),np.array_split(y,3)) for ch in range(2)])
    else:assert b['rms']<-120
    stats=k+'-frames.log'
    report=sp.run(['ffmpeg','-nostdin','-hide_banner','-v','info','-xerror','-threads','2','-i',k+'-a.mp4','-threads','2','-i',k+'-b.mp4','-filter_complex_threads','2','-filter_complex','[0:v]settb=1/30,setpts=N[a];[1:v]settb=1/30,setpts=N[b];[a][b]ssim=shortest=1:stats_file='+stats,'-an','-f','null','-'],capture_output=True,check=True)
    scores=[float(v) for v in re.findall(r'All:([.0-9]+)',Path(stats).read_text())]
    assert len(scores)==f
    result.update(ssim=round(sum(scores)/f,6),worst=min(scores))
    print(k,a['rms'],b['rms'],result.get('lag'),result.get('correlation'),result['ssim'],flush=True)
    (root/'av/results'/(k+'.json')).write_text(json.dumps(result,indent=2)+'\n')
for k in sys.argv[1:]:check(k)
