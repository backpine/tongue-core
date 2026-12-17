"""Independent verification and HTML preview production, after timed renders."""
import hashlib,json,math,os,re,statistics,subprocess as sp,sys
from pathlib import Path
import numpy as np
from scipy.signal import correlate
root=Path(__file__).resolve().parents[1]
base=root/'out/av'
out=root/'out/p3'
lab=root/'.lab/p3'
results=root/'phase3/results'
os.chdir(out)
def read(p):return json.loads(p.read_text())
def digest(d):return hashlib.sha256(d).hexdigest()
def ff(*args):
    return sp.check_output(['ffmpeg','-nostdin','-loglevel','error','-xerror','-y',*args])
def probe(path):
    return json.loads(sp.check_output(['ffprobe','-v','error','-show_streams','-show_packets','-show_entries',
        'packet=stream_index,pts,dts,duration,flags,pos,size','-of','json',path]))
def audio(path,count):
    raw=ff('-i',path,'-map','0:a','-f','s16le','-')[:count*4]
    assert len(raw)==count*4
    pcm=np.frombuffer(raw,dtype='<i2').reshape(-1,2).astype(float)/32768
    name=digest(raw)[:20]
    (out/(name+'.pcm')).write_bytes(raw)
    return pcm,dict(pcm=name,rms=round(20*math.log10(np.sqrt((pcm**2).mean())),4),
                    peak=round(20*math.log10(abs(pcm).max()),4))
def validate(path,key,frames):
    data=path.read_bytes()
    assert 0<data.index(b'moov')<data.index(b'mdat')
    meta=probe(path)
    v,a=meta['streams']
    hevc=key=='hevc'
    assert v['codec_name']==('hevc' if hevc else 'h264') and v['profile']==('Main' if hevc else 'High')
    assert (v['width'],v['height'],v['pix_fmt'],v['has_b_frames'],v['avg_frame_rate'])==(1920,1080,'yuv420p',0,'30/1')
    assert all(v[k]=='bt709' for k in ['color_space','color_transfer','color_primaries']) and v['color_range']=='tv'
    assert (a['codec_name'],a['profile'],a['sample_rate'],a['channels'])==('aac','LC','48000',2)
    for s in [a,v]:
        assert s['time_base']=='1/48000' and s['duration_ts']==frames*1600 and s['start_pts']==0
    video,audio_pk=[[p for p in meta['packets'] if p['stream_index']==i] for i in (0,1)]
    assert len(video)==frames==int(v['nb_frames'])
    assert len(audio_pk)==math.ceil((frames*1600+2048)/1024)
    def payload(p):
        start,n=int(p['pos']),int(p['size'])
        assert n>0 and start+n<=len(data)
        return data[start:start+n]
    h=hashlib.sha256()
    for i,p in enumerate(audio_pk):
        assert p['pts']==p['dts']==i*1024-2048 and p['duration']==min(1024,frames*1600-p['pts'])
        h.update(payload(p))
    gops=[];slices=[]
    for i,p in enumerate(video):
        assert p['pts']==p['dts']==i*1600 and p['duration']==1600
        stream=memoryview(payload(p)); pos=0; num=0
        while pos<len(stream):
            n=int.from_bytes(stream[pos:pos+4],'big')
            pos+=4
            assert n>0 and pos+n<=len(stream)
            kind=((stream[pos]>>1)&63) if hevc else stream[pos]&31
            if kind in ((1,19,20) if hevc else (1,5)):
                assert (kind!=1)==('K' in p['flags'])==(i%60==0),(key,i,kind)
                if kind!=1:gops.append(i)
                slices.append(digest(stream[pos:pos+n]))
                num+=1
            else: assert kind in ((35,39,40) if hevc else (6,9)),(key,i,kind)
            pos+=n
        assert num==1
    return dict(sha256=digest(data),aac=h.hexdigest(),keys=gops,bytes=len(data)),slices
def compare(key,files,n):
    # Compare all original 1080p frames before scaling. The joint preview only
    # displays the three images, ensuring one shared frame clock in browsers.
    inputs=[]
    for f in files:inputs+=['-threads','2','-i',f]
    filters = ';'.join(f'[{i}:v]settb=1/30,setpts=N,split={3 if i==2 else 2}[v{i}][s{i}]'+('[p]' if i==2 else '') for i in range(3))
    filters+=f';[s0][s2]ssim=shortest=1:stats_file={key}.ssim,nullsink;[s1][p]psnr=shortest=1:stats_file={key}.psnr,nullsink'
    filters+=''.join(f';[v{i}]scale=768:432:flags=lanczos,setsar=1[small{i}]' for i in range(3))
    filters+=';[small0][small1][small2]hstack=inputs=3:shortest=1[result]'
    preview=key+'-preview.mp4'
    ff(*inputs,'-filter_complex_threads','2','-filter_complex',filters,'-map','[result]','-an','-c:v','libx264',
        '-preset','veryfast','-threads','4','-crf','17','-movflags','+faststart',preview)
    ssim=list(map(float,re.findall(r'All:([\d.]+)',Path(key+'.ssim').read_text())))
    psnr=re.findall(r'psnr_avg:([^ ]+)',Path(key+'.psnr').read_text())
    assert len(ssim)==len(psnr)==n==int(probe(preview)['streams'][0]['nb_frames']),(key,len(ssim),len(psnr))
    assert min(ssim)>.99
    return dict(mean=round(statistics.mean(ssim),6),worst=min(ssim),identical=psnr.count('inf'),
                worstPSNR=min([float(p) for p in psnr if p!='inf'],default=None))
def check(key):
    old=read(root/'av/results'/(key+'.json'))
    n=old['frames']
    files=[base/(key+'-a.mp4'),out/(key+'-b.mp4'),out/(key+'-c.mp4')]
    assert digest(files[0].read_bytes())==old['a']['sha256']
    result=dict(frames=n,a=dict(sha256=old['a']['sha256'],seconds=old['a']['seconds']))
    pcm={}; vcl={}
    for k,f in zip('abc',files):
        if k!='a':
            result[k],vcl[k]=validate(f,key,n)
            runs=[read(d/(key+'-'+k+'.json')) for d in [out,lab/'second',lab/'third']]
            for run in runs:
                assert run['mode']==k and run['frames']==n and run['profile']['surfaces']['outputs']==n
                assert run['workers']==(4 if key=='parallel' else 1)
            times=[r['seconds'] for r in runs]
            result[k].update(times=times,seconds=statistics.median(times),
                encodeMs=statistics.median(r['profile']['stages']['encode']+r['profile']['stages']['finish'] for r in runs))
        pcm[k],stats=audio(f,n*1600)
        result[k].update(stats)
    assert result['c']['aac']==result['b']['aac'] and np.array_equal(pcm['b'],pcm['c'])
    result['equalSlices']=sum(i==j for i,j in zip(vcl['b'],vcl['c']))
    result['offsets']=[]
    if key!='orbit':
        for a,c in zip(np.array_split(pcm['a'],3),np.array_split(pcm['c'],3)):
            for ch in [0,1]:result['offsets'].append(int(correlate(c[:,ch],a[:,ch],method='fft').argmax())-len(a)+1)
        assert result['offsets']==[0]*6
        assert abs(result['c']['rms']-result['a']['rms'])<.06
    else:assert result['c']['rms']<-90
    result.update(compare(key,files,n))
    assert result['worstPSNR'] is None or result['worstPSNR']>48
    print(key,n,result['equalSlices'],result['identical'],result['worstPSNR'],result['mean'],flush=True)
    (results/(key+'.json')).write_text(json.dumps(result,indent=2)+'\n')
if __name__=='__main__':
    for key in sys.argv[1:]:check(key)
