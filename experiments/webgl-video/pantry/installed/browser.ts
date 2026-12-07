import { ACESFilmicToneMapping, Color, DirectionalLight, EquirectangularReflectionMapping, Group, HemisphereLight, Mesh, VSMShadowMap, RectAreaLight, Scene, Vector3, WebGLRenderer } from "three";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { cabinet } from "../dimensions.ts";
import { installedCabinet } from "./cabinet.ts";
import { pose, screen, wallZ } from "./motion.ts";
import { installation, type Room } from "./room.ts";
export interface Job {width:number;height:number;start:number;end:number;clay:boolean;rooms:Room[];subject:boolean;photographicLight:boolean}
declare global {interface Window {installed:(job:Job)=>Promise<number>}}
const blob=async (canvas:HTMLCanvasElement,format:string)=>(await fetch(canvas.toDataURL(format,.96))).blob();
window.installed=async job=>{
  const gl=new WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true,powerPreference:"high-performance"});
  gl.setSize(job.width,job.height,false);gl.setClearColor(0,0);gl.shadowMap.enabled=true;gl.shadowMap.type=VSMShadowMap;
  gl.shadowMap.autoUpdate=false;gl.toneMapping=ACESFilmicToneMapping;gl.toneMappingExposure=.96;
  const world=new Scene();const subject=await installedCabinet(job.clay);world.add(subject.group);
  const environment=await new HDRLoader().loadAsync("/maps/natural.hdr");environment.mapping=EquirectangularReflectionMapping;world.environment=environment;world.environmentIntensity=.45;world.environmentRotation.y=1.3;
  world.add(new HemisphereLight("#fff5e7","#8a7463",.57));
  RectAreaLightUniformsLib.init();
  const windowLight=new RectAreaLight("#fff6e9",3.25,1.65,2.3);windowLight.position.set(-2.3,2.2,1.75);windowLight.lookAt(0,1.15,.05);world.add(windowLight);
  const light=new DirectionalLight("#fff3df",1.7);light.position.set(-3.4,4.7,2.3);light.target.position.set(0,1,.1);light.castShadow=true;
  light.shadow.mapSize.set(2048,2048);light.shadow.radius=7;light.shadow.blurSamples=10;Object.assign(light.shadow.camera,{left:-2.0,right:2.0,top:2,bottom:-2,near:.1,far:12});light.shadow.camera.updateProjectionMatrix();light.shadow.bias=-.00007;light.shadow.normalBias=.00032;
  world.add(light,light.target);
  const roomGroups=new Map<Room,Group>();for(const key of job.rooms){const room=await installation(key);room.visible=false;world.add(room);roomGroups.set(key,room);}
  const side=subject.group.children.find(n=>n.name==="White oak side panel"&&n.position.x>0);
  if(!(side instanceof Mesh))throw Error("Missing installed side panel");side.geometry.computeBoundingBox();
  const bounds=side.geometry.boundingBox;if(!bounds)throw Error("Missing bounds");
  const shelf=subject.group.getObjectByName("Fixed shelf over drawers"),drawer=subject.group.getObjectByName("Upper drawer");
  if(!shelf||!drawer)throw Error("Missing drawer assembly");
  const shelfRest=shelf.position.clone();
  const metrics=[];
  async function save(channel:string,frame:number,format:string){
    const r=await fetch("/frame/"+channel+"/"+frame,{method:"POST",body:await blob(gl.domElement,format)});if(!r.ok)throw Error("Frame write: "+r.status);
  }
  for(let f=job.start;f<job.end;f++){
    const state=pose(f),cam=state.camera;subject.update(state);subject.group.visible=true;world.background=null;
    if(job.photographicLight)await subject.photographicLight(f);
    if(shelf.position.distanceTo(shelfRest)>1e-8||Math.abs(drawer.position.z-state.upper*cabinet.drawerTravel)>1e-8)throw Error("Drawer moved independently of its assembly at frame "+f);
    gl.shadowMap.needsUpdate=true;gl.render(world,cam);if(f===job.start){gl.getContext().finish();gl.render(world,cam);}
    if(job.subject)await save(job.clay?"clay":"subject",f,"image/png");
    const back=side.localToWorld(new Vector3(bounds.max.x,0,bounds.min.z));
    const w=screen(new Vector3(cabinet.width/2,back.y,wallZ),cam,job.width,job.height),s=screen(back,cam,job.width,job.height);
    const toe=side.localToWorld(new Vector3(bounds.max.x,bounds.min.y,bounds.min.z));
    metrics.push({frame:f,wallGap:Math.abs(back.z-wallZ),toeGap:Math.abs(toe.y),seamPixels:Math.hypot((w[0]??0)-(s[0]??0),(w[1]??0)-(s[1]??0))});
    subject.group.visible=false;
    world.background=new Color("#71604d");
    for(const [key,room] of roomGroups){room.visible=true;gl.render(world,cam);await save(key,f,"image/jpeg");room.visible=false;}
  }
  const result=await fetch("/metrics/"+job.start,{method:"POST",body:JSON.stringify(metrics)});if(!result.ok)throw Error("metrics");
  gl.dispose();return job.end-job.start;
};
