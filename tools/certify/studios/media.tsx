// Small clip-level scenarios. The pattern contains 60 source pictures. Variable has 40 in two seconds.
import { audio, Clip, Film, now, scene, Stage, Track, Transition, video } from "@tongue-core/film";

export function media(mode: string, frames: number) {
  const source = () => video("pattern.mp4");
  const intro = scene({ name: "intro", duration: 15, render: () => <Stage><div style={{ width: 320, height: 180, background: "#4946ae" }}/></Stage> });
  const outro = scene({ name: "outro", duration: 15, render: () => <Stage><div style={{ width: 320, height: 180, background: "#0eb995" }}/></Stage> });
  const sound = scene({ name: "pulse", duration: frames, render: () => <Stage><div style={{ width: 320, height: 180, background: now().frame % 15 === 0 ? "#ffffff" : "#182430" }}/></Stage> });
  function content() {
    switch (mode) {
      case "trim": return <Clip video={source()} in={.5} out={1.5} id="clip"/>;
      case "reverse": return <Clip video={source()} in={0} out={1} reverse id="clip"/>;
      case "fast": return <Clip video={source()} in={0} out={2} speed={2} id="clip"/>;
      case "freeze": return <Clip video={source()} in={.5} freeze duration={frames} id="clip"/>;
      case "variable": return <Clip video={video("variable.mp4")} in={0} out={2} id="clip"/>;
      case "black":
      case "white": return <Clip video={video("stripe.webm")} in={0} out={1} id="clip"/>;
      case "cut":
      case "push":
      case "wipe":
      case "fade":
      case "dissolve": return [
        <Clip scene={intro} props={{}} id="a"/>,
        mode === "cut" ? null : mode === "push" ? <Transition.Push frames={8}/> : mode === "wipe" ? <Transition.Wipe frames={8}/> :
          mode === "fade" ? <Transition.Fade frames={8}/> : <Transition.Dissolve frames={8}/>,
        <Clip scene={outro} props={{}} id="b"/>,
      ];
      default: return <Clip scene={sound} props={{}} id="clock"/>;
    }
  }
  return <Film width={320} height={180} fps={30} background={mode === "white" ? "#ffffff" : "#000000"}>
    <Track id="picture">{content()}</Track>
    {mode === "stereo" || mode === "mix" ? <Track id="ticks"><Clip audio={audio("ticks.flac")} id="clicks"/></Track> : null}
    {mode === "mix" || mode === "fade-audio" || mode === "resample" ? <Track id="tones">
      <Clip audio={audio("tones.wav")} id="tone" gain={mode === "mix" ? -9 : 0} fadeIn={mode === "fade-audio" ? 12 : 0} fadeOut={mode === "fade-audio" ? 12 : 0}/>
    </Track> : null}
  </Film>;
}
