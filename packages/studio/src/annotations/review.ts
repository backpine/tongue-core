import * as Atom from "effect/reactivity/Atom";
import type { AtomRegistry } from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import type { Timeline } from "@tongue-core/ui/timeline";
import { annotationList, type Annotation, type Change } from "./model.ts";

export type Draft =
  | { type: "create"; frame: number; track: string | null }
  | { type: "edit" | "delete"; note: Annotation };

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const decode = Schema.decodeUnknownSync(annotationList);

async function request(change?: Change) {
  const response = await fetch("/api/annotations", change ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change),
  } : {});
  if (!response.ok) throw new Error(await response.text());
  return decode(await response.json());
}

// The editor keeps the original revision while a draft is open. An agent's save
// can refresh the pins and review list without touching the text being typed.
export function makeReview(registry: AtomRegistry, timeline: Timeline) {
  const notes = Atom.keepAlive(Atom.make<ReadonlyArray<Annotation>>([]));
  const active = Atom.map(notes, all => all.filter(note => note.status !== "closed"));
  const panel = Atom.keepAlive(Atom.make<boolean>(false));
  const history = Atom.keepAlive(Atom.make<boolean>(false));
  const selected = Atom.keepAlive(Atom.make<number | null>(null));
  const draft = Atom.keepAlive(Atom.make<Draft | null>(null));
  const problem = Atom.keepAlive(Atom.make<string | null>(null));
  let generation = 0;

  async function refresh() {
    const current = ++generation;
    try {
      const result = await request();
      if (current !== generation) return;
      registry.set(notes, result);
      registry.set(problem, null);
    } catch (error) {
      if (current === generation) registry.set(problem, message(error));
    }
  }

  async function save(change: Change) {
    const current = ++generation;
    try {
      const result = await request(change);
      if (current === generation) registry.set(notes, result);
      registry.set(draft, null);
    } catch (error) {
      void refresh();
      throw error;
    }
  }

  function jump(frame: number) {
    registry.set(timeline.commands, { type: "pause" });
    registry.set(timeline.commands, { type: "seek", frame });
    registry.set(timeline.view, { type: "reveal", frame });
  }

  function create(track: string | null = null, frame = registry.get(timeline.playhead)) {
    const film = registry.get(timeline.model);
    if (!film) return;
    const at = Math.min(film.length - 1, Math.max(0, Math.round(frame)));
    jump(at);
    registry.set(draft, { type: "create", frame: at, track });
  }

  function open(note: Annotation) {
    jump(note.frame);
    registry.set(history, note.status === "closed");
    registry.set(selected, note.id);
    registry.set(panel, true);
  }

  return { notes, active, panel, history, selected, draft, problem, refresh, save, create, open };
}

export type Review = ReturnType<typeof makeReview>;
