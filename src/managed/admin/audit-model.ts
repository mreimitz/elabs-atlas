/**
 * DG-499: the pure part of Administration › Audit. The form's filters become the query of
 * `GET /api/v1/admin/audit`, a download pages through the route and saves NDJSON (one JSON object
 * per line, each row as the server answered it), and the table's cells read as text.
 *
 * No CSV anywhere (lead decision 2026-12-01): a row's `details` is user data, and a spreadsheet
 * opening CSV can run a formula written into it. NDJSON is never interpreted that way.
 *
 * React-free and network-free: the Node tests drive it with a fake page reader.
 */
import type { AuditQuery } from "../client";
import type { AuditRecord, AuditRecordPage } from "./guards";

/** Rows per table page. */
export const AUDIT_TABLE_LIMIT = 50;
/** Rows per page a download asks for: the route's largest `limit`. */
export const AUDIT_DOWNLOAD_LIMIT = 100;
/** Pages one download reads at most: 10,000 rows. */
export const AUDIT_DOWNLOAD_MAX_PAGES = 100;
/** The range the tab opens with: the last seven days, up to now. */
export const AUDIT_DEFAULT_DAYS = 7;
/** The server's longest action prefix (`AUDIT_ACTION_PREFIX_MAX`). */
export const AUDIT_ACTION_MAX = 128;
/** What the saved file is. */
export const AUDIT_FILE_TYPE = "application/x-ndjson";

export const AUDIT_FILTER_ERRORS = {
  fromRequired: "Choose the first day of the range.",
  fromInvalid: "Enter the first day as a date.",
  toInvalid: "Enter the last day as a date, or leave it empty.",
  order: "The last day cannot be before the first day.",
  actionTooLong: `Use at most ${AUDIT_ACTION_MAX} characters for the action.`,
  actionControl: "Use one line of plain text for the action.",
} as const;

/** The form's values: dates as `YYYY-MM-DD` (a date field's value), the action as typed. */
export interface AuditFilterInput {
  from: string;
  /** Empty: up to now. */
  to: string;
  action: string;
}

/** Which field a filter error belongs to. */
export type AuditFilterField = keyof AuditFilterInput;

export type AuditQueryResult =
  | { ok: true; query: AuditQuery }
  | { ok: false; field: AuditFilterField; error: string };

const DATE_INPUT = /^(\d{4})-(\d{2})-(\d{2})$/;
// eslint-disable-next-line no-control-regex -- matching control characters is the point.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/u;

/** `date` as a date field's value (`YYYY-MM-DD`) in the reader's time zone. */
export function dateInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local midnight at the start of a `YYYY-MM-DD` day, or null when it is no real date. */
function startOfDay(value: string): Date | null {
  const match = DATE_INPUT.exec(value);
  if (!match) return null;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  const date = new Date(year, month - 1, day);
  // `new Date` rolls 2026-02-31 over into March: refuse what it had to roll.
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  )
    return null;
  return date;
}

/** The range the tab opens with: the last `AUDIT_DEFAULT_DAYS` days, up to now, every action. */
export function defaultAuditFilters(now: Date = new Date()): AuditFilterInput {
  const from = new Date(now);
  from.setDate(from.getDate() - AUDIT_DEFAULT_DAYS);
  return { from: dateInputValue(from), to: "", action: "" };
}

/**
 * The route's query for the form's values. `from` is the start of its day and `to` the start of
 * the day after its day (the route's `to` is exclusive, so the last day counts whole), both in
 * the reader's time zone, sent as UTC. An empty `to` is left out: the server reads up to now. The
 * action is a literal prefix, trimmed; empty means every action.
 */
export function auditQueryFrom(input: AuditFilterInput): AuditQueryResult {
  const fromText = input.from.trim();
  if (!fromText)
    return {
      ok: false,
      field: "from",
      error: AUDIT_FILTER_ERRORS.fromRequired,
    };
  const from = startOfDay(fromText);
  if (!from)
    return { ok: false, field: "from", error: AUDIT_FILTER_ERRORS.fromInvalid };
  const query: AuditQuery = { from: from.toISOString() };
  const toText = input.to.trim();
  if (toText) {
    const last = startOfDay(toText);
    if (!last)
      return { ok: false, field: "to", error: AUDIT_FILTER_ERRORS.toInvalid };
    if (last < from)
      return { ok: false, field: "to", error: AUDIT_FILTER_ERRORS.order };
    const end = new Date(last);
    end.setDate(end.getDate() + 1);
    query.to = end.toISOString();
  }
  const action = input.action.trim();
  if (action) {
    if (CONTROL_CHARACTER.test(action))
      return {
        ok: false,
        field: "action",
        error: AUDIT_FILTER_ERRORS.actionControl,
      };
    if ([...action].length > AUDIT_ACTION_MAX)
      return {
        ok: false,
        field: "action",
        error: AUDIT_FILTER_ERRORS.actionTooLong,
      };
    query.action = action;
  }
  return { ok: true, query };
}

/** NDJSON: one row per line, each exactly one JSON object, the file ending in a line break. */
export function ndjsonText(records: readonly AuditRecord[]): string {
  return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}

/** A date-time for a file name: UTC to the second, without the colons file systems refuse. */
function fileStamp(value: string): string {
  const time = Date.parse(value);
  const iso = Number.isNaN(time) ? value : new Date(time).toISOString();
  return iso.replace(/\.\d+(?=Z$)/, "").replace(/:/g, "");
}

/** `atlas-audit-<from>-<to>.ndjson`, `to` being the bound the server used. */
export function auditFileName(from: string, to: string): string {
  return `atlas-audit-${fileStamp(from)}-${fileStamp(to)}.ndjson`;
}

export interface CollectedAudit {
  records: AuditRecord[];
  /** The effective upper bound the server answered (the first page fixes it for all). */
  to: string;
  /** Pages read. */
  pages: number;
  /** The cap stopped the download while rows remained. */
  more: boolean;
}

/**
 * Reads every page of one export, in order, until the server says there is no more or
 * `maxPages` pages were read. `readPage(cursor)` sends the same filters each time with the
 * previous page's cursor (null first). `onProgress` hears the rows read so far after each page.
 */
export async function collectAuditRecords(
  readPage: (cursor: string | null) => Promise<AuditRecordPage>,
  {
    maxPages = AUDIT_DOWNLOAD_MAX_PAGES,
    onProgress,
  }: { maxPages?: number; onProgress?: (rows: number) => void } = {},
): Promise<CollectedAudit> {
  const records: AuditRecord[] = [];
  let cursor: string | null = null;
  let to = "";
  let pages = 0;
  do {
    const page: AuditRecordPage = await readPage(cursor);
    pages += 1;
    if (pages === 1) to = page.to;
    records.push(...page.items);
    cursor = page.nextCursor;
    onProgress?.(records.length);
  } while (cursor !== null && pages < maxPages);
  return { records, to, pages, more: cursor !== null };
}

/** A row's `details` as one line of JSON text (the table truncates it, its title holds it all). */
export function compactDetails(details: AuditRecord["details"]): string {
  return JSON.stringify(details);
}

/** Who did it: the stored display name, else the subject ID. */
export function actorLabel(actor: AuditRecord["actor"]): string {
  const name = actor.displayName?.trim();
  return name ? name : actor.id;
}
