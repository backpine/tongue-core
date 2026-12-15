// Use Tongue's real SDK and named backends instead of the perf command's two-way encoder selection.
import {copyFileSync,mkdtempSync,rmSync,writeFileSync,mkdirSync,readFileSync} from "node:fs";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
const [root,output,raster,encoder]=process.argv.slice(2);
if(!root||!output||!["wasm","native","gpu"].includes(raster)||!["x264","vaapi-h264","nvenc-h264","qsv-h264"].includes(encoder)){
  console.error("bun tongue.mjs REPO NEW_OUTPUT_DIR wasm|native|gpu x264|vaapi-h264|nvenc-h264|qsv-h264");
  process.exit(2);
}
const repo=resolve(root),dst=resolve(output),here=import.meta.dir;
mkdirSync(dst);
const film=mkdtempSync(join(tmpdir(),"tongue-clock-"));
const out=join(dst,"clock-out.mp4");
const meta={scope:"existing-sdk",raster,encoder,verifiedResident:false,physicalDeviceVerified:false,
  version:JSON.parse(readFileSync(join(repo,"package.json"))).version,
  fixtureSource:createHash("sha256").update(readFileSync(join(here,"clock.tsx"))).digest("hex"),status:"fail"};
try{
  for(const name of ["clock.tsx","clock.mp4"])copyFileSync(join(here,name),join(film,name));
  writeFileSync(join(film,"package.json"),'{"name":"tongue-clock","type":"module","private":true}');
  execFileSync(process.env.TONGUE_FFMPEG||"ffmpeg",["-v","error","-f","s16le","-ar","48000","-ac","2","-i",join(here,"clicks.s16"),"-c:a","copy",join(film,"clicks.wav")],{timeout:15000});
  const request={film:join(film,"clock.tsx"),sources:{},out,from:0,to:96,scale:1,workers:1,raster,encoder,settings:{preset:"veryfast",threads:2,crf:14,qp:16}};
  const res=execFileSync(process.execPath,[join(repo,"tools/render-bench/child.ts"),JSON.stringify(request)],{cwd:repo,timeout:60000,encoding:"utf8"});
  const stats=JSON.parse(res.trim().split("\n").at(-1));
  meta.sdk={...stats,out:"clock-out.mp4"};
  if(stats.raster!==raster||stats.encoder.split(' ')[0]!==encoder||stats.frames!==96)throw Error("SDK route mismatch or incomplete render");
  execFileSync(process.execPath,[join(here,"check.mjs"),"verify",join(dst,"check"),out],{stdio:"inherit",timeout:90000});
  meta.status="pass";
}finally{
  writeFileSync(join(dst,"tongue.json"),JSON.stringify(meta,null,2)+"\n");
  rmSync(film,{recursive:true,force:true});
}
