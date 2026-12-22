/**
 * DG-589: what other people's changes do to the rows on the page, as plain values (React free).
 *
 * A change names the row's version right after it. A row read later than that already holds it, and
 * so does a cell this page wrote later: such a change is passed over, so changes can be laid over a
 * fresh page, or laid again, without an older value coming back.
 *
 * In a view that sorts, filters, groups or is searched, a changed row keeps its place while its
 * values change in it. A row whose place would change waits, with the cells that place it now,
 * until the person presses Show (`Waiting`); a new row waits outside the list, a deleted one in it.
 */
import type { ApiCondition, TableColumn, TableRow } from "./table-client";
import { comparePositions } from "./table-grid-actions";
import {
  placeLetGo,
  rowMatchesConditions,
  type HeldCells,
  type RowCells,
} from "./table-row-hold";
import {
  compareWithin,
  groupValue,
  rowMatchesFind,
  type ViewState,
} from "./table-view-state";

export type LiveOp = "add" | "set" | "move" | "delete";

/** One change as the changes address sends it. */
export interface LiveChange {
  readonly seq: number;
  readonly rowId: string;
  readonly op: LiveOp;
  readonly keys: readonly string[];
  /** Who made it (a subject id); null when the server names no one. */
  readonly author: string | null;
  /** The row's version right after this change; null when the row is gone by now. */
  readonly version: number | null;
  /** The changed cells' values right after it (null: emptied). A key without one is read again. */
  readonly values: Readonly<Record<string, unknown>>;
  readonly position: string | null;
}

/** One cell someone else changed, and who. */
export interface LiveCell {
  readonly rowId: string;
  readonly key: string;
  readonly author: string | null;
}

/** What this page knows about the versions its rows show. Changed in place. */
export interface LiveBook {
  /** Row id to the version up to which every change is in its cells. */
  readonly read: Map<string, number>;
  /** `cellId` to the version this page's own last write of that cell made. */
  readonly own: Map<string, number>;
}

export const cellId = (rowId: string, key: string): string =>
  `${rowId}\u0000${key}`;

export const newBook = (): LiveBook => ({ read: new Map(), own: new Map() });

export interface LaidChanges {
  /** The loaded rows after the changes; the same list when nothing on the page changed. */
  readonly rows: readonly TableRow[];
  /** The loaded cells whose value is another one now. */
  readonly cells: readonly LiveCell[];
  /** Every changed cell of a loaded row: what a formula re-read starts from. */
  readonly written: readonly { readonly rowId: string; readonly key: string }[];
  /** Rows made, or brought back, that are not loaded. */
  readonly added: readonly string[];
  /** Loaded rows brought back (a delete of them that waits no longer holds). */
  readonly back: readonly string[];
  /** Rows not loaded whose cells or place changed, with the changed columns. */
  readonly elsewhere: ReadonlyMap<string, readonly string[]>;
  /** Loaded rows that were moved in the table's own order. */
  readonly moved: readonly string[];
  /** Loaded rows that were deleted; they are still in `rows`. */
  readonly gone: readonly string[];
}

const sameValue = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The rows with `changes` laid in, in the order they were made. */
export function layChanges(
  rows: readonly TableRow[],
  changes: readonly LiveChange[],
  book: LiveBook,
): LaidChanges {
  const named = new Set(changes.map((c) => c.rowId));
  const before = new Map<string, TableRow>();
  for (const row of rows) if (named.has(row.id)) before.set(row.id, row);
  const now = new Map(before);
  const written = new Map<string, LiveCell>();
  const added = new Set<string>();
  const back = new Set<string>();
  const elsewhere = new Map<string, Set<string>>();
  const moved = new Set<string>();
  const gone = new Set<string>();

  for (const change of changes) {
    const { rowId } = change;
    const row = now.get(rowId);
    if (change.op === "delete") {
      added.delete(rowId);
      elsewhere.delete(rowId);
      back.delete(rowId);
      if (row) gone.add(rowId);
      continue;
    }
    // Without a version the row is gone by now: its delete follows.
    if (change.version === null) continue;
    if (!row) {
      if (change.op === "add") added.add(rowId);
      else {
        const keys = elsewhere.get(rowId) ?? new Set<string>();
        for (const key of change.keys) keys.add(key);
        elsewhere.set(rowId, keys);
      }
      continue;
    }
    if (change.op === "add") {
      gone.delete(rowId);
      back.add(rowId);
    }
    if (change.version <= (book.read.get(rowId) ?? row.version)) continue;
    book.read.set(rowId, change.version);
    let cells: Record<string, unknown> | null = null;
    for (const key of change.keys) {
      if ((book.own.get(cellId(rowId, key)) ?? 0) >= change.version) continue;
      written.set(cellId(rowId, key), { rowId, key, author: change.author });
      if (!Object.hasOwn(change.values, key)) continue;
      const value = change.values[key] ?? null;
      if (sameValue((cells ?? row.cells)[key], value)) continue;
      cells ??= { ...row.cells };
      if (value === null) delete cells[key];
      else cells[key] = value;
    }
    const position =
      change.position !== null && change.position !== row.position
        ? change.position
        : null;
    if (position !== null) moved.add(rowId);
    now.set(rowId, {
      ...row,
      version: Math.max(row.version, change.version),
      ...(cells ? { cells } : {}),
      ...(position !== null ? { position } : {}),
    });
  }

  const cells = [...written.values()].filter(
    ({ rowId, key }) =>
      !sameValue(before.get(rowId)?.cells[key], now.get(rowId)?.cells[key]),
  );
  const differs = [...now].some(([id, row]) => row !== before.get(id));
  return {
    rows: differs ? rows.map((r) => now.get(r.id) ?? r) : rows,
    cells,
    written: [...written.values()],
    added: [...added],
    back: [...back],
    elsewhere: new Map([...elsewhere].map(([id, keys]) => [id, [...keys]])),
    moved: [...moved],
    gone: [...gone],
  };
}

/**
 * The rows with `placed` put where their positions say (the table's own order). One that comes
 * after the last loaded row while more rows wait on the server is left out: a later page brings it.
 */
export function placeByPosition(
  rows: readonly TableRow[],
  placed: readonly TableRow[],
  hasMore: boolean,
): readonly TableRow[] {
  if (placed.length === 0) return rows;
  const ids = new Set(placed.map((r) => r.id));
  const next = rows.filter((r) => !ids.has(r.id));
  for (const row of [...placed].sort((a, b) =>
    comparePositions(a.position, b.position),
  )) {
    const at = next.findIndex(
      (other) => comparePositions(row.position, other.position) < 0,
    );
    if (at >= 0) next.splice(at, 0, row);
    else if (!hasMore) next.push(row);
  }
  return next.length === rows.length && next.every((r, i) => r === rows[i])
    ? rows
    : next;
}

/** What waits for Show. */
export interface Waiting {
  /** Loaded rows that keep the place these cells give them. */
  readonly placed: HeldCells;
  /** Rows that came into the view, not shown yet. */
  readonly incoming: ReadonlyMap<string, TableRow>;
  /** Loaded rows that were deleted, still shown. */
  readonly gone: ReadonlySet<string>;
}

export const NONE_WAITING: Waiting = {
  placed: new Map(),
  incoming: new Map(),
  gone: new Set(),
};

export const waitingCount = (w: Waiting): number =>
  new Set([...w.placed.keys(), ...w.incoming.keys(), ...w.gone]).size;

/** How the shown view places a row. */
export interface LiveJudge {
  readonly look: ViewState;
  /** The view's conditions as the page judges them; null holds for no row. */
  readonly conditions: readonly ApiCondition[] | null;
  readonly columns: readonly TableColumn[];
  readonly find: string;
  readonly textOf: (value: unknown) => string;
}

/** Whether the view arranges its rows by their values, so that a change can move a row. */
export const arrangesRows = (j: LiveJudge): boolean =>
  j.look.sort !== null ||
  j.look.group !== null ||
  j.look.filters.length > 0 ||
  j.find.trim() !== "";

export const belongs = (cells: RowCells, j: LiveJudge): boolean =>
  rowMatchesConditions(cells, j.conditions, j.columns) &&
  rowMatchesFind(cells, j.columns, j.find, j.textOf);

function movesRow(before: RowCells, after: RowCells, j: LiveJudge): boolean {
  if (belongs(before, j) !== belongs(after, j)) return true;
  const group = j.look.group;
  if (group !== null && groupValue(before[group]) !== groupValue(after[group]))
    return true;
  return (
    compareWithin(j.look, j.columns)({ cells: before }, { cells: after }) !== 0
  );
}

/**
 * What waits after the loaded rows changed from `before` to `after`: a changed row whose place
 * would be another one is placed by the cells that placed it so far (`held`: the cells of a row
 * this person is working in); one that is back where it was waits no longer.
 */
export function noteWaiting(
  waiting: Waiting,
  before: readonly TableRow[],
  after: readonly TableRow[],
  held: HeldCells,
  judge: LiveJudge,
): Waiting {
  const was = new Map(before.map((r) => [r.id, r.cells]));
  let placed: Map<string, RowCells> | null = null;
  for (const row of after) {
    const old = was.get(row.id);
    if (old === undefined || old === row.cells) continue;
    const from = waiting.placed.get(row.id) ?? held.get(row.id) ?? old;
    const moves = movesRow(from, row.cells, judge);
    if (moves === waiting.placed.has(row.id)) continue;
    placed ??= new Map(waiting.placed);
    if (moves) placed.set(row.id, from);
    else placed.delete(row.id);
  }
  return placed ? { ...waiting, placed } : waiting;
}

/** The view's own columns: a row not loaded can come into the view only through these. */
export function placingKeys(judge: LiveJudge): ReadonlySet<string> {
  return new Set([
    ...judge.look.filters.map((f) => f.key),
    ...(judge.look.sort ? [judge.look.sort.key] : []),
  ]);
}

/** Whether the page can say for every condition if a row meets it (not a formula, not a link). */
export function judgesAll(judge: LiveJudge): boolean {
  const type = new Map(judge.columns.map((c) => [c.key, c.type]));
  return (judge.conditions ?? []).every((c) =>
    ["text", "choice", "person", "check", "number", "date"].includes(
      type.get(c.key) ?? "",
    ),
  );
}

/** The rows after Show: what waited takes its place, or leaves the list with its last condition. */
export function showWaiting(
  rows: readonly TableRow[],
  waiting: Waiting,
  judge: LiveJudge,
  hasMore: boolean,
): readonly TableRow[] {
  const kept = rows.filter(
    (r) =>
      !waiting.gone.has(r.id) &&
      (!waiting.placed.has(r.id) ||
        rowMatchesConditions(r.cells, judge.conditions, judge.columns)),
  );
  const here = new Set(kept.map((r) => r.id));
  const incoming = [...waiting.incoming.values()].filter(
    (r) => !here.has(r.id) && !waiting.gone.has(r.id),
  );
  if (judge.look.sort === null || judge.look.group !== null)
    return placeByPosition(kept, incoming, hasMore);
  const moving = new Set([
    ...waiting.placed.keys(),
    ...incoming.map((r) => r.id),
  ]);
  let next = placeLetGo(
    [...kept, ...incoming],
    moving,
    judge.look,
    judge.columns,
  );
  // After the last loaded row, the rest of the view is not known: a later page brings the row.
  if (hasMore) {
    let end = next.length;
    while (end > 0 && moving.has((next[end - 1] as TableRow).id)) end -= 1;
    next = next.slice(0, end);
  }
  return next;
}
