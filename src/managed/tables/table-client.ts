/**
 * DG-585: what the table page reads. The table's definition comes from the document head's YAML
 * (columns and views); its rows come from the rows API of DG-584, one page at a time, never all at
 * once (`GET /api/v1/tables/{id}/rows`, at most 200 a page). The writes (`PATCH`, `POST`, `DELETE` on
 * the same address) go through the same transport: the session's CSRF token, one retry on a stale
 * token, and the error mapping of the managed client (`ManagedApiError`), plus what a 409
 * `cell-changed` says about each row. (`createManagedClient`'s own `send` is private to that
 * module, so this transport repeats its few lines; see the slice report.)
 */
import { parse } from "yaml";
import type { ColourRule } from "../../spec/table-colours.mjs";
import {
  ManagedApiError,
  isAbort,
  managedCodeMessage,
  type SourceAnswer,
} from "../client";
import { parseCsrfToken } from "../guards";
import { noteAuthRefusal } from "../session-end";
import { TABLE_LABELS } from "./labels";
import { askExposure, readExposures, type Exposure } from "./table-exposure";

export const ROWS_PAGE_SIZE = 100;
/** The most rows one page may ask for. */
export const ROWS_PAGE_MAX = 200;

export interface TableColumn {
  readonly key: string;
  readonly label: string;
  readonly type: string;
  /** The choices of a choice column. */
  readonly options?: readonly string[];
  /** DG-587: the workbook's list its choices come from. */
  readonly list?: string;
  /** "Only for us" (`internal: true`): left out of everything made for a customer. */
  readonly internal?: boolean;
  /** A number column's line at the bottom. */
  readonly total?: "sum" | "average";
  /** A formula column's formula, stored with column keys (`{days} * {rate}`). */
  readonly formula?: string;
  /** DG-586: the other table (`ws/<id>`) a link column points to, or a rollup adds up. */
  readonly table?: string;
  /** A link column that holds several rows in one cell. */
  readonly many?: boolean;
  /** A lookup: the link column it goes through, and the column it shows from there. */
  readonly via?: string;
  readonly column?: string;
  /** A rollup: the other table's link column that points here, what it does, and its condition. */
  readonly link?: string;
  readonly agg?: string;
  readonly where?: { readonly key: string; readonly value: string };
  /** What a link, lookup or rollup column shows, from the rows' first page (`withLinked`). */
  readonly shows?: LinkedColumn;
  /** A link column into a table this person cannot open: its cells cannot be changed. */
  readonly closed?: boolean;
  /** DG-588: the table's publication leaves this column out; its draft still shows it. */
  readonly leftOut?: boolean;
  /** Of a calculated column: whether it is a number, and the day what it reads was fixed. */
  readonly worked?: { readonly number: boolean; readonly asOf?: string };
  /** The authored width in pixels: where the column starts in the grid (DG-585 widths). */
  readonly width?: number;
}

export interface TableViewTab {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  /** The saved view's own conditions, in the view vocabulary (docs/table-format.md, Views). */
  readonly filters?: readonly {
    readonly key: string;
    readonly op: string;
    readonly value: string;
  }[];
  readonly sort?: { readonly key: string; readonly desc: boolean };
  readonly group?: string;
  readonly hidden?: readonly string[];
}

export interface TableDefinition {
  readonly title: string;
  readonly columns: readonly TableColumn[];
  readonly views: readonly TableViewTab[];
  /** DG-586: the colour rules, the same in every view; the first that holds decides. */
  readonly colours: readonly ColourRule[];
}

export interface TableRow {
  readonly id: string;
  readonly version: number;
  readonly cells: Readonly<Record<string, unknown>>;
  /**
   * DG-585: the row's place in the table (an exact decimal, as the server sends it). A row made
   * below another goes between it and the next; absent on servers that do not send it.
   */
  readonly position?: string;
  /** DG-590: only on a form answer, for somebody who sees the answers of this table. */
  readonly answer?: RowAnswer;
}

/** The form of an answer; null when this person may not open it. */
export type AnswerForm = { readonly id: string; readonly name: string } | null;

/** DG-590: who sent a form answer, when and through which form. */
export interface RowAnswer {
  readonly form: AnswerForm;
  /** Null where the form does not show names. */
  readonly by: { readonly id: string; readonly displayName: string } | null;
  /** When it was sent, as an ISO time. */
  readonly at: string;
}

export interface TableRowsPage {
  readonly rows: readonly TableRow[];
  readonly nextCursor: string | null;
  readonly marked: number;
  /** Columns the server cannot sort by here (newer servers; absent means none). */
  readonly unsortableColumns: readonly string[];
  /**
   * The display name of each person id in this page's person cells (never an email). An id that
   * is not here is a person no longer known; an older server sends none (read as empty).
   */
  readonly people: Readonly<Record<string, string>>;
  /**
   * DG-586: what each link, lookup and rollup column shows. The server sends it with the first
   * page only, so the page keeps the last one it was given.
   */
  readonly linkedColumns?: LinkedColumns;
  /** Columns whose values come from a table this person cannot open. */
  readonly hiddenColumns?: readonly string[];
  /** Link columns into a table this person cannot open. */
  readonly closedLinks?: readonly string[];
  /** DG-588: columns readers of the published table do not see (only its author is told). */
  readonly leftOut?: readonly string[];
  /** DG-588: when the rows of a fixed copy were taken; absent for a table with rows of its own. */
  readonly copiedAt?: string;
  /** DG-588: this person's request to publish the table, while it waits for approval. */
  readonly waitingRequest?: string;
  /**
   * DG-589: the table's last change number when these rows were read: a later change is laid over
   * them. Null from a server that does not send it; live changes then never start.
   */
  readonly changeSeq?: number | null;
}

/** What a linked column's cells hold: the type to draw, several or one, and the other table. */
export interface LinkedColumn {
  readonly type: string;
  readonly many: boolean;
  /** The choices of a looked-up choice, whose order gives the colours. */
  readonly options?: readonly string[];
  readonly table?: { readonly id: string; readonly title: string };
  /** DG-588: fixed when the table was published: the values are of this moment. */
  readonly asOf?: string;
}
export type LinkedColumns = Readonly<Record<string, LinkedColumn>>;

const asText = (value: unknown): string =>
  typeof value === "string" ? value : "";
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** What a link, a lookup and a rollup column say beyond their name (DG-586). */
function linkParts(c: Record<string, unknown> | null): Partial<TableColumn> {
  const where = record(c?.where);
  const whereKey = asText(where?.key);
  const parts: Record<string, unknown> = {};
  for (const name of ["table", "via", "column", "link", "agg"] as const) {
    const value = asText(c?.[name]);
    if (value !== "") parts[name] = value;
  }
  if (c?.many === true) parts.many = true;
  if (whereKey !== "")
    parts.where = { key: whereKey, value: String(where?.value ?? "") };
  return parts;
}

/** The colour rules of a stored table; one this page cannot read is left out. */
function readColours(value: unknown): ColourRule[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): ColourRule[] => {
    const r = record(entry);
    const key = asText(r?.key);
    const op = asText(r?.op);
    const tone = asText(r?.tone);
    if (key === "" || op === "" || tone === "") return [];
    return [
      {
        key,
        op,
        ...(r?.value === undefined || r.value === null
          ? {}
          : { value: String(r.value) }),
        tone: tone as ColourRule["tone"],
        scope: r?.scope === "cell" ? "cell" : "row",
      },
    ];
  });
}

/** The columns and views of a stored table, read leniently: the server has already checked it. */
export function readTableDefinition(text: string): TableDefinition | null {
  let root: unknown;
  try {
    root = parse(text);
  } catch {
    return null;
  }
  const head = record(root);
  if (!head || !Array.isArray(head.columns)) return null;
  const columns: TableColumn[] = [];
  for (const entry of head.columns) {
    const c = record(entry);
    const key = asText(c?.key);
    if (key === "") continue;
    const options = Array.isArray(c?.options)
      ? c.options.filter((o): o is string => typeof o === "string")
      : null;
    columns.push({
      key,
      label: asText(c?.label) || key,
      type: asText(c?.type) || "text",
      ...(options ? { options } : {}),
      ...(typeof c?.list === "string" ? { list: c.list } : {}),
      ...(c?.internal === true ? { internal: true } : {}),
      ...(c?.total === "sum" || c?.total === "average"
        ? { total: c.total }
        : {}),
      ...(typeof c?.formula === "string" ? { formula: c.formula } : {}),
      ...linkParts(c),
      ...(Number.isInteger(c?.width) ? { width: c?.width as number } : {}),
    });
  }
  const views: TableViewTab[] = [];
  if (Array.isArray(head.views))
    for (const entry of head.views) {
      const v = record(entry);
      const id = asText(v?.id);
      if (id === "") continue;
      const filters = Array.isArray(v?.filters)
        ? v.filters.flatMap((f: unknown) => {
            const item = record(f);
            const key = asText(item?.key);
            const op = asText(item?.op);
            return key === "" || op === ""
              ? []
              : [
                  {
                    key,
                    op,
                    value:
                      item?.value === undefined || item.value === null
                        ? ""
                        : String(item.value),
                  },
                ];
          })
        : [];
      const sort = record(v?.sort);
      const sortKey = asText(sort?.key);
      const group = asText(v?.group);
      const hidden = Array.isArray(v?.hidden)
        ? v.hidden.filter((k: unknown): k is string => typeof k === "string")
        : [];
      views.push({
        id,
        name: asText(v?.name) || id,
        kind: asText(v?.kind) || "grid",
        filters,
        ...(sortKey === ""
          ? {}
          : { sort: { key: sortKey, desc: sort?.desc === true } }),
        ...(group === "" ? {} : { group }),
        hidden,
      });
    }
  return {
    title: asText(head.title) || TABLE_LABELS.untitled,
    columns,
    views,
    colours: readColours(head.colours),
  };
}

/** The view to show: the picked one while the definition still has it, else the first. */
export function resolveView(
  views: readonly TableViewTab[],
  picked: string | null,
): string | null {
  return views.some((v) => v.id === picked) ? picked : (views[0]?.id ?? null);
}

/** The person's own conditions on a page request: `filter` is the JSON text, `sort` is `key` or `-key`. */
export interface RowsQuery {
  readonly filter?: string | null;
  readonly sort?: string | null;
}

/** The address of one page of rows. */
export function rowsPageAddress(
  tableId: string,
  view: string | null,
  after: string | null,
  limit = ROWS_PAGE_SIZE,
  extra: RowsQuery = {},
): string {
  const query = new URLSearchParams({ limit: String(limit) });
  if (view !== null) query.set("view", view);
  if (extra.filter) query.set("filter", extra.filter);
  if (extra.sort) query.set("sort", extra.sort);
  if (after !== null) query.set("after", after);
  return `/api/v1/tables/${encodeURIComponent(tableId)}/rows?${query}`;
}

function readForm(value: unknown): AnswerForm {
  const form = record(value);
  return form && typeof form.id === "string" && typeof form.name === "string"
    ? { id: form.id, name: form.name }
    : null;
}

function readAnswer(value: unknown): RowAnswer | null {
  const answer = record(value);
  if (!answer || typeof answer.at !== "string") return null;
  const by = record(answer.by);
  return {
    form: readForm(answer.form),
    by:
      by && typeof by.id === "string" && typeof by.displayName === "string"
        ? { id: by.id, displayName: by.displayName }
        : null,
    at: answer.at,
  };
}

/**
 * Who made a change, as the history answers it: a person, or (DG-590) the form whose answers do
 * not show names. Null when the answer names neither.
 */
function readAuthor(
  entry: Record<string, unknown>,
): Pick<RowChange, "actor" | "through"> | null {
  if (typeof entry.actor === "string") return { actor: entry.actor };
  const through = record(entry.through);
  return entry.actor === null && through
    ? { actor: null, through: { form: readForm(through.form) } }
    : null;
}

function readPage(body: unknown): TableRowsPage {
  const page = record(body);
  if (!page || !Array.isArray(page.rows)) throw new Error("invalid-page");
  const rows: TableRow[] = [];
  for (const entry of page.rows) {
    const r = record(entry);
    const cells = record(r?.cells);
    if (!r || typeof r.id !== "string" || !cells)
      throw new Error("invalid-page");
    const answer = readAnswer(r.answer);
    rows.push({
      id: r.id,
      version: typeof r.version === "number" ? r.version : 1,
      cells,
      ...(typeof r.position === "string" ? { position: r.position } : {}),
      ...(answer ? { answer } : {}),
    });
  }
  return {
    rows,
    nextCursor: typeof page.nextCursor === "string" ? page.nextCursor : null,
    marked: typeof page.marked === "number" ? page.marked : 0,
    unsortableColumns: Array.isArray(page.unsortableColumns)
      ? page.unsortableColumns.filter(
          (k: unknown): k is string => typeof k === "string",
        )
      : [],
    people: readPeople(page.people),
    ...(record(page.linkedColumns)
      ? { linkedColumns: readLinkedColumns(page.linkedColumns) }
      : {}),
    ...(Array.isArray(page.hiddenColumns)
      ? { hiddenColumns: texts(page.hiddenColumns) }
      : {}),
    ...(Array.isArray(page.closedLinks)
      ? { closedLinks: texts(page.closedLinks) }
      : {}),
    ...(Array.isArray(page.leftOut) ? { leftOut: texts(page.leftOut) } : {}),
    ...(typeof page.copiedAt === "string" ? { copiedAt: page.copiedAt } : {}),
    ...(typeof page.waitingRequest === "string"
      ? { waitingRequest: page.waitingRequest }
      : {}),
    changeSeq: Number.isSafeInteger(page.changeSeq)
      ? (page.changeSeq as number)
      : null,
  };
}

const texts = (list: readonly unknown[]): string[] =>
  list.filter((item): item is string => typeof item === "string");

function readTableRef(value: unknown): { id: string; title: string } | null {
  const t = record(value);
  const id = asText(t?.id);
  return id === "" ? null : { id, title: asText(t?.title) };
}

function readLinkedColumns(value: unknown): LinkedColumns {
  const out: Record<string, LinkedColumn> = {};
  for (const [key, entry] of Object.entries(record(value) ?? {})) {
    const c = record(entry);
    if (!c) continue;
    const table = readTableRef(c.table);
    out[key] = {
      type: asText(c.type) || "text",
      many: c.many === true,
      ...(Array.isArray(c.options) ? { options: texts(c.options) } : {}),
      ...(table ? { table } : {}),
      ...(typeof c.asOf === "string" ? { asOf: c.asOf } : {}),
    };
  }
  return out;
}

/**
 * The `people` map of a rows page: person id to display name, names only. Missing or broken reads
 * as empty, so every person cell then says "Unknown person". (A query answer grouped by a person
 * column carries the map too, but this client asks the query for counts only, never with
 * `groupBy`; group headings name people from the loaded rows, whose pages carry the map.)
 */
export function readPeople(value: unknown): Readonly<Record<string, string>> {
  const people: Record<string, string> = {};
  const map = record(value);
  if (!map) return people;
  for (const [id, name] of Object.entries(map))
    if (typeof name === "string" && name.trim() !== "") people[id] = name;
  return people;
}

/** One row the server answers a stale write with (409 `cell-changed`). */
export interface ConflictRow {
  readonly id: string;
  /** False when the row is gone. */
  readonly found: boolean;
  readonly version: number;
  /** The current value of each cell the caller sent (null: empty). */
  readonly cells: Readonly<Record<string, unknown>>;
  /** Who wrote each of those cells last (a subject id), when the server named one. */
  readonly authors: Readonly<Record<string, string | null>>;
  /**
   * Who changed the row last (a subject id): a refused delete names the row's last author here,
   * with no cells; null when the server named no one.
   */
  readonly updatedBy: string | null;
}

/** A refused table request: the managed client's error plus what a 409 says about each row. */
export class TableApiError extends ManagedApiError {
  constructor(
    status: number,
    code: string,
    message: string,
    requestId: string | null,
    readonly rows: readonly ConflictRow[] = [],
    /** The column a refusal names (`unknown-column`, `too-large-to-sort`, `hidden-source`). */
    readonly key: string | null = null,
    /** An undelete's refused rows, each with its reason (`not-deleted`: live, expired, unknown). */
    readonly refused: readonly RefusedRow[] = [],
    /** What everyone in Public would see newly (`needs-confirmation`). */
    readonly shows: readonly Exposure[] = [],
  ) {
    super(status, code, message, requestId);
    this.name = "TableApiError";
  }
}

/** A row an undelete refused (`409 not-deleted`), with why. */
export interface RefusedRow {
  readonly rowId: string;
  readonly reason: string;
}

function readRefused(body: unknown): RefusedRow[] {
  const list = record(body)?.rows;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry: unknown) => {
    const r = record(entry);
    return r && typeof r.rowId === "string" && typeof r.reason === "string"
      ? [{ rowId: r.rowId, reason: r.reason }]
      : [];
  });
}

/** A refusal of a table request, by its name (the same class may be loaded twice by a bundler). */
export function isTableApiError(error: unknown): error is TableApiError {
  return error instanceof Error && error.name === "TableApiError";
}

function readConflicts(body: unknown): ConflictRow[] {
  const list = record(body)?.rows;
  if (!Array.isArray(list)) return [];
  const rows: ConflictRow[] = [];
  for (const entry of list) {
    const r = record(entry);
    if (!r || typeof r.id !== "string") continue;
    const authors: Record<string, string | null> = {};
    for (const [key, author] of Object.entries(record(r.authors) ?? {}) as [
      string,
      unknown,
    ][]) {
      const actor = record(author)?.actor;
      authors[key] = typeof actor === "string" ? actor : null;
    }
    rows.push({
      id: r.id,
      found: r.found !== false,
      version: typeof r.version === "number" ? r.version : 0,
      cells: record(r.cells) ?? {},
      authors,
      updatedBy: typeof r.updatedBy === "string" ? r.updatedBy : null,
    });
  }
  return rows;
}

export interface TableTransport {
  /** A read: the parsed JSON body, or a `TableApiError`. */
  read(path: string, signal?: AbortSignal): Promise<unknown>;
  /**
   * A write with the CSRF token: the parsed JSON body, or a `TableApiError`. `etag`: the version
   * of the document it changes (`If-Match`), for the writes that ask for one.
   */
  command(
    method: "POST" | "PATCH" | "DELETE",
    path: string,
    body: unknown,
    signal?: AbortSignal,
    etag?: string,
  ): Promise<unknown>;
}

export function createTableTransport(
  fetcher: typeof fetch = (...a) => globalThis.fetch(...a),
): TableTransport {
  let csrf: Promise<string> | null = null;

  async function send(path: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await fetcher(path, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new TableApiError(
        0,
        "network",
        managedCodeMessage("network"),
        null,
      );
    }
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return body;
    const head = record(body);
    const code =
      typeof head?.code === "string"
        ? head.code
        : response.status === 401
          ? "authentication-required"
          : "service-unavailable";
    const error = new TableApiError(
      response.status,
      code,
      typeof head?.error === "string" ? head.error : response.statusText,
      typeof head?.requestId === "string" ? head.requestId : null,
      code === "cell-changed" ? readConflicts(body) : [],
      typeof head?.key === "string" ? head.key : null,
      code === "not-deleted" ? readRefused(body) : [],
      code === "needs-confirmation" ? readExposures(head?.shows) : [],
    );
    // A session that ended goes to the sign-in screen, once per page.
    noteAuthRefusal(error.status, error.code);
    throw error;
  }

  const token = (): Promise<string> => {
    csrf ??= send("/api/auth/csrf", {})
      .then(parseCsrfToken)
      .catch((error: unknown) => {
        csrf = null;
        throw error;
      });
    return csrf;
  };

  return {
    read: (path, signal) => send(path, { signal }),
    async command(method, path, body, signal, etag) {
      const attempt = async () =>
        send(path, {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": await token(),
            ...(etag === undefined ? {} : { "If-Match": etag }),
          },
          body: JSON.stringify(body),
          signal,
        });
      try {
        return await attempt();
      } catch (error) {
        if (error instanceof ManagedApiError && error.code === "csrf-invalid") {
          csrf = null;
          return attempt();
        }
        throw error;
      }
    },
  };
}

let shared: TableTransport | null = null;
/** The page's one transport (one CSRF token for all its writes). */
export function tableTransport(): TableTransport {
  shared ??= createTableTransport();
  return shared;
}

/** Reads one page. A refusal or a broken answer throws a `ManagedApiError`. */
export async function fetchRowsPage(
  tableId: string,
  options: {
    readonly view: string | null;
    readonly after: string | null;
    readonly limit?: number;
    readonly filter?: string | null;
    readonly sort?: string | null;
    readonly signal?: AbortSignal;
    readonly fetcher?: typeof fetch;
    readonly transport?: TableTransport;
  },
): Promise<TableRowsPage> {
  const transport =
    options.transport ??
    (options.fetcher
      ? createTableTransport(options.fetcher)
      : tableTransport());
  return readPage(
    await transport.read(
      rowsPageAddress(tableId, options.view, options.after, options.limit, {
        filter: options.filter,
        sort: options.sort,
      }),
      options.signal,
    ),
  );
}

/**
 * DG-585 (gap G1): the most row ids one `GET …/rows?ids=` names (the server's `ROWS_BY_ID_MAX`;
 * the ids ride in the request target, which the server caps at 4096 characters).
 */
export const ROWS_BY_ID_MAX = 100;

/**
 * DG-585: the most chunk reads `fetchRowsByIds` has open at once. A formula over every row
 * (ALLROWS) re-reads every loaded row after each edit, so 1,000 loaded rows are 10 reads; one
 * after another they took ten round trips, four at once take three.
 */
export const ROWS_BY_ID_PARALLEL = 4;

/**
 * DG-585 (gap G1): the rows named, read again (`GET …/rows?ids=a,b,…`), in chunks of at most
 * `ROWS_BY_ID_MAX`, up to `ROWS_BY_ID_PARALLEL` reads at once, answers joined in chunk order. A
 * failed read fails the whole call, and no further chunk starts after it. A row the person may not
 * see, or one deleted, is left out by the server. A write answers only `{id, version}`, so the
 * editor reads the rows it wrote this way to show their formula cells. No ids reads nothing.
 */
export async function fetchRowsByIds(
  tableId: string,
  ids: readonly string[],
  options: {
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  } = {},
): Promise<TableRowsPage> {
  const transport = options.transport ?? tableTransport();
  const unique = [...new Set(ids)];
  const lists: string[] = [];
  // Commas stay plain: an encoded comma would take three characters of the request target.
  for (let i = 0; i < unique.length; i += ROWS_BY_ID_MAX) {
    lists.push(
      unique
        .slice(i, i + ROWS_BY_ID_MAX)
        .map(encodeURIComponent)
        .join(","),
    );
  }
  const pages: TableRowsPage[] = new Array(lists.length);
  let next = 0;
  let failed = false;
  const reader = async () => {
    while (!failed && next < lists.length) {
      const at = next++;
      try {
        pages[at] = readPage(
          await transport.read(
            `${rowsAddress(tableId)}?ids=${lists[at]}`,
            options.signal,
          ),
        );
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(ROWS_BY_ID_PARALLEL, lists.length) }, reader),
  );
  const rows: TableRow[] = [];
  const people: Record<string, string> = {};
  for (const page of pages) {
    rows.push(...page.rows);
    Object.assign(people, page.people);
  }
  const marked = pages.at(-1)?.marked ?? 0;
  return { rows, nextCursor: null, marked, unsortableColumns: [], people };
}

/** One condition in the API's words (`is`, `is-not`, `contains`, `lt`, `gt`, `empty`). */
export interface ApiCondition {
  readonly key: string;
  readonly op: string;
  readonly value?: string | number | boolean;
}

const rowsAddress = (tableId: string) =>
  `/api/v1/tables/${encodeURIComponent(tableId)}/rows`;

/** The number of rows the view holds, counted by the server (`POST …/rows/query`). */
export async function fetchRowCount(
  tableId: string,
  options: {
    readonly view: string | null;
    /** The API filter (`[{key, op, value?}]`), the same one the page request carries. */
    readonly filter?: readonly ApiCondition[];
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  },
): Promise<number> {
  const transport = options.transport ?? tableTransport();
  const body: { view?: string; filter?: readonly ApiCondition[] } = {};
  if (options.view !== null) body.view = options.view;
  if (options.filter && options.filter.length > 0) body.filter = options.filter;
  const answer = record(
    await transport.command(
      "POST",
      `${rowsAddress(tableId)}/query`,
      body,
      options.signal,
    ),
  );
  if (!answer || typeof answer.count !== "number")
    throw new Error("invalid-count");
  return answer.count;
}

/**
 * DG-585: one column's sum over the whole view, summed by the server (`POST …/rows/query` with
 * `sum`): `{total, n, marked}`, where `n` is the values counted and `marked` those left out.
 */
export async function fetchColumnSum(
  tableId: string,
  options: {
    readonly view: string | null;
    readonly filter?: readonly ApiCondition[];
    readonly sum: string;
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  },
): Promise<{ total: number; n: number; marked: number }> {
  const transport = options.transport ?? tableTransport();
  const body: {
    view?: string;
    filter?: readonly ApiCondition[];
    sum: string;
  } = { sum: options.sum };
  if (options.view !== null) body.view = options.view;
  if (options.filter && options.filter.length > 0) body.filter = options.filter;
  const answer = record(
    await transport.command(
      "POST",
      `${rowsAddress(tableId)}/query`,
      body,
      options.signal,
    ),
  );
  const sum = record(answer?.sum);
  if (
    !sum ||
    typeof sum.total !== "number" ||
    typeof sum.n !== "number" ||
    typeof sum.marked !== "number"
  )
    throw new Error("invalid-sum");
  return { total: sum.total, n: sum.n, marked: sum.marked };
}

/** DG-585: one person a person cell can name; `email` is the stored sign-in address or null. */
export interface TablePerson {
  readonly id: string;
  readonly displayName: string;
  readonly email: string | null;
}

/**
 * DG-585: the people whose name or sign-in address holds `q` (2 to 100
 * characters), at most 20, for someone who may change the table's rows
 * (`GET …/people?q=`). A refusal throws a `TableApiError`, a broken answer an
 * `Error`.
 */
export async function searchTablePeople(
  tableId: string,
  q: string,
  options: {
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  } = {},
): Promise<TablePerson[]> {
  const transport = options.transport ?? tableTransport();
  const answer = record(
    await transport.read(
      `/api/v1/tables/${encodeURIComponent(tableId)}/people?${new URLSearchParams({ q }).toString()}`,
      options.signal,
    ),
  );
  if (!answer || !Array.isArray(answer.people))
    throw new Error("invalid-people");
  return (answer.people as unknown[]).map((item): TablePerson => {
    const p = record(item);
    const id = p?.id;
    const displayName = p?.displayName;
    const email = p?.email;
    if (
      typeof id !== "string" ||
      typeof displayName !== "string" ||
      (email !== null && typeof email !== "string")
    )
      throw new Error("invalid-people");
    return { id, displayName, email };
  });
}

/** DG-586: an offer to connect a column whose words are names of rows in another table. */
export interface TableOffer {
  /** The column here. */
  readonly key: string;
  readonly table: { readonly id: string; readonly title: string };
  /** How many of the column's different words are rows there, of how many. */
  readonly found: number;
  readonly of: number;
  /** Words with no row there (the first few), with the nearest name when one is close. */
  readonly left: readonly { readonly text: string; readonly near?: string }[];
  readonly leftCount: number;
  /** Names of columns there that could be shown here afterwards. */
  readonly shows: readonly string[];
}

/** The offers for this table (`GET …/offers`); none for a reader. */
export async function fetchTableOffers(
  tableId: string,
  options: {
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  } = {},
): Promise<TableOffer[]> {
  return readOffers(
    `/api/v1/tables/${encodeURIComponent(tableId)}/offers`,
    options,
  );
}

async function readOffers(
  path: string,
  options: {
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  },
): Promise<TableOffer[]> {
  const transport = options.transport ?? tableTransport();
  const answer = record(await transport.read(path, options.signal));
  if (!answer || !Array.isArray(answer.offers))
    throw new Error("invalid-offers");
  return (answer.offers as unknown[]).flatMap((item): TableOffer[] => {
    const o = record(item);
    const key = asText(o?.key);
    const table = readTableRef(o?.table);
    if (!o || key === "" || !table) return [];
    const left = (Array.isArray(o.left) ? o.left : []).flatMap(
      (entry: unknown) => {
        const l = record(entry);
        const text = asText(l?.text);
        const near = asText(l?.near);
        return text === "" ? [] : [{ text, ...(near ? { near } : {}) }];
      },
    );
    return [
      {
        key,
        table,
        found: Number(o.found) || 0,
        of: Number(o.of) || 0,
        left,
        leftCount: Number(o.leftCount) || left.length,
        shows: (Array.isArray(o.shows) ? o.shows : []).filter(
          (s: unknown): s is string => typeof s === "string",
        ),
      },
    ];
  });
}

/**
 * What connecting the column `key` to the table `table` would find (`GET …/offers?key&table`);
 * null when there is nothing to say: no words in the column, or a table that cannot be read.
 */
export async function fetchTableFit(
  tableId: string,
  key: string,
  table: string,
  options: {
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  } = {},
): Promise<TableOffer | null> {
  const [fit] = await readOffers(
    `/api/v1/tables/${encodeURIComponent(tableId)}/offers?${new URLSearchParams({ key, table })}`,
    options,
  );
  return fit ?? null;
}

/** DG-586: a column of another table that links to this one, and the rows that name one row here. */
export interface LinkingColumn {
  readonly table: { readonly id: string; readonly title: string };
  /** DG-593: a draft's published table, when it links here too: an "Add up" column may name either. */
  readonly publishedTableId?: string;
  readonly key: string;
  readonly label: string;
  /** What that table has to add up. */
  readonly columns: readonly TableColumn[];
  /** With a row asked for: how many rows there link to it, and the first of them by name. */
  readonly count: number;
  readonly rows: readonly { readonly id: string; readonly name: string }[];
}

/**
 * The columns of other tables that link here (`GET …/linking-columns`), and with `rowId` the rows
 * there that link to that row. Tables closed to this person are not among them.
 */
export async function fetchLinkingColumns(
  tableId: string,
  options: {
    readonly rowId?: string;
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  } = {},
): Promise<LinkingColumn[]> {
  const transport = options.transport ?? tableTransport();
  const query =
    options.rowId === undefined
      ? ""
      : `?${new URLSearchParams({ row: options.rowId }).toString()}`;
  const answer = record(
    await transport.read(
      `/api/v1/tables/${encodeURIComponent(tableId)}/linking-columns${query}`,
      options.signal,
    ),
  );
  if (!answer || !Array.isArray(answer.links)) throw new Error("invalid-links");
  return (answer.links as unknown[]).flatMap((item): LinkingColumn[] => {
    const l = record(item);
    const table = readTableRef(l?.table);
    const key = asText(l?.key);
    if (!l || !table || key === "") return [];
    const published = asText(l.publishedTableId);
    const rows = (Array.isArray(l.rows) ? l.rows : []).flatMap(
      (entry: unknown) => {
        const r = record(entry);
        const id = asText(r?.id);
        return id === "" ? [] : [{ id, name: asText(r?.name) }];
      },
    );
    return [
      {
        table,
        ...(published === "" ? {} : { publishedTableId: published }),
        key,
        label: asText(l.label) || key,
        columns: (Array.isArray(l.columns) ? l.columns : []).flatMap(
          (entry: unknown): TableColumn[] => {
            const c = record(entry);
            const columnKey = asText(c?.key);
            if (!c || columnKey === "") return [];
            return [
              {
                key: columnKey,
                label: asText(c.label) || columnKey,
                type: asText(c.type) || "text",
                ...(Array.isArray(c.options)
                  ? { options: texts(c.options) }
                  : {}),
              },
            ];
          },
        ),
        count: Number(l.count) || rows.length,
        rows,
      },
    ];
  });
}

/** DG-588: how a table's rows go into Public: the table itself, or a fixed copy. */
export type PublishWay = "move" | "copy";

/** DG-593: a column that showing a table leaves empty, said in one sentence. */
export interface ColumnNote {
  /** Null, as is the label, for a column marked only for us. */
  readonly key: string | null;
  readonly label: string | null;
  readonly message: string;
}

/** DG-588: a table shown here that the new readers may not open, and what may be answered. */
export interface PublishSource {
  readonly documentId: string;
  /** Null for a table this person cannot open. */
  readonly title: string | null;
  readonly mine: boolean;
  /** `numbers`: only added up here, so none of its rows would show. */
  readonly kind: "rows" | "numbers";
  readonly columns: readonly string[];
  readonly usedRows: number;
  readonly rowCount: number | null;
  /** DG-593: the day of the fixed copy its values are read from; absent when they are today's. */
  readonly asOf?: string;
  readonly sourceColumns: readonly string[];
  readonly shownColumns: readonly string[];
  readonly answers: readonly SourceAnswer[];
  readonly before: SourceAnswer | null;
  /** What showing it would leave empty; none for most tables. */
  readonly notes: readonly ColumnNote[];
  /** DG-593: why values of different days cannot be shown, and the ways out; null otherwise. */
  readonly notShown: string | null;
}

export interface PublishPlan {
  readonly documentId: string;
  readonly title: string;
  /** How many tables a workbook goes with; null for a table itself. */
  readonly tables: number | null;
  /** Tables deleted here since, which leave Public with this change. */
  readonly gone: number;
  readonly rowCount: number;
  readonly privateAnswers: number;
  /** Null for a change to someone else's table, which carries no rows. */
  readonly way: PublishWay | null;
  readonly ways: readonly PublishWay[];
  /** Where it is in Public now, and what taking it back changes; null while it is not there. */
  readonly inPublic: TableInPublic | null;
  readonly sources: readonly PublishSource[];
}

export interface TableInPublic {
  readonly documentId: string;
  readonly etag: string;
  /** Tables whose shown rows leave Public with it, by title; null for a closed title. */
  readonly shows: readonly (string | null)[];
  /** Tables published along with it, which stay. */
  readonly stays: readonly (string | null)[];
  readonly usedBy: readonly { documentId: string; title: string }[];
}

/** What a request to publish a table shows its reviewer; null for any other request. */
export interface ProposalTable {
  readonly rows: PublishWay;
  /** How many tables a workbook goes with; null for a table itself. */
  readonly tables: number | null;
  readonly rowCount: number;
  readonly rowsChanged: number;
  readonly sources: readonly {
    readonly documentId: string;
    readonly title: string | null;
    readonly answer: SourceAnswer;
    readonly rowCount: number | null;
    /** DG-593: the day of the older fixed copy its values are from; absent when they were fixed at sending. */
    readonly asOf?: string;
    readonly columns: readonly string[];
    /** What its copy leaves empty, as it was when the request was sent. */
    readonly notes: readonly ColumnNote[];
  }[];
}

interface PublishReadOptions {
  readonly signal?: AbortSignal;
  readonly transport?: TableTransport;
}

const SOURCE_ANSWERS: readonly SourceAnswer[] = [
  "show",
  "leave-out",
  "publish",
];
const asAnswer = (value: unknown): SourceAnswer | null =>
  SOURCE_ANSWERS.find((answer) => answer === value) ?? null;
const asWay = (value: unknown): PublishWay | null =>
  value === "move" || value === "copy" ? value : null;
const listOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : [];

const asNotes = (value: unknown): readonly ColumnNote[] =>
  listOf(value).flatMap((one) => {
    const note = record(one);
    const message = asText(note?.message);
    return message === ""
      ? []
      : [
          {
            key: asText(note?.key) || null,
            label: asText(note?.label) || null,
            message,
          },
        ];
  });

/** `asOf` of a source, when it has one. A day that cannot be read must never pass for today. */
function fixedOn(source: Record<string, unknown>, code: string) {
  if (source.asOf == null) return {};
  const asOf = asText(source.asOf);
  if (Number.isNaN(Date.parse(asOf))) throw new Error(code);
  return { asOf };
}

function asInPublic(value: unknown): TableInPublic | null {
  const at = record(value);
  if (!at) return null;
  const documentId = asText(at.documentId);
  const etag = asText(at.etag);
  if (documentId === "" || etag === "") throw new Error("invalid-publish-plan");
  const titles = (list: unknown) =>
    listOf(list).map((title) => asText(title) || null);
  return {
    documentId,
    etag,
    shows: titles(at.shows),
    stays: titles(at.stays),
    usedBy: listOf(at.usedBy).flatMap((one) => {
      const table = record(one);
      return table
        ? [{ documentId: asText(table.documentId), title: asText(table.title) }]
        : [];
    }),
  };
}

/** What sending a table for review asks first (`GET …/publish-plan`); it sends nothing. */
export async function fetchPublishPlan(
  tableId: string,
  options: PublishReadOptions = {},
): Promise<PublishPlan> {
  const answer = record(
    await (options.transport ?? tableTransport()).read(
      `/api/v1/tables/${encodeURIComponent(tableId)}/publish-plan`,
      options.signal,
    ),
  );
  if (!answer || !Array.isArray(answer.sources))
    throw new Error("invalid-publish-plan");
  return {
    documentId: asText(answer.documentId),
    title: asText(answer.title),
    tables: typeof answer.tables === "number" ? answer.tables : null,
    gone: Number(answer.gone) || 0,
    rowCount: Number(answer.rowCount) || 0,
    privateAnswers: Number(answer.privateAnswers) || 0,
    way: asWay(answer.way),
    ways: listOf(answer.ways).flatMap((way) => asWay(way) ?? []),
    inPublic: asInPublic(answer.inPublic),
    sources: answer.sources.map((entry: unknown): PublishSource => {
      const source = record(entry);
      const documentId = asText(source?.documentId);
      // A question the page cannot read must never go unasked.
      if (!source || documentId === "") throw new Error("invalid-publish-plan");
      return {
        documentId,
        title: asText(source.title) || null,
        mine: source.mine === true,
        kind: source.kind === "numbers" ? "numbers" : "rows",
        columns: texts(listOf(source.columns)),
        usedRows: Number(source.usedRows) || 0,
        rowCount: typeof source.rowCount === "number" ? source.rowCount : null,
        ...fixedOn(source, "invalid-publish-plan"),
        sourceColumns: texts(listOf(source.sourceColumns)),
        shownColumns: texts(listOf(source.shownColumns)),
        answers: listOf(source.answers).flatMap((one) => asAnswer(one) ?? []),
        before: asAnswer(source.before),
        notes: asNotes(source.notes),
        notShown: asText(source.notShown) || null,
      };
    }),
  };
}

/** The table a request publishes, as its reviewer needs it (`GET /proposals/{id}/table`). */
export async function fetchProposalTable(
  proposalId: string,
  options: PublishReadOptions = {},
): Promise<ProposalTable | null> {
  const answer = record(
    await (options.transport ?? tableTransport()).read(
      `/api/v1/proposals/${encodeURIComponent(proposalId)}/table`,
      options.signal,
    ),
  );
  if (!answer) throw new Error("invalid-proposal-table");
  if (answer.table === null) return null;
  const table = record(answer.table);
  const rows = asWay(table?.rows);
  if (!table || !rows) throw new Error("invalid-proposal-table");
  return {
    rows,
    tables: typeof table.tables === "number" ? table.tables : null,
    rowCount: Number(table.rowCount) || 0,
    rowsChanged: Number(table.rowsChanged) || 0,
    sources: listOf(table.sources).map((entry) => {
      const source = record(entry);
      const given = asAnswer(source?.answer);
      if (!source || !given) throw new Error("invalid-proposal-table");
      return {
        documentId: asText(source.documentId),
        title: asText(source.title) || null,
        answer: given,
        rowCount: typeof source.rowCount === "number" ? source.rowCount : null,
        ...fixedOn(source, "invalid-proposal-table"),
        columns: texts(listOf(source.columns)),
        notes: asNotes(source.notes),
      };
    }),
  };
}

/** "Don't ask again" for one column and one other table; it holds for everyone. */
export async function dismissTableOffer(
  tableId: string,
  offer: { readonly key: string; readonly table: string },
  transport: TableTransport = tableTransport(),
): Promise<void> {
  await transport.command(
    "POST",
    `/api/v1/tables/${encodeURIComponent(tableId)}/offers/dismiss`,
    { key: offer.key, table: offer.table },
  );
}

/**
 * One row to change: its id, the version the writer read, and the cells that change (null clears),
 * or its place (DG-585 row move): `after` is the id of the row it goes right after in the table's
 * own order, null to put it first. At least one of the two is sent; the rights are a cell change's.
 */
export type RowPatch =
  | {
      readonly rowId: string;
      readonly version: number;
      readonly cells: Readonly<Record<string, unknown>>;
      readonly after?: string | null;
    }
  | {
      readonly rowId: string;
      readonly version: number;
      readonly cells?: Readonly<Record<string, unknown>>;
      readonly after: string | null;
    };

/**
 * DG-588: a write that would show rows of the person's private table in Public asks once, and
 * goes again with their yes. Without it the refusal stands: nothing was saved.
 */
async function asking(
  send: (confirmed: { readonly confirm?: true }) => Promise<unknown>,
): Promise<unknown> {
  try {
    return await send({});
  } catch (error) {
    if (!isTableApiError(error) || error.shows.length === 0) throw error;
    if (!(await askExposure(error.shows))) throw error;
    return send({ confirm: true });
  }
}

/** `PATCH`: the new version of each row written. A stale row is a `TableApiError` with `rows`. */
export async function patchRows(
  tableId: string,
  rows: readonly RowPatch[],
  transport: TableTransport = tableTransport(),
): Promise<ReadonlyMap<string, number>> {
  const answer = record(
    await asking((yes) =>
      transport.command("PATCH", rowsAddress(tableId), { rows, ...yes }),
    ),
  );
  const versions = new Map<string, number>();
  for (const entry of Array.isArray(answer?.rows) ? answer.rows : []) {
    const r = record(entry);
    if (r && typeof r.id === "string" && typeof r.version === "number")
      versions.set(r.id, r.version);
  }
  return versions;
}

/**
 * `POST`: the rows made, each with its id, first version and (from servers that send it) its
 * position. A row given a `position` goes there; without one it goes after the last row.
 */
export async function createRows(
  tableId: string,
  rows: readonly {
    readonly cells: Readonly<Record<string, unknown>>;
    readonly position?: string;
  }[],
  transport: TableTransport = tableTransport(),
): Promise<
  readonly {
    readonly id: string;
    readonly version: number;
    readonly position?: string;
  }[]
> {
  const answer = record(
    await asking((yes) =>
      transport.command("POST", rowsAddress(tableId), { rows, ...yes }),
    ),
  );
  const made: { id: string; version: number; position?: string }[] = [];
  for (const entry of Array.isArray(answer?.rows) ? answer.rows : []) {
    const r = record(entry);
    if (r && typeof r.id === "string")
      made.push({
        id: r.id,
        version: typeof r.version === "number" ? r.version : 1,
        ...(typeof r.position === "string" ? { position: r.position } : {}),
      });
  }
  return made;
}

/**
 * `DELETE`: removes rows (the undo of a row made by typing). Answers how many rows of tables this
 * person can open still name one of them (DG-586).
 */
export async function deleteRows(
  tableId: string,
  rows: readonly { readonly rowId: string; readonly version?: number }[],
  transport: TableTransport = tableTransport(),
): Promise<number> {
  const answer = record(
    await transport.command("DELETE", rowsAddress(tableId), { rows }),
  );
  return typeof answer?.linked === "number" ? answer.linked : 0;
}

/** One row an undelete brought back, with the id it had before its delete. */
export interface UndeletedRow {
  readonly rowId: string;
  readonly version: number;
  readonly position?: string;
}

/**
 * `POST …/rows/undelete`: brings deleted rows back from the change log with the same ids, cells
 * and places, so their comments, history and the links other tables hold to them return. All or
 * none: a row that cannot come back refuses the call (409 `not-deleted`) and nothing is written.
 * A refusal throws a `TableApiError`, a broken answer an `Error`.
 */
export async function undeleteRows(
  tableId: string,
  ids: readonly string[],
  options: {
    readonly dryRun?: boolean;
    readonly transport?: TableTransport;
  } = {},
): Promise<readonly UndeletedRow[]> {
  const transport = options.transport ?? tableTransport();
  const answer = record(
    await transport.command("POST", `${rowsAddress(tableId)}/undelete`, {
      ids,
      ...(options.dryRun === true ? { dryRun: true } : {}),
    }),
  );
  if (!answer || !Array.isArray(answer.rows))
    throw new Error("invalid-undelete");
  return (answer.rows as unknown[]).map((item): UndeletedRow => {
    const r = record(item);
    if (!r || typeof r.rowId !== "string") throw new Error("invalid-undelete");
    return {
      rowId: r.rowId,
      version: typeof r.version === "number" ? r.version : 1,
      ...(typeof r.position === "string" ? { position: r.position } : {}),
    };
  });
}

/**
 * Whether the table page offers editing: the server's access answer (`permissions.edit`), a head
 * that is not published, and a screen that is not a phone. A reader gets `false`.
 */
export function tableCanEdit(input: {
  readonly permissions: { readonly edit?: boolean } | null;
  readonly readOnlyReason: string | null;
  readonly published: boolean;
  readonly phone: boolean;
}): boolean {
  return (
    Boolean(input.permissions?.edit) &&
    input.readOnlyReason === null &&
    !input.published &&
    !input.phone
  );
}

/**
 * An offline refusal: shows the toast and hands the typed value back, so the caller keeps it in
 * the cell instead of losing it. The grid calls it when a write is attempted offline.
 */
export function refuseOffline<T>(
  typed: T,
  notify: (message: string) => void,
): T {
  notify(TABLE_LABELS.offline);
  return typed;
}

/**
 * How many rows each group holds over the whole view, one count query per value (the rows
 * query's `groupBy` needs a number column to sum and counts only its numbers, so it cannot count
 * rows). `null` is the group with no value. A count that fails is left out: the heading then shows
 * the loaded count only.
 */
export async function fetchGroupCounts(
  tableId: string,
  options: {
    readonly view: string | null;
    readonly filter?: readonly ApiCondition[];
    readonly groupKey: string;
    readonly values: readonly (string | null)[];
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  },
): Promise<ReadonlyMap<string | null, number>> {
  const counts = new Map<string | null, number>();
  for (const value of options.values) {
    if (options.signal?.aborted) break;
    const condition: ApiCondition =
      value === null
        ? { key: options.groupKey, op: "empty" }
        : { key: options.groupKey, op: "is", value };
    try {
      counts.set(
        value,
        await fetchRowCount(tableId, {
          view: options.view,
          filter: [...(options.filter ?? []), condition],
          signal: options.signal,
          transport: options.transport,
        }),
      );
    } catch {
      // Left out; see above.
    }
  }
  return counts;
}

/** How a change was made: in the browser, by an assistant (MCP), through a form or an import. */
export type ChangeVia = "browser" | "mcp" | "form" | "import";

/** One change of a row, as the history API answers it (DG-594), newest first. */
export interface RowChange {
  /** The table's change number: the state right after it is what a restore goes back to. */
  readonly seq: number;
  /** When, as an ISO time. */
  readonly at: string;
  /** Who: a subject id. Null for an answer whose form does not show names (`through`). */
  readonly actor: string | null;
  readonly through?: { readonly form: AnswerForm };
  readonly via: ChangeVia;
  /** `add` made the row, `delete` removed it, `change` changed cells or its place. */
  readonly kind: "add" | "change" | "delete";
  /** The cells the change touched, before and after it (null: the row did not exist). */
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>> | null;
  /** The row moved (its place, not shown as a value). */
  readonly moved: boolean;
}

export interface RowChangesPage {
  readonly changes: readonly RowChange[];
  /** Pass as `before` for the next, older page; null: no older change in the 90 days. */
  readonly nextBefore: number | null;
}

const VIA: readonly ChangeVia[] = ["browser", "mcp", "form", "import"];
const KINDS: readonly RowChange["kind"][] = ["add", "change", "delete"];

/**
 * DG-585: one row's changes of the last 90 days, newest first (`GET …/rows/{rowId}/changes`,
 * DG-594). A refusal throws a `TableApiError`, a broken answer an `Error`.
 */
export async function fetchRowChanges(
  tableId: string,
  rowId: string,
  options: {
    readonly before?: number | null;
    readonly limit?: number;
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  } = {},
): Promise<RowChangesPage> {
  const transport = options.transport ?? tableTransport();
  const query = new URLSearchParams({ limit: String(options.limit ?? 20) });
  if (options.before != null) query.set("before", String(options.before));
  const answer = record(
    await transport.read(
      `/api/v1/tables/${encodeURIComponent(tableId)}/rows/${encodeURIComponent(rowId)}/changes?${query}`,
      options.signal,
    ),
  );
  if (!answer || !Array.isArray(answer.changes))
    throw new Error("invalid-changes");
  const changes = (answer.changes as unknown[]).map((item): RowChange => {
    const c = record(item);
    const via = VIA.find((v) => v === c?.via) ?? "browser";
    const kind = KINDS.find((k) => k === c?.kind);
    const author = c && readAuthor(c);
    if (
      !c ||
      typeof c.seq !== "number" ||
      typeof c.at !== "string" ||
      !author ||
      !kind
    )
      throw new Error("invalid-changes");
    return {
      seq: c.seq,
      at: c.at,
      ...author,
      via,
      kind,
      before: record(c.before),
      after: record(c.after),
      moved: record(c.position) !== null,
    };
  });
  return {
    changes,
    nextBefore:
      typeof answer.nextBefore === "number" ? answer.nextBefore : null,
  };
}

/** One deleted row, as the deleted rows API answers it (DG-585), newest delete first. */
export interface DeletedRow {
  readonly rowId: string;
  /** The delete's change number: a row restore to `seq - 1` brings the row back. */
  readonly seq: number;
  /** When it was deleted, as an ISO time. */
  readonly at: string;
  /** Who deleted it: a subject id. Null where a form does not show names (`through`). */
  readonly actor: string | null;
  readonly through?: { readonly form: AnswerForm };
  readonly via: ChangeVia;
  /** The row's cells as they were when it was deleted. */
  readonly cells: Readonly<Record<string, unknown>>;
}

export interface DeletedRowsPage {
  readonly rows: readonly DeletedRow[];
  /** Pass as `before` for the next, older page; null: no older delete in the 90 days. */
  readonly nextBefore: number | null;
}

/**
 * DG-585: the rows deleted in the last 90 days, newest delete first (`GET …/rows/deleted`). A
 * refusal throws a `TableApiError`, a broken answer an `Error`, like the changes reader.
 */
export async function listDeletedRows(
  tableId: string,
  options: {
    readonly before?: number | null;
    readonly limit?: number;
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  } = {},
): Promise<DeletedRowsPage> {
  const transport = options.transport ?? tableTransport();
  const query = new URLSearchParams({ limit: String(options.limit ?? 20) });
  if (options.before != null) query.set("before", String(options.before));
  const answer = record(
    await transport.read(
      `/api/v1/tables/${encodeURIComponent(tableId)}/rows/deleted?${query}`,
      options.signal,
    ),
  );
  if (!answer || !Array.isArray(answer.rows))
    throw new Error("invalid-deleted-rows");
  const rows = (answer.rows as unknown[]).map((item): DeletedRow => {
    const r = record(item);
    const cells = record(r?.cells);
    const author = r && readAuthor(r);
    if (
      !r ||
      typeof r.rowId !== "string" ||
      typeof r.seq !== "number" ||
      typeof r.at !== "string" ||
      !author ||
      !cells
    )
      throw new Error("invalid-deleted-rows");
    return {
      rowId: r.rowId,
      seq: r.seq,
      at: r.at,
      ...author,
      via: VIA.find((v) => v === r.via) ?? "browser",
      cells,
    };
  });
  return {
    rows,
    nextBefore:
      typeof answer.nextBefore === "number" ? answer.nextBefore : null,
  };
}

/**
 * What a restore goes back to: one cell or one row to the state right after change `seq`, or the
 * whole table to change `seq` or to a moment `at` (an ISO time) within the 90 days.
 */
export type RestoreTarget =
  | {
      readonly scope: "cell";
      readonly rowId: string;
      readonly key: string;
      readonly seq: number;
    }
  | { readonly scope: "row"; readonly rowId: string; readonly seq: number }
  | { readonly scope: "table"; readonly seq: number }
  | { readonly scope: "table"; readonly at: string };

/** One row in the list of what a restore changes: each cell now and then. */
export interface RestoreRow {
  readonly rowId: string;
  /** `change`: cells change; `delete`: the row goes (added since); `add`: the row comes back. */
  readonly action: "change" | "delete" | "add";
  readonly cells: Readonly<
    Record<string, { readonly now: unknown; readonly then: unknown }>
  >;
  /** The row moves back to where it was. */
  readonly moved: boolean;
}

export interface RestoreAnswer {
  /** The change number the list was made on: sent back as `basedOn` with the real restore. */
  readonly basedOn: number;
  readonly rows: readonly RestoreRow[];
  /** True for the list only: nothing was written. */
  readonly dryRun: boolean;
}

const ACTIONS: readonly RestoreRow["action"][] = ["change", "delete", "add"];

/**
 * DG-585: `POST …/restore` (DG-594). `dryRun` answers the list of what would change and writes
 * nothing; the real restore sends the list's `basedOn`, so a table changed since is refused (409
 * `cell-changed`) instead of restored past what the person saw. A refusal throws a
 * `TableApiError`, a broken answer an `Error`.
 */
export async function restoreRows(
  tableId: string,
  target: RestoreTarget,
  options: {
    readonly dryRun: boolean;
    readonly basedOn?: number;
    readonly transport?: TableTransport;
  },
): Promise<RestoreAnswer> {
  const transport = options.transport ?? tableTransport();
  const answer = record(
    await transport.command(
      "POST",
      `/api/v1/tables/${encodeURIComponent(tableId)}/restore`,
      {
        ...target,
        ...(options.basedOn === undefined ? {} : { basedOn: options.basedOn }),
        dryRun: options.dryRun,
      },
    ),
  );
  if (
    !answer ||
    typeof answer.basedOn !== "number" ||
    !Array.isArray(answer.rows)
  )
    throw new Error("invalid-restore");
  const rows = (answer.rows as unknown[]).map((item): RestoreRow => {
    const r = record(item);
    const action = ACTIONS.find((a) => a === r?.action);
    if (!r || typeof r.rowId !== "string" || !action)
      throw new Error("invalid-restore");
    const cells: Record<string, { now: unknown; then: unknown }> = {};
    for (const [key, pair] of Object.entries(record(r.cells) ?? {})) {
      const p = record(pair);
      if (p) cells[key] = { now: p.now ?? null, then: p.then ?? null };
    }
    return {
      rowId: r.rowId,
      action,
      cells,
      moved: record(r.position) !== null,
    };
  });
  return { basedOn: answer.basedOn, rows, dryRun: answer.dryRun === true };
}
