import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { domainError, invalid, optionalKey, parseQuery } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { adminError } from "./admin.mjs";

/**
 * DG-494 featured publications on Home (server/managed/home-featured-services.mjs):
 *
 * - `GET /api/v1/home/featured` → 200 `{ items }`: at most two
 *   `PublishedDocumentItem`s (the library listing's item) in the
 *   administrator's order, each with `views30d`. An entry the caller may not
 *   read, that was withdrawn or that left Public is left out; a caller who
 *   may read none gets `{ items: [] }`. A browser session read, no CSRF, no
 *   query.
 * - `PUT /api/v1/admin/home/featured` `{ publicationIds }` (zero to two
 *   distinct IDs, in order; empty clears) → 200 `{ items }` as the read then
 *   answers the administrator. Administrators only: anyone else 404
 *   `not-found`, decided before the body is examined, as every
 *   administration route. No If-Match (the whole list is replaced) and no
 *   Idempotency-Key (a repeat with the same list writes nothing). 409
 *   `featured-not-public` when an ID is not the current publication of a
 *   document in Public the administrator may read.
 *
 * Order: session cookie (401), services present (503), identity (with
 * Origin and CSRF for the PUT), the administrator gate (PUT), query, body,
 * then the service, which authorizes again in its own transaction.
 */
/** `{"publicationIds":[two UUIDs]}`, fully \u-escaped, is under 1 KiB. */
export const HOME_FEATURED_BODY_BYTES = 2 * 1024;

/** - `featured`: `createHomeFeatured(config)`. */
export function homeFeaturedAdapter({ featured } = {}) {
  if (
    typeof featured?.featured !== "function" ||
    typeof featured?.setFeatured !== "function"
  )
    throw new Error("Home featured routes require the home featured services.");
  return Object.freeze({
    featured: (input) => featured.featured(input),
    setFeatured: (input) => featured.setFeatured(input),
  });
}

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );
const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );

/**
 * The write's own refusal, then the administration mapping; the MCP tool
 * admin_home_featured maps its failures with it too.
 */
export function homeFeaturedError(error) {
  if (error?.name === "StoreError" && error.code === "featured-not-public")
    return new TransportError(
      409,
      "featured-not-public",
      "Only the current publication of a document in Public can be featured on Home.",
    );
  return adminError(error);
}

function featuredRoute({ unsafe = false }, run) {
  const mapError = unsafe ? homeFeaturedError : domainError;
  return async ({ req, res, dependencies, requestId, bodyLimit, logger }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      service = dependencies?.homeFeatured;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof service?.featured !== "function" ||
      typeof service?.setFeatured !== "function" ||
      (unsafe &&
        (typeof identity?.authenticateUnsafe !== "function" ||
          typeof dependencies?.admin?.gate !== "function" ||
          !Number.isSafeInteger(bodyLimit)))
    )
      throw unavailable();
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      // As every administration route: a non-administrator gets 404 before
      // any header, query or body is examined.
      if (unsafe) await dependencies.admin.gate({ actor });
      parseQuery(req.url, {});
      let input;
      if (unsafe) {
        optionalKey(req, "forbidden");
        if (singleHeader(req, "if-match") !== undefined) throw invalid();
        requireJsonContentType(req);
        input = await readJsonBody(req, bodyLimit);
      }
      // Audit request IDs are server-generated, never the client's.
      const auditRequestId = unsafe ? randomUUID() : undefined;
      const body = await run({
        actor,
        input,
        requestId: auditRequestId,
        service,
      });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      json(req, res, 200, body);
    } catch (error) {
      const mapped = mapError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

const getFeatured = featuredRoute({}, ({ actor, service }) =>
  service.featured({ actor }),
);

const setFeatured = featuredRoute(
  { unsafe: true },
  ({ actor, input, requestId, service }) =>
    service.setFeatured({ actor, input, requestId }),
);

export const homeFeaturedRoutes = defineRoutes([
  {
    name: "home-featured",
    method: "GET",
    path: "/api/v1/home/featured",
    handler: getFeatured,
  },
  {
    name: "admin-home-featured-set",
    method: "PUT",
    path: "/api/v1/admin/home/featured",
    maxBodyBytes: HOME_FEATURED_BODY_BYTES,
    handler: setFeatured,
  },
]);
