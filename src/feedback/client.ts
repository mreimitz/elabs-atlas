/**
 * The browser side of user feedback (DG-308): send a marked-up screenshot, list one's own
 * submissions, and the administrator's settings and submission list. Requests and errors follow
 * the managed client: same-origin credentials, `X-CSRF-Token` on every unsafe method (fetched
 * once, refreshed once on `csrf-invalid`), and the `{error, code, requestId}` envelope turned
 * into a `ManagedApiError`. Responses are checked before the UI sees them; settings never carry
 * the token itself. DG-309: each submission names the release that fixed it (`fixedInVersion`),
 * and administrators list the releases whose fix notices are still to be emailed and send them.
 */
import { ManagedApiError } from "../managed/client";
import {
  parseCsrfToken,
  parseErrorBody,
  parseResponseEtag,
} from "../managed/guards";

export type FeedbackKind = "bug" | "feature";
export type FeedbackStatus = "saved" | "filed" | "failed" | "closed";
export type FeedbackShape = "box" | "arrow" | "pen";

export interface FeedbackPerson {
  id: string;
  displayName: string;
}

export interface Feedback {
  id: string;
  kind: FeedbackKind;
  title: string;
  description: string;
  status: FeedbackStatus;
  issueNumber: number | null;
  issueUrl: string | null;
  createdAt: string;
  updatedAt: string;
  submitter: FeedbackPerson;
  page: { url: string; documentTitle: string | null };
  marks: { number: number; shape: FeedbackShape; comment: string }[];
  lastError: string | null;
  /** DG-309: the release that fixed it, or null. */
  fixedInVersion: string | null;
}

/** DG-309: a release with fixed feedback whose notices were not all emailed yet. */
export interface FeedbackFixRelease {
  version: string;
  /** How many people still wait for the email, and how many of their submissions it fixed. */
  people: number;
  items: number;
}

/** DG-309: one press of Send fix notices. */
export interface FeedbackFixNoticeResult {
  version: string;
  sent: number;
  skipped: number;
  remaining: number;
  /** DG-403: the deployment sends no email (`ATLAS_MAIL=none`); nothing was sent. */
  email?: "off";
}

export interface FeedbackContext {
  url: string;
  route: string;
  documentId: string | null;
  documentTitle: string | null;
  viewport: { width: number; height: number };
  devicePixelRatio: number;
  userAgent: string;
  theme: string;
  releaseVersion: string | null;
}

export interface FeedbackSubmission {
  kind: FeedbackKind;
  title: string;
  description?: string;
  marks: { number: number; shape: FeedbackShape; comment: string }[];
  context: FeedbackContext;
}

export interface FeedbackSettings {
  repository: string | null;
  tokenSet: boolean;
  tokenHint: string | null;
  updatedAt: string | null;
  updatedBy: FeedbackPerson | null;
}

export interface FeedbackSettingsTest {
  ok: boolean;
  problem: string | null;
  canWriteIssues: boolean;
  canWriteContents: boolean;
}

export interface FeedbackPage {
  items: Feedback[];
  nextCursor: string | null;
}

/** The limits the server enforces, checked before sending so a refusal is never the first word. */
export const FEEDBACK_LIMITS = {
  title: 200,
  marks: 30,
  comment: 4000,
  description: 4000,
  screenshotBytes: 5 * 1024 * 1024,
} as const;

function invalid(): never {
  throw new ManagedApiError(
    502,
    "invalid-response",
    "Atlas returned an unexpected feedback response.",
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

function nullableText(value: unknown): string | null {
  return value === null ? null : text(value);
}

/** An issue link only to GitHub over https, never with credentials or a port. */
function issueLink(value: unknown): string | null {
  if (value === null) return null;
  try {
    const url = new URL(text(value));
    if (
      url.protocol !== "https:" ||
      url.hostname !== "github.com" ||
      url.username ||
      url.password ||
      url.port
    )
      return invalid();
    return url.toString();
  } catch {
    return invalid();
  }
}

/** A release name as `ATLAS_RELEASE_VERSION` allows it. */
const RELEASE_VERSION = /^[a-zA-Z0-9._+-]{1,128}$/;

function releaseVersion(value: unknown): string {
  const version = text(value);
  return RELEASE_VERSION.test(version) ? version : invalid();
}

function count(value: unknown, min = 0): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min
    ? value
    : invalid();
}

function person(value: unknown): FeedbackPerson {
  const v = record(value);
  return { id: text(v.id), displayName: text(v.displayName) };
}

const KINDS: readonly FeedbackKind[] = ["bug", "feature"];
const STATUSES: readonly FeedbackStatus[] = [
  "saved",
  "filed",
  "failed",
  "closed",
];
const SHAPES: readonly FeedbackShape[] = ["box", "arrow", "pen"];

export function parseFeedback(value: unknown): Feedback {
  const v = record(value);
  const kind = v.kind as FeedbackKind;
  const status = v.status as FeedbackStatus;
  if (!KINDS.includes(kind) || !STATUSES.includes(status)) return invalid();
  const issueNumber = v.issueNumber;
  if (
    issueNumber !== null &&
    (typeof issueNumber !== "number" || !Number.isInteger(issueNumber))
  )
    return invalid();
  const page = record(v.page);
  if (!Array.isArray(v.marks)) return invalid();
  return {
    id: text(v.id),
    kind,
    title: text(v.title),
    description: v.description === undefined ? "" : text(v.description),
    status,
    issueNumber,
    issueUrl: issueLink(v.issueUrl),
    createdAt: text(v.createdAt),
    updatedAt: text(v.updatedAt),
    submitter: person(v.submitter),
    page: {
      url: text(page.url),
      documentTitle: nullableText(page.documentTitle),
    },
    marks: v.marks.map((item) => {
      const m = record(item);
      const shape = m.shape as FeedbackShape;
      if (typeof m.number !== "number" || !SHAPES.includes(shape))
        return invalid();
      return { number: m.number, shape, comment: text(m.comment) };
    }),
    lastError: v.lastError === undefined ? null : nullableText(v.lastError),
    fixedInVersion:
      v.fixedInVersion === undefined || v.fixedInVersion === null
        ? null
        : releaseVersion(v.fixedInVersion),
  };
}

export function parseFeedbackFixNotices(value: unknown): FeedbackFixRelease[] {
  const v = record(value);
  if (!Array.isArray(v.releases) || v.releases.length > 20) return invalid();
  return v.releases.map((item) => {
    const r = record(item);
    return {
      version: releaseVersion(r.version),
      people: count(r.people, 1),
      items: count(r.items, 1),
    };
  });
}

export function parseFeedbackFixNoticeResult(
  value: unknown,
): FeedbackFixNoticeResult {
  const v = record(value);
  return {
    version: releaseVersion(v.version),
    sent: count(v.sent),
    skipped: count(v.skipped),
    remaining: count(v.remaining),
    ...(v.email === undefined
      ? {}
      : v.email === "off"
        ? { email: "off" as const }
        : invalid()),
  };
}

export function parseFeedbackPage(value: unknown): FeedbackPage {
  const v = record(value);
  if (!Array.isArray(v.items)) return invalid();
  const cursor = v.nextCursor;
  if (cursor !== undefined && cursor !== null && typeof cursor !== "string")
    return invalid();
  return {
    items: v.items.map(parseFeedback),
    nextCursor: typeof cursor === "string" ? cursor : null,
  };
}

/** Settings without the token: a response that carries one is refused, never shown. */
export function parseFeedbackSettings(value: unknown): FeedbackSettings {
  const v = record(value);
  if ("token" in v) return invalid();
  if (typeof v.tokenSet !== "boolean") return invalid();
  return {
    repository: nullableText(v.repository),
    tokenSet: v.tokenSet,
    tokenHint: nullableText(v.tokenHint ?? null),
    updatedAt: nullableText(v.updatedAt ?? null),
    updatedBy:
      v.updatedBy === null || v.updatedBy === undefined
        ? null
        : person(v.updatedBy),
  };
}

export function parseFeedbackSettingsTest(
  value: unknown,
): FeedbackSettingsTest {
  const v = record(value);
  if (
    typeof v.ok !== "boolean" ||
    typeof v.canWriteIssues !== "boolean" ||
    typeof v.canWriteContents !== "boolean"
  )
    return invalid();
  return {
    ok: v.ok,
    problem: nullableText(v.problem ?? null),
    canWriteIssues: v.canWriteIssues,
    canWriteContents: v.canWriteContents,
  };
}

/** The screenshot address of one submission (submitter or administrator only). */
export function feedbackScreenshotUrl(id: string): string {
  return `/api/v1/feedback/${encodeURIComponent(id)}/screenshot`;
}

function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}

export function createFeedbackClient(
  fetcher: typeof fetch = (...args) => fetch(...args),
  idempotencyKey: () => string = newIdempotencyKey,
) {
  let csrf: string | null = null;

  async function send(
    path: string,
    init?: RequestInit,
  ): Promise<{ body: unknown; etag: string | null }> {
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
    return { body, etag: parseResponseEtag(response.headers.get("ETag")) };
  }

  /** An unsafe request with the CSRF token, retried once with a fresh token on `csrf-invalid`. */
  async function unsafe(
    path: string,
    init: {
      method: "POST" | "PUT";
      headers?: Record<string, string>;
      body?: BodyInit;
    },
  ) {
    async function attempt() {
      csrf ??= parseCsrfToken((await send("/api/auth/csrf")).body);
      return send(path, {
        method: init.method,
        headers: { ...init.headers, "X-CSRF-Token": csrf },
        body: init.body,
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

  const json = { "Content-Type": "application/json" };

  return {
    /**
     * Send one submission. The same idempotency key is used for the CSRF retry, so a request
     * that reached the server before its token was refused cannot be filed twice.
     */
    async submit(
      submission: FeedbackSubmission,
      screenshot: Blob,
    ): Promise<Feedback> {
      const key = idempotencyKey();
      const form = new FormData();
      // A plain text field: the server refuses a `feedback` part with a filename.
      form.append("feedback", JSON.stringify(submission));
      form.append(
        "screenshot",
        screenshot.type === "image/png"
          ? screenshot
          : new Blob([screenshot], { type: "image/png" }),
        "screenshot.png",
      );
      const { body } = await unsafe("/api/v1/feedback", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: form,
      });
      return parseFeedback(body);
    },
    async mine(signal?: AbortSignal): Promise<Feedback[]> {
      return parseFeedbackPage(
        (await send("/api/v1/feedback/mine", { signal })).body,
      ).items;
    },
    async adminList(
      options: {
        cursor?: string | null;
        limit?: number;
        signal?: AbortSignal;
      } = {},
    ): Promise<FeedbackPage> {
      const query = new URLSearchParams();
      if (options.cursor) query.set("cursor", options.cursor);
      if (options.limit) query.set("limit", String(options.limit));
      const search = query.toString();
      const suffix = search ? `?${search}` : "";
      return parseFeedbackPage(
        (
          await send(`/api/v1/admin/feedback${suffix}`, {
            signal: options.signal,
          })
        ).body,
      );
    },
    async resend(id: string): Promise<Feedback> {
      const { body } = await unsafe(
        `/api/v1/admin/feedback/${encodeURIComponent(id)}/resend`,
        { method: "POST", headers: json, body: "{}" },
      );
      return parseFeedback(body);
    },
    async settings(
      signal?: AbortSignal,
    ): Promise<{ settings: FeedbackSettings; etag: string | null }> {
      const { body, etag } = await send("/api/v1/admin/feedback-settings", {
        signal,
      });
      return { settings: parseFeedbackSettings(body), etag };
    },
    /** `token` absent keeps the stored one, `null` clears it. */
    async saveSettings(
      value: { repository: string | null; token?: string | null },
      etag: string | null,
    ): Promise<{ settings: FeedbackSettings; etag: string | null }> {
      const { body, etag: next } = await unsafe(
        "/api/v1/admin/feedback-settings",
        {
          method: "PUT",
          headers: etag ? { ...json, "If-Match": etag } : json,
          body: JSON.stringify(value),
        },
      );
      return { settings: parseFeedbackSettings(body), etag: next };
    },
    /** DG-309: the releases whose fix notices are still to be emailed, newest fix first. */
    async fixNotices(signal?: AbortSignal): Promise<FeedbackFixRelease[]> {
      return parseFeedbackFixNotices(
        (await send("/api/v1/admin/feedback-fix-notices", { signal })).body,
      );
    },
    /**
     * DG-309: email each submitter of `version` their fixed feedback, from the administrator's
     * own mailbox. Refused with 403 `consent-required` or `directory-sign-in-required` before
     * anything was sent.
     */
    async sendFixNotices(version: string): Promise<FeedbackFixNoticeResult> {
      const { body } = await unsafe("/api/v1/admin/feedback-fix-notices", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ version }),
      });
      return parseFeedbackFixNoticeResult(body);
    },
    async testSettings(): Promise<FeedbackSettingsTest> {
      // No body: the route accepts none (400 body-not-supported otherwise).
      const { body } = await unsafe("/api/v1/admin/feedback-settings/test", {
        method: "POST",
      });
      return parseFeedbackSettingsTest(body);
    },
  };
}

export type FeedbackClient = ReturnType<typeof createFeedbackClient>;

let shared: FeedbackClient | null = null;
/** The one client the app uses (created on first use, so tests can import without a window). */
export function feedbackClient(): FeedbackClient {
  shared ??= createFeedbackClient();
  return shared;
}

/**
 * Puts `next` in place of the shared client and returns the one it replaced (`null`: none yet).
 * The Settings preview (development builds) points it at its in-memory sample server.
 */
export function replaceFeedbackClient(
  next: FeedbackClient | null,
): FeedbackClient | null {
  const previous = shared;
  shared = next;
  return previous;
}
