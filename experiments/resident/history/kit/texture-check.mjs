// Linux/GLES check for the current Tongue GpuRaster, on one thread and one context.
// Never allocate beyond this small fixture. A production pool may keep a few retired textures.
import {dlopen,FFIType as t} from "bun:ffi";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {readFileSync,readdirSync} from "node:fs";
import {picture} from "./pattern.mjs";
const repo=resolve(process.argv[2]);
const {GpuRaster}=await import(pathToFileURL(join(repo,"packages/sdk/src/raster/gpu.ts")).href);
const {writeYuvHeader,YUV_HEADER}=await import(pathToFileURL(join(repo,"packages/engine/src/index.ts")).href);
const gl=dlopen("libGLESv2.so.2", {
 glGetIntegerv:{args:[t.u32,t.ptr],returns:t.void},glFinish:{args:[],returns:t.void},
 glGetError:{args:[],returns:t.u32},glIsTexture:{args:[t.u32],returns:t.u8}
}).symbols;
const w=320,h=192;
const raster=await GpuRaster.create();
const samples=[];
const report={scope:"GLES live texture names on one idle image slot",width:w,height:h,updates:96,samples};
const names=new Set(), bound=new Int32Array(1);
function drmMemory(){
  const rows=[];
  for(const f of readdirSync("/proc/self/fdinfo")){
    try{
      const s=readFileSync("/proc/self/fdinfo/"+f,"utf8");
      if(s.includes("drm-driver:"))rows.push(s.split("\n").filter(k=>/^drm-(memory-|resident-|driver|pdev)/.test(k)));
    }catch{}
  }
  return rows;
}
try{
  raster.init(w,h);
  for(let i=0;i<96;i++){
    const frame=picture(i),yuv=new Uint8Array(frame.length+YUV_HEADER);
    writeYuvHeader(yuv,"I420",w,h);
    yuv.set(frame,YUV_HEADER);
    raster.loadImage(7,yuv);
    gl.glGetIntegerv(0x8069,bound); // GL_TEXTURE_BINDING_2D
    if(!bound[0]||!gl.glIsTexture(bound[0]))throw Error("No observable current texture. Update the instrumentation.");
    names.add(bound[0]);
    if([0,7,23,47,71,95].includes(i)){
      gl.glFinish();
      const error=gl.glGetError(); if(error)throw Error("GLES error "+error);
      samples.push({uploads:i+1,uniqueNames:names.size,liveNames:[...names].filter(n=>gl.glIsTexture(n)).length,drm:drmMemory()});
    }
  }
  report.status=samples.at(-1).liveNames===96?"unbounded-growth-suspected":"review";
  console.log(JSON.stringify(report,null,2));
  if(report.status==="unbounded-growth-suspected")process.exitCode=1;
}finally{raster.dispose()}
