import { MotionBlur, now, scene, Stage, t } from "@tongue-core/film";
import { inter } from "../assets.ts";
import { flight, handoff, orbit } from "../lib/arc.ts";
import { phrases } from "../lib/speech.ts";

function line(behind: boolean) {
  const { frame, progress } = now();
  return phrases.map(({ leave, words, size }) => {
    const age = frame - leave;
    if (behind !== (age >= handoff) || age >= flight || !words.some(w => frame >= w.at)) return null;
    const p = orbit(age);
    return (
      <div style={{
        position:"absolute", left:p.x - 540, top:p.y - 95, width:1080, height:190,
        display:"flex", flexDirection:"row", alignItems:"center", justifyContent:"center",
        gap:size*.22, scale:p.scale, turn:p.turn, rotate:p.rotate, opacity:p.opacity,
        color:"#fffefa", fontFamily:inter, fontWeight:650, fontSize:size, letterSpacing:-size*.055,
        textShadow:"0 3px 14px rgba(0,0,0,0.44), 0 1px 3px rgba(0,0,0,0.28)"
      }}>
        {words.map(({ text,at }) => {
          const pop = progress(at-1,at+3,"out");
          return (
            <div style={{ whiteSpace:"nowrap", opacity:progress(at-1,at+2,"out"),
              scale:.79+.25*pop-.04*progress(at+3,at+6,"out"), y:18*(1-pop) }}>
              {text}
            </div>
          );
        })}
      </div>
    );
  });
}

export default scene({
  name:"captions",
  props:{ behind:t.boolean() },
  duration:294,
  render:({behind})=>(
    <Stage>
      <MotionBlur samples={3} shutter={52} render={()=>line(behind)} />
    </Stage>
  )
});
