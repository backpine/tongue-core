import { Clip, Fill, Film, font, image, Mask, MotionBlur, now, scene, Stage, Track, Transition, type BlendMode, type Corners } from "@tongue-core/film";

// One film using every drawing feature, with assets the library always has. try.ts posts this file
// to the Worker and draws the same frames in Bun: the two must match byte for byte.
const fraunces = font("fraunces");
const inter = font("inter");
const hero = image("food-hero");
const logs = image("tree-logs");
const room = image("restaurant-interior");

const Masks = scene({
  name: "masks",
  duration: 30,
  render: () => (
    <Stage>
      <Fill color="#14261f" />
      <div style={{ position: "absolute", left: 100, top: 80, width: 1720, height: 300 }}>
        <Mask by={<div style={{ fontFamily: fraunces, fontSize: 220, fontWeight: 700 }}>Inside</div>}><img src={hero} style={{ objectFit: "cover" }} /></Mask>
      </div>
      <div style={{ position: "absolute", left: 100, top: 400, width: 800, height: 600 }}>
        <Mask invert by={<div style={{ fontFamily: fraunces, fontSize: 220, fontWeight: 700 }}>Cut</div>}><img src={logs} style={{ objectFit: "cover" }} /></Mask>
      </div>
      <div style={{ position: "absolute", left: 960, top: 400, width: 860, height: 600 }}>
        <Mask by={<svg viewBox="0 0 860 600"><path d={`M${now().frame * 8} 0L860 0L780 600L0 600Z`} /></svg>}><img src={room} style={{ objectFit: "cover" }} /></Mask>
      </div>
    </Stage>
  ),
});

const BLENDS: ReadonlyArray<BlendMode> = ["multiply", "screen", "overlay", "soft-light", "color-dodge"];

const Looks = scene({
  name: "looks",
  duration: 30,
  render: () => (
    <Stage>
      <img src={logs} style={{ position: "absolute", inset: 0, objectFit: "cover", contrast: 1.3, hueRotate: 30 + now().frame }} />
      {BLENDS.map((blend, i) => (
        <div style={{ position: "absolute", left: 60 + i * 370, top: 80, width: 340, height: 300, background: "#d9b25f", blend }} />
      ))}
      <div style={{ position: "absolute", left: 60, top: 440, width: 800, height: 300, borderRadius: 24, background: "#efe6d4", boxShadow: "inset 12px 14px 30px rgba(0,0,0,0.7)" }} />
      <div style={{ position: "absolute", left: 60, top: 780, width: 800, display: "flex", flexWrap: "wrap", gap: 12 }}>
        {BLENDS.map((blend) => <div style={{ fontFamily: inter, fontSize: 50, color: "#14261f", background: "#d9b25f", padding: 10, whiteSpace: "nowrap" }}>{blend}</div>)}
      </div>
      <div style={{ position: "absolute", left: 920, top: 460, fontFamily: fraunces, fontSize: 150, fontWeight: 300 + now().frame * 20, color: "#ffffff", textShadow: "0 8px 30px rgba(0,0,0,0.9)" }}>Shadow</div>
    </Stage>
  ),
});

const Lines = scene({
  name: "lines",
  duration: 30,
  render: () => (
    <Stage>
      <Fill color="#14261f" />
      <svg viewBox="0 0 1920 1080" style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080 }}>
        <path d="M200 900C500 100 1300 100 1700 900" fill="none" stroke="#efe6d4" strokeWidth={14} strokeCap="round" trim={now().progress(0, 30)} />
        <path d="M300 200L900 200L900 700L300 700Z" stroke="#d9b25f" strokeWidth={8} strokeJoin="miter" trim={[0.1, 0.8]} />
      </svg>
    </Stage>
  ),
});

const QUAD: Corners = [[1200, 200], [1800, 120], [1760, 880], [1240, 760]];

const Depth = scene({
  name: "depth",
  duration: 30,
  render: () => (
    <Stage>
      <Fill color="#222222" />
      <div style={{ position: "absolute", left: 0, top: 0, width: 1100, height: 1080, perspective: 1600, perspectiveOrigin: [0.5, 0.5] }}>
        <img src={room} style={{ position: "absolute", left: 200, top: 200, width: 700, height: 680, objectFit: "cover", transformOrigin: [0, 0.5], turn: -20 - now().frame }} />
      </div>
      <img src={hero} corners={QUAD} style={{ objectFit: "cover" }} />
    </Stage>
  ),
});

const Blur = scene({
  name: "blur",
  duration: 30,
  render: () => (
    <Stage>
      <Fill color="#14261f" />
      <MotionBlur samples={8} shutter={180} style={{ position: "absolute", inset: 0 }} render={() => (
        <div style={{ position: "absolute", left: 100 + now().progress(0, 30, "swift") * 1200, top: 400, fontFamily: inter, fontSize: 200, fontWeight: 700, color: "#efe6d4" }}>Fast</div>
      )} />
    </Stage>
  ),
});

const Veil = scene({
  name: "veil",
  duration: 150,
  render: () => (
    <Stage style={{ background: "#808080" }}>
      <img src={logs} style={{ position: "absolute", inset: 0, objectFit: "cover", opacity: 0.5 }} />
    </Stage>
  ),
});

export default (
  <Film width={1920} height={1080} fps={30} background="#000000">
    <Track id="main">
      <Clip scene={Masks} id="masks" />
      <Transition.Dissolve frames={10} noise="ridged" size={200} edge="#ffb765" />
      <Clip scene={Looks} id="looks" />
      <Transition.Dissolve frames={10} noise="cloud" size={300} />
      <Clip scene={Lines} id="lines" />
      <Clip scene={Depth} id="depth" />
      <Clip scene={Blur} id="blur" />
    </Track>
    <Track id="veil"><Clip scene={Veil} from={0} duration={130} blend="overlay" opacity={0.3} id="veil" /></Track>
  </Film>
);
