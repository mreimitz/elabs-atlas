/**
 * DG-295: the hosted client call for a story's readiness report,
 * `GET /api/v1/stories/{documentId}/readiness` (`getStoryReadiness`,
 * `server/managed/routes/story-readiness.mjs`). One read checks the story for the caller, per
 * route with the default route first; each problem names its class, its place and a fix.
 *
 * Kept beside the managed client (`client.ts`) with the client's transport rules, as
 * `story-contract-client.ts` is: same-origin, no-store, JSON; a refusal is the contract's
 * `ManagedApiError` (a 401 `authentication-required` ends the session, `session-end.ts`), a lost
 * connection the `network` error, and a body that is not a `StoryReadiness` the
 * `invalid-response` error. A read: no CSRF token, If-Match or ETag; nothing is stored.
 *
 * A class the client does not know yet is kept as written (the report reuses the resolver's
 * statuses, so a status added later still reaches the list, under a general label).
 */
import { isAbort, ManagedApiError, MANAGED_ERROR_MESSAGES } from "./client";
import { parseErrorBody } from "./guards";
import { noteAuthRefusal } from "./session-end";

export const READINESS_VIEWS = [
  "publication-live",
  "publication-approved",
  "revision-live",
  "revision-pinned",
] as const;
export type ReadinessView = (typeof READINESS_VIEWS)[number];

export type ReadinessClass =
  | "unavailable"
  | "restricted"
  | "demo-unframeable"
  | "media-missing"
  | "unreachable"
  | "source-changed"
  | "over-budget"
  | "unfinished";

export interface ReadinessProblem {
  /** One of `ReadinessClass`, or a class added on the server later. */
  class: ReadinessClass | (string & {});
  cause: string;
  /** 1-based place of the authored route stop the problem sits under. */
  stop: number;
  /** 1-based place of the scene in the route's played order; null when there is none. */
  position: number | null;
  /** The scene or instance key; never on a restricted row. */
  sceneId?: string;
  /** The authored stop of an unreachable row. */
  stopId?: string;
  /** The linked source story of a source-changed row. */
  source?: string;
  /** False only for source-changed (informational). */
  blocking: boolean;
  fix: string;
}

export interface ReadinessRoute {
  id: string;
  title: string;
  default: boolean;
  ready: boolean;
  problems: ReadinessProblem[];
}

export interface StoryReadiness {
  story: string;
  title: string;
  revisionId: string;
  publicationId?: string;
  view: ReadinessView;
  checkedAt: string;
  scope: "this-device";
  ready: boolean;
  routes: ReadinessRoute[];
  notChecked: string[];
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;
const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isPlace = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1;

function parseProblem(value: unknown): ReadinessProblem | null {
  if (!isObject(value)) return null;
  const v = value;
  if (
    !isText(v.class) ||
    !isText(v.cause) ||
    !isPlace(v.stop) ||
    !(v.position === null || isPlace(v.position)) ||
    typeof v.blocking !== "boolean" ||
    !isText(v.fix)
  )
    return null;
  for (const key of ["sceneId", "stopId", "source"] as const)
    if (v[key] !== undefined && !isText(v[key])) return null;
  // A restricted row never names what it hides; one that does is not this contract.
  if (v.class === "restricted" && v.sceneId !== undefined) return null;
  return {
    class: v.class,
    cause: v.cause,
    stop: v.stop,
    position: v.position as number | null,
    ...(v.sceneId !== undefined ? { sceneId: v.sceneId as string } : {}),
    ...(v.stopId !== undefined ? { stopId: v.stopId as string } : {}),
    ...(v.source !== undefined ? { source: v.source as string } : {}),
    blocking: v.blocking,
    fix: v.fix,
  };
}

function parseRoute(value: unknown): ReadinessRoute | null {
  if (!isObject(value)) return null;
  const v = value;
  if (
    !isText(v.id) ||
    typeof v.title !== "string" ||
    typeof v.default !== "boolean" ||
    typeof v.ready !== "boolean" ||
    !Array.isArray(v.problems)
  )
    return null;
  const problems = v.problems.map(parseProblem);
  if (problems.some((p) => p === null)) return null;
  return {
    id: v.id,
    title: v.title,
    default: v.default,
    ready: v.ready,
    problems: problems as ReadinessProblem[],
  };
}

/** The answer as a `StoryReadiness`, or null when it is not one. */
export function parseStoryReadiness(value: unknown): StoryReadiness | null {
  if (!isObject(value)) return null;
  const v = value;
  if (
    !isText(v.story) ||
    typeof v.title !== "string" ||
    !isText(v.revisionId) ||
    (v.publicationId !== undefined && !isText(v.publicationId)) ||
    !READINESS_VIEWS.includes(v.view as ReadinessView) ||
    !isText(v.checkedAt) ||
    Number.isNaN(Date.parse(v.checkedAt)) ||
    v.scope !== "this-device" ||
    typeof v.ready !== "boolean" ||
    !Array.isArray(v.routes) ||
    !Array.isArray(v.notChecked) ||
    !v.notChecked.every(isText)
  )
    return null;
  const routes = v.routes.map(parseRoute);
  if (routes.some((r) => r === null)) return null;
  return {
    story: v.story,
    title: v.title,
    revisionId: v.revisionId,
    ...(v.publicationId !== undefined
      ? { publicationId: v.publicationId as string }
      : {}),
    view: v.view as ReadinessView,
    checkedAt: v.checkedAt,
    scope: "this-device",
    ready: v.ready,
    routes: routes as ReadinessRoute[],
    notChecked: v.notChecked as string[],
  };
}

/** `GET /api/v1/stories/{storyId}/readiness[?view=…]`. */
export async function getStoryReadiness(
  storyId: string,
  view: ReadinessView | null = null,
  signal?: AbortSignal,
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): Promise<StoryReadiness> {
  const search = view ? `?${new URLSearchParams({ view })}` : "";
  let response: Response;
  try {
    response = await fetcher(
      `/api/v1/stories/${encodeURIComponent(storyId)}/readiness${search}`,
      {
        signal,
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      },
    );
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ManagedApiError(0, "network", MANAGED_ERROR_MESSAGES.network);
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const envelope = parseErrorBody(body);
    const error = new ManagedApiError(
      response.status,
      envelope?.code ??
        (response.status === 401
          ? "authentication-required"
          : "service-unavailable"),
      envelope?.error ?? response.statusText,
      envelope?.requestId ?? null,
    );
    noteAuthRefusal(error.status, error.code);
    throw error;
  }
  const report = parseStoryReadiness(body);
  if (!report)
    throw new ManagedApiError(
      503,
      "invalid-response",
      MANAGED_ERROR_MESSAGES["invalid-response"],
    );
  return report;
}
