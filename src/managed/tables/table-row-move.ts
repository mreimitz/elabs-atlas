/**
 * DG-585 (row move): a row moved in the table's own order, React free.
 *
 * Owner rule (DG-585 log): "Row dragging: only small, plain lists. The row grip shows for up to 80
 * rows and is hidden while the view is sorted or grouped; larger tables are ordered by sorting."
 * The order is the table's own: a move is saved for everyone who can open the table (`PATCH
 * …/rows` with `after`), never kept per person, and the server records it as a change of
 * `@position`.
 *
 * The grip is the grid library's own (`enableRowReorder`, `@elabs-ai/components-data` 6.1.0): a
 * grip column, pointer drag and its keyboard pick-up (Space, arrows, Space). It cannot run while
 * the rows are virtualized, so the grid draws a movable list in full (at most 80 rows). Its words
 * come from `ROW_MOVE_LABELS` through the library's locale seam (`rowMoveWords`).
 */
import { managedErrorMessage } from "../client";
import {
  ownChangeMessage,
  ROW_MOVE_LABELS,
  rowConflictMessage,
  TABLE_LABELS,
} from "./labels";
import { isTableApiError } from "./table-client";

/** The most rows a list may hold for its rows to be moved by hand (owner rule). */
export const ROW_MOVE_LIMIT = 80;

/**
 * Whether the rows of this list can be moved: by someone who may change rows, wider than a phone,
 * with no sort and no group (the person's own look, which starts as the saved view's), and with
 * every row of the view loaded and at most `ROW_MOVE_LIMIT` of them.
 */
export function rowMoveAllowed(input: {
  readonly canEdit: boolean;
  readonly narrow: boolean;
  readonly sorted: boolean;
  readonly grouped: boolean;
  readonly allLoaded: boolean;
  readonly count: number;
}): boolean {
  return (
    input.canEdit &&
    !input.narrow &&
    !input.sorted &&
    !input.grouped &&
    input.allLoaded &&
    input.count <= ROW_MOVE_LIMIT
  );
}

interface HasId {
  readonly id: string;
}

/** The id of the row right above `rowId` (null when it is first; undefined when it is not there). */
export function aboveOf(
  rows: readonly HasId[],
  rowId: string,
): string | null | undefined {
  const at = rows.findIndex((r) => r.id === rowId);
  if (at < 0) return undefined;
  return at === 0 ? null : (rows[at - 1] as HasId).id;
}

/**
 * The rows with `rowId` taken out and put right after the row `after` (first when null), as the
 * server places it. The same array when nothing moves (the row or `after` is not there).
 */
export function placeAfter<R extends HasId>(
  rows: readonly R[],
  rowId: string,
  after: string | null,
): readonly R[] {
  const at = rows.findIndex((r) => r.id === rowId);
  if (at < 0 || after === rowId) return rows;
  const moved = rows[at] as R;
  const rest = rows.filter((_, i) => i !== at);
  if (after === null) return at === 0 ? rows : [moved, ...rest];
  const anchor = rest.findIndex((r) => r.id === after);
  if (anchor < 0) return rows;
  if (anchor + 1 === at) return rows;
  return [...rest.slice(0, anchor + 1), moved, ...rest.slice(anchor + 1)];
}

/** A move asked for: the row, the row it goes right after (null: first), and its place in the list. */
export interface RowMove {
  readonly rowId: string;
  readonly after: string | null;
  /** Its place (from 1) in the shown list once moved, and how many rows the list shows. */
  readonly place: number;
  readonly total: number;
}

/**
 * The move of the row at place `from` of the shown list to place `to` (indices from 0; the
 * library's drop, or a key). `after` is the row then directly above it in the shown list (null when
 * it is first). In a filtered view (or under Find) that is the visible row above; the server puts
 * the row right after that row in the table's full order, so the rows the view does not show keep
 * their places. Null when nothing moves.
 */
export function moveOf(
  shown: readonly HasId[],
  from: number,
  to: number,
): RowMove | null {
  if (from === to || from < 0 || to < 0) return null;
  if (from >= shown.length || to >= shown.length) return null;
  const moved = shown[from] as HasId;
  const rest = shown.filter((_, i) => i !== from);
  const after = to === 0 ? null : (rest[to - 1] as HasId).id;
  return { rowId: moved.id, after, place: to + 1, total: shown.length };
}

/** One place up (-1) or down (+1) for the row `rowId` of the shown list; null at either end. */
export function stepOf(
  shown: readonly HasId[],
  rowId: string,
  step: -1 | 1,
): RowMove | null {
  const at = shown.findIndex((r) => r.id === rowId);
  return at < 0 ? null : moveOf(shown, at, at + step);
}

/** Alt+Shift+Up / Alt+Shift+Down: one place up or down; null for any other key. */
export function moveKeyStep(event: {
  readonly key: string;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}): -1 | 1 | null {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey)
    return null;
  if (event.key === "ArrowUp") return -1;
  if (event.key === "ArrowDown") return 1;
  return null;
}

/**
 * What a refused move says: the row someone else changed since (409, named; the person's own change
 * elsewhere is said as theirs), a row gone, a row the person did not add (403), offline, or the
 * server's reason. The row goes back to where it was.
 */
export function moveRefusalMessage(
  error: unknown,
  nameOf: (actor: string) => string | null,
  me: string | null,
): string {
  if (isTableApiError(error)) {
    if (error.code === "cell-changed") {
      const row = error.rows[0];
      if (row && !row.found) return TABLE_LABELS.rowGone;
      const author = row?.updatedBy ?? null;
      return author !== null && author === me
        ? ownChangeMessage(1, "row")
        : rowConflictMessage(1, author === null ? null : nameOf(author));
    }
    if (error.code === "forbidden") return ROW_MOVE_LABELS.forbidden;
    if (error.code === "network") return ROW_MOVE_LABELS.offline;
  }
  return managedErrorMessage(error);
}

/**
 * The library's words for its grip, through `LocaleProvider`'s `translate` seam: the keys of its
 * row reorder say Atlas's words; every other key falls through to the library's own.
 */
export function rowMoveWords(
  key: string,
  vars: Readonly<Record<string, string | number>> = {},
): string | undefined {
  const name = String(vars.name ?? "");
  const place = Number(vars.position ?? 0);
  const total = Number(vars.total ?? 0);
  switch (key) {
    case "data.table.reorderColumnHeader":
      return ROW_MOVE_LABELS.column;
    case "data.table.reorderHandle":
      return ROW_MOVE_LABELS.grip(name);
    case "data.table.reorderPickedUp":
      return ROW_MOVE_LABELS.pickedUp(name);
    case "data.table.reorderMoved":
      return ROW_MOVE_LABELS.over(name, place, total);
    case "data.table.reorderDropped":
      return ROW_MOVE_LABELS.moved(name, place, total);
    case "data.table.reorderCancelled":
      return ROW_MOVE_LABELS.cancelled(name, place, total);
    case "data.table.reorderInstructions":
      return ROW_MOVE_LABELS.instructions;
    case "data.table.reorderRoleDescription":
      return ROW_MOVE_LABELS.roleDescription;
    default:
      return undefined;
  }
}
