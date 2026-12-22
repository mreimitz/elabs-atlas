/**
 * DG-585: what the person has done to the table's look (filter, sort, group, hidden columns, row
 * height), as one plain value with a reducer. React free. The state is held in the view
 * vocabulary of docs/table-format.md ("is", "isNot", "has", "above", "below", "before", "after",
 * "empty") so that saving it for everyone later writes it unchanged; `toApiFilter` translates it to
 * the rows API's words when it is sent. It lives in the browser, per table and view.
 */
import { CONDITION_WORDS, ROW_HEIGHT_CHOICES } from "./labels";
import type { ApiCondition, TableColumn, TableViewTab } from "./table-client";
import {
  cellProblem,
  drawnColumn,
  isLinkList,
  isShownFrom,
  linkText,
} from "./table-links";
import {
  personOrder,
  sanitizeOrder,
  sanitizeWidths,
  widthOverrides,
  type ColumnWidths,
} from "./table-grid-arrange";

export type ViewOp = keyof typeof CONDITION_WORDS;

export interface ViewFilter {
  readonly key: string;
  readonly op: ViewOp;
  readonly value: string;
}
export interface ViewSort {
  readonly key: string;
  readonly desc: boolean;
}
export interface ViewState {
  readonly filters: readonly ViewFilter[];
  readonly sort: ViewSort | null;
  readonly group: string | null;
  readonly hidden: readonly string[];
  readonly rowHeight: number;
  /**
   * DG-585 (grips and widths): the person's own column order (every key, when it differs from the
   * authored order) and column widths (only those that differ from the column's start). Absent
   * when there are none, so a look without them reads as before. "Save for everyone" writes them
   * to the table's columns (design A), which makes them the start of everyone's look.
   */
  readonly order?: readonly string[];
  readonly widths?: ColumnWidths;
}

export const DEFAULT_ROW_HEIGHT = 28;
/** The heights before 2026-12-22 (30, 36, 52), kept in a person's stored look: the same choice today. */
const EARLIER_HEIGHTS: Readonly<Record<number, number>> = Object.freeze({
  30: 24,
  36: DEFAULT_ROW_HEIGHT,
  52: 44,
});
/** A person may hold this many conditions; with the value limit it keeps `filter` under 4 KiB. */
export const MAX_CONDITIONS = 10;
export const MAX_VALUE_LENGTH = 200;

const OPS = Object.keys(CONDITION_WORDS) as ViewOp[];
const isOp = (value: unknown): value is ViewOp =>
  typeof value === "string" && (OPS as string[]).includes(value);

/** The API's word for each of the view vocabulary (the same map as the server's VIEW_OPS). */
export const API_OPS: Readonly<Record<ViewOp, string>> = Object.freeze({
  is: "is",
  isNot: "is-not",
  has: "contains",
  above: "gt",
  below: "lt",
  before: "lt",
  after: "gt",
  empty: "empty",
  notEmpty: "not-empty",
});

/** The conditions a column type offers, in the prototype's order. */
export function opsFor(column: TableColumn): readonly ViewOp[] {
  switch (drawnColumn(column).type) {
    case "choice":
      return ["is", "isNot", "empty"];
    case "person":
      // "is" and "is not" take a person picked from the people list (table-filter-person.tsx),
      // whose value is the person id; a typed name never reaches the server.
      return ["is", "isNot", "empty", "notEmpty"];
    case "number":
      return ["above", "below", "empty"];
    case "date":
      return ["before", "after", "empty"];
    case "check":
      return ["is"];
    default:
      return ["has", "is", "empty"];
  }
}

const FILTERABLE = new Set([
  "text",
  "choice",
  "person",
  "check",
  "number",
  "date",
  "link",
  "lookup",
  "rollup",
]);
/** The columns the rows API can filter by. */
export const filterableColumns = (columns: readonly TableColumn[]) =>
  columns.filter((c) => FILTERABLE.has(c.type));

export const emptyViewState = (): ViewState => ({
  filters: [],
  sort: null,
  group: null,
  hidden: [],
  rowHeight: DEFAULT_ROW_HEIGHT,
});

/** The saved view's own state: the start of the person's, and what "Back to the saved view" restores. */
export function savedViewState(
  tab: TableViewTab | undefined,
  columns: readonly TableColumn[],
): ViewState {
  if (!tab) return emptyViewState();
  return sanitize(
    {
      filters: (tab.filters ?? []).map((f) => ({
        key: f.key,
        op: f.op as ViewOp,
        value: f.value,
      })),
      sort: tab.sort ?? null,
      group: tab.group ?? null,
      hidden: tab.hidden ?? [],
      rowHeight: DEFAULT_ROW_HEIGHT,
    },
    columns,
  );
}

/**
 * A lookup or a rollup before the first page has said what it shows: its conditions are kept as
 * they are saved, for they cannot be judged yet.
 */
const unread = (column: TableColumn): boolean =>
  isShownFrom(column) && column.shows === undefined;

/** The type a condition's value is sent as; before the first page, the condition itself tells. */
function comparedType(column: TableColumn, { op, value }: ViewFilter): string {
  if (!unread(column)) return drawnColumn(column).type;
  if (op === "above" || op === "below") return "number";
  if (op === "is" && (value === "true" || value === "false")) return "check";
  return op === "before" || op === "after" ? "date" : "text";
}

/** Drops everything that names a column that is gone, an op the column cannot take, or is not a value. */
export function sanitize(
  input: Partial<ViewState> | null,
  columns: readonly TableColumn[],
): ViewState {
  const known = new Map(columns.map((c) => [c.key, c]));
  const first = columns[0]?.key;
  const filters = (Array.isArray(input?.filters) ? input.filters : [])
    .filter((f) => {
      const column = known.get(f?.key);
      return (
        column !== undefined &&
        isOp(f.op) &&
        (unread(column) || opsFor(column).includes(f.op)) &&
        typeof f.value === "string"
      );
    })
    .slice(0, MAX_CONDITIONS)
    .map((f) => ({ ...f, value: f.value.slice(0, MAX_VALUE_LENGTH) }));
  const sort =
    input?.sort && known.has(input.sort.key)
      ? { key: input.sort.key, desc: input.sort.desc === true }
      : null;
  const group =
    typeof input?.group === "string" && known.has(input.group)
      ? input.group
      : null;
  const hidden = (Array.isArray(input?.hidden) ? input.hidden : []).filter(
    (k, i, all) => known.has(k) && k !== first && all.indexOf(k) === i,
  );
  const stored = Number(input?.rowHeight);
  const wanted = EARLIER_HEIGHTS[stored] ?? stored;
  const rowHeight = ROW_HEIGHT_CHOICES.some((c) => c.height === wanted)
    ? wanted
    : DEFAULT_ROW_HEIGHT;
  return withArrangement(
    { filters, sort, group, hidden, rowHeight },
    sanitizeOrder(input?.order, columns, hidden),
    sanitizeWidths(input?.widths, columns),
  );
}

/** The state with this order and these widths; an empty one is left out (as a saved view has none). */
function withArrangement(
  state: ViewState,
  order: readonly string[],
  widths: ColumnWidths,
): ViewState {
  return {
    filters: state.filters,
    sort: state.sort,
    group: state.group,
    hidden: state.hidden,
    rowHeight: state.rowHeight,
    ...(order.length > 0 ? { order } : {}),
    ...(Object.keys(widths).length > 0 ? { widths } : {}),
  };
}

/** The columns worth grouping by: a choice, person or connection column (a yes/no column is not). */
export const groupableColumns = (columns: readonly TableColumn[]) =>
  columns.filter((c) => ["choice", "person", "link"].includes(c.type));

/** A new condition for a column: its first condition, and a value to start from. */
/** The columns a board can lay its lanes out by (V4, V11): choice and person columns. */
export const boardColumns = (columns: readonly TableColumn[]) =>
  columns.filter((c) => c.type === "choice" || c.type === "person");

/**
 * V5: the column a new board groups by: the look's group when a board can use it, else the first
 * choice column, else the first person column; null when the table has neither.
 */
export function boardGroupFor(
  group: string | null,
  columns: readonly TableColumn[],
): string | null {
  const usable = boardColumns(columns);
  if (group !== null && usable.some((c) => c.key === group)) return group;
  return (
    usable.find((c) => c.type === "choice")?.key ??
    usable.find((c) => c.type === "person")?.key ??
    null
  );
}

export function newFilter(of: TableColumn): ViewFilter {
  const column = drawnColumn(of);
  const op = opsFor(column)[0] ?? "is";
  const value =
    column.type === "check"
      ? "true"
      : column.type === "choice"
        ? (column.options?.[0] ?? "")
        : "";
  return { key: column.key, op, value };
}

/** A person id as a person cell stores it (any case; the server keeps it lower case). */
export const isPersonId = (text: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text);

/**
 * DG-585 "is me": the value of a person condition that names whoever reads the table. The server
 * puts the reader's person in its place on every read, so a view saved for everyone with it shows
 * each person their own rows ("Owner is me").
 */
export const FILTER_ME = "@me";

/** A condition with nothing to compare to is kept in the popover but never sent. */
export const isCompleteFilter = (f: ViewFilter): boolean =>
  f.op === "empty" || f.op === "notEmpty" || f.value !== "";

/**
 * DG-585 (Views slice, V1 and V2): what "Save for everyone" writes into the view, in the table
 * text's words (docs/table-format.md, Views): the complete conditions, the sort, the group and the
 * hidden columns. Row height is the person's own and never saved. An empty part is null, which
 * takes the key off the view (`setView`).
 */
export interface SavedViewFields {
  readonly filters: readonly {
    readonly key: string;
    readonly op: ViewOp;
    readonly value?: string;
  }[];
  readonly sort: ViewSort | null;
  readonly group: string | null;
  readonly hidden: readonly string[];
}

export function viewFields(state: ViewState): SavedViewFields {
  return {
    filters: state.filters
      .filter(isCompleteFilter)
      .map((f) =>
        f.op === "empty" || f.op === "notEmpty"
          ? { key: f.key, op: f.op }
          : { key: f.key, op: f.op, value: f.value },
      ),
    sort: state.sort ? { key: state.sort.key, desc: state.sort.desc } : null,
    group: state.group,
    hidden: [...state.hidden],
  };
}

/**
 * Whether the look differs from the saved view in what a save would write: the view's fields, and
 * (design A) the column order and widths, written to the table's columns. Never row height.
 */
export const shapeDiffers = (current: ViewState, saved: ViewState): boolean =>
  JSON.stringify([
    viewFields(current),
    current.order ?? [],
    current.widths ?? {},
  ]) !==
  JSON.stringify([viewFields(saved), saved.order ?? [], saved.widths ?? {}]);

/** A date the server can read: yyyy-mm-dd naming a real day. */
export function isValidDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

/** The conditions in the API's words; incomplete ones and ones for gone columns are left out. */
export function toApiFilter(
  filters: readonly ViewFilter[],
  columns: readonly TableColumn[],
): ApiCondition[] {
  const known = new Map(columns.map((c) => [c.key, c]));
  const out: ApiCondition[] = [];
  for (const f of filters) {
    const column = known.get(f.key);
    if (!column || !isCompleteFilter(f)) continue;
    const op = API_OPS[f.op];
    if (f.op === "empty" || f.op === "notEmpty") {
      out.push({ key: f.key, op });
      continue;
    }
    const type = comparedType(column, f);
    if (type === "number") {
      const n = Number(f.value);
      if (!Number.isFinite(n)) continue;
      out.push({ key: f.key, op, value: n });
    } else if (type === "date") {
      // Half a date is not sent: the table keeps what it shows until the date is whole.
      if (!isValidDate(f.value)) continue;
      out.push({ key: f.key, op, value: f.value });
    } else if (type === "check") {
      out.push({ key: f.key, op, value: f.value === "true" });
    } else if (type === "person") {
      // Only a picked person, or "Me", is sent: anything else would make the server refuse the
      // table.
      if (f.value === FILTER_ME) out.push({ key: f.key, op, value: FILTER_ME });
      else if (isPersonId(f.value))
        out.push({ key: f.key, op, value: f.value.toLowerCase() });
    } else out.push({ key: f.key, op, value: f.value });
  }
  return out;
}

/** The `filter` query text of a page request, or null without conditions. */
export function filterParam(
  filters: readonly ViewFilter[],
  columns: readonly TableColumn[],
): string | null {
  const api = toApiFilter(filters, columns);
  return api.length === 0 ? null : JSON.stringify(api);
}

/** The `sort` query value: the group column first (LC-T2), else the person's own sort. */
export function sortParam(state: ViewState): string | null {
  if (state.group !== null) return state.group;
  if (state.sort === null) return null;
  return state.sort.desc ? `-${state.sort.key}` : state.sort.key;
}

/**
 * The sort the rows are asked for. The saved view as it is (`dirty` false) sends its grouping, so a
 * grid's groups come in one piece, and the server applies the view's own sort; a changed look sends
 * its own (`sortParam`). A board lays its rows out in lanes side by side: sorting by the lane's own
 * column would fill the first page with the first lanes only (the rows of Doing, then of Done, and
 * none of Open), so a board asks for the view's own sort, never its grouping.
 */
export function rowsSort(
  state: ViewState,
  { dirty, board }: { readonly dirty: boolean; readonly board: boolean },
): string | null {
  if (!board) return dirty ? sortParam(state) : state.group;
  return dirty ? sortParam({ ...state, group: null }) : null;
}

/** What a reload of the rows depends on: the same text means the same request. */
export function requestKey(
  state: ViewState,
  columns: readonly TableColumn[],
): string {
  return JSON.stringify([
    filterParam(state.filters, columns),
    sortParam(state),
  ]);
}

// ----- chips -----

const labelOf = (columns: readonly TableColumn[], key: string) =>
  columns.find((c) => c.key === key)?.label ?? null;

/**
 * "Status is Open"; "Days is above 3"; "Owner is empty"; "Status is …" while the value is not typed.
 * A person condition names the person by `nameOf` (never an email, never the id), or
 * `words.unknownPerson` for an id the page knows no name for; "Me" reads `words.me` ("Owner is
 * me").
 */
export function filterChipText(
  filter: ViewFilter,
  columns: readonly TableColumn[],
  words: { yes: string; no: string; unknownPerson?: string; me?: string },
  nameOf: (id: string) => string | null = () => null,
): string | null {
  const column = columns.find((c) => c.key === filter.key);
  if (!column) return null;
  const op = CONDITION_WORDS[filter.op];
  const { type } = drawnColumn(column);
  if (filter.op === "empty" || filter.op === "notEmpty")
    return `${column.label} ${op}`;
  const value =
    filter.value === ""
      ? "…"
      : type === "check"
        ? filter.value === "true"
          ? words.yes
          : words.no
        : type === "person"
          ? filter.value === FILTER_ME
            ? (words.me ?? "me")
            : (nameOf(filter.value) ?? words.unknownPerson ?? "…")
          : filter.value;
  return `${column.label} ${op} ${value}`;
}

export const sortChipColumn = (
  state: ViewState,
  columns: readonly TableColumn[],
) => (state.sort ? labelOf(columns, state.sort.key) : null);

// ----- the reducer -----

export type ViewAction =
  | { type: "addFilter"; column: TableColumn }
  | {
      type: "setFilter";
      index: number;
      patch: Partial<ViewFilter>;
      column?: TableColumn;
    }
  | { type: "removeFilter"; index: number }
  /**
   * DG-585: "Show only" from a cell: its condition replaces one on the same column, as in the
   * prototype, else it is added; a full list stays as it is.
   */
  | { type: "showOnly"; filter: ViewFilter }
  | { type: "cycleSort"; key: string }
  | { type: "turnSort" }
  | { type: "clearSort" }
  /** DG-585: the header (a click or its menu) sets the sort as the tools bar does. */
  | { type: "setSort"; sort: ViewSort | null }
  | { type: "setGroup"; key: string | null }
  | { type: "setHidden"; key: string; hidden: boolean }
  | { type: "setRowHeight"; height: number }
  /** DG-585: the grid moved a column (the order it draws now) or sized columns (by key). */
  | { type: "setOrder"; order: readonly string[] }
  | { type: "setWidths"; widths: Readonly<Record<string, unknown>> }
  | { type: "reset"; to: ViewState }
  | { type: "rearrange" };

/** Sort cycle of the prototype: not sorted, then up, then down, then not sorted. */
export function reduceView(
  state: ViewState,
  action: ViewAction,
  columns: readonly TableColumn[],
): ViewState {
  switch (action.type) {
    case "addFilter":
      return state.filters.length >= MAX_CONDITIONS
        ? state
        : { ...state, filters: [...state.filters, newFilter(action.column)] };
    case "setFilter": {
      // A new column starts that column's own first condition.
      const base = action.column ? newFilter(action.column) : null;
      return {
        ...state,
        filters: state.filters.map((f, i) =>
          i !== action.index
            ? f
            : {
                ...(base ?? f),
                ...action.patch,
                value: (action.patch.value ?? base?.value ?? f.value).slice(
                  0,
                  MAX_VALUE_LENGTH,
                ),
              },
        ),
      };
    }
    case "showOnly": {
      const rest = state.filters.filter((f) => f.key !== action.filter.key);
      if (rest.length >= MAX_CONDITIONS) return state;
      const filter = {
        ...action.filter,
        value: action.filter.value.slice(0, MAX_VALUE_LENGTH),
      };
      return { ...state, filters: [...rest, filter] };
    }
    case "removeFilter":
      return {
        ...state,
        filters: state.filters.filter((_, i) => i !== action.index),
      };
    case "cycleSort": {
      const on = state.sort?.key === action.key;
      return {
        ...state,
        sort: !on
          ? { key: action.key, desc: false }
          : state.sort?.desc
            ? null
            : { key: action.key, desc: true },
      };
    }
    case "turnSort":
      return state.sort
        ? { ...state, sort: { ...state.sort, desc: !state.sort.desc } }
        : state;
    case "clearSort":
      return { ...state, sort: null };
    case "setSort":
      return { ...state, sort: action.sort };
    case "setGroup":
      return { ...state, group: action.key };
    case "setHidden": {
      // The first column and the grouped column stay shown.
      if (action.key === columns[0]?.key || action.key === state.group)
        return state;
      const rest = state.hidden.filter((k) => k !== action.key);
      return { ...state, hidden: action.hidden ? [...rest, action.key] : rest };
    }
    case "setRowHeight":
      return ROW_HEIGHT_CHOICES.some((c) => c.height === action.height)
        ? { ...state, rowHeight: action.height }
        : state;
    case "setOrder":
      return withArrangement(
        state,
        personOrder(action.order, columns, state.order ?? []),
        state.widths ?? {},
      );
    case "setWidths": {
      // The same widths again (the grid repeats the last one when a drag ends) change nothing.
      const widths = widthOverrides(action.widths, columns);
      return sameWidths(widths, state.widths ?? {})
        ? state
        : withArrangement(state, state.order ?? [], widths);
    }
    case "reset":
      return action.to;
    case "rearrange": {
      // The table's columns changed (a save for everyone, a column added or removed): the kept
      // order and widths are checked again, and one the table now has itself is dropped (an order
      // whose hidden column stands first too, once the save put the first shown column first).
      const order = sanitizeOrder(state.order, columns, state.hidden);
      const widths = sanitizeWidths(state.widths, columns);
      return sameList(order, state.order ?? []) &&
        sameWidths(widths, state.widths ?? {})
        ? state
        : withArrangement(state, order, widths);
    }
  }
}

// ----- refusals (T11) -----

export interface Refusal {
  readonly code: string;
  readonly key: string | null;
  readonly message: string;
}
export interface RefusalOutcome {
  readonly state: ViewState;
  /** The server's own message to show as a toast; null for a quiet drop. */
  readonly toast: string | null;
  /** False when the refusal names nothing this state holds (the caller shows a failure). */
  readonly handled: boolean;
}

/**
 * What a refused page request does to the state. `too-large-to-sort` drops the sort (and the group,
 * which sorts too) and says why; `hidden-source` drops the sort, group or conditions that name the
 * column and says why; `unknown-column` drops everything naming the column, quietly.
 */
export function applyRefusal(
  state: ViewState,
  refusal: Refusal,
): RefusalOutcome {
  const { code, key, message } = refusal;
  const quiet = code === "unknown-column";
  if (code !== "too-large-to-sort" && code !== "hidden-source" && !quiet)
    return { state, toast: null, handled: false };
  const named = (k: string) => key === null || k === key;
  let next = state;
  if (code === "too-large-to-sort") {
    if (state.sort && named(state.sort.key)) next = { ...next, sort: null };
    if (state.group !== null && named(state.group))
      next = { ...next, group: null };
  } else {
    if (key !== null)
      next = { ...next, filters: next.filters.filter((f) => f.key !== key) };
    if (next.sort && named(next.sort.key)) next = { ...next, sort: null };
    if (next.group !== null && named(next.group))
      next = { ...next, group: null };
  }
  if (quiet && key !== null)
    next = { ...next, hidden: next.hidden.filter((k) => k !== key) };
  return {
    state: next,
    toast: quiet ? null : message,
    handled: next !== state,
  };
}

// ----- dirty test and browser storage -----

const same = (a: ViewState, b: ViewState) =>
  JSON.stringify(a) === JSON.stringify(b);
const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((k, i) => k === b[i]);

/** Whether the person's look differs from the saved view's ("Only you see this"). */
/**
 * Whether the rows asked for differ from the saved view's: only the conditions that would be sent,
 * the sort and the group count, never hidden columns or row height or a half-typed value.
 */
export const queryDirty = (
  current: ViewState,
  saved: ViewState,
  columns: readonly TableColumn[],
): boolean =>
  JSON.stringify([
    toApiFilter(current.filters, columns),
    current.sort,
    current.group,
  ]) !==
  JSON.stringify([
    toApiFilter(saved.filters, columns),
    saved.sort,
    saved.group,
  ]);
export const isDirty = (current: ViewState, saved: ViewState): boolean =>
  !same(current, saved);

/**
 * DG-585: the look once the saved view changed under it (an editor renamed a choice that its
 * conditions name, or saved the view again). A look that asked for the same rows as the saved
 * view before takes the new saved view's conditions, sort and group, so it never asks for a value
 * the table no longer holds ("Doing" once Doing is "Started"); a look the person changed stays as
 * it is. `look` itself when nothing changes.
 */
export function followSaved(
  look: ViewState,
  before: {
    readonly saved: ViewState;
    readonly columns: readonly TableColumn[];
  },
  saved: ViewState,
  columns: readonly TableColumn[],
): ViewState {
  if (queryDirty(look, before.saved, before.columns)) return look;
  if (!queryDirty(look, saved, columns)) return look;
  return {
    ...look,
    filters: saved.filters,
    sort: saved.sort,
    group: saved.group,
  };
}

export interface ViewStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const storageKey = (tableId: string, viewId: string | null) =>
  `atlas.table-view.${tableId}.${viewId ?? ""}`;

const sameWidths = (a: ColumnWidths, b: ColumnWidths) => {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
  );
};

/**
 * Review N1: whether the look changed in its column widths and nothing else (a step of a drag of a
 * column's edge), so keeping it in this browser can wait for the drag to end.
 */
export function onlyWidthsChanged(
  before: ViewState,
  after: ViewState,
): boolean {
  return (
    before !== after &&
    before.filters === after.filters &&
    before.sort === after.sort &&
    before.group === after.group &&
    before.hidden === after.hidden &&
    before.rowHeight === after.rowHeight &&
    before.order === after.order &&
    !sameWidths(before.widths ?? {}, after.widths ?? {})
  );
}

/** Keeps the person's look when it differs from the saved view, forgets it when it does not. */
export function storeView(
  storage: ViewStorage | null,
  tableId: string,
  viewId: string | null,
  current: ViewState,
  saved: ViewState,
): void {
  if (!storage) return;
  try {
    if (isDirty(current, saved))
      storage.setItem(storageKey(tableId, viewId), JSON.stringify(current));
    else storage.removeItem(storageKey(tableId, viewId));
  } catch {
    // A full or blocked storage only means the look is not kept across a reload.
  }
}

/** The look kept for this table and view, checked against the columns now; else the saved one. */
export function loadView(
  storage: ViewStorage | null,
  tableId: string,
  viewId: string | null,
  columns: readonly TableColumn[],
  saved: ViewState,
): ViewState {
  if (!storage) return saved;
  try {
    const text = storage.getItem(storageKey(tableId, viewId));
    if (text === null) return saved;
    return sanitize(JSON.parse(text) as Partial<ViewState>, columns);
  } catch {
    return saved;
  }
}

/** The browser's storage when there is one that works. */
export function browserStorage(): ViewStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

// ----- what is drawn -----

/** The columns that are drawn: the first one is always shown. */
export const shownColumns = (
  columns: readonly TableColumn[],
  hidden: readonly string[],
) => columns.filter((c, i) => i === 0 || !hidden.includes(c.key));

/** Find: whether any cell of the row (hidden columns too) holds the text, ignoring case. */
export function rowMatchesFind(
  cells: Readonly<Record<string, unknown>>,
  columns: readonly TableColumn[],
  text: string,
  textOf: (value: unknown) => string,
): boolean {
  const needle = text.trim().toLowerCase();
  if (needle === "") return true;
  return columns.some((c) =>
    textOf(cells[c.key]).toLowerCase().includes(needle),
  );
}

/** The text of one group cell: null when there is none (such rows go last, under "No status"). */
export function groupValue(cell: unknown): string | null {
  if (cell === null || cell === undefined || cell === "") return null;
  if (typeof cell === "object" && !Array.isArray(cell) && "v" in cell)
    return groupValue((cell as { v: unknown }).v);
  if (isLinkList(cell)) return linkText(cell);
  if (Array.isArray(cell))
    return cell.length === 0 ? null : cell.map((c) => String(c)).join(", ");
  if (typeof cell === "object") return null;
  return String(cell);
}

/**
 * The text each stored group value is drawn with. The grid keys a group by this text, so two
 * different stored values never share one. Two people showing the same name each get " \u00b7 " and
 * the first characters of their stored id (4, lengthened until they differ among those two or
 * more): never the order they arrive in, never an email. Rows with no value (null, empty) are one
 * group of their own, by design: both mean "no value", as the count query for "is empty" does.
 */
export function groupLabels(
  values: readonly (string | null)[],
  nameOf: (value: string) => string | null = () => null,
): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const value of values) {
    if (value === null) continue;
    const name = nameOf(value) ?? value;
    const list = byName.get(name) ?? [];
    if (!list.includes(value)) list.push(value);
    byName.set(name, list);
  }
  const labels = new Map<string, string>();
  for (const [name, ids] of byName) {
    if (ids.length === 1) {
      labels.set(ids[0] as string, name);
      continue;
    }
    let n = 4;
    const longest = Math.max(...ids.map((id) => id.length));
    while (
      n < longest &&
      new Set(ids.map((id) => id.slice(0, n))).size < ids.length
    )
      n++;
    for (const id of ids) labels.set(id, `${name} \u00b7 ${id.slice(0, n)}`);
  }
  return labels;
}

/** The group row id the grid gives a group: its column and its heading text. */
export const groupRowId = (group: string, heading: string) =>
  `${group}:${heading}`;

/** The grid's expansion record: every group open except the collapsed stored values. */
export function expandedRecord(
  group: string,
  headings: ReadonlyMap<string | null, string>,
  collapsed: ReadonlySet<string | null>,
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [stored, text] of headings)
    out[groupRowId(group, text)] = !collapsed.has(stored);
  return out;
}

/** The stored values of the groups the grid reports as not open (`true` means all are open). */
export function collapsedFrom(
  group: string,
  headings: ReadonlyMap<string | null, string>,
  next: unknown,
): Set<string | null> {
  const out = new Set<string | null>();
  if (next === true) return out;
  const record = (next ?? {}) as Record<string, boolean>;
  for (const [stored, text] of headings)
    if (record[groupRowId(group, text)] !== true) out.add(stored);
  return out;
}

/**
 * The heading of each loaded group, keyed by the stored value (null: no value). `heading` puts the
 * count in; the count is asked for by the stored value, never by this text.
 */
export function buildHeadings(
  rows: readonly { readonly cells: Readonly<Record<string, unknown>> }[],
  group: string,
  columnLabel: string,
  words: {
    readonly none: (column: string) => string;
    readonly heading: (
      name: string,
      total: number | null,
      loaded: number,
    ) => string;
  },
  totals?: ReadonlyMap<string | null, number>,
  personName?: (value: string) => string | null,
): Map<string | null, string> {
  const loaded = new Map<string | null, number>();
  for (const row of rows) {
    const g = groupValue(row.cells[group]);
    loaded.set(g, (loaded.get(g) ?? 0) + 1);
  }
  const label = groupLabels([...loaded.keys()], personName);
  const out = new Map<string | null, string>();
  for (const [g, n] of loaded)
    out.set(
      g,
      words.heading(
        g === null ? words.none(columnLabel) : (label.get(g) ?? g),
        totals?.get(g) ?? null,
        n,
      ),
    );
  return out;
}

/**
 * The loaded rows in the order they are shown. With a group, the groups follow the column's option
 * order (a choice) or the order they first appear in (any other column), over the loaded rows; rows
 * with no value in the column go last. The person's sort, when there is one, orders the rows inside
 * each group; empty values go last, a choice sorts by the order of its options. Without a group the
 * server's order stands.
 */
export function arrangeRows<
  R extends { readonly cells: Readonly<Record<string, unknown>> },
>(
  rows: readonly R[],
  state: ViewState,
  columns: readonly TableColumn[],
): readonly R[] {
  const group = state.group;
  if (group === null) return rows;
  const groupColumn = columns.find((c) => c.key === group);
  if (!groupColumn) return rows;
  const appeared = new Map<string, number>();
  for (const r of rows) {
    const v = groupValue(r.cells[group]);
    if (v !== null && !appeared.has(v)) appeared.set(v, appeared.size);
  }
  const groupRank = (r: R): number => {
    const v = groupValue(r.cells[group]);
    if (v === null) return Number.MAX_SAFE_INTEGER;
    if (groupColumn.type === "choice") {
      const at = groupColumn.options?.indexOf(v) ?? -1;
      if (at >= 0) return at;
      return (groupColumn.options?.length ?? 0) + (appeared.get(v) ?? 0);
    }
    return appeared.get(v) ?? 0;
  };
  const within = compareWithin(state, columns);
  // Array.prototype.sort is stable: rows the order does not tell apart keep the server's order.
  return [...rows].sort((a, b) => groupRank(a) - groupRank(b) || within(a, b));
}

/**
 * The person's sort as the order of two rows (0 without a sort): empty values go last, a choice
 * sorts by the order of its options.
 */
export function compareWithin(
  state: ViewState,
  columns: readonly TableColumn[],
): (
  a: { readonly cells: Readonly<Record<string, unknown>> },
  b: { readonly cells: Readonly<Record<string, unknown>> },
) => number {
  const sort = state.sort;
  const sorted = sort ? columns.find((c) => c.key === sort.key) : undefined;
  const sortColumn = sorted ? drawnColumn(sorted) : undefined;
  const rank = (v: unknown): number | string | null => {
    if (v === null || v === undefined || v === "") return null;
    if (sortColumn?.type === "choice")
      return (sortColumn.options?.indexOf(String(v)) ?? -1) + 1 || 99;
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (cellProblem(v)) return null;
    if (Array.isArray(v)) return groupValue(v)?.toLowerCase() ?? null;
    return String(v).toLowerCase();
  };
  return (a, b) => {
    if (!sort || !sortColumn) return 0;
    const x = rank(a.cells[sort.key]);
    const y = rank(b.cells[sort.key]);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const order = x < y ? -1 : x > y ? 1 : 0;
    return sort.desc ? -order : order;
  };
}
