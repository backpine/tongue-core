import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {PNG} from "pngjs";
import {Vector3} from "three";
import {cabinet} from "../dimensions.ts";
import {pose,screen} from "./motion.ts";
const out=resolve(import.meta.dir,"../../out/pantry/installed");
function object(v:unknown):v is Record<string,unknown>{return typeof v==="object"&&v!==null;}
const metrics:unknown=JSON.parse(readFileSync(resolve(out,"final/metrics/0.json"),"utf8"));
if(!Array.isArray(metrics)||metrics.length!==360)throw Error("Need one measured seam per frame");
let seam=0,gap=0,toe=0,headroom=Infinity,bottomRoom=Infinity,largestStep=0;
let previous:number[]|undefined;
for(let i=0;i<360;i++){
  const row:unknown=metrics[i];if(!object(row)||row["frame"]!==i)throw Error("Missing frame "+i);
  const values=["seamPixels","wallGap","toeGap"].map(key=>{const n=row[key];if(typeof n!=="number"||!Number.isFinite(n))throw Error(key);return n;});
  seam=Math.max(seam,values[0]??0);gap=Math.max(gap,values[1]??0);toe=Math.max(toe,values[2]??0);
  const png=PNG.sync.read(readFileSync(resolve(out,"final/subject",String(i).padStart(4,"0")+".png")));
  if(png.width!==1080||png.height!==1350)throw Error("Incorrect image size");
  let top=png.height,bottom=0;
  for(let y=0;y<png.height;y++){
    let visible=false;
    for(let x=8;x<png.width;x+=8)if((png.data[(png.width*y+x)*4+3]??0)>180){visible=true;break;}
    if(visible){top=Math.min(top,y);bottom=y;}
  }
  if(bottom-top<800)throw Error("Missing cabinet at "+i);
  headroom=Math.min(headroom,top);bottomRoom=Math.min(bottomRoom,png.height-1-bottom);
  const p=screen(new Vector3(cabinet.width/2,1.2,-cabinet.depth/2),pose(i).camera,png.width,png.height);
  if(previous)largestStep=Math.max(largestStep,Math.hypot((p[0]??0)-(previous[0]??0),(p[1]??0)-(previous[1]??0)));
  previous=p;
}
const report={frames:360,width:1080,height:1350,fps:30,wallSeamMaxPixels:seam,rearMaxGapMM:1000*gap,toeMaxGapMM:1000*toe,minimumHeadroomPixels:headroom,minimumFloorPixels:bottomRoom,maxRearCornerStepPixels:largestStep};
console.log(report);
if(seam>.001||gap>.000001||toe>.000001||headroom<6||bottomRoom<12||largestStep>3)throw Error("Installation proof failed");
await Bun.write(resolve(out,"installation-audit.json"),JSON.stringify(report,null,2));
