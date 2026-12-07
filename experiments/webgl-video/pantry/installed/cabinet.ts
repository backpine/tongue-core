import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, PlaneGeometry, MeshStandardMaterial, TextureLoader, Vector3, SRGBColorSpace, RepeatWrapping, DoubleSide } from "three";
import { buildCabinet, finishes } from "../model.ts";
import { cabinet, doorTransform, linkYaw } from "../dimensions.ts";
import { pose } from "./motion.ts";

export async function installedCabinet(clay: boolean) {
  const group=buildCabinet(), loader=new TextureLoader();
  const load = async (url:string, color:boolean) => {
    const tex=await loader.loadAsync(url); if(color)tex.colorSpace=SRGBColorSpace;
    tex.anisotropy=8;return tex;
  };
  for(const [key,finish] of Object.entries(finishes)){
    const id=key==="oak-face"?"face":key.startsWith("oak")?"frame":key.startsWith("maple")?"maple":undefined;
    if(!id)continue;
    const [color,normal,roughness]=await Promise.all([load("/maps/"+id+"-color.jpg",true),load("/maps/"+id+"-normal.jpg",false),load("/maps/"+id+"-roughness.jpg",false)]);
    for(const texture of [color,normal,roughness])texture.wrapS=texture.wrapT=RepeatWrapping;
    finish.map=color;finish.normalMap=normal;finish.roughnessMap=roughness;finish.normalScale.setScalar(.24);
    finish.color.set(key==="oak-interior"?"#c3a786":"#e7d3b9");finish.roughness=.86;
  }
  const images=new Map<string,MeshStandardMaterial>();
  for(const name of ["left","right","upper","lower","rail","stile"]){
    const mat=new MeshStandardMaterial({map:await load("/photo/"+name+".jpg",true),roughness:.70, color:"#fffbf2"});
    images.set(name,mat);
  }
  const clayMat=new MeshStandardMaterial({color:"#b8ada0",roughness:.85});
  const rightFront:MeshStandardMaterial[]=[];
  for(const node of [...group.children]){
    const id=node.name.toLowerCase().split(" ")[0]??"";
    for(const mesh of [...node.children]){
      if(!(mesh instanceof Mesh)|| !(mesh.material instanceof MeshStandardMaterial))continue;
      if(mesh.name==="Continuous door skin" || mesh.name==="Drawer front substrate")mesh.position.z-=.0033;
      if(mesh.name==="Bored hinge pockets and flat rear veneer"){
        // Remove stock on the face side while keeping the hinge flange seated on the original back.
        const vertices=mesh.geometry.getAttribute("position");
        for(let v=0;v<vertices.count;v++)vertices.setZ(v,vertices.getZ(v)*(.0128-.0033)/.0128);
        mesh.geometry.computeBoundingSphere();
      }
      if(mesh.name.includes("polished chrome"))mesh.position.z-=.003;
      const panel=mesh.name==="Recessed oak center skin", rail=mesh.name==="Skinny shaker rail",stile=mesh.name==="Skinny shaker stile";
      if(!panel&&!rail&&!stile)continue;
      const m=images.get(panel?id:rail?"rail":"stile");if(!m)throw Error("Missing face "+id);
      mesh.material=node.name==="Right door"?m.clone():m;
      if(node.name==="Right door")rightFront.push(mesh.material);
      const geo=mesh.geometry;geo.computeBoundingBox();const box=geo.boundingBox;if(!box)throw Error("Missing face bounds");
      const dim=box.getSize(new Vector3()), pos=geo.getAttribute("position"), uv=geo.getAttribute("uv");
      for(let i=0;i<pos.count;i++)uv.setXY(i,(pos.getX(i)-box.min.x)/dim.x,(pos.getY(i)-box.min.y)/dim.y);
      if(!panel)continue;
      mesh.position.z-=.003;
      // A cut bevel connects the inner frame lip to the recessed panel, including the corners.
      const w=dim.x/2,h=dim.y/2,b=.0035,z=dim.z/2+.0079;
      const rim=[[-w,-h],[w,-h],[w,h],[-w,h]];
      const inset=[[-w+b,-h+b],[w-b,-h+b],[w-b,h-b],[-w+b,h-b]];
      const vertex:number[]=[];const tex:number[]=[];
      for(let k=0;k<4;k++){
        const j=(k+1)%4;
        for(const [a,inner] of [[k,0],[j,0],[j,1],[k,0],[j,1],[k,1]]){
          const p=(inner?inset:rim)[a??0];if(!p)throw Error("bevel");
          vertex.push(p[0]??0,p[1]??0,inner?dim.z/2+.00008:z);
          tex.push((p[0]??0)/dim.x+.5,(p[1]??0)/dim.y+.5);
        }
      }
      const shape=new BufferGeometry();shape.setAttribute("position",new Float32BufferAttribute(vertex,3));shape.setAttribute("uv",new Float32BufferAttribute(tex,2));shape.computeVertexNormals();
      const bm=m.clone();bm.side=DoubleSide;bm.color.set("#bd9e7c");
      if(node.name==="Right door")rightFront.push(bm);
      const mould=new Mesh(shape,bm);mould.name="Routed inner bevel";mould.castShadow=mould.receiveShadow=true;
      mould.position.copy(mesh.position);node.add(mould);
    }
  }

  const rear=await load("/photo/rear-door.jpg",true);
  const rearMaterial=new MeshStandardMaterial({map:rear,emissiveMap:rear,emissive:"#ffffff",emissiveIntensity:.33,roughness:.79,color:"#eee1d3"});
  const outside=await load("/photo/outer-side.jpg",true);
  const sideMaterial=new MeshStandardMaterial({map:outside,emissiveMap:outside,emissive:"#ffffff",emissiveIntensity:.38,roughness:.78});
  const shelfMaterial=finishes["oak-frame"].clone();
  for(const mat of [sideMaterial,shelfMaterial]){
    mat.onBeforeCompile=shader=>{
      shader.vertexShader="varying vec3 installedPosition;\n"+shader.vertexShader.replace("#include <project_vertex>","#include <project_vertex>\ninstalledPosition=(modelMatrix*vec4(transformed,1.)).xyz;");
      shader.fragmentShader="varying vec3 installedPosition;\n"+shader.fragmentShader.replace("#include <opaque_fragment>",`
        float inset=1.-smoothstep(-.29,.265,installedPosition.z);
        float sideDistance=max(0.,.540-abs(installedPosition.x));
        float shelfDistance=min(min(abs(installedPosition.y-1.138),abs(installedPosition.y-1.554)),min(abs(installedPosition.y-1.981),abs(installedPosition.y-2.418)));
        float cavity=inset*(.15+.26*exp(-sideDistance/.075)+.18*exp(-shelfDistance/.065));
        outgoingLight*=1.-cavity;
        #include <opaque_fragment>`);
    };
  }
  for(const part of group.children){
    if(!(part instanceof Mesh))continue;
    if(part.name==="White oak side panel"){
      part.geometry.computeBoundingBox();const bounds=part.geometry.boundingBox;if(!bounds)throw Error("cabinet side");
      const size=bounds.getSize(new Vector3()),p=part.geometry.getAttribute("position"),uv=part.geometry.getAttribute("uv");
      for(let i=0;i<p.count;i++)uv.setXY(i,(p.getZ(i)-bounds.min.z)/size.z,(p.getY(i)-bounds.min.y)/size.y);
      part.material=sideMaterial;
    }else if(part.name.startsWith("Adjustable oak shelf")||part.name==="Fixed shelf over drawers"||part.name==="Flush cabinet top")part.material=shelfMaterial;
  }
  const boundsY=[cabinet.doorBottom+.01,...cabinet.shelfHeights,cabinet.height-cabinet.side];
  for(let i=0;i<4;i++){
    const bottom=boundsY[i],top=boundsY[i+1];if(bottom===undefined||top===undefined)throw Error("shelf bounds");
    const tex=await load("/photo/bay"+i+".jpg",true);
    const material=new MeshBasicMaterial({map:tex,toneMapped:false});
    const back=new Mesh(new PlaneGeometry(cabinet.opening,top-bottom),material);
    back.name="Photographic oak back bay "+i;back.position.set(0,(top+bottom)/2,-cabinet.depth/2+.0152);group.add(back);
    const inside=await load("/photo/return"+i+".jpg",true);
    const front=cabinet.bodyFront-.001, rear=back.position.z;
    for (const sign of [-1,1]){
      const geometry=new PlaneGeometry(front-rear,top-bottom);
      if(sign===1){
        const uv=geometry.getAttribute("uv");
        for(let v=0;v<uv.count;v++)uv.setX(v,1-uv.getX(v));
      }
      const liner=new Mesh(geometry,new MeshBasicMaterial({map:inside,toneMapped:false}));
      liner.rotation.y=-sign*Math.PI/2;
      liner.position.set(sign*(cabinet.opening/2-.00015),(top+bottom)/2,(front+rear)/2);
      liner.name="Inside case veneer "+i+" "+sign;
      group.add(liner);
    }
  }
  for(const door of group.children.filter(n=>n.name==="Left door"||n.name==="Right door")){
    const core=door.children.find(n=>n.name==="Bored hinge pockets and flat rear veneer");
    if(!(core instanceof Mesh))throw Error("No door back");
    const g=core.geometry,pos=g.getAttribute("position"),uv=g.getAttribute("uv");
    for(let i=0;i<pos.count;i++)uv.setXY(i,1-Math.abs(pos.getX(i))/cabinet.doorWidth,pos.getY(i)/cabinet.doorHeight);
    core.material=rearMaterial;
    // The bored hinge cups remain real geometry in the rear veneer.
  }
  group.traverse(n=>{if(n instanceof Mesh && clay)n.material=clayMat;});
  const frontReference=rightFront.map(material=>({material,color:material.color.clone()}));
  const parts=group.children.map(node=>({node,origin:node.position.clone()}));
  function update(p:ReturnType<typeof pose>){
    // The photographed right front turns away from the window as the door opens.
    const incidence=Math.cos(p.right*Math.PI/180);
    for(const {material,color} of frontReference)material.color.copy(color).multiplyScalar(.34+.66*incidence);
    for(const {node,origin} of parts){
      const side=node.name.startsWith("Left")?"left":"right", ang=side==="left"?p.left:p.right;
      if(node.name==="Left door"||node.name==="Right door"){
        const move=doorTransform(side,ang);node.position.copy(origin).add(new Vector3(...move.position));node.rotation.y=move.yaw*Math.PI/180;
      }else if(node.name.includes("hinge link")) node.rotation.y=linkYaw(side,node.name.endsWith("1")?0:1,ang)*Math.PI/180;
      else if(node.name==="Upper drawer"||node.name==="Lower drawer"||node.name==="Upper intermediate runner"||node.name==="Lower intermediate runner"){
        const travel=node.name.startsWith("Upper")?p.upper:p.lower;
        node.position.z=origin.z+travel*cabinet.drawerTravel*(node.name.includes("runner")?.5:1);
      }
    }
  }
  async function photographicLight(frame:number){
    await Promise.all(["upper","lower"].map(async key=>{
      const material=images.get(key);if(!material)throw Error("Missing drawer finish");
      const tex=await load("/finish/"+key+"-"+String(frame).padStart(4,"0")+".jpg",true);
      const old=material.map;material.map=tex;old?.dispose();
    }));
  }
  return {group,update,photographicLight};
}
