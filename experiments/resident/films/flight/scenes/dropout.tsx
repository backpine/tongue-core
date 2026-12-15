import { math, now, scene, Stage, t } from "@tongue-core/film";
import { room } from "../assets.ts";

const matte = "#090a0b";

// Slice the empty room only. Portrait and type stay locked through both cuts.
function tear(step:number, returning:boolean) {
  const t = math.clamp(step/10,0,1);
  const sweep = t + .17*math.sin(step*2.7);
  const seed = step + (returning ? 12 : 0);
  const edge = (i:number) => 1080*(i/23)**2;
  return Array.from({length:23},(_,i)=>{
    const y=edge(i);
    const height=edge(i+1)-y+1;
    const n=.5+.5*math.sin(i*37.43 + seed*5.33);
    const offset=(returning?-1:1)*math.sin(seed*2.2+i*1.83)*160*n;
    const black=n<sweep;
    return (
      <div style={{position:"absolute",left:0,top:y,width:1920,height,overflow:"hidden",background:matte}}>
        {!black && <video src={room} style={{position:"absolute",left:offset,top:-y,width:1920,height:1080,
          saturate: .8, contrast:1.1, brightness:.92}} />}
        {i%4===1 && <div style={{position:"absolute",top:0,left:n*1680,height:2+i%3,width:300,
          background:i%3===0?"#99edeb":"#f8e3c9",opacity:.57}} />}
      </div>
    );
  });
}

export default scene({
  name:"dropout",
  props:{ length:t.number() },
  duration:({length})=>length,
  render:({length})=>{
    const {frame}=now();
    const exit=length-1-frame;
    const step=Math.min(frame,exit);
    return (
      <Stage>
        <div style={{position:"absolute",inset:0,background:matte}}>
          {step<10 && tear(step,exit<frame)}
        </div>
      </Stage>
    );
  }
});
