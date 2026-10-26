import { Clip, Film, Track, Transition } from "@tongue-core/film";

// A film that can't be planned: a transition with nothing after it.

export default (
  <Film width={320} height={180} fps={30}>
    <Track id="main">
      <Clip duration={10} id="only">
        <div />
      </Clip>
      <Transition.Fade frames={6} />
    </Track>
  </Film>
);
