import {resolve} from "node:path";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import jpeg from "jpeg-js";
const dir=resolve(import.meta.dir,"../../out/pantry/installed");
const dec=resolve(dir,"native-frames"),out=resolve(dir,"moving-finish");
mkdirSync(dec,{recursive:true});mkdirSync(out,{recursive:true});
const vid=resolve(dir,"installed-ai-native.mp4");
const command=(args:string[])=>{const r=Bun.spawnSync(args);if(r.exitCode!==0)throw Error(r.stderr.toString());return r.stdout.toString().trim();};
const count=Number(command(["ffprobe","-v","error","-select_streams","v:0","-show_entries","stream=nb_frames","-of","csv=p=0",vid]));
if(!Number.isInteger(count)||count<2)throw Error("Invalid native frame count");
command(["ffmpeg","-v","error","-y","-i",vid,"-vf","scale=600:750","-fps_mode","passthrough","-q:v","2","-start_number","0",resolve(dec,"%04d.jpg")]);
// The keyframes identify the inset panels in the native take, measured on a 600 x 750 frame.
type Point=readonly [number,number]; type Quad=readonly [Point,Point,Point,Point];
type Marker={t:number; upper:Quad;lower:Quad};
function point(p:unknown):p is Point {return Array.isArray(p)&&p.length===2&&p.every(n=>typeof n==="number"&&Number.isFinite(n));}
function quad(q:unknown):q is Quad {return Array.isArray(q)&&q.length===4&&q.every(point);}
function marker(m:unknown):m is Marker{return !!m&&typeof m==="object"&&"t" in m&&typeof m.t==="number"&&"upper" in m&&quad(m.upper)&&"lower" in m&&quad(m.lower);}
const parsed:unknown=JSON.parse(readFileSync(resolve(import.meta.dir,"finish-markers.json"),"utf8"));
if(!Array.isArray(parsed)||!parsed.every(marker)||!parsed.length)throw Error("Invalid finish markers");
const marks:Marker[]=parsed;
const at=(t:number,part:"upper"|"lower",u:number,v:number)=>{
 const b=marks.find(m=>m.t>=t)??marks[marks.length-1];if(!b)throw Error("markers");
 const a=marks[Math.max(0,marks.indexOf(b)-1)]??b,k=Math.max(0,Math.min(1,(t-a.t)/(b.t-a.t||1)));
 const xy=(q:Quad,c:0|1)=>(1-v)*((1-u)*q[0][c]+u*q[1][c])+v*((1-u)*q[3][c]+u*q[2][c]);
 return [Math.round(xy(a[part],0)*(1-k)+xy(b[part],0)*k),Math.round(xy(a[part],1)*(1-k)+xy(b[part],1)*k)];
};
const W=512,H=136,gridX=12,gridY=5;
for(const part of ["upper","lower"] satisfies ("upper"|"lower")[]){
 const anchor=jpeg.decode(readFileSync(resolve(dir,"maps",part+".jpg")));
 let reference:Float32Array|undefined,filtered:Float32Array|undefined;
 for(let f=0;f<360;f++){
  const t=f/359,idx=Math.round(t*(count-1));
  const source=jpeg.decode(readFileSync(resolve(dec,String(idx).padStart(4,"0")+".jpg")));
  const light=new Float32Array(gridX*gridY);
  for(let j=0;j<gridY;j++)for(let i=0;i<gridX;i++){
    const lum:number[]=[];
    for(let k=0;k<36;k++){
      const u=.02+.96*(i+((k%6)+.5)/6)/gridX;
      let v=.05+.90*(j+(Math.floor(k/6)+.5)/6)/gridY;
      if(u>.29&&u<.71&&v>.30&&v<.72)v=v<.5?.24:.78;
      const [x,y]=at(t,part,u,v);const off=(Math.max(0,Math.min(749,y??0))*600+Math.max(0,Math.min(599,x??0)))*4;
      lum.push((source.data[off]??0)*.213+(source.data[off+1]??0)*.715+(source.data[off+2]??0)*.072);
    }
    light[j*gridX+i]=lum.sort((a,b)=>a-b)[18]??1;
  }
  reference??=light.slice();filtered??=new Float32Array(light.length).fill(1);
  for(let k=0;k<light.length;k++){
    const ratio=Math.min(1.22,Math.max(.66,(light[k]??1)/(reference[k]||1)));
    filtered[k]=(filtered[k]??1)*.86+ratio*.14;
  }
  const pic=Buffer.alloc(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const xx=x*(gridX-1)/(W-1),yy=y*(gridY-1)/(H-1),ix=Math.floor(xx),iy=Math.floor(yy);
    const get=(dx:number,dy:number)=>filtered?.[Math.min(gridY-1,iy+dy)*gridX+Math.min(gridX-1,ix+dx)]??1;
    const fx=xx-ix,fy=yy-iy;
    const gain=(1-fy)*((1-fx)*get(0,0)+fx*get(1,0))+fy*((1-fx)*get(0,1)+fx*get(1,1));
    const i=(y*W+x)*4,a=(Math.floor(y*anchor.height/H)*anchor.width+Math.floor(x*anchor.width/W))*4;
    for(let c=0;c<3;c++)pic[i+c]=Math.min(255,Math.round((anchor.data[a+c]??0)*gain));
    pic[i+3]=255;
  }
  writeFileSync(resolve(out,part+"-"+String(f).padStart(4,"0")+".jpg"),jpeg.encode({width:W,height:H,data:pic},94).data);
 }
}
