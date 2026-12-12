/** @jsxImportSource react */
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useTimeline } from "@tongue-core/ui/react";
import { timecode } from "@tongue-core/ui/timeline";
import { MessageSquarePlus, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Dialog, Tool } from "../controls.tsx";
import { LayerPicker } from "./layers.tsx";
import { textLimit, type Annotation, type Change } from "./model.ts";
import type { Draft, Review } from "./review.ts";

export function ReviewPanel({ review }: { review: Review }) {
  const visible = useAtomValue(review.panel);
  const problem = useAtomValue(review.problem);
  const draft = useAtomValue(review.draft);
  return <>
    {visible && <NoteList review={review} />}
    {draft && <Editor draft={draft} review={review} />}
    {problem && <div className="problem" role="alert">Annotations unavailable. {problem}
      <button onClick={review.refresh}>Retry</button></div>}
  </>;
}

function NoteList({ review }: { review: Review }) {
  const all = useAtomValue(review.notes);
  const selected = useAtomValue(review.selected);
  const panel = useAtomSet(review.panel);
  const edit = useAtomSet(review.draft);
  const model = useAtomValue(useTimeline().model);
  const history = useAtomValue(review.history);
  const setHistory = useAtomSet(review.history);
  const current = useRef<HTMLElement>(null);
  useEffect(() => { current.current?.scrollIntoView({ block: "nearest" }); }, [selected, history]);
  const notes = all.filter(note => (note.status === "closed") === history);
  return <aside aria-label="Annotations">
    <div className="heading"><h2>Annotations</h2>
      <Tool label="Add annotation" shortcut="N" onClick={() => review.create()}><MessageSquarePlus /></Tool>
      <Tool label="Hide annotations" onClick={() => panel(false)}><X /></Tool>
    </div>
    <div className="filters">
      <button aria-pressed={!history} onClick={() => setHistory(false)}>Active</button>
      <button aria-pressed={history} onClick={() => setHistory(true)}>Closed</button>
    </div>
    <div className="note-list">
      {!notes.length && <p className="empty">{history ? "No closed annotations." : "Press N to annotate the current frame, or right-click a track."}</p>}
      {notes.map(note => {
        const missing = !model || note.frame >= model.length || (note.track !== null && !model.rows.some(row => row.id === note.track));
        return <article key={note.id} ref={selected === note.id ? current : null} data-current={selected === note.id}>
          <button className="jump-note" onClick={() => review.open(note)} disabled={missing}>
            <span className="note-time">{timecode(note.frame, model?.fps ?? 30)}</span>
            <span className="ellipsis">{note.track ?? "Timeline"}</span>
            {missing && <small>Target removed</small>}
          </button>
          <p>{note.text}</p>
          {note.response && <p className="response">{note.response}</p>}
          <div className="note-actions"><small>#{note.id} · {note.status}</small>
            <Tool label={`Edit annotation #${note.id}`} onClick={() => edit({ type: "edit", note })}><Pencil /></Tool>
            <Tool label={`Delete annotation #${note.id}`} onClick={() => edit({ type: "delete", note })}><Trash2 /></Tool>
          </div>
        </article>;
      })}
    </div>
  </aside>;
}

function Editor({ draft, review }: { draft: Draft; review: Review }) {
  const model = useAtomValue(useTimeline().model);
  const dismiss = useAtomSet(review.draft);
  const initial = draft.type === "create" ? draft : draft.note;
  const [track, setTrack] = useState(initial.track);
  const [text, setText] = useState(draft.type === "create" ? "" : draft.note.text);
  const [frame, setFrame] = useState(String(initial.frame));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const deleting = draft.type === "delete";
  const at = Number(frame);
  const validFrame = frame !== "" && Number.isInteger(at) && at >= 0 && at < (model?.length ?? 0);
  const missing = track !== null && !model?.rows.some(row => row.id === track);
  const canSave = !busy && (deleting || (validFrame && !missing && text.trim().length > 0));
  const close = () => dismiss(null);
  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    try {
      const fields = { frame: at, track, text: text.trim() };
      const identity = (note: Annotation) => ({ id: note.id, revision: note.revision });
      const change: Change = draft.type === "create" ? { type: "create", ...fields }
        : draft.type === "edit" ? { type: "edit", ...fields, ...identity(draft.note) }
        : { type: "delete", ...identity(draft.note) };
      await review.save(change);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };
  return <Dialog title={deleting ? "Delete annotation?" : draft.type === "edit" ? "Edit annotation" : "New annotation"} close={close} busy={busy}>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      {deleting ? <p className="delete-text">{text}</p> : <>
        <div className="layer-heading">
          <span>Layer</span>
          <label>Frame
            <input type="number" required min={0} max={(model?.length ?? 1) - 1} value={frame} onChange={event => setFrame(event.target.value)} />
          </label>
          <span className="note-time">{validFrame ? timecode(at, model?.fps ?? 30) : "--:--:--:--"}</span>
        </div>
        {model && <LayerPicker model={model} frame={validFrame ? at : null} track={track} onChange={setTrack} />}
        {missing && <p role="alert">Track “{track}” was removed. Choose another layer.</p>}
        {!validFrame && model && <p role="alert">Choose a frame between 0 and {model.length - 1}.</p>}
        <textarea aria-label="Annotation" required rows={3} maxLength={textLimit} value={text} placeholder="What should change here?"
          onChange={event => setText(event.target.value)} onKeyDown={event => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit();
          }} />
        {draft.type === "edit" && draft.note.status !== "open" && <p>Saving reopens this annotation and clears its response.</p>}
      </>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className={deleting ? "danger" : "primary"} disabled={!canSave}>
          {deleting ? "Delete" : draft.type === "create" ? "Add annotation" : "Save changes"}
        </button>
      </footer>
    </form>
  </Dialog>;
}
