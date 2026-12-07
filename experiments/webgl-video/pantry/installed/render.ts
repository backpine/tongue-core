import { chromium } from "playwright-core";
import { basename, resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import type { Job } from "./browser.ts";
import type { Room } from "./room.ts";
const mode=Bun.argv[2]??"proof";
if(!["proof","clay","final","rooms","cabinet"].includes(mode))throw Error("Choose proof, clay, rooms, cabinet or final");
const root=resolve(import.meta.dir,"../../out/pantry");
const full=mode==="final"||mode==="rooms"||mode==="cabinet";
const out=resolve(root,"installed",full?"final":mode);
const size=full?1350:680;
const rooms:Room[]=mode==="clay"||mode==="cabinet"?[]:mode==="proof"?["paris","adobe"]:["paris","adobe","kyoto"];
const start=Number(Bun.argv[3]??0),end=Number(Bun.argv[4]??(full?360:mode==="clay"?1:90));
for(const part of ["subject","clay","metrics",...rooms])await mkdir(resolve(out,part),{recursive:true});
const bundle=await Bun.build({entrypoints:[resolve(import.meta.dir,"browser.ts")],target:"browser",tsconfig:resolve(import.meta.dir,"../../tsconfig.json")});
const script=bundle.outputs[0];if(!script||!bundle.success)throw Error(bundle.logs.map(String).join("\n"));
const srv=Bun.serve({hostname:"127.0.0.1",port:0,maxRequestBodySize:20e6,async fetch(req){
  const p=new URL(req.url).pathname;
  if(p==="/")return new Response('<script type="module" src="/render.js"></script>',{headers:{"Content-Type":"text/html"}});
  if(p==="/favicon.ico")return new Response(null,{status:204});
  if(p==="/render.js")return new Response(script);
  if(p.startsWith("/maps/"))return new Response(Bun.file(resolve(import.meta.dir,"../../assets/cache/pantry",basename(p))));
  if(p.startsWith("/photo/"))return new Response(Bun.file(resolve(root,"installed/maps",basename(p))));
  if(/^\/finish\/(upper|lower)-\d{4}\.jpg$/.test(p))return new Response(Bun.file(resolve(root,"installed/moving-finish",basename(p))));
  if(/^\/rooms\/(paris|adobe|kyoto)\.png$/.test(p))return new Response(Bun.file(resolve(root,"house-plates",basename(p,".png")+"-location.png")));
  const match=p.match(/^\/frame\/(subject|clay|paris|adobe|kyoto)\/(\d+)$/);
  if(req.method==="POST"&&match?.[1]&&match[2]){const name=match[1],ext=name==="subject"||name==="clay"?"png":"jpg";await Bun.write(resolve(out,name,match[2].padStart(4,"0")+"."+ext),await req.blob());return new Response("ok");}
  if(req.method==="POST"&&/^\/metrics\/\d+$/.test(p)){await Bun.write(resolve(out,"metrics",basename(p)+".json"),await req.text());return new Response("ok");}
  return new Response(null,{status:404});
}});
try{
 const browser=await chromium.launch({executablePath:"/usr/bin/google-chrome",args:["--use-angle=vulkan","--enable-features=Vulkan","--enable-gpu","--disable-vulkan-surface","--disable-gpu-watchdog"]});
 try{const page=await browser.newPage();page.on("pageerror",err=>console.error(err.message));page.on("console",msg=>{if(msg.type()==="error")console.error(msg.text());});
 await page.goto(srv.url.href);await page.waitForFunction(()=>typeof window.installed==="function");
 const job:Job={width:size*.8,height:size,clay:mode==="clay",start,end,rooms,subject:mode!=="rooms",photographicLight:mode!=="clay"&&mode!=="rooms"&&await Bun.file(resolve(root,"installed/moving-finish/lower-0359.jpg")).exists()};
 const count=await page.evaluate(j=>window.installed(j),job);console.log(mode,count,"frames",out);
 }finally{await browser.close();}
}finally{srv.stop(true);}
