/**
 * DG-534 (D2c-2): the board's outline, "for finding and focusing objects" (E3: the outline lists
 * every object and focuses the one chosen). One pure tree serves the editor's and the read-only
 * view's Outline panel, and its order is the order Tab walks (`outlineUnits` in
 * `editor/editor-commands.ts`), so the list and the keyboard never disagree.
 *
 * - A group holds its members; a frame and a layout hold theirs (a layout: every cell's). An
 *   object in a group and a frame sits under its group, and the group under the frame, as a
 *   click selects the group. A group whose members sit in two frames is under the first of them
 *   in the board's order; the frames stay side by side.
 * - Roots and children keep the board's order (z order, bottom first); the order is depth first.
 * - Nothing is dropped: an object a cycle or a dangling reference leaves unplaced is a root at the
 *   end, and an object the editor cannot draw (an image, a placement) is a neutral entry with its
 *   kind and ID.
 * - An entry's name is the object's words (text, label or title; the first line), otherwise its
 *   kind and ID ("Rectangle r3", "Connector c-free").
 * - DG-537: where the board's tiles are loaded, a placement is named by its source's title; one
 *   this person may not read only by the sentence its tile shows, never by its kind or title.
 */
import type {
  WhiteboardBoard,
  WhiteboardObject,
} from "../spec/whiteboard-source.mjs";
import { EDITOR_LABELS } from "./editor/editor-labels";

export interface OutlineEntry {
  readonly id: string;
  readonly type: WhiteboardObject["type"];
  /** The entry's accessible name: the object's words, else its kind and ID. */
  readonly name: string;
  /** False for an object the editor draws as a placeholder (an image, a placement). */
  readonly drawn: boolean;
  readonly children: readonly OutlineEntry[];
}

/** Objects the board draws as a neutral placeholder. */
const UNDRAWN = new Set<WhiteboardObject["type"]>(["image", "placement"]);

function wordsOf(object: WhiteboardObject): string {
  switch (object.type) {
    case "sticky":
    case "text":
      return object.text;
    case "shape":
    case "connector":
      return object.label;
    case "frame":
    case "layout":
      return object.title;
    default:
      return "";
  }
}

/** The outline's name of `object`: its words' first line, else its kind and ID. */
export function outlineName(object: WhiteboardObject): string {
  if (!UNDRAWN.has(object.type)) {
    const line = (wordsOf(object) ?? "")
      .split("\n")
      .map((part) => part.replace(/\s+/g, " ").trim())
      .find((part) => part.length > 0);
    if (line) return line;
  }
  const kind =
    object.type === "shape"
      ? EDITOR_LABELS.shapes[object.shape]
      : (EDITOR_LABELS.kinds[object.type] ?? object.type);
  return `${kind} ${object.id}`;
}

function membersOf(object: WhiteboardObject): readonly string[] {
  if (object.type === "group" || object.type === "frame") return object.members;
  if (object.type === "layout")
    return object.cells.flatMap((cell) => cell.members);
  return [];
}

/**
 * DG-537: what the board's tiles know of an image or a placement: its name, and whether its
 * content is shown (a restricted or missing source is not). Null: today's kind and ID.
 */
export type OutlineTileNames = (
  object: WhiteboardObject,
) => Pick<OutlineEntry, "name" | "drawn"> | null;

/** The board's outline: top-level entries, each with its members beneath it. */
export function outlineTree(
  board: WhiteboardBoard,
  tileNames?: OutlineTileNames,
): OutlineEntry[] {
  const position = new Map<string, number>();
  board.objects.forEach((object, index) => position.set(object.id, index));
  const parent = new Map<string, string>();
  // Groups first: a group's member is the group's, whatever frame it also sits in.
  for (const object of board.objects)
    if (object.type === "group")
      for (const id of object.members)
        if (position.has(id) && id !== object.id && !parent.has(id))
          parent.set(id, object.id);
  const outermost = (id: string, links: Map<string, string>): string => {
    const seen = new Set([id]);
    let unit = id;
    for (let up = links.get(unit); up && !seen.has(up); up = links.get(up)) {
      seen.add(up);
      unit = up;
    }
    return unit;
  };
  // Then frames and layouts: a member already in a group brings its outermost group along, and
  // never a frame that group was just placed in.
  const groups = new Map(parent);
  for (const object of board.objects)
    if (object.type === "frame" || object.type === "layout")
      for (const id of membersOf(object)) {
        if (!position.has(id)) continue;
        const unit = outermost(id, groups);
        if (
          unit !== object.id &&
          !parent.has(unit) &&
          outermost(object.id, parent) !== unit
        )
          parent.set(unit, object.id);
      }
  const children = new Map<string, string[]>();
  for (const object of board.objects) {
    const up = parent.get(object.id);
    if (up === undefined) continue;
    const list = children.get(up) ?? [];
    list.push(object.id);
    children.set(up, list);
  }
  const byId = new Map(board.objects.map((object) => [object.id, object]));
  const placed = new Set<string>();
  const build = (id: string): OutlineEntry | null => {
    if (placed.has(id)) return null;
    placed.add(id);
    const object = byId.get(id)!;
    return {
      id,
      type: object.type,
      ...((UNDRAWN.has(object.type) && tileNames?.(object)) || {
        name: outlineName(object),
        drawn: !UNDRAWN.has(object.type),
      }),
      children: (children.get(id) ?? [])
        .map(build)
        .filter((entry): entry is OutlineEntry => entry !== null),
    };
  };
  const roots: OutlineEntry[] = [];
  for (const object of board.objects)
    if (!parent.has(object.id)) {
      const entry = build(object.id);
      if (entry) roots.push(entry);
    }
  // A cycle leaves its objects unplaced: each is still listed, never dropped.
  for (const object of board.objects)
    if (!placed.has(object.id)) {
      const entry = build(object.id);
      if (entry) roots.push(entry);
    }
  return roots;
}

/** Every object's ID in outline order (depth first). */
export function outlineOrder(board: WhiteboardBoard): string[] {
  const out: string[] = [];
  const walk = (entries: readonly OutlineEntry[]) => {
    for (const entry of entries) {
      out.push(entry.id);
      walk(entry.children);
    }
  };
  walk(outlineTree(board));
  return out;
}
