/**
 * DG-213: the history timeline's side of DG-212's routes
 * (`GET /api/v1/documents/{id}/history`, `PATCH /api/v1/documents/{id}/history/{revisionId}`),
 * with the response check. React free and store free, the same pattern as the comment and lock
 * clients: every call is same-origin with credentials; the summary edit sends the session-bound
 * `X-CSRF-Token`, fetched once and fetched again once after a `csrf-invalid` refusal. Refusals
 * are `ManagedApiError`s, so the pager's cursor rule and `managedErrorMessage` apply unchanged.
 * Every body is read against the contract's closed shapes (`HistoryPage`, `HistoryEntry`);
 * anything else is `invalid-response`.
 */
import {
  MANAGED_ERROR_MESSAGES,
  ManagedApiError,
  isAbort,
} from "../managed/client";
import {
  ManagedResponseError,
  parseCsrfToken,
  parseErrorBody,
  type Page,
} from "../managed/guards";

export type HistoryKind = "edit" | "autosave" | "restore" | "import" | "mcp";
export const HISTORY_KINDS: readonly HistoryKind[] = [
  "edit",
  "autosave",
  "restore",
  "import",
  "mcp",
];

/** The server-side filters: every entry, published ones, ones that resolved threads, mine. */
export type HistoryFilter = "all" | "published" | "comments" | "mine";
export const HISTORY_FILTERS: readonly HistoryFilter[] = [
  "all",
  "published",
  "comments",
  "mine",
];

export type DigestChange = "added" | "changed" | "removed";

export interface DigestItem {
  /** `node`, `zone`, `flow`, `element`, `setting`, or a Markdown block type. */
  kind: string;
  change: DigestChange;
  id: string | null;
  name: string;
  /** Markdown blocks only: the heading the block is under. */
  heading?: string | null;
}

export interface RevisionDigest {
  version: 1;
  added: number;
  changed: number;
  removed: number;
  items: DigestItem[];
  headings: string[];
  truncated: boolean;
}

export interface HistoryPublication {
  id: string;
  number: number;
}

export interface HistoryEntry {
  id: string;
  documentId: string;
  parentRevisionId: string | null;
  restoredFromRevisionId: string | null;
  actorId: string;
  createdAt: string;
  kind: HistoryKind;
  summary: string;
  summaryEdited: boolean;
  digest: RevisionDigest | null;
  valid: boolean;
  contentHash: string;
  publications: HistoryPublication[];
  resolvedThreadCount: number;
  orphanedThreadCount: number;
  /** The author's name and marker colour; `null` when the person is no longer stored. */
  author?: HistoryAuthor | null;
  /** Whether the caller may edit this summary now (the edit route's own rule). */
  canEditSummary?: boolean;
  /** DG-557: Atlas wrote this version when it moved older charts into chart assets. */
  converted?: boolean;
}

export interface HistoryAuthor {
  id: string;
  displayName: string;
  /** The comment marker colour index (0..5); `null` until assigned. */
  markerColor: number | null;
}

/** The contract's default page; the server allows 1..100. */
export const HISTORY_PAGE_LIMIT = 50;
/** The contract's longest search text. */
export const HISTORY_QUERY_MAX = 200;
/** The contract's longest summary. */
export const HISTORY_SUMMARY_MAX = 4000;

// ── Response check ─────────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;

function fail(where: string): never {
  throw new ManagedResponseError(where);
}

function record(value: unknown, where: string, keys: readonly string[]): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(where);
  const v = value as Obj;
  for (const key of Object.keys(v))
    if (!keys.includes(key)) fail(`${where}.${key}`);
  return v;
}

function required(v: Obj, where: string, keys: readonly string[]): void {
  for (const key of keys) if (!(key in v)) fail(`${where}.${key}`);
}

function text(value: unknown, where: string, max = 4096): string {
  if (typeof value !== "string" || value.length > max) fail(where);
  return value;
}

function nullableText(value: unknown, where: string, max = 4096) {
  return value === null ? null : text(value, where, max);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: unknown, where: string): string {
  const v = text(value, where, 36);
  if (!UUID.test(v)) fail(where);
  return v;
}

function nullableUuid(value: unknown, where: string): string | null {
  return value === null ? null : uuid(value, where);
}

function count(value: unknown, where: string, min = 0): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > Number.MAX_SAFE_INTEGER
  )
    fail(where);
  return value;
}

function bool(value: unknown, where: string): boolean {
  if (typeof value !== "boolean") fail(where);
  return value;
}

function list<T>(
  value: unknown,
  where: string,
  max: number,
  read: (item: unknown, where: string) => T,
): T[] {
  if (!Array.isArray(value) || value.length > max) fail(where);
  return value.map((item, index) => read(item, `${where}[${index}]`));
}

const DIGEST_ITEM_KEYS = ["kind", "change", "id", "name", "heading"] as const;

function digestItem(value: unknown, where: string): DigestItem {
  const v = record(value, where, DIGEST_ITEM_KEYS);
  required(v, where, ["kind", "change", "id", "name"]);
  const change = v.change;
  if (change !== "added" && change !== "changed" && change !== "removed")
    fail(`${where}.change`);
  return {
    kind: text(v.kind, `${where}.kind`, 32),
    change,
    id: nullableText(v.id, `${where}.id`),
    name: text(v.name, `${where}.name`),
    // `heading` is sent for Markdown blocks only.
    ...("heading" in v
      ? { heading: nullableText(v.heading, `${where}.heading`) }
      : {}),
  };
}

const DIGEST_KEYS = [
  "version",
  "added",
  "changed",
  "removed",
  "items",
  "headings",
  "truncated",
] as const;

export function parseRevisionDigest(
  value: unknown,
  where = "RevisionDigest",
): RevisionDigest {
  const v = record(value, where, DIGEST_KEYS);
  required(v, where, DIGEST_KEYS);
  if (v.version !== 1) fail(`${where}.version`);
  return {
    version: 1,
    added: count(v.added, `${where}.added`),
    changed: count(v.changed, `${where}.changed`),
    removed: count(v.removed, `${where}.removed`),
    items: list(v.items, `${where}.items`, 50, digestItem),
    headings: list(v.headings, `${where}.headings`, 20, (h, w) => text(h, w)),
    truncated: bool(v.truncated, `${where}.truncated`),
  };
}

const ENTRY_KEYS = [
  "id",
  "documentId",
  "parentRevisionId",
  "restoredFromRevisionId",
  "actorId",
  "createdAt",
  "kind",
  "summary",
  "summaryEdited",
  "digest",
  "valid",
  "contentHash",
  "publications",
  "resolvedThreadCount",
  "orphanedThreadCount",
] as const;
/** DG-213: additive, optional. */
const OPTIONAL_ENTRY_KEYS = ["author", "canEditSummary", "converted"] as const;

function historyAuthor(value: unknown, where: string): HistoryAuthor {
  const keys = ["id", "displayName", "markerColor"] as const;
  const o = record(value, where, keys);
  required(o, where, keys);
  const color = o.markerColor;
  if (
    color !== null &&
    (typeof color !== "number" ||
      !Number.isInteger(color) ||
      color < 0 ||
      color > 5)
  )
    fail(`${where}.markerColor`);
  return {
    id: uuid(o.id, `${where}.id`),
    displayName: text(o.displayName, `${where}.displayName`, 200),
    markerColor: color as number | null,
  };
}

export function parseHistoryEntry(
  value: unknown,
  where = "HistoryEntry",
): HistoryEntry {
  const v = record(value, where, [...ENTRY_KEYS, ...OPTIONAL_ENTRY_KEYS]);
  required(v, where, ENTRY_KEYS);
  const kind = v.kind;
  if (!HISTORY_KINDS.includes(kind as HistoryKind)) fail(`${where}.kind`);
  if (
    v.author !== undefined &&
    v.author !== null &&
    (v.author as Obj).id !== v.actorId
  )
    fail(`${where}.author.id`);
  const createdAt = text(v.createdAt, `${where}.createdAt`);
  if (Number.isNaN(Date.parse(createdAt))) fail(`${where}.createdAt`);
  return {
    id: uuid(v.id, `${where}.id`),
    documentId: uuid(v.documentId, `${where}.documentId`),
    parentRevisionId: nullableUuid(
      v.parentRevisionId,
      `${where}.parentRevisionId`,
    ),
    restoredFromRevisionId: nullableUuid(
      v.restoredFromRevisionId,
      `${where}.restoredFromRevisionId`,
    ),
    actorId: uuid(v.actorId, `${where}.actorId`),
    createdAt,
    kind: kind as HistoryKind,
    summary: text(v.summary, `${where}.summary`, HISTORY_SUMMARY_MAX),
    summaryEdited: bool(v.summaryEdited, `${where}.summaryEdited`),
    digest:
      v.digest === null
        ? null
        : parseRevisionDigest(v.digest, `${where}.digest`),
    valid: bool(v.valid, `${where}.valid`),
    contentHash: text(v.contentHash, `${where}.contentHash`),
    publications: list(
      v.publications,
      `${where}.publications`,
      1000,
      (p, w) => {
        const o = record(p, w, ["id", "number"]);
        required(o, w, ["id", "number"]);
        return {
          id: uuid(o.id, `${w}.id`),
          number: count(o.number, `${w}.number`, 1),
        };
      },
    ),
    resolvedThreadCount: count(
      v.resolvedThreadCount,
      `${where}.resolvedThreadCount`,
    ),
    orphanedThreadCount: count(
      v.orphanedThreadCount,
      `${where}.orphanedThreadCount`,
    ),
    ...("author" in v
      ? {
          author:
            v.author === null
              ? null
              : historyAuthor(v.author, `${where}.author`),
        }
      : {}),
    ...("canEditSummary" in v
      ? { canEditSummary: bool(v.canEditSummary, `${where}.canEditSummary`) }
      : {}),
    ...("converted" in v
      ? { converted: bool(v.converted, `${where}.converted`) }
      : {}),
  };
}

export function parseHistoryPage(value: unknown): Page<HistoryEntry> {
  const v = record(value, "HistoryPage", ["items", "nextCursor"]);
  required(v, "HistoryPage", ["items", "nextCursor"]);
  return {
    items: list(v.items, "HistoryPage.items", 100, parseHistoryEntry),
    nextCursor: nullableText(v.nextCursor, "HistoryPage.nextCursor"),
  };
}

// ── Requests ───────────────────────────────────────────────────────────────────────────

export interface HistoryListOptions {
  cursor?: string | null;
  limit?: number;
  filter?: HistoryFilter;
  /** Searched in summaries; trimmed, control characters dropped, at most 200 characters. */
  q?: string;
  signal?: AbortSignal;
}

/** The search text as the contract accepts it: no control characters, trimmed, bounded. */
export function historySearchText(q: string | undefined): string {
  const printable = Array.from(q ?? "", (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f ? " " : char;
  }).join("");
  return printable.trim().slice(0, HISTORY_QUERY_MAX).trim();
}

/** The query string of one page: `filter` "all" and an empty search are left out. */
export function historyQuery({
  cursor,
  limit = HISTORY_PAGE_LIMIT,
  filter = "all",
  q,
}: Omit<HistoryListOptions, "signal">): string {
  const params = new URLSearchParams();
  if (cursor) params.set("cursor", cursor);
  params.set("limit", String(limit));
  if (filter !== "all") params.set("filter", filter);
  const search = historySearchText(q);
  if (search !== "") params.set("q", search);
  return params.toString();
}

export interface HistoryClient {
  list(
    documentId: string,
    options?: HistoryListOptions,
  ): Promise<Page<HistoryEntry>>;
  /** The author, the document's owner or a folder owner may change a summary. */
  editSummary(
    documentId: string,
    revisionId: string,
    summary: string,
  ): Promise<HistoryEntry>;
}

const enc = encodeURIComponent;
const HISTORY = (documentId: string) =>
  `/api/v1/documents/${enc(documentId)}/history`;

function invalid(): ManagedApiError {
  return new ManagedApiError(
    503,
    "invalid-response",
    MANAGED_ERROR_MESSAGES["invalid-response"],
  );
}

export function createHistoryClient(
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): HistoryClient {
  // Memory only, like every managed client.
  let csrf: string | null = null;

  async function send(url: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(url, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch (error) {
      if (isAbort(error) || init.signal?.aborted) throw error;
      throw new ManagedApiError(0, "network", MANAGED_ERROR_MESSAGES.network);
    }
    if (response.ok) return response;
    const body = parseErrorBody(await response.json().catch(() => null));
    throw new ManagedApiError(
      response.status,
      body?.code ??
        (response.status === 401
          ? "authentication-required"
          : "service-unavailable"),
      body?.error ?? response.statusText,
      body?.requestId ?? null,
    );
  }

  async function read<T>(
    response: Response,
    parse: (value: unknown) => T,
  ): Promise<T> {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw invalid();
    }
    try {
      return parse(body);
    } catch (error) {
      if (error instanceof ManagedResponseError) throw invalid();
      throw error;
    }
  }

  async function token(): Promise<string> {
    if (csrf !== null) return csrf;
    csrf = await read(await send("/api/auth/csrf"), parseCsrfToken);
    return csrf;
  }

  return {
    async list(documentId, { signal, ...options } = {}) {
      return read(
        await send(`${HISTORY(documentId)}?${historyQuery(options)}`, {
          signal,
        }),
        parseHistoryPage,
      );
    },
    async editSummary(documentId, revisionId, summary) {
      const attempt = async () =>
        send(`${HISTORY(documentId)}/${enc(revisionId)}`, {
          method: "PATCH",
          headers: {
            "X-CSRF-Token": await token(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ summary }),
        });
      let response: Response;
      try {
        response = await attempt();
      } catch (error) {
        if (
          !(error instanceof ManagedApiError) ||
          error.code !== "csrf-invalid"
        )
          throw error;
        csrf = null;
        response = await attempt();
      }
      return read(response, (value) => parseHistoryEntry(value));
    },
  };
}

let shared: HistoryClient | null = null;

/** The page's one history client. */
export function historyClient(): HistoryClient {
  shared ??= createHistoryClient();
  return shared;
}
