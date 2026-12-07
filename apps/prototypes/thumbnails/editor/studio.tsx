import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useEffect, useRef } from "react";
import { Icon, IconButton } from "./icons.tsx";
import { ImportScene } from "./import-scene.tsx";
import { Inspector } from "./inspector.tsx";
import { LayersPanel } from "./layers.tsx";
import { downloadScene, useMedia } from "./media.ts";
import { presets } from "./presets.ts";
import { Stage } from "./stage.tsx";
import { actionAtom, assetPathsAtom, filesAtom, labelAtom, noticeAtom, previewAtom, redoableAtom, selectionAtom, undoableAtom } from "./state.ts";

function Keyboard() {
  const selection = useAtomValue(selectionAtom);
  const dispatch = useAtomSet(actionAtom);
  const select = useAtomSet(selectionAtom);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select"))) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        dispatch({ type: event.shiftKey ? "redo" : "undo" });
        return;
      }
      if (event.key === "Escape") { select(null); return; }
      if (!selection || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        dispatch({ type: "edits", edits: [{ op: "remove", id: selection }] });
      }
      const dx = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      const dy = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (dx || dy) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        dispatch({ type: "edits", edits: [{ op: "nudge", id: selection, by: { x: dx * step, y: dy * step } }] });
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selection, dispatch, select]);
  return null;
}

export function Studio() {
  const label = useAtomValue(labelAtom);
  const paths = useAtomValue(assetPathsAtom);
  const visible = useAtomValue(previewAtom);
  const files = useAtomValue(filesAtom);
  const undoable = useAtomValue(undoableAtom);
  const redoable = useAtomValue(redoableAtom);
  const notice = useAtomValue(noticeAtom);
  const dispatch = useAtomSet(actionAtom);
  const setNotice = useAtomSet(noticeAtom);
  const dialog = useRef<HTMLDialogElement>(null);
  const { media, loading } = useMedia(paths, files, label.scenePath);

  function save() {
    try {
      downloadScene(visible, media, label.title);
      setNotice(`PNG ready · ${visible.width} × ${visible.height}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  return <div className="studio">
    <Keyboard/>
    <header className="topbar">
      <div className="brand"><span className="brand-mark"><Icon name="mark" size={22}/></span><div><strong>Thumbnail Studio</strong><span>Tongue</span></div></div>
      <div className="document-tools">
        <select className="scene-picker" aria-label="Example scene" value={label.presetId ?? "custom"} onChange={(event) => {
          const preset = presets.find((entry) => entry.id === event.currentTarget.value);
          if (preset) dispatch({ type: "open", document: { ...preset, presetId: preset.id } });
        }}>
          {!label.presetId && <option value="custom">{label.title}</option>}
          {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.title}</option>)}
        </select>
        <button className="secondary open-button" type="button" onClick={() => dialog.current?.showModal()}><Icon name="folder" size={17}/><span>Open scene</span></button>
      </div>
      <div className="export-tools">
        <div className="history-buttons">
          <IconButton icon="undo" label="Undo" disabled={!undoable} onClick={() => dispatch({ type: "undo" })}/>
          <IconButton icon="redo" label="Redo" disabled={!redoable} onClick={() => dispatch({ type: "redo" })}/>
        </div>
        <button className="primary" type="button" disabled={loading || !!media.problems.length} onClick={save}><Icon name="download" size={17}/> Save PNG</button>
      </div>
    </header>
    {!!media.problems.length && <div className="asset-warning" role="alert">Missing assets: {media.problems.join(", ")}. Open the scene with its project folder to load them.</div>}
    <main className="workspace">
      <LayersPanel/>
      <Stage media={media} loading={loading}/>
      <Inspector/>
    </main>
    {notice && <div className="toast" role="status"><span>{notice}</span><IconButton icon="close" label="Dismiss message" onClick={() => setNotice(null)}/></div>}
    <ImportScene dialog={dialog}/>
  </div>;
}
