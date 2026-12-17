# Original 120 bpm stereo test. Room tails, sub, brushed hats and alternating mallets.
import numpy as np,wave
from pathlib import Path
r=44100
x=np.zeros((8*r,2))
s=np.random.default_rng(3765)
def add(at,length,pan,fn):
    i=round(at*r)
    t=np.arange(min(round(length*r),len(x)-i))/r
    if not len(t):return
    a=fn(t)*np.minimum(1,t*550)*np.minimum(1,(t[-1]-t)*60)
    x[i:i+len(t)]+=a[:,None]*np.sqrt([1-pan,1+pan])
def hz(k):return 440*2**((k-69)/12)
sin=lambda a:np.sin(2*np.pi*a)
chords=[[50,57,61,64,66],[45,52,59,61,64],[47,54,57,62,66],[43,50,57,59,66]]
for j,c in enumerate(chords):
    for i,n in enumerate(c):
        add(j*2,2.65,(i-2)*.38,lambda t:.038*(sin(hz(n)*t)+.7*sin(hz(n)*1.002*t))*np.minimum(1,t*4)*np.exp(-.8*t))
    for i in range(8):
        p=j*2+i/4
        f=hz(c[[1,3,2,4,1,2,3,2][i]]+12)
        for d in range(3):
            add(p+.375*d,1.2,(-1)**(i+d)*.67,lambda t:.108*.32**d*sin(f*t+.28*np.exp(-16*t)*sin(3*f*t))*np.exp(-6*t))
        if i%2==0:
            add(p,.42,0,lambda t:.51*sin(47*t+2.5*(1-np.exp(-55*t)))*np.exp(-10*t))
            add(p+.085,.4,0,lambda t:.215*(sin(hz(c[0]-12)*t)+.21*sin(hz(c[0])*t))*np.exp(-4*t))
        if i%4==2:
            add(p,.3,0,lambda t:(.08*s.normal(size=len(t))+.12*sin(185*t))*np.exp(-22*t))
        add(p,.15,.48*(-1)**i,lambda t:.027*np.diff(s.normal(size=len(t)+1))*np.exp(-(42 if i%2 else 105)*t))
x*=np.clip((8-np.arange(len(x))/r)*2,0,1)[:,None]
with wave.open(str(Path(__file__).resolve().parents[1]/'films/prism/assets/prism.wav'),'wb') as w:
    w.setparams((2,2,r,0,'NONE','NONE'))
    w.writeframes((x*27000/abs(x).max()).astype('<i2').tobytes())
