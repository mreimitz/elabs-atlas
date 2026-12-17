/**
 * DG-225: the hosted client call for a story's template contract, `GET /api/v1/story-contract`
 * (`getStoryContract`, `server/managed/routes/story-contracts.mjs`). It answers the compiled
 * contract of the approved publication of a brand template, by name and optional version.
 *
 * Kept beside the managed client (`client.ts`) rather than in it, with the client's transport
 * rules: same-origin, no-store, JSON; a refusal is the contract's `ManagedApiError` (a 401
 * `authentication-required` ends the session, `session-end.ts`), a lost connection the
 * `network` error, and a body that is not a `StoryContract` the `invalid-response` error. A read:
 * no CSRF token, If-Match or ETag.
 */
import type { ContentThemeInput } from "../themes/content-root.mjs";
import { isAbort, ManagedApiError, MANAGED_ERROR_MESSAGES } from "./client";
import { parseErrorBody } from "./guards";
import { noteAuthRefusal } from "./session-end";

/** The template a story names: its manifest name and, optionally, a version. */
export interface StoryContractQuery {
  template: string;
  version: string | null;
  /** DG-547: the theme package version the story pins (`package-version:`). */
  packageVersion?: string | null;
}

/** What `GET /api/v1/story-contract` answers. */
export interface StoryContract {
  template: string;
  version: string;
  publicationId: string;
  documentId: string;
  contract: Record<string, unknown>;
  /** DG-324: the template's resolved theme, absent when it resolves none. */
  contentTheme?: ContentThemeInput;
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

/** The answer as a `StoryContract`, or null when it is not one. */
export function parseStoryContract(value: unknown): StoryContract | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const contract = v.contract;
  if (
    !isText(v.template) ||
    !isText(v.version) ||
    !isText(v.publicationId) ||
    !isText(v.documentId) ||
    !contract ||
    typeof contract !== "object" ||
    Array.isArray(contract)
  )
    return null;
  const contentTheme = contentThemeOf(v.theme);
  return {
    template: v.template,
    version: v.version,
    publicationId: v.publicationId,
    documentId: v.documentId,
    contract: contract as Record<string, unknown>,
    ...(contentTheme ? { contentTheme } : {}),
  };
}

/** The effective theme of the answer's `theme` (`presentResolution`), or null. */
function contentThemeOf(theme: unknown): ContentThemeInput | null {
  if (!theme || typeof theme !== "object" || Array.isArray(theme)) return null;
  const effective = (theme as Record<string, unknown>).effective;
  return effective && typeof effective === "object" && !Array.isArray(effective)
    ? (effective as ContentThemeInput)
    : null;
}

/** `GET /api/v1/story-contract?template=…[&version=…]`. */
export async function getStoryContract(
  query: StoryContractQuery,
  signal?: AbortSignal,
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): Promise<StoryContract> {
  const search = new URLSearchParams({ template: query.template });
  if (query.version) search.set("version", query.version);
  if (query.packageVersion) search.set("packageVersion", query.packageVersion);
  let response: Response;
  try {
    response = await fetcher(`/api/v1/story-contract?${search}`, {
      signal,
      cache: "no-store",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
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
  const contract = parseStoryContract(body);
  if (!contract)
    throw new ManagedApiError(
      503,
      "invalid-response",
      MANAGED_ERROR_MESSAGES["invalid-response"],
    );
  return contract;
}
