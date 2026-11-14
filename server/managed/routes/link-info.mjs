import { defineRoutes } from "./table.mjs";
import { domainError, invalid, protectedRead } from "./domain.mjs";
import { TransportError } from "./transport.mjs";
import { LinkInfoError, MAX_LINK_URL_LENGTH } from "../link-info.mjs";

/**
 * DG-283 outside-link details route: the title, summary, picture address,
 * site name and framing answer of an outside page, for the link preview card
 * (server/managed/link-info.mjs).
 *
 * The handler reads the transport-facing `dependencies.linkInfo` service
 * built by the composition (503 without it). Signed-in browser session only,
 * like every `/api/v1` route; there is no personal API key access. Query:
 * `url` (required, an absolute http(s) address of at most 2048 characters);
 * any other or repeated key is 400. An address refused from its text alone
 * (another scheme, credentials, a non-default port, a literal private
 * address, a local or single-label name, too long), before or after a
 * redirect, is 400 `invalid-request`. The per-person rate limit and the
 * concurrent-fetch cap are 429 `capacity-exceeded` with `Retry-After`. An
 * upstream failure is still 200 with the nullable fields null; so is a host
 * name that resolves to a private or internal address (nothing is fetched),
 * so the answer never tells whether an internal name exists. Reads only: no
 * CSRF, audit or ETag.
 */

const query = Object.freeze({
  url: (value) => {
    if (!value || value.length > MAX_LINK_URL_LENGTH) throw invalid();
    return value;
  },
});

function linkInfoError(error) {
  if (error instanceof LinkInfoError)
    return error.code === "disallowed"
      ? invalid()
      : new TransportError(
          429,
          "capacity-exceeded",
          "Request limit was exceeded.",
        );
  return domainError(error);
}

/** GET /api/v1/link-info (getLinkInfo): `LinkInfo`. */
function getLinkInfo(context) {
  const linkInfo = context.dependencies?.linkInfo;
  const usable = typeof linkInfo?.lookup === "function";
  return protectedRead(
    { query, required: ["url"], mapError: linkInfoError },
    async ({ actor, query: q, reads }) => {
      try {
        return { body: await reads.lookup({ actor, url: q.url }) };
      } catch (error) {
        if (error instanceof LinkInfoError && error.retryAfterSeconds)
          context.res.setHeader("Retry-After", String(error.retryAfterSeconds));
        throw error;
      }
    },
  )({
    ...context,
    dependencies: {
      ...context.dependencies,
      reads: usable ? linkInfo : undefined,
    },
  });
}

export const linkInfoRoutes = defineRoutes([
  {
    name: "link-info",
    method: "GET",
    path: "/api/v1/link-info",
    handler: getLinkInfo,
  },
]);
