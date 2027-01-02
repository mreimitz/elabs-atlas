/**
 * DG-615 milestones 3 and 4: the browser side of form answers. A person lists, exports and erases
 * their own answers (`/api/v1/me/answers`); an administrator reads and erases the counts of one
 * person's answers (`/api/v1/admin/users/{id}/answers`) and never sees a cell, title or id.
 * Requests follow the feedback client: same-origin credentials, `X-CSRF-Token` on unsafe
 * methods (fetched once, refreshed once on `csrf-invalid`) and the `{error, code, requestId}`
 * envelope turned into a `ManagedApiError`. Responses are checked before the UI sees them.
 */
import { ManagedApiError } from "./client";
import { parseCsrfToken, parseErrorBody } from "./guards";

/** The server switch: `off` refuses every erase, dry runs included. */
export type ErasureSwitch = "on" | "off";

export interface AnswerColumn {
  key: string;
  label: string;
}

export interface Answer {
  rowId: string;
  answeredAt: string;
  private: boolean;
  /** DG-590: somebody else changed it in the table since, as far back as its change log is kept. */
  changed?: boolean;
  cells: Record<string, unknown>;
}

export interface AnswerTable {
  tableId: string;
  title: string;
  columns: AnswerColumn[];
  answers: Answer[];
}

export interface MyAnswersPage {
  erasure: ErasureSwitch;
  /** The server's setting: how many days a deleted answer's changes are kept. */
  deletedKeptDays: number;
  tables: AnswerTable[];
  nextCursor: string | null;
}

/** What an erase would remove (a dry run). */
export interface ErasureCounts {
  answers: number;
  tables: number;
  changes: number;
  links: number;
  threads: number;
  pictures: number;
  /** Answers whose changes, links, threads and pictures the dry run left uncounted (its `remaining`). */
  uncounted: number;
}

export interface EraseOutcome {
  erased: number;
  remaining: number;
}

/** The body of the person's own erase: named answers, or all of them. */
export type MyEraseBody =
  { answers: { tableId: string; rowId: string }[] } | { all: true };

/** The administrator's view of one person's answers: numbers only, by construction. */
export interface AdminAnswersView {
  erasure: ErasureSwitch;
  answers: number;
  tables: number;
}

/** What the page and its dialogs call; tests stub it. */
export interface AnswersClient {
  listMine(options?: {
    cursor?: string | null;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<MyAnswersPage>;
  /** The export file's text and name (always available, also while erasure is off). */
  exportMine(signal?: AbortSignal): Promise<{ text: string; fileName: string }>;
  previewMyErase(body: MyEraseBody): Promise<ErasureCounts>;
  eraseMine(body: MyEraseBody): Promise<EraseOutcome>;
  adminAnswers(
    subjectId: string,
    signal?: AbortSignal,
  ): Promise<AdminAnswersView>;
  previewAdminErase(subjectId: string): Promise<ErasureCounts>;
  eraseAdmin(subjectId: string): Promise<EraseOutcome>;
}

export const EXPORT_FILE_NAME = "my-answers.json";

function invalid(): never {
  throw new ManagedApiError(
    502,
    "invalid-response",
    "Atlas returned an unexpected answers response.",
  );
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : invalid();
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : invalid();
}

function erasureSwitch(value: unknown): ErasureSwitch {
  return value === "on" || value === "off" ? value : invalid();
}

export function parseMyAnswers(value: unknown): MyAnswersPage {
  const v = record(value);
  if (!Array.isArray(v.tables)) return invalid();
  const next = v.nextCursor;
  if (next !== null && next !== undefined && typeof next !== "string")
    return invalid();
  return {
    erasure: erasureSwitch(v.erasure),
    deletedKeptDays: count(v.deletedKeptDays),
    nextCursor: typeof next === "string" ? next : null,
    tables: v.tables.map((item) => {
      const t = record(item);
      if (!Array.isArray(t.columns) || !Array.isArray(t.answers))
        return invalid();
      return {
        tableId: text(t.tableId),
        title: text(t.title),
        columns: t.columns.map((c) => {
          const column = record(c);
          return { key: text(column.key), label: text(column.label) };
        }),
        answers: t.answers.map((a) => {
          const answer = record(a);
          if (typeof answer.private !== "boolean") return invalid();
          return {
            rowId: text(answer.rowId),
            answeredAt: text(answer.answeredAt),
            private: answer.private,
            ...(answer.changed === true ? { changed: true } : {}),
            cells: record(answer.cells ?? {}),
          };
        }),
      };
    }),
  };
}

export function parseCounts(value: unknown): ErasureCounts {
  const v = record(record(value).counts);
  return {
    // Absent (a named erase from an older server): nothing left uncounted.
    uncounted:
      record(value).remaining === undefined
        ? 0
        : count(record(value).remaining),
    answers: count(v.answers),
    tables: count(v.tables),
    changes: count(v.changes),
    links: count(v.links),
    threads: count(v.threads),
    pictures: count(v.pictures),
  };
}

export function parseOutcome(value: unknown): EraseOutcome {
  const v = record(value);
  return { erased: count(v.erased), remaining: count(v.remaining) };
}

/** Only the three numbers: anything else the response carries is dropped, never kept. */
export function parseAdminAnswers(value: unknown): AdminAnswersView {
  const v = record(value);
  return {
    erasure: erasureSwitch(v.erasure),
    answers: count(v.answers),
    tables: count(v.tables),
  };
}

export function createAnswersClient(
  fetcher: typeof fetch = (...args) => fetch(...args),
): AnswersClient {
  let csrf: string | null = null;

  async function raw(path: string, init?: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(path, {
        ...init,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        throw error;
      throw new ManagedApiError(
        0,
        "network",
        "Atlas could not reach the server.",
      );
    }
    if (!response.ok) {
      const error = parseErrorBody(await response.json().catch(() => null));
      throw new ManagedApiError(
        response.status,
        error?.code ?? "service-unavailable",
        error?.error ?? "Atlas could not complete this request.",
        error?.requestId ?? null,
      );
    }
    return response;
  }

  async function send(path: string, init?: RequestInit): Promise<unknown> {
    return (await raw(path, init)).json().catch(() => invalid());
  }

  async function post(path: string, body: unknown): Promise<unknown> {
    async function attempt() {
      csrf ??= parseCsrfToken(await send("/api/auth/csrf"));
      return send(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify(body),
      });
    }
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof ManagedApiError && error.code === "csrf-invalid") {
        csrf = null;
        return attempt();
      }
      throw error;
    }
  }

  const adminPath = (id: string) =>
    `/api/v1/admin/users/${encodeURIComponent(id)}/answers`;

  return {
    async listMine({ cursor, limit, signal } = {}) {
      const query = new URLSearchParams();
      if (cursor) query.set("cursor", cursor);
      if (limit) query.set("limit", String(limit));
      const search = query.toString();
      return parseMyAnswers(
        await send(`/api/v1/me/answers${search ? `?${search}` : ""}`, {
          signal,
        }),
      );
    },
    async exportMine(signal) {
      const response = await raw("/api/v1/me/answers/export", { signal });
      return { text: await response.text(), fileName: EXPORT_FILE_NAME };
    },
    async previewMyErase(body) {
      return parseCounts(
        await post("/api/v1/me/answers/erase", { ...body, dryRun: true }),
      );
    },
    async eraseMine(body) {
      return parseOutcome(await post("/api/v1/me/answers/erase", body));
    },
    async adminAnswers(subjectId, signal) {
      return parseAdminAnswers(await send(adminPath(subjectId), { signal }));
    },
    async previewAdminErase(subjectId) {
      return parseCounts(
        await post(`${adminPath(subjectId)}/erase`, { dryRun: true }),
      );
    },
    async eraseAdmin(subjectId) {
      return parseOutcome(await post(`${adminPath(subjectId)}/erase`, {}));
    },
  };
}

let shared: AnswersClient | null = null;
/** The browser's one client. */
export function answersClient(): AnswersClient {
  return (shared ??= createAnswersClient());
}
