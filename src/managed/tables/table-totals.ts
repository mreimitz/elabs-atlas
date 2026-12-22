/**
 * DG-585: the totals in the footer under the grid. A column with `total: sum | average` shows its
 * sum or average there, by its name, over the whole view when the server has summed it, else over the rows loaded
 * so far (and the footer says which). A number column, or a formula column whose result is a
 * number, is asked of the server once per change of the view, after a short pause, and again after
 * a saved change; a rollup column is summed over the loaded rows until the server sums rollups.
 * While more rows wait on the server, a group row shows no sum (it would count only some of its
 * rows). React free.
 */
import { tableFormulaKinds } from "../../spec/table-formula.mjs";
import type { TableColumn, TableRow } from "./table-client";
import { drawnColumn, isShownFrom } from "./table-links";

export type TotalKind = "sum" | "average";

/** At most this many columns are summed by the server per change of the view. */
export const MAX_TOTALLED_COLUMNS = 8;
export const TOTALS_DELAY_MS = 300;

/** One column's sum as the server answers it (`rows/query {sum}`). */
export interface ColumnSum {
  readonly total: number;
  /** The values counted. */
  readonly n: number;
  /** The values not counted: a value that does not fit the column, a formula's error. */
  readonly marked: number;
}

/** A sum or average over values: null for the average of no values. */
export interface TotalValue {
  readonly value: number | null;
  /** The values counted. */
  readonly n: number;
  /** The filled cells not counted (not a number). */
  readonly skipped: number;
}

/** Sums or averages the cells' stored values: numbers count, an empty cell is left out. */
export function loadedTotal(
  cells: readonly unknown[],
  kind: TotalKind,
): TotalValue {
  let sum = 0;
  let n = 0;
  let skipped = 0;
  for (const cell of cells) {
    if (cell === null || cell === undefined || cell === "") continue;
    if (typeof cell === "number" && Number.isFinite(cell)) {
      sum += cell;
      n += 1;
    } else skipped += 1;
  }
  if (kind === "sum") return { value: sum, n, skipped };
  return { value: n === 0 ? null : sum / n, n, skipped };
}

/** The server's answer as the footer shows it: the sum, or the average (null over no values). */
export function serverTotal(sum: ColumnSum, kind: TotalKind): TotalValue {
  if (kind === "sum")
    return { value: sum.total, n: sum.n, skipped: sum.marked };
  return {
    value: sum.n === 0 ? null : sum.total / sum.n,
    n: sum.n,
    skipped: sum.marked,
  };
}

/** The shown columns that carry a total. */
export function totalledColumns(
  columns: readonly TableColumn[],
  hidden: readonly string[] = [],
): TableColumn[] {
  return columns.filter((c) => c.total && !hidden.includes(c.key));
}

/**
 * The keys of the totalled columns the server can sum: number columns, number formulas, and a
 * lookup or a rollup that shows one number.
 */
export function serverSummable(
  columns: readonly TableColumn[],
  totalled: readonly TableColumn[],
): string[] {
  const formulas = totalled.some((c) => c.type === "formula")
    ? (tableFormulaKinds(columns as unknown as object[]) as Record<
        string,
        string
      >)
    : {};
  const oneNumber = (c: TableColumn) => {
    const drawn = drawnColumn(c);
    return drawn.type === "number" && !(isShownFrom(c) && drawn.many);
  };
  return totalled
    .filter(
      (c) =>
        oneNumber(c) || (c.type === "formula" && formulas[c.key] === "number"),
    )
    .map((c) => c.key);
}

export interface ColumnTotalsSchedule {
  /** The columns to sum, in order; past `MAX_TOTALLED_COLUMNS` the rest stay on loaded rows. */
  readonly keys: readonly string[];
  readonly load: (key: string, signal: AbortSignal) => Promise<ColumnSum>;
  /** Every answer that arrived; a column missing from it failed (or was past the cap). */
  readonly onResult: (sums: ReadonlyMap<string, ColumnSum>) => void;
  readonly delayMs?: number;
}

/** Plans one batch of sums, one column at a time; the returned function cancels it. */
export function scheduleColumnTotals(plan: ColumnTotalsSchedule): () => void {
  const keys = plan.keys.slice(0, MAX_TOTALLED_COLUMNS);
  if (keys.length === 0) return () => undefined;
  const controller = new AbortController();
  let cancelled = false;
  const timer = setTimeout(() => {
    void (async () => {
      const sums = new Map<string, ColumnSum>();
      for (const key of keys) {
        if (cancelled) return;
        try {
          sums.set(key, await plan.load(key, controller.signal));
        } catch {
          // This column stays on the loaded rows; the footer says so.
        }
      }
      if (!cancelled) plan.onResult(sums);
    })();
  }, plan.delayMs ?? TOTALS_DELAY_MS);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    controller.abort();
  };
}

export interface TotalsNoteInput {
  /** The view's row count when known (all rows loaded, or counted by the server). */
  readonly rowCount: number | null;
  readonly loaded: number;
  /** More rows wait on the server. */
  readonly hasMore: boolean;
  /** Find has text: the totals are over the rows it shows (`loaded`). */
  readonly found?: boolean;
  /** The totalled columns shown, and those the server has summed. */
  readonly totalled: readonly TableColumn[];
  readonly summed: ReadonlySet<string>;
  /** The filled cells left out of the totals, over every totalled column. */
  readonly skipped: number;
}

const rows = (n: number) =>
  n === 1 ? "1 row" : `${n.toLocaleString("en")} rows`;

/**
 * The footer's one line about the totals: what rows they are over, and how many filled cells they
 * leave out. Null when no shown column has a total, and when the totals count every row of the view
 * and every filled cell, which is what a total is taken to mean.
 */
export function totalsNote(input: TotalsNoteInput): string | null {
  if (input.totalled.length === 0) return null;
  const everyRow =
    !input.found &&
    (!input.hasMore || input.totalled.every((c) => input.summed.has(c.key)));
  if (everyRow && input.skipped === 0) return null;
  const counted = (head: string) =>
    input.skipped === 0
      ? head
      : `${head}, ${input.skipped === 1 ? "1 cell" : `${input.skipped.toLocaleString("en")} cells`} not counted`;
  if (input.found)
    return counted(
      input.loaded === 1
        ? "Totals over the 1 row found"
        : `Totals over the ${input.loaded.toLocaleString("en")} rows found`,
    );
  const loadedOnly = input.hasMore
    ? input.totalled.filter((c) => !input.summed.has(c.key))
    : [];
  const all =
    input.rowCount === null ? "all rows" : `all ${rows(input.rowCount)}`;
  const loaded =
    input.loaded === 1
      ? "the 1 loaded row"
      : `the ${input.loaded.toLocaleString("en")} loaded rows`;
  let head: string;
  if (loadedOnly.length === 0) head = `Totals over ${all}`;
  else if (loadedOnly.length === input.totalled.length)
    head = `Totals over ${loaded}`;
  else
    head = `Totals over ${all}; ${loadedOnly.map((c) => c.label).join(", ")} over ${loaded}`;
  return counted(head);
}

/**
 * The footer shows totals only under the grid: a phone's list of rows and a board show neither the
 * totals nor their note (orchestrator, 2026-12-20).
 */
export function showsTotals(view: {
  readonly narrow: boolean;
  readonly grid: boolean;
}): boolean {
  return !view.narrow && view.grid;
}

/** One total as the footer shows it: "Days 53", "Risk average 2.4". */
export interface FooterTotal {
  readonly key: string;
  readonly label: string;
  readonly kind: TotalKind;
  readonly value: string;
}

const TOTAL_NUMBER = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

/** The totals of the totalled columns; an average of no values has nothing to show. */
export function footerTotals(
  totalled: readonly TableColumn[],
  valueOf: (column: TableColumn) => TotalValue | undefined,
): FooterTotal[] {
  return totalled.flatMap((c) => {
    const value = valueOf(c)?.value;
    if (!c.total || value === null || value === undefined) return [];
    return [
      {
        key: c.key,
        label: c.label,
        kind: c.total,
        value: TOTAL_NUMBER.format(value),
      },
    ];
  });
}

/**
 * A grid column with a total: a group's heading row shows the group's own sum or average, except
 * while more rows wait on the server (it would count only some of its rows).
 */
export function withTotal<D extends { id?: string; meta?: object }>(
  def: D,
  column: TableColumn | undefined,
  partial: boolean,
): D {
  if (!column?.total || def.id !== column.key) return def;
  const kind = column.total;
  const key = column.key;
  return {
    ...def,
    meta: {
      ...(def.meta ?? {}),
      aggregate: kind === "average" ? "mean" : "sum",
    },
    aggregationFn: {
      aggregate: (context: {
        readonly groupingRow?: unknown;
        readonly rows: readonly { readonly original?: TableRow }[];
      }) =>
        context.groupingRow !== undefined && partial
          ? undefined
          : loadedTotal(
              context.rows.map((row) => row.original?.cells[key]),
              kind,
            ).value,
    },
  };
}
