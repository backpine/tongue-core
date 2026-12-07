import { resolve } from "node:path";
const output=resolve(import.meta.dir,"../../out/pantry/installed");
const idea="02d2742f-babb-4655-b075-4d1030d5f384",host="https://idea.backpine.com";
function record(input:unknown):input is Record<string,unknown>{return !!input&&typeof input==="object"&&!Array.isArray(input);}
async function json(res:Response):Promise<unknown>{
  if(!res.ok)throw Error("Idea "+res.status+" "+(await res.text()).slice(0,600));
  return res.json();
}
async function file(name:string){
  const cache=Bun.file(resolve(output,name+".idea.json"));let item:unknown;
  if(await cache.exists())item=await cache.json();
  else {
    const body=new FormData();body.append("file",Bun.file(resolve(output,name)),name);
    item=await json(await fetch(host+"/ideas/"+idea+"/files",{method:"POST",body}));await Bun.write(cache,JSON.stringify(item));
  }
  if(!record(item)||typeof item["id"]!=="string")throw Error("No file ID");
  return host+"/files/"+item["id"]+"/content?filename="+name;
}
const origin=process.env["OAK_REFERENCE_ORIGIN"];
const reference=origin?origin+"/motion.mp4":await file("installed-motion-guide.mp4");
const appearance=origin?origin+"/oak.jpg":await file("closed-photographic.jpg");
const input={reference_video:reference,reference_images:[appearance],video_reference_type:"base",mode:"pro",keep_original_sound:false,
 prompt:"Film the same installed white oak pantry as <<<video_1>>> with the photographed finish and true cabinetmaking detail of <<<image_1>>>. Exactly follow the framing and continuous camera and mechanical motion of the input. Dead-on the narrow solid oak rails and stiles frame a visibly inset veneer panel on all four fronts: a soft highlight on one lip and a darker return on the other, delicate satin grain, never a flat slab. Two upper hinged doors, three solid shelves, two lower dovetail drawers, chrome pulls. Soft grazing daylight from frame left, fine pores, natural shadow gradients inside the cabinet, real contact shadows, honest material. Keep it fixed to the wall and floor; no new furniture, no decorative objects, no cuts or zooms. Retain opening timing, scale and number of boards. End with both drawers open and both doors open. No text."};
const job=Bun.file(resolve(output,"finish-job.json"));let state:unknown;
if(await job.exists())state=await job.json();
else{
 const req={idea_id:idea,model:"kwaivgi/kling-v3-omni-video",wait:1,input};
 await Bun.write(resolve(output,"finish-request.json"),JSON.stringify(req,null,2));
 state=await json(await fetch(host+"/generations",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(req)}));
 await Bun.write(job,JSON.stringify(state,null,2));
}
for(;;){
 if(!record(state)||!record(state["generation"])||typeof state["generation"]["id"]!=="string")throw Error("Invalid generation: "+JSON.stringify(state).slice(0,360));
 const gen=state["generation"],id=gen["id"],status=gen["status"];console.log(id,status);
 if(status==="failed"||status==="canceled")throw Error(String(gen["error"]));
 const files=state["files"];
 if(status==="succeeded"&&Array.isArray(files)){
   const f:unknown=files[0];if(record(f)&&typeof f["id"]==="string"){
     const r=await fetch(host+"/files/"+f["id"]+"/content");if(!r.ok)throw Error("Download "+r.status);await Bun.write(resolve(output,"installed-ai-native.mp4"),await r.blob());break;
   }
 }
 await Bun.sleep(8000);const r=await fetch(host+"/generations/"+id).catch(()=>null);if(!r?.ok)continue;
 state=await json(r);await Bun.write(resolve(output,"finish-status.json"),JSON.stringify(state,null,2));
}
