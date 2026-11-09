/** @jsxImportSource react */
import { useAtomValue } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ClipDoc, TransitionDoc } from "@tongue-core/project/doc";
import type { LoadedFilm } from "@tongue-core/ui/player";
import { Filmstrip, Timeline, TimelineProvider, useAtomEffect, useTimelineContext, useTimelineKeys, usePlayer, useTransport } from "@tongue-core/ui/react";
import { connectPlayer, frameToX, makeTimeline, timecode, type TimelineClip, type TimelineRow } from "@tongue-core/ui/timeline";
import { studioHandle } from "./automation.ts";
import type { StudioConfig } from "./config.ts";
import { onBuildEvents, type BuildEvent } from "./events.ts";
import { BackIcon, EndIcon, FitIcon, ForwardIcon, PauseIcon, PictureIcon, PlayIcon, SoundIcon, StartIcon, ZoomInIcon, ZoomOutIcon } from "./icons.tsx";

// The studio: one film, its player, its timeline and an inspector, built from @tongue-core/ui alone.
// The player draws the film and reports to the timeline; the timeline sends the player intents;
// nothing else talks to either. A local project is rebuilt as it changes and reloaded in place
// (the playhead stays); a remote build is loaded from its URL the same way.

type BuildState = { readonly kind: "idle" } | BuildEvent;

const seconds = (frames: number, fps: number) => `${(frames / fps).toFixed(2)} s`;

export function Studio(props: { readonly config: StudioConfig }) {
  const { config } = props;
  const [registry] = useState(() => AtomRegistry.make());
  const [timeline] = useState(makeTimeline);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = usePlayer(canvas, { workerUrl: config.worker });
  const [film, setFilm] = useState<LoadedFilm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [build, setBuild] = useState<BuildState>({ kind: "idle" });
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  /** Counts films loaded: a reload after a rebuild makes the filmstrips' pictures out of date. */
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    if (!player) return;
    const part = connectPlayer(registry, timeline, player);
    const offs = [
      player.on("load", (f) => { setFilm(f); setLoadError(null); setLoads((n) => n + 1); }),
      player.on("error", (e) => setErrors((list) => [e.message, ...list.filter((m) => m !== e.message)].slice(0, 5))),
    ];
    player.load({ build: config.build }).catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
    window.tongueStudio = studioHandle(registry, timeline, player);
    return () => {
      part();
      for (const off of offs) off();
      window.tongueStudio = undefined;
    };
  }, [player, registry, timeline, config.build]);

  useEffect(() => {
    if (!config.events || !player) return;
    return onBuildEvents(config.events, (event) => {
      setBuild(event);
      if (event.kind === "built") player.reload().catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
    });
  }, [config.events, player]);

  return (
    <TimelineProvider timeline={timeline} registry={registry} previews={player} previewsVersion={loads}>
      <Keys />
      <div className="studio">
        <TopBar config={config} film={film} build={build} loadError={loadError} />
        <div className="studio-main">
          <Stage canvas={canvas} film={film} loadError={loadError} buildError={build.kind === "failed" ? build.message : null} />
          <Inspector film={film} errors={errors} />
        </div>
        <TransportBar film={film} />
        <TimelinePanel />
      </div>
    </TimelineProvider>
  );
}

function Keys() {
  useTimelineKeys();
  return null;
}

// ---------------------------------------------------------------- top bar

function TopBar(props: { readonly config: StudioConfig; readonly film: LoadedFilm | null; readonly build: BuildState; readonly loadError: string | null }) {
  const { config, film } = props;
  return (
    <header className="topbar">
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" /><path d="M9 12h14M16 12v11" /></svg>
        tongue<span className="brand-studio">studio</span>
      </div>
      <div className="topbar-title">
        <span className="title">{film?.build.project ?? config.title}</span>
        {film ? <span className="facts">{film.doc.film.width}×{film.doc.film.height} · {film.doc.film.fps} fps · {timecode(film.doc.film.length, film.doc.film.fps)}</span> : null}
      </div>
      <div className="topbar-status">
        <span className="chip" data-mode={config.mode}>{config.mode === "remote" ? `Remote · ${hostOf(config.build)}` : config.events ? "Local · watching" : "Local"}</span>
        <Status build={props.build} loadError={props.loadError} />
      </div>
    </header>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url, location.href).host;
  } catch {
    return url;
  }
};

function Status(props: { readonly build: BuildState; readonly loadError: string | null }) {
  const { timeline } = useTimelineContext();
  const readiness = useAtomValue(timeline.readiness);
  const [label, tone, title] = ((): readonly [string, string, string] => {
    if (props.build.kind === "building") return ["Building…", "busy", "The project changed; building it again."];
    if (props.build.kind === "failed") return ["Build failed", "bad", props.build.message];
    if (props.loadError) return ["Couldn't load", "bad", props.loadError];
    if (!readiness) return ["Opening…", "busy", "Opening the build."];
    if (readiness.failed > 0) return [`${readiness.failed} file${readiness.failed === 1 ? "" : "s"} failed`, "bad", "Some assets couldn't be loaded; frames that need them aren't drawn."];
    if (readiness.ready < readiness.files) return [`Loading ${Math.floor((readiness.bytesReady / Math.max(1, readiness.bytes)) * 100)}%`, "busy", `${readiness.ready} of ${readiness.files} files`];
    return ["Ready", "good", readiness.streaming ? "The current preview window is ready." : `${readiness.files} files, all loaded`];
  })();
  return <span className="status" data-tone={tone} title={title}><span className="status-dot" />{label}</span>;
}

// ---------------------------------------------------------------- stage

function Stage(props: { readonly canvas: RefObject<HTMLCanvasElement | null>; readonly film: LoadedFilm | null; readonly loadError: string | null; readonly buildError: string | null }) {
  const { timeline } = useTimelineContext();
  const stage = useRef<HTMLDivElement>(null);
  // Whether what is on screen is the playhead's frame, sharp: written to the element, not rendered.
  useAtomEffect(timeline.shown, (s) => { if (stage.current) stage.current.dataset["exact"] = s?.exact ? "yes" : "no"; });
  const size = props.film ? props.film.doc.film : { width: 16, height: 9 };
  // As large as the stage allows in both directions, in the film's shape (the stage is a size
  // container: 100cqw and 100cqh are its width and height).
  const frame = { aspectRatio: `${size.width} / ${size.height}`, width: `min(100cqw, calc(100cqh * ${size.width / size.height}))` };
  return (
    <section className="stage" ref={stage}>
      <div className="stage-frame" style={frame}>
        <canvas ref={props.canvas} className="stage-canvas" />
        {!props.film && !props.loadError ? <div className="stage-note">Opening the film…</div> : null}
        {props.loadError ? <div className="stage-note bad">{props.loadError}</div> : null}
        {props.buildError ? (
          <div className="stage-error" role="alert">
            <strong>Build failed</strong>
            <pre>{props.buildError}</pre>
            <span>The last build that worked stays up; save a fix and it reloads.</span>
          </div>
        ) : null}
      </div>
      <div className="stage-drafting" aria-hidden="true">drawing…</div>
    </section>
  );
}

// ---------------------------------------------------------------- transport

function TransportBar(props: { readonly film: LoadedFilm | null }) {
  const { timeline, registry } = useTimelineContext();
  const transport = useTransport();
  const state = useAtomValue(timeline.playState);
  const fps = props.film?.doc.film.fps ?? 30;
  const zoom = (factor: number) => {
    const v = registry.get(timeline.view);
    const anchor = Math.max(0, Math.min(v.width, frameToX(v, registry.get(timeline.playhead))));
    registry.set(timeline.view, { type: "zoom", factor, anchor });
  };
  return (
    <div className="transport">
      <div className="transport-buttons">
        <button type="button" className="icon" title="To the start (Home)" onClick={() => transport.send({ type: "start" })}><StartIcon /></button>
        <button type="button" className="icon" title="A frame back (←)" onClick={() => transport.step(-1)}><BackIcon /></button>
        <button type="button" className="icon play" title="Play or pause (Space)" data-playing={state !== "paused" ? "" : undefined} onClick={() => transport.toggle()}>
          {state === "paused" ? <PlayIcon /> : <PauseIcon />}
        </button>
        <button type="button" className="icon" title="A frame on (→)" onClick={() => transport.step(1)}><ForwardIcon /></button>
        <button type="button" className="icon" title="To the end (End)" onClick={() => transport.send({ type: "end" })}><EndIcon /></button>
      </div>
      <div className="transport-time">
        <Timeline.Timecode className="time-now" />
        <span className="time-total">/ {props.film ? timecode(props.film.doc.film.length, fps) : "--:--:--:--"}</span>
        {state === "buffering" ? <span className="buffering">buffering</span> : null}
      </div>
      <div className="transport-zoom">
        <button type="button" className="icon" title="Zoom out (−)" onClick={() => zoom(1 / 1.5)}><ZoomOutIcon /></button>
        <button type="button" className="icon" title="Fit the film (0)" onClick={() => registry.set(timeline.view, { type: "fit" })}><FitIcon /></button>
        <button type="button" className="icon" title="Zoom in (=)" onClick={() => zoom(1.5)}><ZoomInIcon /></button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- inspector

function Field(props: { readonly name: string; readonly children: ReactNode }) {
  return <div className="field"><dt>{props.name}</dt><dd>{props.children}</dd></div>;
}

function Inspector(props: { readonly film: LoadedFilm | null; readonly errors: ReadonlyArray<string> }) {
  const { timeline } = useTimelineContext();
  const model = useAtomValue(timeline.model);
  const selection = useAtomValue(timeline.selection);
  const selected = useMemo(() => [...selection.ids].flatMap((id) => { const c = model?.clips.get(id); return c ? [c] : []; }), [selection, model]);
  const readiness = useAtomValue(timeline.readiness);
  const fps = model?.fps ?? 30;
  return (
    <aside className="inspector">
      {selected.length === 1 && selected[0] ? <ClipDetails clip={selected[0]} fps={fps} /> : selected.length > 1 ? (
        <section className="panel">
          <h2>{selected.length} clips</h2>
          <dl>
            <Field name="From">{timecode(Math.min(...selected.map((c) => c.start)), fps)}</Field>
            <Field name="To">{timecode(Math.max(...selected.map((c) => c.end)), fps)}</Field>
          </dl>
        </section>
      ) : model && props.film ? (
        <section className="panel">
          <h2>Film</h2>
          <dl>
            <Field name="Size">{model.width} × {model.height}</Field>
            <Field name="Rate">{model.fps} fps</Field>
            <Field name="Length">{timecode(model.length, fps)}</Field>
            <Field name="Frames">{model.length.toLocaleString()}</Field>
            <Field name="Tracks">{model.rows.length}</Field>
            <Field name="Clips">{model.clips.size.toLocaleString()}</Field>
            <Field name="Scenes">{props.film.doc.scenes.length}</Field>
            <Field name="Assets">{props.film.doc.assets.length}</Field>
            <Field name="Built by">tongue {props.film.build.tongue}</Field>
          </dl>
          {props.film.doc.warnings.length > 0 ? <ul className="warnings">{props.film.doc.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
          <p className="hint">Select a clip to see it here. Space plays; ← → step; ↑ ↓ jump between edits.</p>
        </section>
      ) : null}
      {readiness ? (
        <section className="panel">
          <h2>{readiness.streaming ? "Preview window" : "Loading"}</h2>
          <div className="meter"><div className="meter-fill" style={{ width: `${(readiness.bytesReady / Math.max(1, readiness.bytes)) * 100}%` }} /></div>
          <dl>
            <Field name="Files">{readiness.ready} of {readiness.files}{readiness.failed ? `, ${readiness.failed} failed` : ""}</Field>
            <Field name="Bytes">{mb(readiness.bytesReady)} of {mb(readiness.bytes)}</Field>
          </dl>
        </section>
      ) : null}
      {props.errors.length > 0 ? (
        <section className="panel">
          <h2>Problems</h2>
          <ul className="errors">{props.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </section>
      ) : null}
    </aside>
  );
}

const mb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);

const KIND_NAMES: Readonly<Record<ClipDoc["kind"], string>> = { scene: "Scene", video: "Video", image: "Image", audio: "Audio" };

/** A transition in words: what film.json says about it. */
function transitionText(t: TransitionDoc): string {
  switch (t.style) {
    case "fade": return `Fade, ${t.frames} frames`;
    case "wipe": return `Wipe ${t.direction}, ${t.frames} frames`;
    case "push": return `Push ${t.direction}, ${t.frames} frames`;
    case "morph": return `Morph, ${t.frames} frames`;
    case "dissolve": return `Dissolve, ${t.noise} noise at ${t.size} px${t.edge ? `, ${t.edge} edge` : ""}, ${t.frames} frames`;
  }
}

function ClipDetails(props: { readonly clip: TimelineClip; readonly fps: number }) {
  const { clip, fps } = props;
  const doc = clip.doc;
  const transport = useTransport();
  const { timeline } = useTimelineContext();
  const model = useAtomValue(timeline.model);
  const transitions = model?.rows.find((r) => r.id === clip.row)?.transitions ?? [];
  const into = transitions.find((t) => t.to === clip.id), outOf = transitions.find((t) => t.from === clip.id);
  return (
    <section className="panel">
      <h2 className="clip-title"><span className="kind" data-kind={clip.kind}>{KIND_NAMES[clip.kind]}</span> {clip.id}</h2>
      <dl>
        <Field name={doc.kind === "scene" ? "Scene" : "File"}>{clip.label}</Field>
        <Field name="Track">{clip.row}</Field>
        <Field name="Starts">{timecode(clip.start, fps)}</Field>
        <Field name="Ends">{timecode(clip.end, fps)}</Field>
        <Field name="Length">{seconds(clip.end - clip.start, fps)} · {clip.end - clip.start} frames</Field>
        {doc.kind === "video" || doc.kind === "audio" ? <Field name="Source">{doc.in.toFixed(2)} s → {doc.out.toFixed(2)} s{doc.speed !== 1 ? ` at ${doc.speed}×` : ""}</Field> : null}
        {doc.kind === "audio" ? <Field name="Gain">{doc.gain} dB · fades {doc.fadeIn}/{doc.fadeOut} frames</Field> : null}
        {doc.kind === "video" && (doc.reverse || doc.freeze) ? <Field name="Plays">{doc.freeze ? "frozen" : "reversed"}</Field> : null}
        {doc.kind !== "audio" && doc.blend ? <Field name="Blend">{doc.blend}</Field> : null}
        {doc.kind !== "audio" && doc.opacity !== 1 ? <Field name="Opacity">{doc.opacity}</Field> : null}
        {into ? <Field name="Comes in">{transitionText(into.doc)}</Field> : null}
        {outOf ? <Field name="Goes out">{transitionText(outOf.doc)}</Field> : null}
        {doc.origin ? <Field name="Written at">{doc.origin.file}:{doc.origin.line}</Field> : null}
      </dl>
      {doc.kind === "scene" ? <pre className="props">{JSON.stringify(doc.props, null, 2)}</pre> : null}
      <div className="panel-actions">
        <button type="button" className="text" onClick={() => transport.seek(clip.start)}>Go to its start</button>
        <button type="button" className="text" onClick={() => transport.send({ type: "range", from: clip.start, to: clip.end - 1 })}>Play just this</button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- timeline

const StudioClip = memo(function StudioClip(props: { readonly clip: TimelineClip; readonly picture: boolean }) {
  const { clip } = props;
  return (
    <Timeline.Clip clip={clip} className="clip">
      {props.picture && clip.kind !== "audio" ? <Filmstrip clip={clip} className="clip-strip" /> : null}
      <span className="clip-label"><span className="clip-name">{clip.detail ?? clip.label}</span>{clip.detail ? <span className="clip-sub">{clip.label}</span> : clip.doc.kind !== "audio" && clip.doc.blend ? <span className="clip-sub">{clip.doc.blend}</span> : null}</span>
    </Timeline.Clip>
  );
});

function RowHeader(props: { readonly row: TimelineRow }) {
  return (
    <div className="row-header" data-kind={props.row.kind}>
      {props.row.kind === "audio" ? <SoundIcon /> : <PictureIcon />}
      <span>{props.row.id}</span>
    </div>
  );
}

function TimelinePanel() {
  const { timeline } = useTimelineContext();
  const rows = useAtomValue(timeline.rows);
  return (
    <section className="timeline">
      <div className="timeline-headers">
        <div className="ruler-spacer" />
        {rows.map((row) => <RowHeader key={row.id} row={row} />)}
      </div>
      <Timeline.Root className="timeline-body">
        <Timeline.Scroller className="timeline-scroller">
          <Timeline.Ruler className="ruler" renderTick={(tick) => (tick.label ? <span className="tick-label">{tick.label}</span> : null)} />
          <Timeline.Ready className="ready" />
          <Timeline.PlayRange className="range" />
          <Timeline.Rows>
            {(row) => (
              <Timeline.Row key={row.id} row={row} className="row" renderClip={(clip) => <StudioClip key={clip.id} clip={clip} picture={row.kind === "visual"} />}
                renderTransition={(t) => <Timeline.Transition key={`${t.from}>${t.to}`} transition={t} title={transitionText(t.doc)} />} />
            )}
          </Timeline.Rows>
          <Timeline.Playhead className="playhead"><span className="playhead-handle" /></Timeline.Playhead>
        </Timeline.Scroller>
      </Timeline.Root>
    </section>
  );
}
