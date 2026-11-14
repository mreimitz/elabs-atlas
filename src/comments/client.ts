/**
 * DG-207 — the browser's side of DG-203's comment routes (`server/managed/routes/comments.mjs`,
 * `docs/managed-platform-contract.md` "Comments"). React free and store free, the same pattern
 * as the lock client (`presence/lock-client.ts`): every call is same-origin with credentials;
 * unsafe calls send the session-bound `X-CSRF-Token`, fetched once and fetched again once after
 * a `csrf-invalid` refusal. No `If-Match` or `Idempotency-Key` (the routes refuse both). Every
 * body is read by the strict readers in `model.ts`; anything else is `invalid-response`.
 */
import { parseCsrfToken } from "../managed/guards";
import {
  CommentPayloadError,
  parseEntry,
  parsePeople,
  parsePicture,
  parseThreadList,
  parseThreadView,
  type CommentAnchor,
  type CommentEntry,
  type CommentMode,
  type CommentPeople,
  type CommentPicture,
  type CommentThreadList,
  type CommentThreadView,
  type MentionGroup,
} from "./model";

/** A refused call: `code` is the contract's (`forbidden`, `conflict`, `not-found`, …). */
export class CommentError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CommentError";
  }
}

export function isCommentError(error: unknown): error is CommentError {
  return error instanceof Error && error.name === "CommentError";
}

/** The sentence the panel shows for a failed call. */
export function commentErrorMessage(error: unknown): string {
  if (!isCommentError(error)) return "Something went wrong. Try again.";
  switch (error.code) {
    case "network":
      return "Atlas could not reach the server.";
    case "forbidden":
      return "You may not do that on this thread.";
    case "not-found":
      return "This comment is no longer available.";
    case "conflict":
      return "Someone changed this thread meanwhile. It has been reloaded.";
    case "capacity-exceeded":
      return "This thread has reached its limit of replies.";
    case "request-too-large":
      return "The picture is larger than 2 MB.";
    case "session-read-only":
      return "Atlas is read-only for a moment. Try again shortly.";
    case "invalid-response":
      return "The server's answer could not be read.";
    default:
      return error.message || "Something went wrong. Try again.";
  }
}

export interface EntryInput {
  body: string;
  mentions?: string[];
  mentionGroups?: MentionGroup[];
  pictureId?: string | null;
}

export interface ThreadInput extends EntryInput {
  anchor: CommentAnchor;
  anchorLabel?: string;
  mode?: CommentMode;
  /** DG-209: a suggestion's words (`mode: "suggestion"` on a text anchor only). */
  patch?: { replacement: string };
  /** DG-215: the review the thread is opened on (the proposal's target document only). */
  proposalId?: string;
}

/** DG-215: list only one proposal's threads (`?proposal=<id>`). */
export interface ThreadListOptions {
  proposalId?: string;
}

export interface CommentClient {
  list(
    documentId: string,
    signal?: AbortSignal,
    options?: ThreadListOptions,
  ): Promise<CommentThreadList>;
  create(documentId: string, input: ThreadInput): Promise<CommentThreadView>;
  get(threadId: string, signal?: AbortSignal): Promise<CommentThreadView>;
  resolve(threadId: string, note?: string | null): Promise<CommentThreadView>;
  reopen(threadId: string): Promise<CommentThreadView>;
  /** DG-209: an owner saves a suggestion's words into the draft and resolves it. */
  accept(threadId: string): Promise<CommentThreadView>;
  /** DG-209: resolve a suggestion without changing the draft. */
  reject(threadId: string, note?: string | null): Promise<CommentThreadView>;
  reattach(
    threadId: string,
    anchor: CommentAnchor,
    anchorLabel?: string,
  ): Promise<CommentThreadView>;
  reply(threadId: string, input: EntryInput): Promise<CommentEntry>;
  markRead(threadId: string): Promise<void>;
  mute(threadId: string, muted: boolean): Promise<boolean>;
  editEntry(
    entryId: string,
    input: Omit<EntryInput, "pictureId">,
  ): Promise<CommentEntry>;
  deleteEntry(entryId: string): Promise<void>;
  people(documentId: string, query?: string): Promise<CommentPeople>;
  uploadPicture(documentId: string, file: Blob): Promise<CommentPicture>;
  /** Where an entry's picture is read (an `<img>` source; same-origin cookie). */
  pictureUrl(entryId: string): string;
}

const enc = encodeURIComponent;
const THREADS = (documentId: string) =>
  `/api/v1/documents/${enc(documentId)}/comments`;
const THREAD = (threadId: string) => `/api/v1/comments/${enc(threadId)}`;
const ENTRY = (entryId: string) => `/api/v1/comment-entries/${enc(entryId)}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createCommentClient(
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): CommentClient {
  // Memory only, like every managed client.
  let csrf: string | null = null;

  async function send(url: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(url, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new CommentError(0, "network", "Atlas could not reach the server.");
    }
    if (response.ok) return response;
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // No body: the status alone speaks.
    }
    const code =
      isRecord(body) && typeof body.code === "string"
        ? body.code
        : response.status === 401
          ? "authentication-required"
          : "service-unavailable";
    const message =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : response.statusText;
    throw new CommentError(response.status, code, message);
  }

  async function token(): Promise<string> {
    if (csrf !== null) return csrf;
    const response = await send("/api/auth/csrf", {});
    csrf = parseCsrfToken(await response.json());
    return csrf;
  }

  async function command(
    method: "POST" | "PATCH" | "DELETE",
    url: string,
    body?: unknown,
    raw?: Blob,
  ): Promise<Response> {
    const attempt = async () =>
      send(url, {
        method,
        headers: {
          "X-CSRF-Token": await token(),
          ...(raw
            ? { "Content-Type": raw.type || "application/octet-stream" }
            : body !== undefined
              ? { "Content-Type": "application/json" }
              : {}),
        },
        ...(raw
          ? { body: raw }
          : body !== undefined
            ? { body: JSON.stringify(body) }
            : {}),
      });
    try {
      return await attempt();
    } catch (error) {
      if (isCommentError(error) && error.code === "csrf-invalid") {
        csrf = null;
        return attempt();
      }
      throw error;
    }
  }

  /** Reads a body with `parse`; a body that is not the contract's is `invalid-response`. */
  async function read<T>(
    response: Response,
    parse: (v: unknown) => T,
  ): Promise<T> {
    let value: unknown;
    try {
      value = await response.json();
    } catch {
      throw new CommentError(
        response.status,
        "invalid-response",
        "No JSON body.",
      );
    }
    try {
      return parse(value);
    } catch (error) {
      if (error instanceof CommentPayloadError)
        throw new CommentError(
          response.status,
          "invalid-response",
          error.message,
        );
      throw error;
    }
  }

  const entryBody = (input: EntryInput) => ({
    body: input.body,
    ...(input.mentions?.length ? { mentions: input.mentions } : {}),
    ...(input.mentionGroups?.length
      ? { mentionGroups: input.mentionGroups }
      : {}),
    ...(input.pictureId ? { pictureId: input.pictureId } : {}),
  });

  return {
    list: async (documentId, signal, options = {}) =>
      read(
        await send(
          `${THREADS(documentId)}?${new URLSearchParams({
            status: "all",
            ...(options.proposalId ? { proposal: options.proposalId } : {}),
          })}`,
          { signal },
        ),
        parseThreadList,
      ),
    create: async (documentId, input) =>
      read(
        await command("POST", THREADS(documentId), {
          anchor: input.anchor,
          ...(input.anchorLabel ? { anchorLabel: input.anchorLabel } : {}),
          mode: input.mode ?? "comment",
          ...(input.proposalId ? { proposalId: input.proposalId } : {}),
          ...(input.patch ? { patch: input.patch } : {}),
          ...entryBody(input),
        }),
        parseThreadView,
      ),
    get: async (threadId, signal) =>
      read(await send(THREAD(threadId), { signal }), parseThreadView),
    resolve: async (threadId, note) =>
      read(
        await command("PATCH", THREAD(threadId), {
          status: "resolved",
          ...(note ? { note } : {}),
        }),
        parseThreadView,
      ),
    reopen: async (threadId) =>
      read(
        await command("PATCH", THREAD(threadId), { status: "open" }),
        parseThreadView,
      ),
    accept: async (threadId) =>
      read(
        await command("POST", `${THREAD(threadId)}/accept`),
        parseThreadView,
      ),
    reject: async (threadId, note) =>
      read(
        await command("POST", `${THREAD(threadId)}/reject`, {
          ...(note ? { note } : {}),
        }),
        parseThreadView,
      ),
    reattach: async (threadId, anchor, anchorLabel) =>
      read(
        await command("PATCH", THREAD(threadId), {
          anchor,
          ...(anchorLabel ? { anchorLabel } : {}),
        }),
        parseThreadView,
      ),
    reply: async (threadId, input) =>
      read(
        await command("POST", `${THREAD(threadId)}/entries`, entryBody(input)),
        parseEntry,
      ),
    markRead: async (threadId) => {
      await command("POST", `${THREAD(threadId)}/read`);
    },
    mute: async (threadId, muted) => {
      const answer = await read(
        await command("POST", `${THREAD(threadId)}/mute`, { muted }),
        (value) => {
          if (!isRecord(value) || typeof value.muted !== "boolean")
            throw new CommentPayloadError("mute state");
          return value.muted;
        },
      );
      return answer;
    },
    editEntry: async (entryId, input) =>
      read(
        await command("PATCH", ENTRY(entryId), {
          body: input.body,
          ...(input.mentions?.length ? { mentions: input.mentions } : {}),
          ...(input.mentionGroups?.length
            ? { mentionGroups: input.mentionGroups }
            : {}),
        }),
        parseEntry,
      ),
    deleteEntry: async (entryId) => {
      await command("DELETE", ENTRY(entryId));
    },
    people: async (documentId, query) =>
      read(
        await send(
          `/api/v1/documents/${enc(documentId)}/people${
            query && query.trim() !== "" ? `?q=${enc(query.trim())}` : ""
          }`,
          {},
        ),
        parsePeople,
      ),
    uploadPicture: async (documentId, file) =>
      read(
        await command(
          "POST",
          `/api/v1/documents/${enc(documentId)}/comment-pictures`,
          undefined,
          file,
        ),
        parsePicture,
      ),
    pictureUrl: (entryId) => `${ENTRY(entryId)}/picture`,
  };
}
