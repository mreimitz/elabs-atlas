/**
 * DG-585: deleting rows and the values a new row takes from the view's conditions, as plain values
 * (React free). The hook in `table-grid.tsx` only wires them.
 *
 * Deleting: the rows a cell's menu deletes (the ticked rows when the cell's row is ticked, else that
 * row), the one ask above 20 rows, what the undo entry keeps of each row (its values and its place),
 * where rows brought back or made again are shown, and the delete itself in requests of at most 500
 * rows. Undo brings the same rows back by id (`table-undelete.ts`); only when the server refuses
 * that for a reason other than rights does it make the rows again with their values and positions.
 *
 * New rows: a row added while a condition "is" holds on a text or choice column takes that value, so
 * it stays in view. Every other condition (a range, "contains", "is not", empty or not, yes or no)
 * gives no value.
 */
import { isEditableColumn } from "./table-cell-editors";
import type { ConflictRow, TableColumn, TableRow } from "./table-client";
import { isTableApiError } from "./table-client";
import { copiedCells } from "./table-grid-actions";
import { MAX_ROWS_PER_REQUEST } from "./table-paste";
import type { UndoRow } from "./table-undo";
import { FILTER_ME, opsFor, type ViewFilter } from "./table-view-state";

/** Up to this many rows go at once; more ask once first (owner call, DG-585). */
export const DELETE_ASK_ABOVE = 20;

export const needsDeleteAsk = (count: number) => count > DELETE_ASK_ABOVE;

/** The rows a cell's menu deletes: every ticked row when this row is ticked, else this row alone. */
export function rowsForMenu(
  rowId: string,
  ticked: ReadonlySet<string>,
): string[] {
  return ticked.has(rowId) ? [...ticked] : [rowId];
}

/**
 * Where a made row goes: its position, and the loaded row it is shown right after (`first`: at the
 * top). A row without one goes after the last row.
 */
export interface RowPlace {
  readonly position?: string;
  readonly after: string | null;
  readonly first?: boolean;
}

/** The place an undo entry's row is made again at; none when it kept no place. */
export function placeOf(row: UndoRow): RowPlace | undefined {
  if (!row.position && !row.after && !row.first) return undefined;
  return {
    ...(row.position ? { position: row.position } : {}),
    after: row.after ?? null,
    ...(row.first ? { first: true } : {}),
  };
}

/**
 * What the undo entry keeps of each deleted row, in the list's order: its editable values (a
 * formula is worked out again), its position, and the nearest row above it that stays (`first`
 * when none does), so one undo shows it where it was.
 */
export function deletedRows(
  list: readonly TableRow[],
  ids: Iterable<string>,
  columns: readonly TableColumn[],
): UndoRow[] {
  const gone = new Set(ids);
  const kept: UndoRow[] = [];
  let above: string | null = null;
  for (const row of list) {
    if (!gone.has(row.id)) {
      above = row.id;
      continue;
    }
    kept.push({
      rowId: row.id,
      cells: copiedCells(row, columns),
      ...(row.position ? { position: row.position } : {}),
      ...(above === null ? { first: true } : { after: above }),
    });
  }
  return kept;
}

/**
 * The list with made rows shown at their places: right after their row (rows after the same row
 * keep their order), at the top when `first`, and at the end when the row is not loaded or there
 * is no place.
 */
export function placeRows(
  list: readonly TableRow[],
  made: readonly TableRow[],
  places: readonly (RowPlace | undefined)[],
): TableRow[] {
  const next = [...list];
  const head: TableRow[] = [];
  const tail: TableRow[] = [];
  const lastAfter = new Map<string, string>();
  made.forEach((row, i) => {
    const place = places[i];
    if (place?.first) {
      head.push(row);
      return;
    }
    const after = place?.after ?? null;
    const anchor = after === null ? null : (lastAfter.get(after) ?? after);
    const at = anchor === null ? -1 : next.findIndex((r) => r.id === anchor);
    if (at < 0 || after === null) {
      tail.push(row);
      return;
    }
    next.splice(at + 1, 0, row);
    lastAfter.set(after, row.id);
  });
  return [...head, ...next, ...tail];
}

/**
 * Deletes rows under the version given for each, at most `size` per request. A request refused
 * because rows changed since (409 `cell-changed`) goes once more without them; they stay. Another
 * refusal stops: the rows of the requests before it are gone, the rest stay. `linked` adds up what
 * `send` answers: the rows elsewhere that still name a deleted one.
 */
export async function deleteInChunks(
  ids: readonly string[],
  versionOf: (id: string) => number | undefined,
  send: (rows: { rowId: string; version?: number }[]) => Promise<number>,
  size: number = MAX_ROWS_PER_REQUEST,
): Promise<{
  gone: string[];
  stayed: ConflictRow[];
  linked: number;
  error: unknown;
}> {
  const gone: string[] = [];
  const stayed: ConflictRow[] = [];
  let linked = 0;
  for (let start = 0; start < ids.length; start += size) {
    let chunk = ids.slice(start, start + size);
    for (let tries = 0; chunk.length > 0; tries++) {
      try {
        linked += await send(
          chunk.map((rowId) => {
            const version = versionOf(rowId);
            return version === undefined ? { rowId } : { rowId, version };
          }),
        );
        gone.push(...chunk);
        break;
      } catch (error) {
        const clashed =
          isTableApiError(error) && error.code === "cell-changed"
            ? error.rows.filter((r) => r.found)
            : [];
        if (tries > 0 || clashed.length === 0)
          return { gone, stayed, linked, error };
        const out = new Set(clashed.map((r) => r.id));
        stayed.push(...clashed);
        chunk = chunk.filter((id) => !out.has(id));
      }
    }
  }
  return { gone, stayed, linked, error: null };
}

/** Column types whose "is" condition a new row takes as its value. */
const TAKES_IS = new Set(["text", "choice", "person"]);

/**
 * The values a new row takes so it stays in view: for each condition "is" on an editable text,
 * choice or person column (text and choice only where the filter bar offers "is"), its value: "@me"
 * on a person column is `me`, the signed-in person's id, and none when nobody is known; the first
 * such condition of a column wins; a choice no longer offered gives none. Every other condition
 * gives none.
 */
export function filterDefaults(
  filters: readonly ViewFilter[] | undefined,
  columns: readonly TableColumn[],
  me: string | null = null,
): Record<string, string> {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const values: Record<string, string> = {};
  for (const f of filters ?? []) {
    if (f.op !== "is" || f.value.trim() === "" || f.key in values) continue;
    const column = byKey.get(f.key);
    if (!column || !TAKES_IS.has(column.type) || !isEditableColumn(column))
      continue;
    // A person "is" is taken whether or not the bar offers it yet (a saved view or MCP may hold it).
    if (column.type !== "person" && !opsFor(column).includes("is")) continue;
    if (column.type === "choice" && !(column.options ?? []).includes(f.value))
      continue;
    // A person filter may hold "@me": the signed-in person, none when nobody is known.
    if (column.type === "person" && f.value === FILTER_ME) {
      if (me) values[f.key] = me;
      continue;
    }
    values[f.key] = f.value;
  }
  return values;
}

/** A new row's cells with the view's values added where the row holds none; its own values win. */
export function withDefaults(
  cells: Readonly<Record<string, unknown>>,
  defaults: Readonly<Record<string, string>>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...cells };
  for (const [key, value] of Object.entries(defaults)) {
    const held = next[key];
    if (held === undefined || held === null || held === "") next[key] = value;
  }
  return next;
}
