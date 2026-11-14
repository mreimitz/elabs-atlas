/**
 * DG-15 — the text edits of manual layout (plan D2, D6): switch to `layout: manual` with
 * every position, write moved positions, move a node to another zone, switch back to auto.
 * Each returns a DG-14 `TextEditFn` for `editActions.applyEdit`, so one gesture is one
 * text edit. Positions are integers and relative to the parent, as DG-10 reads them.
 * React-free.
 */
import { normalizeArch } from "../spec/dialect/normalize";
import { parseArchYaml } from "../spec/dialect/parse";
import { setStepPosition } from "../spec/dialect/process-edit";
import { readTree, reorderTreeChildren } from "../spec/dialect/tree-edit";
import type { ArchDiagram } from "../spec/dialect/types";
import {
  moveEntry,
  setEntriesKeys,
  type EntryKeysPatch,
  type EntryPatch,
} from "../spec/dialect/write-back";
import type { CompiledDiagram } from "../state/compile-text";
import type { TextEditFn } from "../state/diagram-store";
import { entryOf } from "../state/entries";

export interface Point {
  x: number;
  y: number;
}

/** A zone or node and its position as the canvas draws it, relative to its parent. */
export interface Placement {
  id: string;
  position: Point;
}

/** A node dropped into another zone (`into: null` = the top level), at `position` in it. */
export interface Move {
  id: string;
  into: string | null;
  position: Point;
}

/** A zone resized by hand (owner decision 2026-10-10): its new box, written as `size:`. */
export interface Resize {
  id: string;
  size: { width: number; height: number };
}

const round = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });
const samePoint = (a: Point | undefined, b: Point) =>
  a !== undefined && a.x === b.x && a.y === b.y;

/** `layout:` goes after the first of these the text has (the header block). */
const LAYOUT_AFTER = [
  "legend",
  "nodeStyle",
  "direction",
  "description",
  "title",
  "diagram",
];

/** `layout: manual`, in the header block (`LAYOUT_AFTER`). */
function manualPatch(text: string): EntryKeysPatch {
  const { raw } = parseArchYaml(text);
  const keys = raw !== null && typeof raw === "object" ? Object.keys(raw) : [];
  const after = LAYOUT_AFTER.find((key) => keys.includes(key));
  return { path: "", patch: { layout: "manual" }, options: { after } };
}

/** The text path of zone or node `id` in `text` (paths shift as entries move). */
function pathIn(text: string, id: string): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  const ast = raw === undefined ? null : normalizeArch(raw, sourceMap).ast;
  const hit =
    ast?.zones.find((z) => z.id === id) ?? ast?.nodes.find((n) => n.id === id);
  return hit?.path ?? null;
}

/** The zone or node `id` was compiled from, with its text position. */
function writable(compiled: CompiledDiagram, id: string) {
  const entry = entryOf(compiled, id);
  if (entry?.kind === "zone")
    return { kind: "zone", path: entry.path, position: entry.zone.position };
  if (entry?.kind === "node")
    return { kind: "node", path: entry.path, position: entry.node.position };
  return null; // a note (no position in the dialect) or a flow
}

/**
 * One gesture, one edit: `switchOn` adds `layout: manual`; every placement whose integer
 * position differs from the text's is written (with `switchOn`, all of them); each move
 * then sets `parent:` (a top-level `nodes:` entry) or moves the entry's lines into the
 * target zone's `children:` (a nested entry).
 */
export function manualEdit(
  placements: readonly Placement[],
  moves: readonly Move[],
  switchOn: boolean,
  resizes: readonly Resize[] = [],
): TextEditFn {
  return (text, compiled) => {
    // Only authored entries may move, and only authored zones may receive them. Expanded
    // reference wrappers are authored nodes, so writing children into them would corrupt YAML.
    if (
      moves.some(
        (move) =>
          !writable(compiled, move.id) ||
          (move.into !== null && entryOf(compiled, move.into)?.kind !== "zone"),
      )
    )
      return null;
    const moving = new Map(moves.map((move) => [move.id, move]));
    const resizing = new Map(resizes.map((resize) => [resize.id, resize]));
    const patches: EntryKeysPatch[] = [];
    if (switchOn) patches.push(manualPatch(text));
    for (const { id, position } of placements) {
      const entry = writable(compiled, id);
      if (!entry) continue;
      const move = moving.get(id);
      const at = round(move ? move.position : position);
      const patch: Record<string, EntryPatch[string]> = {};
      if (switchOn || !samePoint(entry.position, at)) patch.position = at;
      const resize = resizing.get(id);
      if (resize && entry.kind === "zone") {
        patch.size = {
          width: Math.round(resize.size.width),
          height: Math.round(resize.size.height),
        };
      }
      if (move) {
        const flat = entry.path.startsWith("nodes[");
        // A flat entry says where it lives; a nested one drops a `parent:` it may repeat.
        patch.parent = flat && move.into !== null ? move.into : undefined;
      }
      if (Object.keys(patch).length > 0)
        patches.push({ path: entry.path, patch });
    }
    let next = patches.length > 0 ? setEntriesKeys(text, patches) : text;
    for (const move of moves) {
      if (next === null) return null;
      const from = pathIn(next, move.id);
      if (from === null || from.startsWith("nodes[")) continue; // flat: `parent:` did it
      const into = move.into === null ? null : pathIn(next, move.into);
      if (move.into !== null && into === null) return null;
      next = moveEntry(next, from, into);
    }
    return next;
  };
}

/**
 * The entries whose position the text writes: what going back to auto removes. Zones and nodes,
 * and (DG-94 P4c) the process steps that were dragged, so `positionsToRemove` and `autoEdit`
 * change together.
 */
export function writtenPositions(
  ast: ArchDiagram,
): ReadonlyArray<{ path: string }> {
  return [...ast.zones, ...ast.nodes, ...(ast.process?.steps ?? [])].filter(
    (entry) => entry.position,
  );
}

/**
 * Whether going back to auto (`autoEdit`) removes anything besides `layout: manual`: a written
 * position (`writtenPositions`). A sequence and a marketecture write none, nor does a process
 * whose steps were never dragged, so for them, and for an architecture file without positions,
 * there is nothing to confirm.
 */
export function positionsToRemove(compiled: CompiledDiagram): boolean {
  return compiled.ast !== null && writtenPositions(compiled.ast).length > 0;
}

/**
 * DG-94 P4c — one drag of a process step, one edit: `switchOn` adds `layout: manual` (where the
 * Manual control puts it, `manualEdit`), then the step's `position` gets `coords` (cell-relative,
 * whole pixels; only the coordinates given) through `setStepPosition`, which refuses any result
 * that changes more than that step's position.
 */
export function processPositionEdit(
  id: string,
  coords: { x?: number; y?: number },
  switchOn: boolean,
): TextEditFn {
  return (text) => {
    const base = switchOn ? setEntriesKeys(text, [manualPatch(text)]) : text;
    if (base === null) return null;
    const result = setStepPosition(base, id, coords);
    return "text" in result ? result.text : null;
  };
}

/** One sibling reorder of a tree card, as the canvas saw it and wants it. */
export interface TreeReorderChange {
  /** The siblings' parent; `null` for the roots. */
  parent: string | null;
  /** The siblings in the order the canvas drew them when the gesture was made. */
  was: readonly string[];
  /** The siblings in the new order. */
  order: readonly string[];
}

/**
 * DG-96 T4 — one sibling reorder of a tree card as a text, or why it cannot be written: `switchOn`
 * adds `layout: manual` (where the Manual control puts it, `manualEdit`), then the siblings take
 * `order` through `reorderTreeChildren`, which refuses any result that changes more than that
 * order (it writes down an id the new order would change) and refuses when the text's order is no
 * longer `was` (the drawing lagged the text: a second Alt + arrow before the first one's layout
 * landed). Under auto layout it writes nothing unless the first-drag question was answered
 * (`switchOn`): a tree is never switched to manual silently.
 */
export function treeReorderText(
  text: string,
  change: TreeReorderChange,
  switchOn: boolean,
): { text: string } | { error: string } {
  const base = switchOn ? setEntriesKeys(text, [manualPatch(text)]) : text;
  if (base === null) return { error: "Manual layout could not be written." };
  // Read once: the layout check and the reorder share the parsed tree.
  const view = readTree(base);
  if (typeof view === "string") return { error: view };
  if (view.raw.layout !== "manual")
    return { error: "Switch to manual layout to reorder siblings." };
  return reorderTreeChildren(view, change.parent, change.order, change.was);
}

/**
 * `treeReorderText` as a canvas edit (one undo step); `refused` hears why when it returns null, so
 * the canvas can say it.
 */
export function treeReorderEdit(
  change: TreeReorderChange,
  switchOn: boolean,
  refused?: (reason: string) => void,
): TextEditFn {
  return (text) => {
    const result = treeReorderText(text, change, switchOn);
    if ("error" in result) {
      refused?.(result.error);
      return null;
    }
    if (result.text === text) {
      refused?.("The siblings are already in that order.");
      return null;
    }
    return result.text;
  };
}

/** `layout: manual` → auto: `layout:` and every `position:` go (the validator warns on them). */
export const autoEdit: TextEditFn = (text, compiled) => {
  const { ast } = compiled;
  if (!ast) return null;
  const patches: EntryKeysPatch[] = [
    { path: "", patch: { layout: undefined } },
    ...writtenPositions(ast).map((entry) => ({
      path: entry.path,
      patch: { position: undefined },
    })),
  ];
  return setEntriesKeys(text, patches);
};
