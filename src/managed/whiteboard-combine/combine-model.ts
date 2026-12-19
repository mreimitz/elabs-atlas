/**
 * DG-567: the choices of "Combine with the published board". Pure decisions, no rendering.
 *
 * - Every conflict needs a choice before Combine (supervisor call Q4, 2026-12-19).
 * - "All yours" / "All published" set the changes without a choice and leave the ones already
 *   chosen; pressing the same one again sets every change.
 * - Each side of a conflict is read from the three boards the preview carries, so the person
 *   sees what they choose between.
 */
import { parseWhiteboard } from "../../spec/whiteboard-source.mjs";
import type {
  CombineConflict,
  CombineNote,
  CombineSide,
  WhiteboardCombinePreview,
} from "./combine-guards";
import {
  COMBINE_BOARD_LABELS,
  COMBINE_ITEM_LABELS,
  COMBINE_LABELS,
  COMBINE_NOTE_LABELS,
} from "./combine-labels";

export interface CombineChoices {
  choices: Readonly<Record<string, CombineSide>>;
  /** The "All …" button pressed last, while no single choice came after it. */
  lastAll: CombineSide | null;
}

export const NO_CHOICES: CombineChoices = Object.freeze({
  choices: Object.freeze({}),
  lastAll: null,
});

/** One conflict's choice; it ends a run of "All …" presses. */
export function choose(
  state: CombineChoices,
  id: string,
  side: CombineSide,
): CombineChoices {
  return { choices: { ...state.choices, [id]: side }, lastAll: null };
}

/**
 * "All yours" / "All published": the changes without a choice take `side`; the ones already
 * chosen keep theirs unless the same button is pressed again.
 */
export function keepAll(
  state: CombineChoices,
  conflicts: readonly CombineConflict[],
  side: CombineSide,
): CombineChoices {
  const again = state.lastAll === side;
  const choices: Record<string, CombineSide> = { ...state.choices };
  for (const conflict of conflicts)
    if (again || choices[conflict.id] === undefined)
      choices[conflict.id] = side;
  return { choices, lastAll: side };
}

/** How many conflicts still have no choice. */
export function openCount(
  conflicts: readonly CombineConflict[],
  state: CombineChoices,
): number {
  return conflicts.filter((c) => state.choices[c.id] === undefined).length;
}

/** The choices sent: only those of conflicts the preview lists. */
export function resolutionsFor(
  conflicts: readonly CombineConflict[],
  state: CombineChoices,
): Record<string, CombineSide> {
  const out: Record<string, CombineSide> = {};
  for (const c of conflicts) {
    const side = state.choices[c.id];
    if (side) out[c.id] = side;
  }
  return out;
}

/** Combine can run: the board is valid and every conflict has a choice. */
export function canCombine(
  preview: WhiteboardCombinePreview,
  state: CombineChoices,
): boolean {
  return (
    preview.outcome !== "invalid" && openCount(preview.conflicts, state) === 0
  );
}

/** A conflict's heading: what kind of item, and which one. */
export function conflictTitle(conflict: CombineConflict): string {
  const board = COMBINE_BOARD_LABELS[conflict.id];
  if (board) return board;
  return `${COMBINE_ITEM_LABELS[conflict.item]} “${conflict.id}”`;
}

type Item = Record<string, unknown>;
type Board = Record<string, unknown>;

const isItem = (value: unknown): value is Item =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** A board's value, or null when it cannot be read (then sides show no detail). */
export function readBoard(text: string): Board | null {
  try {
    const { value } = parseWhiteboard(text) as { value: unknown };
    return isItem(value) ? value : null;
  } catch {
    return null;
  }
}

const LISTS = ["objects", "areas", "guides", "steps"] as const;

/** The item `id` of a board: in its lists, or a layout's cell. */
function findItem(board: Board | null, id: string): Item | null {
  if (!board) return null;
  for (const list of LISTS) {
    const items = board[list];
    if (!Array.isArray(items)) continue;
    for (const item of items) if (isItem(item) && item.id === id) return item;
  }
  return null;
}

const SHORT = 140;

function short(value: unknown): string {
  const text =
    typeof value === "string"
      ? value
      : value === undefined
        ? ""
        : JSON.stringify(value);
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > SHORT ? `${line.slice(0, SHORT - 1)}…` : line;
}

/** Property names as people read them. */
const PROPERTY_LABELS: Record<string, string> = {
  geometry: "place and size",
  text: "text",
  tracks: "columns and rows",
  members: "members",
};

export function propertyLabel(name: string): string {
  return PROPERTY_LABELS[name] ?? name;
}

/** The values one side holds for the properties in conflict, one short line. */
export function sideText(
  conflict: CombineConflict,
  side: CombineSide,
  board: Board | null,
): string {
  const deleted =
    (side === "yours" && conflict.kind === "deleted-in-yours") ||
    (side === "published" && conflict.kind === "deleted-in-published");
  if (deleted) return COMBINE_LABELS.deleted;
  if (conflict.item === "board") {
    const key = conflict.id.slice("board.".length);
    return short(board?.[key]);
  }
  const item = findItem(board, conflict.id);
  if (!item) return "";
  // A deletion conflict lists no properties: the item's text, if any, says which it is.
  const names = conflict.properties.length
    ? conflict.properties
    : typeof item.text === "string"
      ? ["text"]
      : [];
  const parts = names
    .map((name) => {
      const value = name === "geometry" ? undefined : item[name];
      if (name === "geometry") return propertyLabel(name);
      return name === "text" ? short(value) : `${name}: ${short(value)}`;
    })
    .filter(Boolean);
  return parts.join(" · ");
}

/** The sentence of one note. */
export function noteText(note: CombineNote): string {
  return COMBINE_NOTE_LABELS[note.code](note.id, note.container);
}
