/**
 * DG-585: how the grid writes. Every write sends the row's `version`; the server answers what it
 * did, and this module turns each answer into what the person sees, never losing a typed value:
 *
 * - 409 `cell-changed` (the row moved on since it was read): a cell whose current value is the
 *   one the person saw is written again under the server's version. A cell someone else changed
 *   stays theirs: the row takes the server's value and version, and the conflict names the author.
 * - 403 `forbidden` (under `rows.own`, a row someone else added): that cell stays as it was. A
 *   bulk change that is refused is sent again row by row, so the person's own rows still change.
 * - any other refusal: nothing of that write landed; the cells go back and the failure is named.
 *
 * Pure but for the `send` it is given, so the unit tests feed it the server's raw answers.
 */
import {
  isTableApiError,
  type RowPatch,
  type TableColumn,
  type TableRow,
} from "./table-client";
import { sameLinks } from "./table-links";
import { isMarkedCell, storedCell } from "./table-paste";

/** One cell to write. `previous` is the stored value the person saw (null: empty). */
export interface CellEdit {
  readonly rowId: string;
  readonly key: string;
  /** What the person typed (null clears the cell). */
  readonly value: unknown;
  readonly previous: unknown;
}

export interface CellConflict {
  readonly rowId: string;
  readonly key: string;
  /** The value the server holds now (null: empty). */
  readonly current: unknown;
  /** The subject id of who wrote it, or null when the server named no one. */
  readonly author: string | null;
}

export interface WriteOutcome {
  /** Edits that landed. */
  readonly applied: readonly CellEdit[];
  /** The new version of each row that was written. */
  readonly versions: ReadonlyMap<string, number>;
  /** Cells someone else changed since: they keep the other person's value. */
  readonly conflicts: readonly CellConflict[];
  /** The version the server holds for each row that clashed. */
  readonly serverVersions: ReadonlyMap<string, number>;
  /** Cells the person may not change (a row someone else added, under `rows.own`). */
  readonly forbidden: readonly CellEdit[];
  /** Rows that no longer exist. */
  readonly gone: readonly string[];
  /** Edits of a write that failed for another reason, and the failure. */
  readonly failed: readonly CellEdit[];
  readonly error: unknown;
}

const empty = (v: unknown) => v === null || v === undefined || v === "";

/** Whether two stored values are the same cell content (an empty cell is null, a marked cell its text). */
export function sameCell(a: unknown, b: unknown): boolean {
  const plain = (v: unknown) => (isMarkedCell(v) ? v.v : v);
  const x = plain(a);
  const y = plain(b);
  if (empty(x) && empty(y)) return true;
  if (empty(x) || empty(y)) return false;
  if (typeof x === "object" || typeof y === "object") return sameLinks(x, y);
  return String(x) === String(y);
}

type Send = (rows: RowPatch[]) => Promise<ReadonlyMap<string, number>>;

interface Collected {
  applied: CellEdit[];
  versions: Map<string, number>;
  conflicts: CellConflict[];
  serverVersions: Map<string, number>;
  forbidden: CellEdit[];
  gone: string[];
  failed: CellEdit[];
  error: unknown;
}

function byRow(edits: readonly CellEdit[]): Map<string, CellEdit[]> {
  const rows = new Map<string, CellEdit[]>();
  for (const edit of edits) {
    const list = rows.get(edit.rowId) ?? [];
    list.push(edit);
    rows.set(edit.rowId, list);
  }
  return rows;
}

/**
 * Writes `edits` under the versions of `rowsNow` (read at send time) and returns what landed.
 * `send` is one `PATCH` of the given rows, resolving to each row's new version.
 */
export async function writeEdits(input: {
  readonly edits: readonly CellEdit[];
  readonly rowOf: (rowId: string) => Pick<TableRow, "version"> | undefined;
  readonly send: Send;
}): Promise<WriteOutcome> {
  const out: Collected = {
    applied: [],
    versions: new Map(),
    conflicts: [],
    serverVersions: new Map(),
    forbidden: [],
    gone: [],
    failed: [],
    error: null,
  };
  const patches = (
    groups: Map<string, CellEdit[]>,
    versionOf: (rowId: string) => number | undefined,
  ): RowPatch[] => {
    const list: RowPatch[] = [];
    for (const [rowId, edits] of groups) {
      const version = versionOf(rowId);
      if (version === undefined) {
        if (!out.gone.includes(rowId)) out.gone.push(rowId);
        continue;
      }
      list.push({
        rowId,
        version,
        cells: Object.fromEntries(edits.map((e) => [e.key, e.value ?? null])),
      });
    }
    return list;
  };

  async function attempt(
    groups: Map<string, CellEdit[]>,
    versionOf: (rowId: string) => number | undefined,
    mayRetry: boolean,
    maySplit: boolean,
  ): Promise<void> {
    const sent = patches(groups, versionOf);
    if (sent.length === 0) return;
    const sentGroups = new Map(
      sent.map((p) => [p.rowId, groups.get(p.rowId) as CellEdit[]]),
    );
    try {
      const versions = await input.send(sent);
      for (const [rowId, edits] of sentGroups) {
        out.applied.push(...edits);
        const version = versions.get(rowId);
        if (version !== undefined) out.versions.set(rowId, version);
      }
    } catch (error) {
      if (isTableApiError(error) && error.code === "cell-changed" && mayRetry) {
        const again = new Map<string, CellEdit[]>();
        const serverVersion = new Map<string, number>();
        const clashing = new Map(error.rows.map((r) => [r.id, r]));
        for (const [rowId, edits] of sentGroups) {
          const clash = clashing.get(rowId);
          if (!clash) {
            again.set(rowId, edits);
            continue;
          }
          if (!clash.found) {
            out.gone.push(rowId);
            continue;
          }
          out.serverVersions.set(rowId, clash.version);
          serverVersion.set(rowId, clash.version);
          const stillMine: CellEdit[] = [];
          for (const edit of edits) {
            const current = clash.cells[edit.key] ?? null;
            if (sameCell(current, edit.previous)) stillMine.push(edit);
            else
              out.conflicts.push({
                rowId,
                key: edit.key,
                current,
                author: clash.authors[edit.key] ?? null,
              });
          }
          if (stillMine.length > 0) again.set(rowId, stillMine);
        }
        await attempt(
          again,
          (id) => serverVersion.get(id) ?? versionOf(id),
          false,
          maySplit,
        );
        return;
      }
      if (
        isTableApiError(error) &&
        error.code === "forbidden" &&
        maySplit &&
        sentGroups.size > 1
      ) {
        for (const [rowId, edits] of sentGroups)
          await attempt(new Map([[rowId, edits]]), versionOf, mayRetry, false);
        return;
      }
      if (isTableApiError(error) && error.code === "forbidden") {
        for (const edits of sentGroups.values()) out.forbidden.push(...edits);
        return;
      }
      out.error = error;
      for (const edits of sentGroups.values()) out.failed.push(...edits);
    }
  }

  await attempt(
    byRow(input.edits),
    (rowId) => input.rowOf(rowId)?.version,
    true,
    true,
  );
  return out;
}

const withoutKey = (
  cells: Readonly<Record<string, unknown>>,
  key: string,
): Record<string, unknown> => {
  const { [key]: _gone, ...rest } = cells;
  return rest;
};

function setCell(row: TableRow, key: string, stored: unknown): TableRow {
  return {
    ...row,
    cells: empty(stored)
      ? withoutKey(row.cells, key)
      : { ...row.cells, [key]: stored },
  };
}

/** The rows with `edits` shown at once, as the server will store them (a misfit marked). */
export function showEdits(
  rows: readonly TableRow[],
  edits: readonly CellEdit[],
  columns: readonly TableColumn[],
): TableRow[] {
  const column = new Map(columns.map((c) => [c.key, c]));
  const byId = byRow(edits);
  return rows.map((row) => {
    let next = row;
    for (const edit of byId.get(row.id) ?? []) {
      const c = column.get(edit.key);
      next = setCell(
        next,
        edit.key,
        c ? storedCell(c, edit.value) : edit.value,
      );
    }
    return next;
  });
}

/**
 * The rows after a write: cells the server refused go back to what they were, cells someone else
 * changed take that person's value, and every written or clashing row takes the server's version.
 */
export function settleOutcome(
  rows: readonly TableRow[],
  outcome: WriteOutcome,
): TableRow[] {
  const goneIds = new Set(outcome.gone);
  const conflicts = byRow(
    outcome.conflicts.map((c) => ({
      rowId: c.rowId,
      key: c.key,
      value: c.current,
      previous: null,
    })),
  );
  const reverts = byRow([...outcome.forbidden, ...outcome.failed]);
  return rows
    .filter((row) => !goneIds.has(row.id))
    .map((row) => {
      let next = row;
      for (const edit of reverts.get(row.id) ?? [])
        next = setCell(next, edit.key, edit.previous);
      for (const edit of conflicts.get(row.id) ?? [])
        next = setCell(next, edit.key, edit.value);
      const version =
        outcome.versions.get(row.id) ?? outcome.serverVersions.get(row.id);
      return version === undefined ? next : { ...next, version };
    });
}

/**
 * Ticked rows: a change of one cell in a ticked row is a change of the same cell in all ticked
 * rows (decision 10). Anything but one edit, or an edit in a row that is not ticked, stays as is.
 */
export function spreadToTicked(
  edits: readonly CellEdit[],
  ticked: ReadonlySet<string>,
  rows: readonly TableRow[],
): CellEdit[] {
  const edit = edits[0];
  if (edits.length !== 1 || !edit || ticked.size < 2) return [...edits];
  if (!ticked.has(edit.rowId)) return [...edits];
  const out: CellEdit[] = [edit];
  for (const row of rows) {
    if (row.id === edit.rowId || !ticked.has(row.id)) continue;
    out.push({
      rowId: row.id,
      key: edit.key,
      value: edit.value,
      previous: row.cells[edit.key] ?? null,
    });
  }
  return out;
}

export type SavingPhase = "idle" | "saving" | "saved";

/**
 * Runs writes one after the other (each reads the row versions the one before left) and tells the
 * footer: "Saving" while any is running, "Saved" when the last finished and every write since the
 * footer last settled landed; one that did not (refused, failed, held) leaves it idle.
 */
export function createWriteQueue(onPhase: (phase: SavingPhase) => void) {
  let tail: Promise<unknown> = Promise.resolve();
  let running = 0;
  // A write of this burst that did not land: a later clean one must not say "Saved" over it.
  let dirty = false;
  return {
    run<T>(job: () => Promise<T>): Promise<T> {
      running += 1;
      onPhase("saving");
      let clean = false;
      const result = tail.then(job, job);
      tail = result.catch(() => undefined);
      return result
        .then((value) => {
          clean = jobWasClean(value);
          return value;
        })
        .finally(() => {
          running -= 1;
          dirty ||= !clean;
          if (running === 0) {
            onPhase(dirty ? "idle" : "saved");
            dirty = false;
          }
        });
    },
  };
}

/** A job that threw nothing and whose outcome (if it has one) holds no refusal or failure. */
function jobWasClean(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return true;
  const outcome = value as Partial<WriteOutcome> & { error?: unknown };
  if (outcome.failed && outcome.failed.length > 0) return false;
  if (outcome.forbidden && outcome.forbidden.length > 0) return false;
  if (outcome.conflicts && outcome.conflicts.length > 0) return false;
  // A row someone else deleted: the change never landed.
  if (outcome.gone && outcome.gone.length > 0) return false;
  return outcome.error === undefined || outcome.error === null;
}

/**
 * Creates rows in requests of at most `size`, one after the other. A refused request stops the
 * rest; the rows the earlier requests made are kept and returned with the error.
 */
export async function createInChunks<Cells, Made>(
  cellsList: readonly Cells[],
  create: (chunk: readonly Cells[]) => Promise<readonly Made[]>,
  size: number,
): Promise<{ made: Made[]; error: unknown }> {
  const made: Made[] = [];
  for (let at = 0; at < cellsList.length; at += size) {
    try {
      made.push(...(await create(cellsList.slice(at, at + size))));
    } catch (error) {
      return { made, error };
    }
  }
  return { made, error: null };
}
