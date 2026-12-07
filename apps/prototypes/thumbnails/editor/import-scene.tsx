import { useAtomSet } from "@effect/atom-react";
import { useState } from "react";
import type { RefObject } from "react";
import { decodeSceneFile, validateScene } from "../src/scene.ts";
import { Icon, IconButton } from "./icons.tsx";
import { normalizePath } from "./media.ts";
import { actionAtom } from "./state.ts";

export function ImportScene({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  const [files, setFiles] = useState<readonly File[]>([]);
  const [document, setDocument] = useState<File | undefined>();
  const [failure, setFailure] = useState("");
  const dispatch = useAtomSet(actionAtom);
  const documents = files.filter((file) => file.name.toLowerCase().endsWith(".json"));

  function clear() {
    setFiles([]);
    setDocument(undefined);
    setFailure("");
    dialog.current?.querySelector("form")?.reset();
  }

  async function open() {
    if (!document) return;
    try {
      const scene = validateScene(decodeSceneFile(await document.text()));
      const assets = new Map(files.map((file) => [normalizePath(file.webkitRelativePath || file.name), file]));
      dispatch({ type: "open", document: {
        title: document.name.replace(/\.json$/i, "").replace(/[-_]/g, " "),
        scene, files: assets, scenePath: document.webkitRelativePath || document.name,
      } });
      dialog.current?.close();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  }

  return <dialog className="import-dialog" ref={dialog} aria-labelledby="open-title" onClose={clear}>
    <div className="dialog-heading">
      <div><h2 id="open-title">Open a scene</h2><p>Choose a scene JSON file. Include its project folder if it references local images or fonts.</p></div>
      <IconButton icon="close" label="Close open scene" onClick={() => dialog.current?.close()}/>
    </div>
    <form onSubmit={(event) => { event.preventDefault(); void open(); }}>
      <label className="file-choice"><Icon name="frame"/><span><strong>Scene JSON</strong><small>Load a configuration from the thumbnail CLI.</small></span>
        <input type="file" accept=".json,application/json" aria-label="Scene JSON file" onChange={(event) => { setFailure(""); setDocument(event.currentTarget.files?.[0]); }}/>
      </label>
      <label className="file-choice"><Icon name="folder"/><span><strong>Project folder</strong><small>Make referenced assets available in this tab.</small></span>
        <input type="file" multiple ref={(input) => { input?.setAttribute("webkitdirectory", ""); }} aria-label="Project folder" onChange={(event) => {
          setFailure("");
          const entries = Array.from(event.currentTarget.files ?? []);
          setFiles(entries);
          const match = document ? entries.find((entry) => entry.name === document.name) : undefined;
          const available = entries.filter((entry) => entry.name.toLowerCase().endsWith(".json"));
          setDocument(match ?? document ?? (available.length === 1 ? available[0] : undefined));
        }}/>
      </label>
      {!!documents.length && <label className="field">Scene in folder
        <select aria-label="Scene in folder" value={document?.webkitRelativePath ?? ""} onChange={(event) =>
          setDocument(documents.find((file) => file.webkitRelativePath === event.currentTarget.value))}>
          <option value="">Choose a scene</option>
          {documents.map((file) => <option key={file.webkitRelativePath} value={file.webkitRelativePath}>{file.webkitRelativePath}</option>)}
        </select>
      </label>}
      {failure && <p className="import-error" role="alert">{failure}</p>}
      <div className="dialog-footer"><button type="button" className="secondary" onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="submit" className="primary" disabled={!document}>Open scene</button></div>
    </form>
  </dialog>;
}
