import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";
import { Align, Color, Fit } from "../src/scene.ts";
import type { Layer, Scene } from "../src/scene.ts";
import { Schema } from "effect";
import { Icon, IconButton, layerIcon } from "./icons.tsx";
import { actionAtom, layerName, nextLayerId, sceneAtom, selectedLayerAtom } from "./state.ts";

import type { EditorAction } from "./state.ts";

type Dispatch = (action: EditorAction) => void;

function Section({ name, children }: { name: string; children: ReactNode }) {
  return <section className="inspector-section"><h3>{name}</h3>{children}</section>;
}

function NumberField({ name, value, onChange, min, max, step = 1, unit }: {
  name: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; unit?: string;
}) {
  return <label className="field"><span>{name}</span><span className="number-input">
    <input type="number" key={value} defaultValue={value} min={min} max={max} step={step} onKeyDown={(event) => {
      if (event.key === "Enter") event.currentTarget.blur();
      if (event.key === "Escape") { event.currentTarget.value = String(value); event.currentTarget.blur(); }
    }} onBlur={(event) => {
      const input = event.currentTarget;
      const entered = input.valueAsNumber;
      if (!Number.isFinite(entered)) { input.value = String(value); return; }
      const next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, entered));
      input.value = String(next);
      if (next !== value) onChange(next);
    }}/>
    {unit && <span aria-hidden="true">{unit}</span>}
  </span></label>;
}

const validColor = Schema.is(Color);
function ColorField({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) {
  return <div className="field">
    <label>{name}</label>
    <div className="color-field">
      <input type="color" value={value.slice(0, 7)} aria-label={`${name} picker`} onChange={(event) => onChange(event.currentTarget.value)}/>
      <input type="text" key={value} defaultValue={value.toUpperCase()} aria-label={`${name} hex`} spellCheck={false}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        onBlur={(event) => {
          const next = event.currentTarget.value.trim().toLowerCase();
          if (validColor(next) && next !== value.toLowerCase()) onChange(next);
          else event.currentTarget.value = value.toUpperCase();
        }}/>
    </div>
  </div>;
}

function TextFields({ layer, scene, dispatch }: { layer: Extract<Layer, { type: "text" }>; scene: Scene; dispatch: Dispatch }) {
  const families = [...new Set([...Object.keys(scene.fonts ?? {}), layer.family, "sans-serif", "serif", "monospace"])];
  const edit = (changes: typeof import("../src/scene.ts").TextChanges.Type, group?: string) =>
    dispatch({ type: "edits", edits: [{ op: "setText", id: layer.id, changes }], group });
  return <Section name="Typography">
    <label className="field">Text<textarea rows={3} value={layer.text} onChange={(event) => edit({ text: event.currentTarget.value }, `text:${layer.id}`)} onBlur={() => dispatch({ type: "settle" })}/></label>
    <label className="field">Font<select value={layer.family} onChange={(event) => edit({ family: event.currentTarget.value })}>{families.map((font) => <option key={font}>{font}</option>)}</select></label>
    <div className="field-grid">
      <NumberField name="Size" value={layer.size} min={1} unit="px" onChange={(size) => edit({ size })}/>
      <NumberField name="Line height" value={layer.leading ?? layer.size} min={1} unit="px" onChange={(leading) => edit({ leading })}/>
    </div>
    <div className="field-grid">
      <NumberField name="Tracking" value={layer.tracking ?? 0} step={0.5} unit="px" onChange={(tracking) => edit({ tracking })}/>
      <label className="field">Align<select value={layer.align ?? "left"} onChange={(event) => {
        const align = event.currentTarget.value;
        if (Schema.is(Align)(align)) edit({ align });
      }}>{Align.literals.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
    </div>
    <ColorField name="Text color" value={layer.fill} onChange={(fill) => edit({ fill })}/>
  </Section>;
}

function GeometryFields({ layer, dispatch }: { layer: Layer; dispatch: Dispatch }) {
  const move = (x: number, y: number) => dispatch({ type: "edits", edits: [{ op: "move", id: layer.id, to: { x, y } }] });
  return <Section name="Transform"><div className="field-grid">
    <NumberField name="X" value={layer.x} unit="px" onChange={(x) => move(x, layer.y)}/>
    <NumberField name="Y" value={layer.y} unit="px" onChange={(y) => move(layer.x, y)}/>
    {layer.type !== "text" && <>
      <NumberField name="Width" min={1} max={8192} value={layer.width} unit="px" onChange={(width) => dispatch({
        type: "edits", edits: [layer.type === "image" ? { op: "setImage", id: layer.id, changes: { width } } : { op: "setRect", id: layer.id, changes: { width } }],
      })}/>
      <NumberField name="Height" min={1} max={8192} value={layer.height} unit="px" onChange={(height) => dispatch({
        type: "edits", edits: [layer.type === "image" ? { op: "setImage", id: layer.id, changes: { height } } : { op: "setRect", id: layer.id, changes: { height } }],
      })}/>
    </>}
  </div></Section>;
}

function AppearanceFields({ layer, dispatch }: { layer: Layer; dispatch: Dispatch }) {
  const update = (changes: { opacity?: number; rotate?: number }) => {
    if (layer.type === "text") dispatch({ type: "edits", edits: [{ op: "setText", id: layer.id, changes }] });
    if (layer.type === "image") dispatch({ type: "edits", edits: [{ op: "setImage", id: layer.id, changes }] });
    if (layer.type === "rect") dispatch({ type: "edits", edits: [{ op: "setRect", id: layer.id, changes }] });
  };
  return <Section name="Appearance"><div className="field-grid">
    <NumberField name="Opacity" min={0} max={100} value={Math.round((layer.opacity ?? 1) * 100)} unit="%" onChange={(opacity) => update({ opacity: opacity / 100 })}/>
    <NumberField name="Rotation" value={layer.rotate ?? 0} unit="°" onChange={(rotate) => update({ rotate })}/>
  </div>
    {layer.type === "rect" && (typeof layer.fill === "string"
      ? <ColorField name="Fill color" value={layer.fill} onChange={(fill) => dispatch({ type: "edits", edits: [{ op: "setRect", id: layer.id, changes: { fill } }] })}/>
      : <div className="gradient-label" title="Gradient saved in the scene"><span/>Linear gradient</div>)}
    {layer.type === "image" && <label className="field">Image fit<select value={layer.fit ?? "cover"} onChange={(event) => {
      const fit = event.currentTarget.value;
      if (Schema.is(Fit)(fit)) dispatch({ type: "edits", edits: [{ op: "setImage", id: layer.id, changes: { fit } }] });
    }}>{Fit.literals.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>}
  </Section>;
}

export function Inspector() {
  const scene = useAtomValue(sceneAtom);
  const layer = useAtomValue(selectedLayerAtom);
  const dispatch = useAtomSet(actionAtom);
  const index = layer ? scene.layers.findIndex((entry) => entry.id === layer.id) : -1;

  function order(offset: number) {
    const anchor = scene.layers[index + offset];
    if (!anchor || !layer) return;
    dispatch({ type: "edits", edits: [{ op: "order", id: layer.id, anchor: anchor.id, position: offset > 0 ? "above" : "below" }] });
  }

  function duplicate() {
    if (!layer) return;
    const id = nextLayerId(scene, layer.id);
    dispatch({ type: "edits", select: id, edits: [
      { op: "add", layer: { ...layer, id, x: layer.x + 16, y: layer.y + 16 } },
      { op: "order", id, position: "above", anchor: layer.id },
    ] });
  }

  return <aside className="panel inspector" aria-label="Properties">
    <div className="panel-heading"><Icon name="sliders" size={17}/><h2>Properties</h2></div>
    <div className="inspector-body">
      {layer ? <>
        <div className="inspector-title">
          <span className={`layer-icon ${layer.type}`}><Icon name={layerIcon[layer.type]} size={17}/></span>
          <div><strong>{layerName(layer)}</strong><span>{layer.type === "rect" ? "Shape" : layer.type === "text" ? "Text layer" : "Image layer"}</span></div>
        </div>
        <div className="actions-strip">
          <IconButton icon="up" label="Bring forward" disabled={index >= scene.layers.length - 1} onClick={() => order(1)}/>
          <IconButton icon="down" label="Send backward" disabled={index <= 0} onClick={() => order(-1)}/>
          <IconButton icon="copy" label="Duplicate layer" onClick={duplicate}/>
          <IconButton icon="trash" label="Delete layer" className="delete-action" onClick={() => dispatch({ type: "edits", edits: [{ op: "remove", id: layer.id }] })}/>
        </div>
        {layer.type === "text" && <TextFields key={layer.id} layer={layer} scene={scene} dispatch={dispatch}/>}
        <GeometryFields key={`geometry-${layer.id}`} layer={layer} dispatch={dispatch}/>
        <AppearanceFields key={`appearance-${layer.id}`} layer={layer} dispatch={dispatch}/>
      </> : <>
        <div className="inspector-title"><span className="layer-icon"><Icon name="frame" size={17}/></span><div><strong>Artboard</strong><span>{scene.width} × {scene.height} px</span></div></div>
        <Section name="Canvas"><ColorField name="Background" value={scene.background ?? "#ffffff"} onChange={(color) => dispatch({ type: "background", color })}/></Section>
      </>}
    </div>
  </aside>;
}
