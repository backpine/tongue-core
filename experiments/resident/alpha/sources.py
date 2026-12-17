"""Generate the three transparent VP9 sources. Runs separately from both renderers."""
import cairo as c
import math as m
import subprocess, sys
from pathlib import Path

pi, sin, cos = m.pi, m.sin, m.cos
root = Path(__file__).resolve().parents[1] / ".lab/alpha/sources"
root.mkdir(exist_ok=True, parents=True)

def color(s, a=1):
    return (*[int(s[i:i+2], 16)/255 for i in (0, 2, 4)], a)

def roundrect(g, x, y, w, h, r):
    g.new_sub_path()
    for k, (u,v) in enumerate([(x+w-r,y+r),(x+w-r,y+h-r),(x+r,y+h-r),(x+r,y+r)]):
        g.arc(u,v,r,(k-1)*pi/2,k*pi/2)
    g.close_path()

def gradient(x, y, w, h, stops):
    p = c.LinearGradient(x,y,w,h)
    for at, hex, a in stops:
        p.add_color_stop_rgba(at,*color(hex,a))
    return p

def glow(g, x,y,w,h,hex,a):
    g.save()
    g.translate(x,y)
    g.scale(w,h)
    p=c.RadialGradient(0,0,0,0,0,1)
    for t in [0,.2,.4,.6,.8,1]:
        p.add_color_stop_rgba(t,*color(hex,a*(1-t*t)**3))
    g.set_source(p)
    g.paint()
    g.restore()

def iris(g,t):
    # Perspective projection of a ring of revolving glass vanes.
    g.translate(540,510)
    glow(g,0,424,408,82,'00001e',.54)
    g.rotate(.15*sin(t))
    g.scale(.99,.88+.1*sin(t))
    blades=[]
    for i in range(40):
        a=i*pi/20+t
        z=90*sin(3*a-t*2)+40*sin(a)
        blades.append((z,a))
    for z,a in sorted(blades):
        g.save()
        k=1340/(1340-z)
        g.scale(k,k)
        g.rotate(a)
        g.translate(273+29*sin(a*3+t),0)
        g.rotate(.70+.58*sin(a*2+t))
        g.scale(.62+.35*sin(a*3-t+.3),1)
        g.scale(111,185)
        g.arc(0,0,1,0,2*pi)
        g.set_source(gradient(-.8,-.86,.7,.9,[(0,'fff7d0',.94),(.11,'ffad73',.82),(.33,'fa4377',.47),(.53,'8209e5',.36),(.8,'2643ff',.58),(.98,'23f6ff',.94)]))
        g.fill_preserve()
        g.set_source(gradient(0,-1,0,1,[(0,'ffffea',1),(.22,'fffcb5',.24),(.55,'6f9aff',.22),(1,'bffeff',1)]))
        g.set_line_width(.019)
        g.stroke()
        g.arc(0,0,.93,3.82,5.0)
        g.set_source_rgba(*color('fff4e3',.62))
        g.set_line_width(.012)
        g.stroke()
        g.restore()

def ladder(g,t):
    # Five stationary samples, with a moving wave and a continuous feather above.
    for i in range(5):
        x=174+320*i
        a=i/4
        y=300+60*sin(t*2+.74*i)
        glow(g,x,535,190,52,'10012f',a*.55)
        g.arc(x,y,139,0,2*pi)
        p=c.RadialGradient(x-46,y-69,8,x,y,140)
        for pos,hex in [(0,'fff8c6'),(.18,'fff161'),(.55,'ff8843'),(.78,'ff4249'),(.97,'d92065'),(1,'ff7292')]:
            p.add_color_stop_rgba(pos,*color(hex,a))
        g.set_source(p)
        g.fill()
        g.set_source_rgba(*color('ffffff',a*.8))
        g.set_line_width(4)
        g.arc(x,y,129,pi*1.16,pi*1.41)
        g.stroke()
    roundrect(g,24,22,1580,36,18)
    g.set_source(gradient(24,0,1604,0,[(0,'ff6242',0),(1,'ff6242',1)]))
    g.fill()

def broadcast(g,t):
    g.translate(60+18*sin(t),36)
    glow(g,505,206,657,235,'080721',.7)
    roundrect(g,0,0,1010,218,34)
    g.set_source(gradient(0,0,1010,0,[(0,'0b1936',.96),(.68,'0d2150',.7),(1,'192138',.43)]))
    g.fill_preserve()
    g.set_source_rgba(*color('ffffff',.48))
    g.set_line_width(2)
    g.stroke()
    g.save()
    roundrect(g,0,0,1010,218,34)
    g.clip()
    glow(g,100+820*(.5-.5*cos(t)),236,500,187,'4452ff',.52)
    for i in range(42):
        x=639+8*i
        h=14+104*(.5+.5*sin(.15*i+3*t))*(.5+.5*cos(.59*i-6*t))
        roundrect(g,x,109-h/2,4,h,2)
        g.set_source_rgba(*color('83f6ea',.5+.5*sin(.075*i)))
        g.fill()
    g.restore()
    g.set_source_rgba(*color('71ffce'))
    g.arc(66,64,9+3*sin(t*6),0,2*pi)
    g.fill()
    g.select_font_face("DejaVu Sans",c.FONT_SLANT_NORMAL,c.FONT_WEIGHT_BOLD)
    g.set_font_size(22)
    g.move_to(92,72)
    g.show_text("O N   A I R     /     0 3")
    g.set_source_rgba(*color('ffffff'))
    g.set_font_size(51)
    g.move_to(48,155)
    g.show_text("Studio session")

for name,w,h,fn in [('iris',1080,1080,iris),('ladder',1628,600,ladder),('broadcast',1184,336,broadcast)]:
    if sys.argv[1:] and name not in sys.argv[1:]: continue
    path = root/(name+'.webm')
    with subprocess.Popen(['ffmpeg','-nostdin','-y','-v','error','-f','rawvideo','-s',f'{w}x{h}','-r','30','-pix_fmt','bgra','-i','-',
        '-vf','format=gbrap,unpremultiply=inplace=1,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p',
        '-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709','-c:v','libvpx-vp9','-g','30',
        '-row-mt','1','-threads','5','-speed','4','-crf','14','-b:v','0','-auto-alt-ref','0','-lag-in-frames','0',str(path)],stdin=subprocess.PIPE) as p:
        for f in range(180):
            surf=c.ImageSurface(c.FORMAT_ARGB32,w,h)
            fn(c.Context(surf),2*pi*f/180)
            if f==0: surf.write_to_png(str(root/(name+'.png')))
            p.stdin.write(surf.get_data())
    if p.returncode: raise SystemExit(p.returncode)
    print(path,flush=True)
