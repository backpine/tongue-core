import { resolve } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import jpeg from "jpeg-js";

const dir = resolve(import.meta.dir, "../../out/pantry/installed");
type Point = readonly [number, number];
type Quad = readonly [Point, Point, Point, Point];
type Board = { id: string; corners: Quad; width: number; height: number; pull?: boolean };

const closed: Board[] = [
  { id: "left", corners: [[175,76],[282,76],[282,488],[175,488]], width: 320, height: 990 },
  { id: "right", corners: [[313,76],[417,75],[417,488],[313,488]], width: 320, height: 990 },
  { id: "upper", corners: [[175,513],[419,513],[419,571],[175,571]], width: 560, height: 150, pull: true },
  { id: "lower", corners: [[175,592],[419,592],[419,646],[175,646]], width: 560, height: 150, pull: true },
  { id: "stile", corners: [[163,78],[167,78],[167,485],[163,485]], width: 16, height: 850 },
  { id: "rail", corners: [[175,66],[278,66],[278,71],[175,71]], width: 280, height: 18 },
];
const opened: Board[] = [
  {id:"bay3",corners:[[223,102],[378,89],[378,169],[223,177]],width:480,height:220},
  {id:"bay2",corners:[[223,201],[378,196],[378,283],[223,284]],width:480,height:220},
  {id:"bay1",corners:[[224,297],[377,296],[377,387],[224,383]],width:480,height:220},
  {id:"bay0",corners:[[224,405],[377,409],[377,495],[224,485]],width:480,height:220},
  {id:"return3",corners:[[179,79],[220,102],[220,177],[178,180]],width:180,height:220},
  {id:"return2",corners:[[181,195],[219,203],[219,283],[180,286]],width:180,height:220},
  {id:"return1",corners:[[180,297],[220,298],[220,383],[180,386]],width:180,height:220},
  {id:"return0",corners:[[180,401],[220,404],[220,485],[180,497]],width:180,height:220},
  {id:"rear-door",corners:[[79,37],[157,66],[157,493],[79,515]],width:240,height:1000},
  {id:"outer-side",corners:[[438,76],[464,90],[461,655],[438,681]],width:130,height:990},
];
function project(boards: Board[], open: boolean) {
  const cmd = ["ffmpeg","-v","error",...(open?["-sseof","-0.08"]:[]),"-i",resolve(dir,"installed-ai-native.mp4"),"-frames:v","1","-q:v","2","-y",resolve(dir,"native-surface.jpg")];
  const process=Bun.spawnSync(cmd);
  if(process.exitCode!==0) throw Error(process.stderr.toString());
  const source=jpeg.decode(readFileSync(resolve(dir,"native-surface.jpg")));
  for(const {id,corners:[a,b,c,d],width,height,pull} of boards){
    const data=Buffer.alloc(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const u=(x+.5)/width, v=(y+.5)/height;
      // Fill the pull and its cast shadow with uninterrupted grain from above the handle.
      const py=pull && u>.32 && u<.70 && v>.30 && v<.73 ? .15+.25*(v-.30):v;
      const sx=((1-py)*(a[0]*(1-u)+b[0]*u)+py*(d[0]*(1-u)+c[0]*u))*source.width/600;
      const sy=((1-py)*(a[1]*(1-u)+b[1]*u)+py*(d[1]*(1-u)+c[1]*u))*source.height/750;
      const i=(y*width+x)*4, ix=Math.floor(sx), iy=Math.floor(sy), tx=sx-ix, ty=sy-iy;
      for(let ch=0;ch<3;ch++){
        const at=(dx:number,dy:number)=>source.data[((iy+dy)*source.width+ix+dx)*4+ch]??0;
        data[i+ch]=(1-ty)*((1-tx)*at(0,0)+tx*at(1,0))+ty*((1-tx)*at(0,1)+tx*at(1,1));
      }
      data[i+3]=255;
    }
    writeFileSync(resolve(dir,"maps",id+".jpg"),jpeg.encode({width,height,data},96).data);
  }
}
project(closed,false);
project(opened,true);
