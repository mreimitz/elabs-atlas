import { randomUUID } from "node:crypto";
import { logSafely } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import {
  UUID,
  invalid,
  parseQuery,
  protectedRead,
  protectedWrite,
  writeError,
} from "./domain.mjs";

/**
 * Personal API keys over HTTP (owner decisions 2026-10-04; DG-82): the
 * contract operations `listApiKeys`, `createApiKey` and `revokeApiKey`
 * (schema/managed-api.v1.json), exactly the shapes the Settings UI was built
 * against.
 *
 * - `GET /api/v1/me/api-keys` → 200 `{items: ApiKey[], limit: 5}`
 * - `POST /api/v1/me/api-keys` `{name, validity}` → 201 `{key, secret}`
 *   (the only response that ever carries the secret); 409 `conflict` at five
 *   active keys
 * - `DELETE /api/v1/me/api-keys/{keyId}` → 204; 404 `not-found` for an
 *   unknown, another person's or an already revoked key
 *
 * Mounted: `routes/index.mjs` compiles `apiKeyRoutes`, and composition sets
 * `dependencies.apiKeys = apiKeyAdapter({apiKeyServices})` only with a valid
 * `ATLAS_API_KEY_PEPPER` (otherwise the routes are 503), over the registry
 * on which `registerApiKeyRevocation` put the "api-key" hook, the same
 * registry the administration services receive (the key services refuse a
 * registry without the hook).
 *
 * Only a browser session manages keys. Order for every route: session cookie
 * (401), key services present (503: also without a valid pepper), for the
 * unsafe methods exact Origin plus the session-bound `X-CSRF-Token` (403
 * `csrf-invalid`), identity recheck (401/503), canonical UUID path parameter
 * and an empty query (400), `Idempotency-Key` and `If-Match` refused (400),
 * JSON body for POST (400/413), then the service, which rechecks the session
 * in its own transaction and refuses writes during read-only
 * directory-outage grace (503 `session-read-only`). Nothing here evaluates
 * policy or logs a secret.
 */
export const API_KEY_BODY_BYTES = Object.freeze({
  // {"name": ≤64 code points, "validity": "180d"}, fully \u-escaped < 1 KiB.
  create: 4 * 1024,
});

/**
 * Transport-facing adapter over `createApiKeyServices(...)`; nothing else is
 * reachable from these routes.
 */
export function apiKeyAdapter({ apiKeyServices } = {}) {
  if (
    !["list", "create", "revoke"].every(
      (name) => typeof apiKeyServices?.[name] === "function",
    )
  )
    throw new Error("Invalid managed API key adapter configuration.");
  return Object.freeze({
    list: ({ actor }) => apiKeyServices.list({ actor }),
    create: ({ actor, input, requestId }) =>
      apiKeyServices.create({ actor, input, requestId }),
    revoke: ({ actor, keyId, requestId }) =>
      apiKeyServices.revoke({ actor, keyId, requestId }),
  });
}

const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

// The key adapter stands in for the read/write adapter the shared wrappers
// expect, so their ordered checks apply unchanged and a missing adapter
// fails closed as 503.
const withApiKeys = (wrapped, slot) => (context) =>
  wrapped({
    ...context,
    dependencies: {
      ...context.dependencies,
      [slot]: context.dependencies?.apiKeys,
    },
  });

/** GET /api/v1/me/api-keys → ApiKeyList (no query parameters). */
const listApiKeys = withApiKeys(
  protectedRead({}, async ({ actor, reads: keys }) => ({
    body: await keys.list({ actor }),
  })),
  "reads",
);

/** POST /api/v1/me/api-keys {name, validity} → 201 CreatedApiKey. */
const createApiKey = withApiKeys(
  protectedWrite(
    { status: 201 },
    async ({ actor, body, requestId, writes: keys }) => ({
      body: await keys.create({ actor, input: body, requestId }),
    }),
  ),
  "writes",
);

/**
 * DELETE /api/v1/me/api-keys/{keyId} → 204. The order of `protectedWrite`
 * without the body steps; `If-Match` is refused because a key has no ETag.
 * The route declares no `maxBodyBytes`, so the server refuses any request
 * body before this runs.
 */
async function revokeApiKey({
  req,
  res,
  params = {},
  dependencies,
  requestId,
  logger,
}) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const identity = dependencies?.identity,
    keys = dependencies?.apiKeys;
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    typeof keys?.revoke !== "function"
  )
    throw unavailable();
  try {
    const actor = await identity.authenticateUnsafe({
      origin: singleHeader(req, "origin"),
      sessionToken: cookies.session,
      csrfToken: singleHeader(req, "x-csrf-token"),
    });
    for (const value of Object.values(params))
      if (!UUID.test(value)) throw invalid();
    parseQuery(req.url);
    if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
    if (singleHeader(req, "if-match") !== undefined) throw invalid();
    // Audit request IDs are server-generated, never the client's.
    const auditRequestId = randomUUID();
    await keys.revoke({
      actor,
      keyId: params.keyId,
      requestId: auditRequestId,
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    res.writeHead(204);
    res.end();
  } catch (error) {
    const mapped = writeError(error);
    // As everywhere: clear cookies only after a definitive 401.
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/** Personal API key routes (mounted; see the module comment). */
export const apiKeyRoutes = defineRoutes([
  {
    name: "me-api-keys-list",
    method: "GET",
    path: "/api/v1/me/api-keys",
    handler: listApiKeys,
  },
  {
    name: "me-api-keys-create",
    method: "POST",
    path: "/api/v1/me/api-keys",
    maxBodyBytes: API_KEY_BODY_BYTES.create,
    handler: createApiKey,
  },
  {
    name: "me-api-keys-revoke",
    method: "DELETE",
    path: "/api/v1/me/api-keys/{keyId}",
    handler: revokeApiKey,
  },
]);
