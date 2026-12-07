import {resolve} from "node:path";
import {mkdir} from "node:fs/promises";
const source=resolve(import.meta.dir,"../../out/pantry/installed/final");
const assets=resolve(import.meta.dir,"../../../white-oak-installed/assets");
await mkdir(assets,{recursive:true});
async function encode(name:string, input:string, codec:string[]){
  const p=Bun.spawn(["ffmpeg","-v","error","-y","-framerate","30","-i",resolve(source,input),"-frames:v","360","-vf","scale=out_color_matrix=bt709:out_range=tv",
    ...codec,"-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709",resolve(assets,name)],{stderr:"inherit"});
  if(await p.exited!==0)throw Error("Encoding failed "+name);
}
const target=Bun.argv[2]??"all";
if(!["all","rooms","subject"].includes(target))throw Error("Expected all, rooms or subject");
if(target!=="subject")for(const room of ["paris","adobe","kyoto"])await encode(room+".mp4",room+"/%04d.jpg",["-c:v","libx264","-threads","5","-preset","fast","-crf","15","-pix_fmt","yuv420p","-movflags","+faststart"]);
if(target!=="rooms")await encode("pantry.webm","subject/%04d.png",["-c:v","libvpx-vp9","-row-mt","1","-threads","8","-tile-columns","1","-cpu-used","5","-b:v","0","-crf","17","-auto-alt-ref","0","-pix_fmt","yuva420p"]);
