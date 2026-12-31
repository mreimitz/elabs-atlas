/**
 * DG-591: what the offline page of a table does with its rows, without React: how a value reads,
 * search, sort, the page of rows that is drawn, and where a link into the file leads. A row is
 * named by its position in the file, so a sorted or searched table still finds every row.
 */
import { cellText } from "../managed/table-download/download-model";
import type {
  SnapshotCell,
  SnapshotColumn,
  SnapshotTable,
  SnapshotValue,
} from "./table-snapshot";

const PLAIN = new Intl.NumberFormat("en", { maximumFractionDigits: 20 });
const AVERAGE = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const WORDS = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

// A stored day as people write it, as the app's tables do (`dayText`), with the year always.
const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "5 Jan 2026"; anything that is not a whole day, YYYY-MM-DD, stays as stored. */
function dayWords(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const day = new Date(`${value}T00:00:00Z`);
  // 30 February would roll over into March.
  return Number.isNaN(day.getTime()) || !day.toISOString().startsWith(value)
    ? value
    : DAY.format(day);
}

const withUnit = (number: string, unit: string | undefined) =>
  !unit ? number : unit === "%" ? `${number}%` : `${number} ${unit}`;

/** The most decimal places a column's numbers have. */
export function columnPlaces(table: SnapshotTable, column: number): number {
  let most = 0;
  for (const row of table.rows) {
    const value = row[column];
    if (typeof value !== "number" || Number.isInteger(value)) continue;
    const [, decimals = "", exponent = "0"] =
      /(?:\.(\d*))?(?:e([+-]\d+))?$/.exec(String(value)) ?? [];
    most = Math.max(most, decimals.length - Number(exponent));
  }
  return Math.min(most, 20);
}

/** A formatter per column: a number with a unit keeps the column's decimal places. */
export function columnFormat(
  table: SnapshotTable,
  column: number,
): (value: SnapshotValue) => string {
  const { unit, type } = table.columns[column]!;
  const format = unit
    ? (() => {
        const places = columnPlaces(table, column);
        return new Intl.NumberFormat("en", {
          minimumFractionDigits: places,
          maximumFractionDigits: places,
        });
      })()
    : PLAIN;
  return (value) =>
    typeof value === "number"
      ? withUnit(format.format(value), unit)
      : type === "date" && typeof value === "string"
        ? dayWords(value)
        : cellText(value);
}

/** The words under a column with a total; "" for an average of nothing. */
export function totalText(
  table: SnapshotTable,
  column: SnapshotColumn,
): string {
  const { total } = column;
  if (!total || total.value === null) return "";
  if (total.kind === "average")
    return `Average ${withUnit(AVERAGE.format(total.value), column.unit)}`;
  const format = columnFormat(table, table.columns.indexOf(column));
  return `Sum ${format(total.value)}`;
}

export const valuesOf = (cell: SnapshotCell): readonly SnapshotValue[] =>
  Array.isArray(cell)
    ? (cell as readonly SnapshotValue[])
    : [cell as SnapshotValue];

// ---------------------------------------------------------------- search

/** Each row's cells as they are written and as they are stored, in small letters. */
export function searchIndex(table: SnapshotTable): readonly string[] {
  const formats = table.columns.map((_, c) => columnFormat(table, c));
  return table.rows.map((row) =>
    row
      .map((cell, c) => {
        const shown = valuesOf(cell).map(formats[c]!).join("; ");
        const stored = cellText(cell as never);
        return shown === stored ? shown : `${shown}\n${stored}`;
      })
      .join("\n")
      .toLowerCase(),
  );
}

// ---------------------------------------------------------------- sort

export interface Sort {
  readonly column: number;
  readonly down: boolean;
}

/** Up, down, the file's own order. */
export const nextSort = (sort: Sort | null, column: number): Sort | null =>
  sort?.column !== column
    ? { column, down: false }
    : sort.down
      ? null
      : { column, down: true };

/** What a cell is sorted by; null: empty. Dates are YYYY-MM-DD, so their words sort by day. */
function sortKey(cell: SnapshotCell): number | string | null {
  if (Array.isArray(cell)) {
    const [first, ...more] = cell as readonly SnapshotValue[];
    if (more.length === 0) return sortKey(first ?? null);
    return cellText(cell as never) || null;
  }
  if (typeof cell === "number") return cell;
  if (typeof cell === "boolean") return cell ? 1 : 0;
  return cellText(cell as never) || null;
}

/** Numbers as numbers, empty cells last in both directions, equal ones in the file's order. */
export function sortedRows(
  table: SnapshotTable,
  rows: readonly number[],
  sort: Sort | null,
): readonly number[] {
  if (!sort) return rows;
  const keys = new Map(
    rows.map((r) => [r, sortKey(table.rows[r]![sort.column] ?? null)]),
  );
  const way = sort.down ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = keys.get(a) ?? null;
    const y = keys.get(b) ?? null;
    if (x === null || y === null) return x === y ? a - b : x === null ? 1 : -1;
    const order =
      typeof x === "number"
        ? typeof y === "number"
          ? x - y
          : -1
        : typeof y === "number"
          ? 1
          : WORDS.compare(x, y);
    return order * way || a - b;
  });
}

const holds = (words: string, query: string) =>
  words.includes(query.trim().toLowerCase());

/** The positions of the rows that are shown, in order. */
export function shownRows(
  table: SnapshotTable,
  view: Pick<TableView, "query" | "sort">,
  index: () => readonly string[],
): readonly number[] {
  let rows = table.rows.map((_, i) => i);
  if (view.query.trim()) {
    const words = index();
    rows = rows.filter((r) => holds(words[r]!, view.query));
  }
  return sortedRows(table, rows, view.sort);
}

// ---------------------------------------------------------------- pages

/** Cells drawn at once: tens of thousands of rows would stall the browser. */
const CELLS = 2000;

/** The rows drawn at once, and which page of them holds the row at `at`. */
export function pageOf(rows: number, columns: number, at: number) {
  const size = [200, 100].find((n) => n * columns <= CELLS) ?? 50;
  const page = Math.floor(Math.max(0, Math.min(at, rows - 1)) / size);
  return {
    size,
    page,
    pages: Math.max(1, Math.ceil(rows / size)),
    from: page * size,
    to: Math.min(rows, (page + 1) * size),
  };
}

// ---------------------------------------------------------------- the page's state

export interface TableView {
  readonly query: string;
  readonly sort: Sort | null;
  /** The position, among the shown rows, of the first one drawn. */
  readonly at: number;
}

export interface PageState {
  readonly tab: number;
  readonly views: readonly TableView[];
  /** The row a link opened. */
  readonly mark: { readonly tab: number; readonly row: number } | null;
  /** Where each followed link was, the latest last. */
  readonly back: readonly {
    readonly tab: number;
    /** The table the link led to. */
    readonly to: number;
    readonly view: TableView;
    readonly mark: PageState["mark"];
    readonly link: string;
  }[];
  /** What gets the keyboard next; `turn` tells two of the same apart. */
  readonly focus: { readonly what: string; readonly turn: number } | null;
}

export const firstState = (tables: number): PageState => ({
  tab: 0,
  views: Array.from({ length: tables }, () => ({
    query: "",
    sort: null,
    at: 0,
  })),
  mark: null,
  back: [],
  focus: null,
});

const withView = (
  state: PageState,
  tab: number,
  change: Partial<TableView>,
): PageState => ({
  ...state,
  views: state.views.map((view, i) =>
    i === tab ? { ...view, ...change } : view,
  ),
});

export const search = (state: PageState, query: string): PageState =>
  withView(state, state.tab, { query, at: 0 });
export const sortBy = (state: PageState, column: number): PageState =>
  withView(state, state.tab, {
    sort: nextSort(state.views[state.tab]!.sort, column),
    at: 0,
  });
export const goTo = (state: PageState, at: number): PageState =>
  withView(state, state.tab, { at });
export const openTab = (state: PageState, tab: number): PageState => ({
  ...state,
  tab,
  focus: null,
});

/**
 * Opens the row a link names: its tab, without a search that would hide it, on the page that holds
 * it, marked and with the keyboard. `link` names the link, for the way back.
 */
export function reveal(
  state: PageState,
  tables: readonly SnapshotTable[],
  tab: number,
  row: number,
  link: string,
): PageState {
  const table = tables[tab]!;
  const view = state.views[tab]!;
  let words: readonly string[] | undefined;
  const index = () => (words ??= searchIndex(table));
  // A search that would hide the row is dropped; without one there is nothing to read.
  const query =
    !view.query.trim() || holds(index()[row]!, view.query) ? view.query : "";
  const at = shownRows(table, { query, sort: view.sort }, index).indexOf(row);
  return {
    ...withView(state, tab, { query, at }),
    tab,
    mark: { tab, row },
    back: [
      ...state.back,
      {
        tab: state.tab,
        to: tab,
        view: state.views[state.tab]!,
        mark: state.mark,
        link,
      },
    ],
    focus: { what: `row-${row}`, turn: state.back.length + 1 },
  };
}

/**
 * Back to where the last link was followed, with the keyboard on that link. Only that table is put
 * back as it was; a search or sort made since in another table stays.
 */
export function goBack(state: PageState): PageState {
  const last = state.back.at(-1);
  if (!last) return state;
  return {
    ...withView(state, last.tab, last.view),
    tab: last.tab,
    mark: last.mark,
    back: state.back.slice(0, -1),
    focus: { what: last.link, turn: -state.back.length },
  };
}
