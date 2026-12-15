// All distances are in a 320x180 stage. Change one visual behavior per case.
import { Clip, Film, font, image, Mask, MotionBlur, now, scene, Stage, Track, type BlendMode, type Style } from "@tongue-core/film";

export function picture(mode: string, frames: number) {
  const face = ["weight", "line-break", "kerning", "caption"].includes(mode) ? font("Inter.woff2") : undefined;
  const tileImage = ["cover", "contain", "filters"].includes(mode) ? image("tile.png") : undefined;
  const sample = scene({ name: "sample", duration: frames, render: () => {
    const n = now().frame;
    const tile: Style = { width: 92, height: 76, background: "#e44c40", borderRadius: 12 };
    const position: Style = { position: "absolute", top: 44, left: 32 + n * 4 };
    const base = <div style={{ ...tile, position: "absolute", top: 75, left: 110, background: "#415dc5" }}/>;
    const layer = (style: Style) => <Stage>{base}<div style={{ ...tile, ...position, ...style }}/></Stage>;
    const blend = (value: BlendMode) => layer({ blend: value });
    switch (mode) {
      case "wrap":
      case "gap":
      case "align":
        return <Stage><div style={{ position: "absolute", top: 8, left: 10, display: "flex", width: 256 + n, height: 162,
          flexWrap: "wrap", gap: mode === "gap" ? n : 4, justifyContent: mode === "align" ? "space-between" : "center",
          alignItems: "center" }}>
          {[0, 1, 2, 3, 4, 5].map(i => <div style={{ ...tile, width: mode === "wrap" ? 84 : 70, height: 18 + i * 5, opacity: .35 + i / 10 }}/>)}
        </div></Stage>;
      case "overflow": return <Stage><div style={{ ...tile, position: "absolute", left: 110, top: 44, overflow: "hidden" }}>
        <div style={{ ...tile, position: "absolute", top: 20, left: n * 3, background: "#facc32" }}/></div></Stage>;
      case "weight":
      case "kerning":
      case "line-break":
      case "caption":
        return <Stage><div style={{ position: "absolute", top: 12, left: 12, color: "#fffbef", width: mode === "line-break" ? 177 + n : 294,
          fontFamily: face, fontSize: 30, fontWeight: mode === "weight" ? 200 + n * 20 : 640,
          letterSpacing: mode === "kerning" ? n / 5 - 3 : 0 }}>
          {mode === "caption" ? (n < 15 ? "One" : "Two") : "AV fi Äé Tongue"}</div></Stage>;
      case "path": return <Stage><svg viewBox="0 0 320 180" style={{ width: 320, height: 180 }}>
        <path d="M10 140 Q120 0 270 92 L300 151 Z" fill="#fbc523" stroke="#eb5269" strokeWidth={1 + n / 3}/></svg></Stage>;
      case "border": return layer({ border: "6px solid #fce5ba", borderRadius: n });
      case "linear": return layer({ background: "linear-gradient(63deg, #e44c40 0%, #efeda3 100%)" });
      case "radial": return layer({ background: "radial-gradient(circle at 50% 50%, #e44c40 0%, #efeda3 100%)" });
      case "rotate": return layer({ rotate: 12 * n, transformOrigin: [0, .5] });
      case "scale": return layer({ scale: .2 + n / 20 });
      case "ease": return layer({ left: 190 * now().progress(0, 29, "glide") });
      case "opacity": return layer({ opacity: n / 29 });
      case "multiply": return blend("multiply");
      case "screen": return blend("screen");
      case "overlay": return blend("overlay");
      case "soft-light": return blend("soft-light");
      case "color-dodge": return blend("color-dodge");
      case "mask":
      case "inverse": return <Stage>{base}<Mask invert={mode === "inverse"} style={{ ...position, width: 92, height: 76 }}
        by={<div style={{ width: 54, height: 54, borderRadius: 27, background: "#fff" }}/>}>
        <div style={tile}/></Mask></Stage>;
      case "blur": return layer({ blur: n / 4 });
      case "shadow": return layer({ boxShadow: "8px 10px 12px #0d0d0d" });
      case "motion-blur": return <Stage><MotionBlur style={{ ...position, width: 92, height: 76 }} samples={5} shutter={180}
        render={() => <div style={{ ...tile, height: 16, marginTop: 30, rotate: 18 * now().frame }}/>}/></Stage>;
      case "cover":
      case "contain":
      case "filters":
        if (!tileImage) throw new Error("Missing tile");
        return <Stage><img src={tileImage} style={{ ...position, width: 102, height: 102, objectFit: mode === "cover" ? "cover" : "contain",
        hueRotate: mode === "filters" ? n * 10 : 0, contrast: mode === "filters" ? 1.2 : 1 }}/></Stage>;
      default: throw new Error("Unknown picture " + mode);
    }
  }});
  return <Film width={320} height={180} fps={30} background="#183137">
    <Track id="art"><Clip scene={sample} props={{}} id="picture"/></Track>
  </Film>;
}
