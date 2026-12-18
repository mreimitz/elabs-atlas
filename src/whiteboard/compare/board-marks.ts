/**
 * DG-541: what a comparison of two board texts outlines, and which removed things can be picked
 * to bring back. React-free.
 *
 * A group added or removed whole is one mark: its members stand inside its outline and come and go
 * with it. A change without a place on the board (a step, a guide, a setting) has no mark; the
 * Structured tab lists it.
 */
import { unitBounds } from "../../spec/whiteboard-geometry.mjs";
import {
  whiteboardChanges,
  type WhiteboardChange,
} from "../../spec/whiteboard-changes.mjs";
import type { Rect, WhiteboardBoard } from "../../spec/whiteboard-source.mjs";
import { outlineOrder } from "../outline-tree";
import { sceneOfText, type Scene } from "../scene";

export interface BoardMark {
  readonly id: string;
  readonly change: WhiteboardChange["change"];
  /** The thing's own words, else its kind and ID. */
  readonly name: string;
  /** Its place in the earlier version; null for an added thing. */
  readonly before: Rect | null;
  /** Its place in the later version; null for a removed thing. */
  readonly after: Rect | null;
  /** An object of the board, not a named area: only an object can be brought back by itself. */
  readonly object: boolean;
}

export interface BoardComparison {
  /** Null for a text that is no valid board. */
  readonly left: Scene | null;
  readonly right: Scene | null;
  /** What was removed first, each part in its version's outline order, then the rest. */
  readonly marks: readonly BoardMark[];
  /** How many changes have no place on the board. */
  readonly unplaced: number;
}

const sceneOrNull = (text: string): Scene | null => {
  const read = sceneOfText(text);
  return read.ok ? read.scene : null;
};

/** The place of an object or a named area on `board`. */
function placeOf(board: WhiteboardBoard | undefined, id: string): Rect | null {
  if (!board) return null;
  const area = board.areas.find((entry) => entry.id === id);
  return area ? area.rect : unitBounds(board, id);
}

/** For each member of a group, the group. */
function groupOf(board: WhiteboardBoard | undefined): Map<string, string> {
  const groups = new Map<string, string>();
  for (const object of board?.objects ?? [])
    if (object.type === "group")
      for (const member of object.members) groups.set(member, object.id);
  return groups;
}

export function compareBoards(before: string, after: string): BoardComparison {
  const left = sceneOrNull(before);
  const right = sceneOrNull(after);
  const changes = whiteboardChanges(before, after);
  const changed = new Map<string, WhiteboardChange["change"]>();
  for (const { id, change } of changes) if (id) changed.set(id, change);
  const groups = {
    removed: groupOf(left?.board),
    added: groupOf(right?.board),
  };
  const order = {
    removed: positions(left?.board),
    added: positions(right?.board),
  };

  const marks: BoardMark[] = [];
  let unplaced = 0;
  for (const { id, kind, change, name } of changes) {
    if (id === null || kind === "step" || kind === "guide") {
      unplaced += 1;
      continue;
    }
    if (change !== "changed") {
      const group = groups[change].get(id);
      if (group !== undefined && changed.get(group) === change) continue;
    }
    const mark: BoardMark = {
      id,
      change,
      name,
      before: change === "added" ? null : placeOf(left?.board, id),
      after: change === "removed" ? null : placeOf(right?.board, id),
      object: kind !== "area",
    };
    if (mark.before || mark.after) marks.push(mark);
    else unplaced += 1;
  }
  const rank = (mark: BoardMark) =>
    mark.change === "removed"
      ? (order.removed.get(mark.id) ?? Number.MAX_SAFE_INTEGER / 2)
      : (order.added.get(mark.id) ?? Number.MAX_SAFE_INTEGER / 2) + 1e6;
  marks.sort((a, b) => rank(a) - rank(b));
  return { left, right, marks, unplaced };
}

function positions(board: WhiteboardBoard | undefined): Map<string, number> {
  return new Map(board ? outlineOrder(board).map((id, i) => [id, i]) : []);
}

/** The rectangle both versions fit in, so that one camera shows the same spot of each. */
export function sharedHome(comparison: BoardComparison): Rect | null {
  const boxes = [comparison.left?.bounds, comparison.right?.bounds].filter(
    (box) => box !== null && box !== undefined,
  );
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
    h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
  };
}
