import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import jpeg from "jpeg-js";

const root = resolve(import.meta.dir, "../../out/pantry");
const output = resolve(root, "installed/maps");
mkdirSync(output, {recursive:true});
const source = jpeg.decode(readFileSync(resolve(root, "finish/closed-photographic.jpg")));
type Point = readonly [number, number];
type Quad = readonly [Point, Point, Point, Point];
type Board = { name: string; corners: Quad; w: number; h: number; hardware?: "left" | "right" | "drawer" };
const boards: Board[] = [
  { name:"left", corners:[[161,97],[277,87],[277,546],[162,540]], w:300,h:930,hardware:"left" },
  { name:"right", corners:[[303,86],[430,75],[430,552],[303,546]], w:300,h:930,hardware:"right" },
  { name:"upper", corners:[[163,562],[430,575],[430,647],[162,627]], w:560,h:150,hardware:"drawer" },
  { name:"lower", corners:[[164,646],[430,666],[430,735],[163,708]], w:560,h:150,hardware:"drawer" },
  { name:"stile", corners:[[152,99],[159,98],[160,540],[154,539]], w:24,h:930 },
  { name:"rail", corners:[[166,87],[275,78],[275,85],[166,94]], w:250,h:16 },
];
for (const board of boards) {
  const [a,b,c,d] = board.corners, data = Buffer.alloc(board.w * board.h * 4);
  for (let y=0;y<board.h;y++) for(let x=0;x<board.w;x++) {
    let u=(x+.5)/board.w, v=(y+.5)/board.h;
    if (board.hardware === "left" && u>.91 && v>.56 && v<.79) u-=.17;
    if (board.hardware === "right" && u<.14 && v>.57 && v<.79) u+=.23;
    if (board.hardware === "drawer" && v>.33 && v<.69 && u>.30 && u<.70) v = .17 + (v-.33)*.3;
    const sx=2*((1-v)*(a[0]*(1-u)+b[0]*u)+v*(d[0]*(1-u)+c[0]*u));
    const sy=2*((1-v)*(a[1]*(1-u)+b[1]*u)+v*(d[1]*(1-u)+c[1]*u));
    const idx=(y*board.w+x)*4, ix=Math.floor(sx), iy=Math.floor(sy);
    for(let ch=0;ch<3;ch++) {
      const pixel=(dx:number,dy:number)=>source.data[((iy+dy)*source.width+ix+dx)*4+ch]??0;
      const tx=sx-ix,ty=sy-iy;
      data[idx+ch]=(1-ty)*((1-tx)*pixel(0,0)+tx*pixel(1,0))+ty*((1-tx)*pixel(0,1)+tx*pixel(1,1));
    }
    data[idx+3]=255;
  }
  writeFileSync(resolve(output,board.name+".jpg"),jpeg.encode({width:board.w,height:board.h,data},96).data);
}

// Interior samples from the approved photographic film. Each bay has its own photographed
// falloff under the shelf and into the side, anchored to the corresponding physical board.
const open=jpeg.decode(readFileSync(resolve(root,"finish/open-photographic.jpg")));
const interiors:Board[]=[
 {name:"rear-door",corners:[[108,94],[183,125],[183,541],[109,562]],w:270,h:930},
 {name:"bay0",corners:[[239,447],[442,450],[442,527],[239,519]],w:510,h:195},
 {name:"bay1",corners:[[239,346],[442,346],[442,433],[239,430]],w:510,h:195},
 {name:"bay2",corners:[[239,251],[442,244],[442,336],[239,336]],w:510,h:195},
 {name:"bay3",corners:[[239,153],[442,143],[442,227],[239,232]],w:510,h:195},
 {name:"return0",corners:[[202,447],[237,445],[237,519],[202,536]],w:160,h:195},
 {name:"return1",corners:[[202,349],[237,346],[237,430],[202,432]],w:160,h:195},
 {name:"return2",corners:[[202,250],[237,252],[237,336],[202,337]],w:160,h:195},
 {name:"return3",corners:[[202,132],[237,152],[237,231],[202,233]],w:160,h:195},
 {name:"shelf",corners:[[205,435],[442,436],[442,443],[203,438]],w:510,h:35},
];
for(const board of interiors){
 const [a,b,c,d]=board.corners, data=Buffer.alloc(board.w*board.h*4);
 for(let y=0;y<board.h;y++)for(let x=0;x<board.w;x++){
   const u=(x+.5)/board.w,v=(y+.5)/board.h;
   const sx=Math.round(2*((1-v)*(a[0]*(1-u)+b[0]*u)+v*(d[0]*(1-u)+c[0]*u)));
   const sy=Math.round(2*((1-v)*(a[1]*(1-u)+b[1]*u)+v*(d[1]*(1-u)+c[1]*u)));
   const from=(sy*open.width+sx)*4, to=(y*board.w+x)*4;
   for(let ch=0;ch<3;ch++)data[to+ch]=open.data[from+ch]??0;
   data[to+3]=255;
 }
 writeFileSync(resolve(output,board.name+".jpg"),jpeg.encode({width:board.w,height:board.h,data},96).data);
}
