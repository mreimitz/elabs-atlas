/**
 * DG-289: the story page's read of its session manifest (DG-288,
 * `GET /api/v1/stories/{documentId}/manifest`) and the browser recheck of owner decision U3.
 *
 * - `mode` (`explore` | `present`) is sent as `?mode=<value>` only when the caller names one
 *   (the server side is DG-292's); without it the request carries no `mode` key at all, because
 *   the route answers 400 to a query key it does not know.
 * - `view` is sent only when it is not the server's default (`publication-live`).
 * - The request follows the managed client's rules (`src/managed/client.ts`): same origin,
 *   `cache: "no-store"`, JSON accept; a refusal is a `ManagedApiError` and an expired session
 *   is reported to `noteAuthRefusal`, so the app's sign-in screen follows as on every page.
 * - The recheck (`createManifestRecheck`) re-reads the manifest once `MANIFEST_RECHECK_MS` has
 *   passed (navigation.ts `recheckDue`): on its timer, and at the reader's next step when the
 *   timer was missed (a sleeping tab). It never polls faster; the caller applies the result
 *   (`applyRefetchedManifest`), so a session keeps its revisions (S14).
 */
import { MANAGED_ERROR_MESSAGES, ManagedApiError } from "../../managed/client";
import { noteAuthRefusal } from "../../managed/session-end";
import type { StoryManifest } from "../manifest";
import { MANIFEST_RECHECK_MS, recheckDue } from "../navigation";

export type StoryMode = "explore" | "present";

/** The manifest views of DG-288 (`server/managed/routes/story-manifest.mjs`). */
export type ManifestView =
  | "publication-live"
  | "publication-approved"
  | "revision-live"
  | "revision-pinned";

const DEFAULT_VIEW: ManifestView = "publication-live";

export interface ManifestRequest {
  readonly mode?: StoryMode;
  readonly view?: ManifestView;
  readonly signal?: AbortSignal;
  /** Defaults to the page's `fetch`; tests pass a recording stand-in. */
  readonly fetch?: typeof fetch;
}

/** The manifest route's address for a story, with exactly the query keys the caller named. */
export function manifestUrl(
  storyId: string,
  options: Pick<ManifestRequest, "mode" | "view"> = {},
): string {
  const query = new URLSearchParams();
  if (options.view && options.view !== DEFAULT_VIEW)
    query.set("view", options.view);
  if (options.mode) query.set("mode", options.mode);
  const text = query.toString();
  return `/api/v1/stories/${encodeURIComponent(storyId)}/manifest${text ? `?${text}` : ""}`;
}

interface ErrorBody {
  readonly error?: { readonly code?: unknown; readonly message?: unknown };
  readonly requestId?: unknown;
}

async function refusal(response: Response): Promise<ManagedApiError> {
  let body: ErrorBody = {};
  try {
    body = (await response.json()) as ErrorBody;
  } catch {
    // Not JSON: the status speaks for itself.
  }
  const code =
    typeof body.error?.code === "string" ? body.error.code : "unknown";
  const message =
    typeof body.error?.message === "string"
      ? body.error.message
      : ((MANAGED_ERROR_MESSAGES as Record<string, string>)[code] ??
        `The story could not be read (${response.status}).`);
  noteAuthRefusal(response.status, code);
  return new ManagedApiError(
    response.status,
    code,
    message,
    typeof body.requestId === "string" ? body.requestId : undefined,
  );
}

const isManifest = (value: unknown): value is StoryManifest =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { story?: unknown }).story === "string" &&
  Array.isArray((value as { scenes?: unknown }).scenes) &&
  Array.isArray((value as { routes?: unknown }).routes) &&
  Array.isArray((value as { connections?: unknown }).connections) &&
  Array.isArray((value as { sections?: unknown }).sections);

/** Reads a story's session manifest; throws `ManagedApiError` on a refusal. */
export async function fetchStoryManifest(
  storyId: string,
  request: ManifestRequest = {},
): Promise<StoryManifest> {
  const run = request.fetch ?? fetch;
  const response = await run(manifestUrl(storyId, request), {
    method: "GET",
    cache: "no-store",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    ...(request.signal ? { signal: request.signal } : {}),
  });
  if (!response.ok) throw await refusal(response);
  const value: unknown = await response.json();
  if (!isManifest(value))
    throw new ManagedApiError(
      response.status,
      "invalid-response",
      "The story's manifest could not be read.",
    );
  return value;
}

/** What the reader's open read answered, and the view that answered it. */
export interface ReaderManifest {
  readonly manifest: StoryManifest;
  readonly view: ManifestView;
}

/**
 * The page's first read. It asks the published story first (`publication-live`, what every
 * reader sees); only a 404 retries `revision-live`, which the server answers for the story's
 * authors (their unpublished draft) and answers 404 again to anyone else, so that 404 stays the
 * error. 401, 403 and every other failure are never retried. The view that answered is returned
 * so the recheck asks the same one and never silently moves from the published story to a draft.
 */
export async function fetchStoryManifestForReader(
  storyId: string,
  request: Omit<ManifestRequest, "view"> = {},
): Promise<ReaderManifest> {
  try {
    const manifest = await fetchStoryManifest(storyId, {
      ...request,
      view: "publication-live",
    });
    return { manifest, view: "publication-live" };
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    if (
      (error as Error | null)?.name !== "ManagedApiError" ||
      status !== 404 ||
      request.signal?.aborted
    )
      throw error;
  }
  const manifest = await fetchStoryManifest(storyId, {
    ...request,
    view: "revision-live",
  });
  return { manifest, view: "revision-live" };
}

/**
 * Runs a recheck's read; when the server says the reader lost the story (403 or 404) calls
 * `onLost` and still throws, so the recheck keeps its rule. Other failures (401 goes to
 * `noteAuthRefusal` in `refusal`; a network error) pass through untouched.
 */
export async function endOnLoss(
  read: () => Promise<StoryManifest>,
  onLost: () => void,
): Promise<StoryManifest> {
  try {
    return await read();
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    if (
      (error as Error | null)?.name === "ManagedApiError" &&
      (status === 403 || status === 404)
    )
      onLost();
    throw error;
  }
}

export interface ManifestRecheck {
  /** The reader took a step: re-read now when the recheck is overdue (a missed timer). */
  step(): void;
  /** A read happened elsewhere (the first load): the next recheck counts from `at`. */
  readAt(at: number): void;
  dispose(): void;
}

export interface ManifestRecheckOptions {
  /** Re-reads the manifest; the caller applies it. */
  readonly read: () => Promise<void>;
  readonly now?: () => number;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly intervalMs?: number;
}

/** The U3 browser recheck: on a timer every `MANIFEST_RECHECK_MS`, and at an overdue step. */
export function createManifestRecheck(
  options: ManifestRecheckOptions,
): ManifestRecheck {
  const now = options.now ?? Date.now;
  const interval = options.intervalMs ?? MANIFEST_RECHECK_MS;
  const setTimer =
    options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer =
    options.clearTimer ??
    ((handle: unknown) =>
      clearTimeout(handle as ReturnType<typeof setTimeout>));
  let last = now();
  let handle: unknown = null;
  let running = false;
  let disposed = false;

  const due = () =>
    interval === MANIFEST_RECHECK_MS
      ? recheckDue(last, now())
      : now() - last >= interval;

  const arm = () => {
    if (handle !== null) clearTimer(handle);
    handle = disposed ? null : setTimer(() => void check(), interval);
  };

  const check = async () => {
    if (running || disposed) return;
    running = true;
    try {
      await options.read();
    } catch {
      // A failed recheck keeps the session as it is; the next one tries again.
    } finally {
      running = false;
      last = now();
      arm();
    }
  };

  arm();
  return {
    step() {
      if (due()) void check();
    },
    readAt(at) {
      last = at;
      arm();
    },
    dispose() {
      disposed = true;
      if (handle !== null) clearTimer(handle);
      handle = null;
    },
  };
}
