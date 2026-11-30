/**
 * DG-312 — the browser side of announcement emails (Settings → Administration → Announcements):
 * the overview (recipient count, whether this server can send email, the releases whose notes
 * may be included, the sent announcements), the preview of a draft, a test to oneself, the send
 * to everyone and the retry of failed batches (contract operations `listAnnouncements`,
 * `previewAnnouncement`, `testAnnouncement`, `sendAnnouncement`, `retryAnnouncement`).
 *
 * Requests follow the feedback client: same-origin credentials, `X-CSRF-Token` on every unsafe
 * method (fetched once, refreshed once on `csrf-invalid`; the browser adds the exact `Origin`),
 * and the `{error, code, requestId}` envelope turned into a `ManagedApiError`. A draft is only
 * ever `{subject, text, releaseVersion}`: the server chooses the recipients, so no address or
 * person ever leaves the browser. Responses are checked before the UI sees them.
 *
 * The send carries an `Idempotency-Key` that is made once per draft and kept, with the draft, in
 * `sessionStorage` (`storedComposer`), so a reload or the consent sign-in resends with the same
 * key and the server answers the announcement it already made instead of sending it twice.
 */
import { ManagedApiError } from "../managed/client";
import { parseCsrfToken, parseErrorBody } from "../managed/guards";

export interface AnnouncementDraft {
  subject: string;
  text: string;
  releaseVersion: string | null;
}

export interface AnnouncementRelease {
  version: string;
  date: string | null;
  title: string;
}

export type AnnouncementStatus =
  "sending" | "sent" | "failed" | "partly-failed";
export type AnnouncementFailureReason =
  | "unavailable"
  | "refused"
  | "no-address"
  | "consent-required"
  | "directory-sign-in-required";

export interface AnnouncementSummary {
  id: string;
  subject: string;
  releaseVersion: string | null;
  sender: { id: string; displayName: string };
  mine: boolean;
  createdAt: string;
  sentAt: string | null;
  recipients: number;
  status: AnnouncementStatus;
  batches: number;
  sentPeople: number;
  failedBatches: number;
  failedPeople: number;
  uncertainPeople: number;
  failureReason: AnnouncementFailureReason | null;
}

export interface AnnouncementOverview {
  recipients: number;
  email: boolean;
  releases: AnnouncementRelease[];
  announcements: AnnouncementSummary[];
}

export type AnnouncementReleaseDetail = "full" | "brief" | "titles";

export interface AnnouncementPreview {
  subject: string;
  html: string;
  recipients: number;
  tested: boolean;
  releaseDetail: AnnouncementReleaseDetail | null;
}

export type AnnouncementTestReason = "unavailable" | "refused" | "no-address";

export interface AnnouncementTestResult {
  status: "sent" | "failed" | "uncertain";
  reason: AnnouncementTestReason | null;
  tested: boolean;
  remaining: number;
}

/** The limits the server enforces (code points, as it counts). */
export const ANNOUNCEMENT_LIMITS = {
  subject: 255,
  text: 10000,
  /** The message's counter shows from here on. */
  textCounterFrom: 9000,
  tests: 10,
} as const;

function invalid(): never {
  throw new ManagedApiError(
    502,
    "invalid-response",
    "Atlas returned an unexpected announcement response.",
  );
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  return value as Record<string, unknown>;
}

function text(value: unknown, max = Infinity, min = 0): string {
  return typeof value === "string" &&
    value.length >= min &&
    [...value].length <= max
    ? value
    : invalid();
}

function nullableText(value: unknown, max = Infinity): string | null {
  return value === null ? null : text(value, max);
}

function count(value: unknown, min = 0): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min
    ? value
    : invalid();
}

function flag(value: unknown): boolean {
  return typeof value === "boolean" ? value : invalid();
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  return allowed.includes(value as T) ? (value as T) : invalid();
}

/** A release name as `ATLAS_RELEASE_VERSION` allows it. */
const RELEASE_VERSION = /^[a-zA-Z0-9._+-]{1,128}$/;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function releaseVersion(value: unknown): string | null {
  if (value === null) return null;
  const version = text(value);
  return RELEASE_VERSION.test(version) ? version : invalid();
}

function id(value: unknown): string {
  const v = text(value);
  return UUID.test(v) ? v : invalid();
}

const STATUSES: readonly AnnouncementStatus[] = [
  "sending",
  "sent",
  "failed",
  "partly-failed",
];
const FAILURE_REASONS: readonly AnnouncementFailureReason[] = [
  "unavailable",
  "refused",
  "no-address",
  "consent-required",
  "directory-sign-in-required",
];
const TEST_REASONS: readonly AnnouncementTestReason[] = [
  "unavailable",
  "refused",
  "no-address",
];

export function parseAnnouncementSummary(value: unknown): AnnouncementSummary {
  const v = record(value);
  const sender = record(v.sender);
  return {
    id: id(v.id),
    subject: text(v.subject, ANNOUNCEMENT_LIMITS.subject, 1),
    releaseVersion: releaseVersion(v.releaseVersion),
    sender: {
      id: id(sender.id),
      displayName: text(sender.displayName, 256, 1),
    },
    mine: flag(v.mine),
    createdAt: text(v.createdAt),
    sentAt: nullableText(v.sentAt),
    recipients: count(v.recipients, 1),
    status: oneOf(v.status, STATUSES),
    batches: count(v.batches, 1),
    sentPeople: count(v.sentPeople),
    failedBatches: count(v.failedBatches),
    failedPeople: count(v.failedPeople),
    uncertainPeople: count(v.uncertainPeople),
    failureReason:
      v.failureReason === null ? null : oneOf(v.failureReason, FAILURE_REASONS),
  };
}

export function parseAnnouncementOverview(
  value: unknown,
): AnnouncementOverview {
  const v = record(value);
  if (!Array.isArray(v.releases) || v.releases.length > 1000) return invalid();
  if (!Array.isArray(v.announcements) || v.announcements.length > 50)
    return invalid();
  return {
    recipients: count(v.recipients, 1),
    email: flag(v.email),
    releases: v.releases.map((item) => {
      const r = record(item);
      return {
        version: releaseVersion(r.version) ?? invalid(),
        date: nullableText(r.date, 64),
        title: text(r.title, 1000),
      };
    }),
    announcements: v.announcements.map(parseAnnouncementSummary),
  };
}

export function parseAnnouncementPreview(value: unknown): AnnouncementPreview {
  const v = record(value);
  return {
    subject: text(v.subject, ANNOUNCEMENT_LIMITS.subject, 1),
    html: text(v.html, 2_000_000, 1),
    recipients: count(v.recipients, 1),
    tested: flag(v.tested),
    releaseDetail:
      v.releaseDetail === null
        ? null
        : oneOf(v.releaseDetail, ["full", "brief", "titles"] as const),
  };
}

export function parseAnnouncementTestResult(
  value: unknown,
): AnnouncementTestResult {
  const v = record(value);
  return {
    status: oneOf(v.status, ["sent", "failed", "uncertain"] as const),
    reason: v.reason === null ? null : oneOf(v.reason, TEST_REASONS),
    tested: flag(v.tested),
    remaining: count(v.remaining),
  };
}

/**
 * The request body of a draft: exactly the three fields of `AnnouncementDraft`, the subject
 * trimmed as the server keeps it (so preview, test and send share one fingerprint).
 */
export function draftBody(draft: AnnouncementDraft): AnnouncementDraft {
  return {
    subject: draft.subject.trim(),
    text: draft.text,
    releaseVersion: draft.releaseVersion,
  };
}

/** Two drafts that the server would treat as the same announcement. */
export function sameDraft(a: AnnouncementDraft, b: AnnouncementDraft): boolean {
  const x = draftBody(a),
    y = draftBody(b);
  return (
    x.subject === y.subject &&
    x.text === y.text &&
    x.releaseVersion === y.releaseVersion
  );
}

/** What the composer keeps across a reload or the consent sign-in. */
export interface StoredComposer {
  subject: string;
  text: string;
  includeNotes: boolean;
  releaseVersion: string | null;
  /** The key of the last send pressed, and the draft it was for. */
  pending: { key: string; draft: AnnouncementDraft } | null;
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const STORAGE_PREFIX = "atlas.announcement-draft";

/** One key per signed-in person, so an administrator never meets another's draft. */
export function composerStorageKey(scope: string | null): string {
  return scope ? `${STORAGE_PREFIX}.${scope}` : STORAGE_PREFIX;
}

/** The browser's sessionStorage, or null where it is unavailable (private mode, tests). */
export function sessionDraftStorage(): DraftStorage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function storedDraft(value: unknown): AnnouncementDraft | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.subject !== "string" ||
    typeof v.text !== "string" ||
    (v.releaseVersion !== null &&
      (typeof v.releaseVersion !== "string" ||
        !RELEASE_VERSION.test(v.releaseVersion)))
  )
    return null;
  return {
    subject: v.subject,
    text: v.text,
    releaseVersion: v.releaseVersion as string | null,
  };
}

export function readStoredComposer(
  storage: DraftStorage | null,
  scope: string | null,
): StoredComposer | null {
  try {
    const raw = storage?.getItem(composerStorageKey(scope));
    if (!raw) return null;
    const v = JSON.parse(raw) as Record<string, unknown>;
    const draft = storedDraft(v);
    if (!draft || typeof v.includeNotes !== "boolean") return null;
    const pending = v.pending as Record<string, unknown> | null | undefined;
    const pendingDraft = pending ? storedDraft(pending.draft) : null;
    return {
      ...draft,
      includeNotes: v.includeNotes,
      pending:
        pending &&
        pendingDraft &&
        typeof pending.key === "string" &&
        UUID.test(pending.key)
          ? { key: pending.key, draft: pendingDraft }
          : null,
    };
  } catch {
    return null;
  }
}

export function writeStoredComposer(
  storage: DraftStorage | null,
  scope: string | null,
  value: StoredComposer,
): void {
  try {
    storage?.setItem(composerStorageKey(scope), JSON.stringify(value));
  } catch {
    // Full or blocked storage: the draft just does not survive a reload.
  }
}

export function clearStoredComposer(
  storage: DraftStorage | null,
  scope: string | null,
): void {
  try {
    storage?.removeItem(composerStorageKey(scope));
  } catch {
    // Nothing to clear.
  }
}

/**
 * The send key for `draft`: the pending one when it was made for this same draft (a retried
 * press, a reload, the return from the consent sign-in), else a new one.
 */
export function sendKeyFor(
  pending: StoredComposer["pending"],
  draft: AnnouncementDraft,
  newKey: () => string = () => globalThis.crypto.randomUUID(),
): { key: string; draft: AnnouncementDraft } {
  const body = draftBody(draft);
  return pending && sameDraft(pending.draft, body)
    ? { key: pending.key, draft: body }
    : { key: newKey(), draft: body };
}

const BASE = "/api/v1/admin/announcements";

export function createAnnouncementsClient(
  fetcher: typeof fetch = (...args) => fetch(...args),
) {
  let csrf: string | null = null;

  async function send(path: string, init?: RequestInit): Promise<unknown> {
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
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = parseErrorBody(body);
      throw new ManagedApiError(
        response.status,
        error?.code ?? "service-unavailable",
        error?.error ?? "Atlas could not complete this request.",
        error?.requestId ?? null,
      );
    }
    return body;
  }

  /** A POST with the CSRF token, retried once with a fresh token on `csrf-invalid`. */
  async function post(
    path: string,
    {
      body,
      headers = {},
      signal,
    }: {
      body?: AnnouncementDraft;
      headers?: Record<string, string>;
      signal?: AbortSignal;
    } = {},
  ): Promise<unknown> {
    async function attempt() {
      csrf ??= parseCsrfToken(await send("/api/auth/csrf", { signal }));
      return send(path, {
        method: "POST",
        headers: {
          ...headers,
          ...(body ? { "Content-Type": "application/json" } : {}),
          "X-CSRF-Token": csrf,
        },
        // No body at all for retry: the route accepts none.
        body: body ? JSON.stringify(draftBody(body)) : undefined,
        signal,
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

  return {
    async overview(signal?: AbortSignal): Promise<AnnouncementOverview> {
      return parseAnnouncementOverview(await send(BASE, { signal }));
    },
    /** The email exactly as it would be sent; sends nothing. */
    async preview(
      draft: AnnouncementDraft,
      signal?: AbortSignal,
    ): Promise<AnnouncementPreview> {
      return parseAnnouncementPreview(
        await post(`${BASE}/preview`, { body: draft, signal }),
      );
    },
    /** The draft to the administrator only (at most 10 an hour, 429 after). */
    async test(draft: AnnouncementDraft): Promise<AnnouncementTestResult> {
      return parseAnnouncementTestResult(
        await post(`${BASE}/test`, { body: draft }),
      );
    },
    /**
     * The draft to everyone. `idempotencyKey` comes from `sendKeyFor`: the same key and draft
     * answer the same announcement, so pressing again never sends a batch twice.
     */
    async send(
      draft: AnnouncementDraft,
      idempotencyKey: string,
    ): Promise<AnnouncementSummary> {
      return parseAnnouncementSummary(
        await post(BASE, {
          body: draft,
          headers: { "Idempotency-Key": idempotencyKey },
        }),
      );
    },
    /** The announcement's failed batches again (only its sender may). */
    async retry(id: string): Promise<AnnouncementSummary> {
      return parseAnnouncementSummary(
        await post(`${BASE}/${encodeURIComponent(id)}/retry`),
      );
    },
  };
}

export type AnnouncementsClient = ReturnType<typeof createAnnouncementsClient>;

let shared: AnnouncementsClient | null = null;
/** The one client the app uses (created on first use, so tests can import without a window). */
export function announcementsClient(): AnnouncementsClient {
  shared ??= createAnnouncementsClient();
  return shared;
}

/**
 * Puts `next` in place of the shared client and returns the one it replaced (`null`: none yet).
 * The Settings preview (development builds) points it at its in-memory sample server.
 */
export function replaceAnnouncementsClient(
  next: AnnouncementsClient | null,
): AnnouncementsClient | null {
  const previous = shared;
  shared = next;
  return previous;
}
