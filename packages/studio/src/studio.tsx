/** @jsxImportSource react */
import { useAtomValue } from "@effect/atom-react";
import { Resizable, ResizableHandle, ResizablePanel } from "@ui-sdk/react/resizable";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useEffect, useRef, useState } from "react";
import { Cancelled, type Player } from "@tongue-core/ui/player";
import { TimelineProvider, usePlayer, useTimeline, useTransport } from "@tongue-core/ui/react";
import { connectPlayer, makeTimeline } from "@tongue-core/ui/timeline";
import { ReviewPanel } from "./annotations/panel.tsx";
import { makeReview } from "./annotations/review.ts";
import { studioHandle } from "./automation.ts";
import type { StudioConfig } from "./config.ts";
import { onBuildEvents, type BuildEvent } from "./events.ts";
import { TimelinePanel } from "./timeline/panel.tsx";
import { Transport } from "./transport.tsx";

export function Studio({ config }: { config: StudioConfig }) {
  const [registry] = useState(() => AtomRegistry.make());
  const [timeline] = useState(makeTimeline);
  const [review] = useState(() => config.mode === "local" ? makeReview(registry, timeline) : null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = usePlayer(canvas, { workerUrl: config.worker });
  const [error, setError] = useState<string | null>(null);
  const [build, setBuild] = useState<BuildEvent | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!player) return;
    const disconnect = connectPlayer(registry, timeline, player);
    const loaded = player.on("load", () => { setError(null); setVersion(n => n + 1); });
    const problem = player.on("error", e => setError(e.message));
    let current = 0;
    function load(target: Player) {
      const request = ++current;
      target.load({ build: config.build }).catch((cause: unknown) => {
        if (current === request && !(cause instanceof Cancelled)) setError(cause instanceof Error ? cause.message : String(cause));
      });
    }
    load(player);
    const stop = config.events && review ? onBuildEvents(config.events, event => {
      setBuild(event);
      if (event.kind === "built") load(player);
    }, review.refresh) : null;
    window.tongueStudio = studioHandle(registry, timeline, player);
    return () => {
      current++;
      stop?.();
      disconnect();
      loaded();
      problem();
      delete window.tongueStudio;
    };
  }, [config, player, registry, review, timeline]);

  const film = player?.film;
  const size = film?.doc.film ?? { width: 16, height: 9 };
  const aspect = size.width / size.height;
  return <TimelineProvider timeline={timeline} registry={registry} previews={player} previewsVersion={version}>
    <Resizable orientation="vertical" className="studio" autoSaveId="tongue-studio-layout"
      onMouseDown={event => {
        // Keep pointer-operated buttons from stealing the playback shortcut.
        if (event.target instanceof Element && event.target.closest("button") && !event.target.closest("dialog")) event.preventDefault();
      }}>
      <ResizablePanel id="viewer" minSize={30} className="viewer">
        <section className="stage" aria-label="Film preview">
          <div className="picture" style={{ aspectRatio: aspect, width: `min(100cqw, calc(100cqh * ${aspect}))` }}>
            <canvas ref={canvas} className="stage-canvas" />
            <TogglePlayback />
          </div>
          <Feedback build={build} error={error} player={player} retry={() => {
            setError(null);
            player?.retry();
            if (error) void player?.load({ build: config.build }).catch((cause: unknown) => setError(String(cause)));
          }} />
        </section>
        {review && <ReviewPanel review={review} />}
      </ResizablePanel>
      <ResizableHandle className="divider" aria-label="Resize timeline" onKeyDown={e => e.stopPropagation()} />
      <ResizablePanel id="timeline" className="deck" defaultSize="260px" minSize="155px">
        <Transport player={player} review={review} title={film?.build.project ?? config.title} />
        <TimelinePanel review={review} />
      </ResizablePanel>
    </Resizable>
  </TimelineProvider>;
}

function TogglePlayback() {
  const transport = useTransport();
  return <button tabIndex={-1} className="toggle-picture" aria-label="Play or pause preview" onClick={transport.toggle} />;
}

function Feedback({ build, error, player, retry }: {
  build: BuildEvent | null; error: string | null; player: Player | null; retry: () => void;
}) {
  const timeline = useTimeline();
  const buffering = useAtomValue(timeline.playState, state => state === "buffering");
  const failed = useAtomValue(timeline.readiness, state => state?.failed ?? 0);
  if (build?.kind === "failed") return <div role="alert" className="stage-error">
    <strong>Build failed</strong><pre>{build.message}</pre>
  </div>;
  if (error || failed) return <div role="alert" className="problem">{error ?? `${failed} files failed to load`}
    <button onClick={retry}>Retry</button>
  </div>;
  const status = build?.kind === "building" ? "Rebuilding…" : !player?.film ? "Opening film…" : buffering ? "Buffering…" : null;
  return status && <span className="status" role="status">{status}</span>;
}
