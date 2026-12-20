/**
 * DG-585: the line at the bottom of the grid. A column with `total: sum | average` shows its sum
 * or average there, over the whole view when the server has summed it, else over the rows loaded
 * so far (and the footer says which). A number column, or a formula column whose result is a
 * number, is asked of the server once per change of the view, after a short pause, and again after
 * a saved change; a rollup column is summed over the loaded rows until the server sums rollups.
 * While more rows wait on the server, a group row shows no sum (it would count only some of its
 * rows). React free.
 */
import { tableFormulaKinds } from "../../spec/table-formula.mjs";
import type { TableColumn, TableRow } from "./table-client";
import { COLUMN_LABELS } from "./labels";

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
 * The keys of the totalled columns the server can sum: number columns and number formulas. A
 * rollup is left to the loaded rows (the server does not sum rollups yet).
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
  return totalled
    .filter(
      (c) =>
        c.type === "number" ||
        (c.type === "formula" && formulas[c.key] === "number"),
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
 * leave out. Null when no shown column has a total.
 */
export function totalsNote(input: TotalsNoteInput): string | null {
  if (input.totalled.length === 0) return null;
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
 * The footer's totals line shows only under the grid, the one view with a line at the bottom: a
 * phone's list of rows and a board show neither the totals nor their note (orchestrator,
 * 2026-12-20).
 */
export function shownTotalsNote(
  note: string | null,
  view: { readonly narrow: boolean; readonly grid: boolean },
): string | null {
  return view.narrow || !view.grid ? null : note;
}

/**
 * A grid column with a total: the library's totals row shows the server's value when there is one
 * (`getAggregationValue`), else the loaded rows' sum or average; a group row shows its own, except
 * while more rows wait on the server.
 */
export function withTotal<D extends { id?: string; meta?: object }>(
  def: D,
  column: TableColumn | undefined,
  server: TotalValue | undefined,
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
    ...(server ? { getAggregationValue: () => ({ value: server.value }) } : {}),
  };
}

/** A CSS string: quoted, with its quotes, backslashes and line ends escaped. */
const cssString = (text: string) =>
  `"${text.replace(/[\\"]/g, "\\$&").replace(/[\n\r\f]/g, " ")}"`;

/**
 * The words of the line at the bottom (DG-585, reviewer finding C1). The library writes its word
 * for the row into the first cell, which for an editor is the narrow tick column: the word was cut
 * off. The grid hides that word from sight (it stays the row's name for a screen reader), and each
 * total cell shows its kind, muted, before its value ("Sum 4,545", "Average 3.2"). The library
 * marks a total cell only by its column (`td[data-column]`), so the kind comes from this rule set,
 * scoped to one grid by `data-totals-scope`. Empty when no shown column has a total.
 */
export function totalsKindCss(
  scope: string,
  totalled: readonly Pick<TableColumn, "key" | "total">[],
): string {
  const at = `[data-totals-scope=${cssString(scope)}] [data-slot="data-table-totals"]`;
  return totalled
    .filter((c) => c.total === "sum" || c.total === "average")
    .map(
      (c) =>
        `${at} td[data-column=${cssString(c.key)}]::before{content:${cssString(COLUMN_LABELS.totals[c.total as TotalKind])};margin-inline-end:0.375em;color:var(--muted-foreground);font-weight:400}`,
    )
    .join("\n");
}
