// Optional Linux integration run. Use a patched raster and generated local benchmark media.
import {cpSync,readFileSync as read,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join,basename} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
const repo=resolve(process.argv[2]),dst=resolve(process.argv[3]),film=join(dst,"film");
if(!process.env.TONGUE_GPU_RASTER)throw Error("Set TONGUE_GPU_RASTER to a tested build.");
const {watch}=await import(pathToFileURL(join(repo,"tools/render-bench/watch.ts")).href);
const {mediaHashes}=await import(pathToFileURL(join(repo,"tools/render-bench/media.ts")).href);
mkdirSync(dst);
cpSync(join(repo,"tools/render-bench/films/everything"),film,{recursive:true,filter:p=>basename(p)!=='.tongue'});
const free=()=>Number(/MemAvailable:\s+(\d+)/.exec(read('/proc/meminfo','utf8'))[1])/1024;
if(free()<12*1024)throw Error('This optional run needs at least 12 GiB free.');
const minAvailableMiB=free()-8192;
const sha=p=>createHash('sha256').update(read(p)).digest('hex');
const report={range:[1320,1416],media:mediaHashes(film),gpuBinary:sha(process.env.TONGUE_GPU_RASTER),runs:[]};
for(const raster of ["native","gpu"]){
  const request={film,sources:{},out:join(dst,raster+".mp4"),from:1320,to:1416,scale:1,workers:1,raster,encoder:"x264",settings:{preset:"ultrafast",crf:0,threads:2}};
  const res=await watch([process.execPath,join(repo,"tools/render-bench/child.ts"),JSON.stringify(request)],{cwd:repo,timeoutSeconds:120,minAvailableMiB,markers:[film,request.out]});
  if(res.code||res.aborted||res.leftovers.length)throw Error(JSON.stringify(res));
  const run=JSON.parse(res.stdout.trim().split("\n").at(-1));
  if(run.raster!==raster||run.frames!==96||!run.encoder.startsWith('x264 '))throw Error('wrong SDK route');
  const audio=execFileSync('ffmpeg',['-v','error','-i',request.out,'-map','0:a','-f','hash','-']).toString().trim();
  report.runs.push({...run,out:basename(request.out),audio,peaks:res.peaks});
  console.log(raster,run.frames,run.seconds);
}
const decode=f=>execFileSync('ffmpeg',['-v','error','-xerror','-i',join(dst,f+'.mp4'),'-map','0:v','-fps_mode','passthrough','-pix_fmt','yuv420p','-f','rawvideo','-'],{maxBuffer:350*1024*1024});
const a=decode('native'),b=decode('gpu'),size=1920*1080*3/2;
if(a.length!==96*size||a.length!==b.length)throw Error('frame count mismatch');
const values=[];
for(let i=0;i<96;i++){
  let max=0,sse=0,over12=0;
  for(let j=i*size;j<(i+1)*size;j++){
    const e=Math.abs(a[j]-b[j]); max=Math.max(max,e); sse+=e*e; if(e>12)over12++;
  }
  values.push({i:i+1320,max,over12,psnr:10*Math.log10(255**2*size/sse)});
}
report.diffs=values;
report.max=Math.max(...values.map(x=>x.max));report.minPsnr=Math.min(...values.map(x=>x.psnr));
report.over12=values.reduce((n,x)=>n+x.over12,0);
report.audioMatches=report.runs[0].audio===report.runs[1].audio;
writeFileSync(join(dst,'walkthrough.json'),JSON.stringify(report,null,2)+"\n");
console.log("max",report.max,"samples over 12",report.over12,"min PSNR",report.minPsnr,"audio matches",report.audioMatches);
if(report.max>12||!report.audioMatches)process.exitCode=1;
