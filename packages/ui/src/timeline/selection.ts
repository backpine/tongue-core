// Which clips are selected. Pure: a reducer of intents. Selecting what is already selected returns
// the same value, so nothing that reads it wakes.

export interface Selection {
  readonly ids: ReadonlySet<string>;
  /** The clip a range selection extends from: the last one clicked. */
  readonly anchor: string | null;
}

export type SelectionAction =
  /** One clip, and only it. */
  | { readonly type: "select"; readonly id: string }
  /** In or out, the others kept. */
  | { readonly type: "toggle"; readonly id: string }
  /** Every clip between the anchor and this one, in `order` (the clips' ids in timeline order). */
  | { readonly type: "extend"; readonly id: string; readonly order: ReadonlyArray<string> }
  | { readonly type: "set"; readonly ids: ReadonlyArray<string> }
  | { readonly type: "clear" }
  /** Drops what no longer exists (after a rebuild). */
  | { readonly type: "keep"; readonly existing: ReadonlySet<string> };

export const emptySelection: Selection = { ids: new Set(), anchor: null };

const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));

export function reduceSelection(s: Selection, action: SelectionAction): Selection {
  const next = ((): Selection => {
    switch (action.type) {
      case "select":
        return { ids: new Set([action.id]), anchor: action.id };
      case "toggle": {
        const ids = new Set(s.ids);
        if (ids.has(action.id)) ids.delete(action.id);
        else ids.add(action.id);
        return { ids, anchor: action.id };
      }
      case "extend": {
        const from = s.anchor === null ? -1 : action.order.indexOf(s.anchor);
        const to = action.order.indexOf(action.id);
        if (from < 0 || to < 0) return { ids: new Set([action.id]), anchor: action.id };
        const [a, b] = from <= to ? [from, to] : [to, from];
        return { ids: new Set(action.order.slice(a, b + 1)), anchor: s.anchor };
      }
      case "set":
        return { ids: new Set(action.ids), anchor: action.ids[action.ids.length - 1] ?? null };
      case "clear":
        return emptySelection;
      case "keep": {
        const ids = new Set([...s.ids].filter((id) => action.existing.has(id)));
        return { ids, anchor: s.anchor !== null && action.existing.has(s.anchor) ? s.anchor : null };
      }
    }
  })();
  return sameIds(next.ids, s.ids) && next.anchor === s.anchor ? s : next;
}
