import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { useRef } from "react";
import type { Layer } from "../src/scene.ts";
import { Icon, IconButton, layerIcon } from "./icons.tsx";
import { actionAtom, hiddenAtom, layerName, nextLayerId, sceneAtom, selectionAtom } from "./state.ts";

export function LayersPanel() {
  const scene = useAtomValue(sceneAtom);
  const hidden = useAtomValue(hiddenAtom);
  const [selection, select] = useAtom(selectionAtom);
  const dispatch = useAtomSet(actionAtom);
  const upload = useRef<HTMLInputElement>(null);

  function add(kind: "text" | "rect") {
    const id = nextLayerId(scene, kind === "rect" ? "shape" : "text");
    const position = { id, x: Math.round(scene.width / 3), y: Math.round(scene.height / 3) };
    const layer: Layer = kind === "text"
      ? { type: "text", ...position, text: "New text", size: Math.max(1, Math.round(scene.height / 8)), fill: "#ffffff", family: Object.keys(scene.fonts ?? {})[0] ?? "sans-serif" }
      : { type: "rect", ...position, width: Math.max(1, Math.round(scene.width / 3)), height: Math.max(1, Math.round(scene.height / 4)), radius: 14, fill: "#a78afa" };
    dispatch({ type: "edits", select: id, edits: [{ op: "add", layer }] });
  }

  function addImage(file: File) {
    const id = nextLayerId(scene, "image");
    const src = `uploads/${crypto.randomUUID()}`;
    const width = Math.max(1, Math.round(scene.width / 2));
    const height = Math.max(1, Math.round(scene.height / 2));
    const layer: Layer = { type: "image", id, src, fit: "contain", width, height, x: Math.round((scene.width - width) / 2), y: Math.round((scene.height - height) / 2) };
    dispatch({ type: "edits", select: id, edits: [{ op: "add", layer }], file: [src, file] });
  }

  return <aside className="panel layers-panel" aria-label="Layers">
    <div className="panel-heading"><Icon name="layers" size={17}/><h2>Layers</h2><span className="layer-count">{scene.layers.length}</span></div>
    <div className="layer-stack">
      {[...scene.layers].reverse().map((layer) => <div className="layer-row" key={layer.id} data-active={selection === layer.id} data-hidden={hidden.has(layer.id)}>
        <button type="button" className="layer-select" aria-pressed={selection === layer.id} onClick={() => select(layer.id)}>
          <span className={`layer-icon ${layer.type}`}><Icon name={layerIcon[layer.type]} size={15}/></span>
          <span className="layer-label">{layerName(layer)}</span>
        </button>
        <IconButton icon={hidden.has(layer.id) ? "eyeOff" : "eye"}
          label={`${hidden.has(layer.id) ? "Show" : "Hide"} ${layerName(layer)}`}
          onClick={() => dispatch({ type: "visibility", id: layer.id })}/>
      </div>)}
      {!scene.layers.length && <p className="empty-layers">Add a layer to start composing.</p>}
    </div>
    <div className="add-layers">
      <h3>Add layer</h3>
      <div className="add-grid">
        <button type="button" onClick={() => add("text")}><Icon name="text" size={17}/>Text</button>
        <button type="button" onClick={() => upload.current?.click()}><Icon name="image" size={17}/>Image</button>
        <button type="button" onClick={() => add("rect")}><Icon name="shape" size={17}/>Shape</button>
      </div>
      <input ref={upload} hidden type="file" accept="image/*" aria-label="Image file" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        if (file) addImage(file);
        event.currentTarget.value = "";
      }}/>
    </div>
  </aside>;
}
