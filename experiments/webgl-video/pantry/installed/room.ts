import { BoxGeometry, Color, DoubleSide, Group, Mesh, MeshStandardMaterial, PlaneGeometry, ShaderMaterial, ShadowMaterial, SRGBColorSpace, TextureLoader, Vector3 } from "three";
import { cabinet } from "../dimensions.ts";
import { wallZ } from "./motion.ts";
export type Room = "paris"|"adobe"|"kyoto";
const rooms={
  paris:{seam:.845,horizon:.46,kx:.235,cx:.51,trim:"#334445",left:.167,right:.911,ceiling:.092},
  adobe:{seam:.787,horizon:.43,kx:.24,cx:.58,trim:"#935c40",left:.006,right:.984,ceiling:.020},
  kyoto:{seam:.81,horizon:.48,kx:.25,cx:.52,trim:"#362b22",left:.185,right:.976,ceiling:.085}
};
export async function installation(room:Room){
  const root=new Group(), p=rooms[room];
  const image=await new TextureLoader().loadAsync("/rooms/"+room+".png");image.colorSpace=SRGBColorSpace;image.anisotropy=8;
  const mat=new ShaderMaterial({ uniforms:{photo:{value:image}, wall:{value:wallZ}, halfWidth:{value:cabinet.width/2},cabHeight:{value:cabinet.height},
    kx:{value:p.kx},ky:{value:(p.seam-p.horizon)/1.45},cx:{value:p.cx},horizon:{value:p.horizon}},
    vertexShader:`varying vec3 world;void main(){vec4 w=modelMatrix*vec4(position,1.);world=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader:`uniform sampler2D photo;uniform float wall,halfWidth,cabHeight,kx,ky,cx,horizon;varying vec3 world;
      void main(){float d=(4.7-wall)/max(.5,4.7-world.z);
      vec2 uv=vec2(cx+kx*world.x*d,1.-horizon+ky*(world.y-1.45)*d);
      vec3 rgb=texture2D(photo,clamp(uv,.001,.999)).rgb;
      float distWall=length(max(abs(world.xy-vec2(0.,cabHeight*.5))-vec2(halfWidth,cabHeight*.5),0.));
      float distFloor=length(max(abs(world.xz)-vec2(halfWidth,-wall),0.));
      float dist=world.y<.001?distFloor:distWall;
      float contact=1.-.42*exp(-dist/.013)-.18*exp(-dist/.075);
      float outer=length(max(abs(world.xy-vec2(.11,cabHeight*.49))-vec2(halfWidth+.025,cabHeight*.49),0.));
      float soft=world.y>.001?(.13*exp(-outer/.115)):0.;gl_FragColor=vec4(rgb*(contact-soft),1.);
      #include <colorspace_fragment>
      }`,side:DoubleSide});
  const shadow=new ShadowMaterial({color:new Color("#201811"),opacity:.085,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  function plane(w:number,h:number,at:Vector3,rot:number,yaw=0) {
    const g=new PlaneGeometry(w,h);const surf=new Mesh(g,mat);surf.position.copy(at);surf.rotation.set(rot,yaw,0);root.add(surf);
    const shade=new Mesh(g,shadow);shade.position.copy(at);shade.rotation.copy(surf.rotation);shade.receiveShadow=true;shade.renderOrder=1;root.add(shade);
  }
  const left=(p.left-p.cx)/p.kx,right=(p.right-p.cx)/p.kx;
  const high=(p.seam-p.ceiling)/((p.seam-p.horizon)/1.45);
  plane(right-left,high,new Vector3((left+right)/2,high/2,wallZ),0);
  for(const [x,angle] of [[left,Math.PI/2],[right,-Math.PI/2]])plane(9,high,new Vector3(x,high/2,wallZ+4.5),0,angle);
  plane(right-left,9,new Vector3((left+right)/2,high,wallZ+4.5),Math.PI/2);
  plane(18,9,new Vector3(0,0,wallZ+4.5),-Math.PI/2);
  // Two physical lengths of baseboard terminate at the case sides.
  if(room!=="adobe"){
    const trim=new MeshStandardMaterial({color:p.trim,roughness:.8});
    for(const dir of [-1,1]){
      const length=Math.abs(dir<0?left:right)-cabinet.width/2;
      const trimMesh=new Mesh(new BoxGeometry(length,.044,.013),trim);
      trimMesh.position.set(dir*(cabinet.width/2+length/2),.022,wallZ+.0065);
      trimMesh.receiveShadow=true;root.add(trimMesh);
    }
  }
  return root;
}
