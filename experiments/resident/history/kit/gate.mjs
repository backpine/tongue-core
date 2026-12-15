// Require a fresh results directory per campaign. Re-check the actual delivered MP4s here.
import {readFileSync as read, mkdtempSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
const [file,dir]=process.argv.slice(2);
function requireValue(b,msg){if(!b)throw Error(msg);}
if(!file||!dir)throw Error("bun gate.mjs matrix.json RUNS_DIR");
const load=path=>JSON.parse(read(path,'utf8'));
const hash=path=>createHash('sha256').update(read(path)).digest('hex');
const manifest=load(file), checker=join(import.meta.dir,'check.mjs'), seen=new Set();
requireValue(manifest.schema===1&&manifest.suite==="clock-v1"&&Array.isArray(manifest.required)&&manifest.required.length,"invalid matrix");
const scratch=mkdtempSync(join(tmpdir(),'tongue-gate-'));
try{
  for(const row of manifest.required){
    try{
      requireValue(/^[a-zA-Z0-9_-]+$/.test(row.id)&&!seen.has(row.id),"invalid or repeated ID");seen.add(row.id);
      requireValue(['cpu','vaapi','qsv','cuda','sdk'].includes(row.route),"bad route");
      const root=join(dir,row.id), sdk=row.route==="sdk", report=load(join(root,sdk?"check/report.json":"report.json")), mp4=join(root,"clock-out.mp4");
      requireValue(report.schema===1&&report.suite===manifest.suite&&report.scope==="ffmpeg-component"&&report.harness===hash(checker),"wrong suite, schema or harness");
      if(sdk){
        const meta=load(join(root,"tongue.json"));
        requireValue(meta.status==="pass"&&meta.scope==="existing-sdk"&&meta.fixtureSource===hash(join(import.meta.dir,"clock.tsx")),"wrong SDK suite or failed");
        requireValue(meta.sdk.raster===row.raster&&meta.sdk.encoder.split(' ')[0]===row.encoder&&meta.sdk.frames===96,"wrong SDK route");
      }
      requireValue(report.status==="pass"&&report.route===(sdk?"verify":row.route)&&report.checks.length===(sdk?4:5),"failed or wrong route");
      requireValue(report.outputSha256===hash(mp4),"output mismatch");
      for(const name of ["clock.mp4","pattern.mjs","clicks.s16"])requireValue(report.inputs[name]===hash(join(import.meta.dir,name)),"input mismatch");
      if(row.pciVendor){
        requireValue(/^[a-fA-F0-9]{4}$/.test(row.pciVendor),"bad PCI vendor");
        const id=report.environment.drm?.uevent?.match(/PCI_ID=([0-9A-F]+):/i)?.[1];
        requireValue(id&&id.toLowerCase()===row.pciVendor.toLowerCase(),"wrong or missing PCI vendor");
      }
      const recheck=spawnSync(process.execPath,[checker,"verify",join(scratch,row.id),mp4],{timeout:90000});
      requireValue(recheck.status===0,"independent recheck failed "+String(recheck.stdout??''));
      console.log("PASS",row.id,row.route,"fixture only");
    }catch(e){console.error("FAIL",row.id,e.message);process.exitCode=1;}
  }
}finally{rmSync(scratch,{force:true,recursive:true});}
