import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Annotation, Change, annotationList } from "@tongue-core/studio/annotations";
import type { FilmDoc } from "@tongue-core/project/doc";
import { Effect, Schema } from "effect";
import { InvalidRequest, messageOf } from "../errors.ts";
import { openProject } from "../project.ts";

export type AnnotationAction =
  | { readonly type: "read"; readonly id: number }
  | { readonly type: "address"; readonly id: number; readonly response: string }
  | { readonly type: "close"; readonly id: number };

const columns = "id, revision, frame, track, text, status, response";
const decodeList = Schema.decodeUnknownSync(annotationList);
const decodeOne = Schema.decodeUnknownSync(Annotation);

function invalid(message: string): never {
  throw new InvalidRequest({ message });
}

/** Each mutation observes the latest revision under the same lock as its write.
 * The CLI can use this even when the project cannot compile or Studio is closed. */
export function annotationStore(workDir: string) {
  mkdirSync(workDir, { recursive: true });
  const db = new Database(join(workDir, "annotations.sqlite"), { create: true, strict: true });
  try {
    db.exec(`PRAGMA busy_timeout = 1500;
      CREATE TABLE IF NOT EXISTS annotations (
        id INTEGER PRIMARY KEY AUTOINCREMENT, revision INTEGER NOT NULL DEFAULT 1,
        frame INTEGER NOT NULL, track TEXT, text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', response TEXT
      )`);
  } catch (error) {
    db.close();
    throw error;
  }
  const list = () => decodeList(db.query(`SELECT ${columns} FROM annotations ORDER BY frame, id`).all());
  const read = (id: number) => {
    const row = db.query(`SELECT ${columns} FROM annotations WHERE id = ?`).get(id);
    return row ? decodeOne(row) : invalid(`Annotation #${id} does not exist.`);
  };
  const change = db.transaction((input: Change, doc: FilmDoc) => {
    if (input.type !== "create" && read(input.id).revision !== input.revision) {
      invalid("This annotation changed. Review the latest version before saving again.");
    }
    if (input.type === "delete") {
      db.run("DELETE FROM annotations WHERE id = ?", [input.id]);
      return;
    }
    if (input.frame >= doc.film.length) invalid("Choose a frame inside the film.");
    if (input.track !== null && !doc.tracks.some(t => t.id === input.track)) invalid("Choose a track in this film.");
    const values = [input.frame, input.track, input.text.trim()];
    if (input.type === "create") {
      db.run("INSERT INTO annotations (frame, track, text) VALUES (?, ?, ?)", values);
    } else {
      db.run(`UPDATE annotations SET frame = ?, track = ?, text = ?, status = 'open',
        response = NULL, revision = revision + 1 WHERE id = ?`, [...values, input.id]);
    }
  });
  const act = db.transaction((action: AnnotationAction) => {
    const note = read(action.id);
    if (action.type === "read") return note;
    if (action.type === "address") {
      if (note.status === "closed") invalid("This annotation is already closed.");
      const response = action.response.trim();
      if (!Schema.is(Annotation)({ ...note, response })) invalid("Describe the change in 1–4000 characters.");
      db.run("UPDATE annotations SET status = 'addressed', response = ?, revision = revision + 1 WHERE id = ?", [response, note.id]);
    } else {
      if (note.status !== "addressed") invalid("Only addressed annotations can be closed.");
      db.run("UPDATE annotations SET status = 'closed', revision = revision + 1 WHERE id = ?", [note.id]);
    }
    return read(note.id);
  });
  return {
    list, change: change.immediate, act: act.immediate,
    version: () => db.query<{ data_version: number }, []>("PRAGMA data_version").get()?.data_version,
    dispose: () => db.close(),
  };
}

const withAnnotations = Effect.fn("withAnnotations")(function* <A>(
  projectPath: string, run: (store: ReturnType<typeof annotationStore>) => A,
) {
  const project = yield* openProject(projectPath);
  if (project.kind !== "project") return yield* new InvalidRequest({ message: "Annotations need a local project with tongue.json." });
  return yield* Effect.try({
    try: () => {
      const store = annotationStore(project.workDir);
      try { return run(store); } finally { store.dispose(); }
    },
    catch: error => new InvalidRequest({ message: messageOf(error) }),
  });
});

export const listAnnotations = (project: string) => withAnnotations(project, store => store.list());
export const reviewAnnotation = (project: string, action: AnnotationAction) => withAnnotations(project, store => store.act(action));

export async function annotationResponse(request: Request, store: ReturnType<typeof annotationStore>, doc: () => FilmDoc | null, notify: () => void) {
  const error = (message: string, status: number) => new Response(message, { status });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return error("Cross-origin request denied.", 403);
  try {
    if (request.method === "POST") {
      if (Number(request.headers.get("content-length")) > 65_536) return error("Annotation too large.", 413);
      if (request.headers.get("content-type") !== "application/json") return error("Expected JSON.", 415);
      const input: unknown = await request.json().catch(() => null);
      if (!Schema.is(Change)(input)) return error("Invalid annotation. Check the frame, track and text.", 400);
      const film = doc();
      if (!film) return error("The film is still loading.", 503);
      store.change(input, film);
      notify();
    } else if (request.method !== "GET") return error("Use GET or POST.", 405);
    return Response.json(store.list(), { headers: { "cache-control": "no-store" } });
  } catch (cause) {
    return cause instanceof InvalidRequest ? error(cause.message, 409) : error(messageOf(cause), 500);
  }
}
