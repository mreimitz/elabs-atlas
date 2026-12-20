import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, timingSafeEqual } from "node:crypto";
import { scim } from "@better-auth/scim";

/**
 * DG-400 S1 (deliverable D3): Atlas's SCIM adapter in front of the identity
 * engine's plugin `@better-auth/scim` 1.7.29, per the contract section "SCIM
 * provisioning (DG-400, contract 1.57.0)" in docs/managed-platform-contract.md.
 *
 * Nothing here is mounted yet: deliverable D4 routes the base path to
 * `createScimMount(...).handle` and adds the plugin to the engine's plugins.
 * This module has no repository, table or migration of its own: the token
 * lookup is injected (deliverable D1 builds the repository).
 *
 * The adapter is the first and deciding authentication layer. It checks every
 * request under the base, discovery reads included, before the engine sees
 * it, in this order:
 *
 *   1. a path or method outside the 17-endpoint allowlist: 404;
 *   2. a `Cookie` header: 403 (a browser session never reaches SCIM);
 *   3. a declared or streamed body over 262144 bytes: 413;
 *   4. a missing or malformed `Authorization: Bearer`, or a personal API key
 *      shape (`atlas_`, never looked up): 401;
 *   4a. a peer with 20 failed token checks in the last minute on this
 *      replica: 429 with `Retry-After`, before any lookup (DG-621);
 *   5. the token hashed (SHA-256), looked up and compared in constant time;
 *      an unknown, revoked or expired token: 401, counted against the peer;
 *   6. a write whose media type is not `application/scim+json` or
 *      `application/json`: 415;
 *   7. over 1200 requests a minute on this replica: 429 with `Retry-After`.
 *
 * Steps 6 and 7 are not placed by the contract; they follow the S1 build
 * plan, after the token checks, so a caller without a token learns nothing
 * beyond 404, 403, 413 and 401, and cannot spend the directory's rate budget.
 * Every refusal carries the SCIM error body (RFC 7644 section 3.12) as
 * `application/scim+json`, never a token, a request ID or an Atlas error
 * code; every 401 carries `WWW-Authenticate: Bearer realm="SCIM"`.
 */

/** The engine's base path for SCIM (Atlas's engine prefix plus the plugin's). */
export const SCIM_BASE_PATH = "/api/identity/better-auth/scim/v2";
/** Largest request body, checked before the engine (contract "Limits"). */
export const SCIM_MAX_BODY_BYTES = 262144;
/** At most this many requests in any sliding minute, per replica. */
export const SCIM_RATE_LIMIT = Object.freeze({ max: 1200, windowMs: 60_000 });
/**
 * DG-621: at most `max` failed token checks (a well-formed secret that is
 * unknown, revoked or expired) per peer in any sliding minute, per replica;
 * at most `peers` peers are remembered (the oldest is forgotten first).
 * Lead recommendation 2026-12-19, pending owner.
 */
export const SCIM_FAILED_AUTH_LIMIT = Object.freeze({
  max: 20,
  windowMs: 60_000,
  peers: 10_000,
});
/**
 * The SCIM routes' one authorization action: a valid provisioning token
 * decides it, never a person's role (DG-400 S1, contract 1.121.0).
 */
export const SCIM_ACTIONS = Object.freeze(["scim.provision"]);
/** The one fixed connection every accepted token maps to. */
export const SCIM_CONNECTION_ID = "atlas-directory";
/** All four plugin scopes, granted to every accepted token. */
export const SCIM_SCOPES = Object.freeze([
  "scim.users.read",
  "scim.users.write",
  "scim.groups.read",
  "scim.groups.write",
]);
/** `CreatedProvisioningToken.secret`: the prefix and 43 base64url characters. */
export const PROVISIONING_SECRET_PREFIX = "atlas-scim-";
const SECRET_SHAPE = /^atlas-scim-[A-Za-z0-9_-]{43}$/;
/** The stored prefix: the first 17 characters of the secret. */
const STORED_PREFIX_LENGTH = 17;
const SCIM_ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";
const SCIM_MEDIA_TYPE = "application/scim+json";
const WRITE_MEDIA_TYPES = Object.freeze([SCIM_MEDIA_TYPE, "application/json"]);
const WWW_AUTHENTICATE = 'Bearer realm="SCIM"';
const WRITE_METHODS = Object.freeze(["POST", "PUT", "PATCH"]);
// DG-617: the methods whose success is a SCIM write (DELETE carries no body).
const RECORDED_WRITE_METHODS = Object.freeze([...WRITE_METHODS, "DELETE"]);

/**
 * The allowlist (contract "Base path and routes"): exactly these 17
 * method-and-path pairs under the base; `{id}` is one path segment.
 */
export const SCIM_ENDPOINTS = Object.freeze([
  "POST /Users",
  "GET /Users",
  "GET /Users/{id}",
  "PUT /Users/{id}",
  "PATCH /Users/{id}",
  "DELETE /Users/{id}",
  "POST /Groups",
  "GET /Groups",
  "GET /Groups/{id}",
  "PUT /Groups/{id}",
  "PATCH /Groups/{id}",
  "DELETE /Groups/{id}",
  "GET /ServiceProviderConfig",
  "GET /Schemas",
  "GET /Schemas/{id}",
  "GET /ResourceTypes",
  "GET /ResourceTypes/{id}",
]);
const COLLECTIONS = Object.freeze([
  "Users",
  "Groups",
  "ServiceProviderConfig",
  "Schemas",
  "ResourceTypes",
]);
// One resource ID segment: resource IDs are UUIDs, schema IDs URNs
// (`urn:ietf:params:scim:schemas:core:2.0:User`) and resource type IDs names.
// No percent-encoding, no leading dot (`.search`, dot segments), at most 255.
const ID_SEGMENT = /^[A-Za-z0-9_~:-][A-Za-z0-9._~:-]{0,254}$/;

/**
 * The allowlisted endpoint a request names, or null (404). `pathname` is the
 * full request path, `method` the request method.
 */
export function scimEndpoint(method, pathname) {
  if (
    typeof pathname !== "string" ||
    !pathname.startsWith(`${SCIM_BASE_PATH}/`)
  )
    return null;
  const segments = pathname.slice(SCIM_BASE_PATH.length + 1).split("/");
  if (segments.length > 2 || !COLLECTIONS.includes(segments[0])) return null;
  if (segments.length === 2 && !ID_SEGMENT.test(segments[1])) return null;
  const endpoint = `${method} /${segments[0]}${segments.length === 2 ? "/{id}" : ""}`;
  return SCIM_ENDPOINTS.includes(endpoint) ? endpoint : null;
}

/** The resource type a log line names: `Users`, `Groups` or `discovery`. */
function resourceType(pathname) {
  const collection = pathname.slice(SCIM_BASE_PATH.length + 1).split("/")[0];
  return collection === "Users" || collection === "Groups"
    ? collection
    : "discovery";
}

/**
 * The request-scoped context of one SCIM request that passed the adapter's
 * token check: `{ tokenId, admissionChanges }`. Slice S2's
 * `identity.reconcileUser` reads the token ID for its audit from here; slice
 * S3's projection records each person it reconciled in `admissionChanges`
 * (a Map by engine user ID of the decision before the request and after its
 * last write), which the mount hands to
 * `projection.afterCommit` once the engine answered with success. Outside a
 * request there is no store.
 */
export const scimRequestContext = new AsyncLocalStorage();

/**
 * The verified provisioning token's ID of the SCIM request running now.
 * Throws outside one (contract "Deactivation": a hook run without that
 * context throws, so the request fails with 500 and nothing changes).
 */
export function currentScimTokenId() {
  const tokenId = scimRequestContext.getStore()?.tokenId;
  if (typeof tokenId !== "string" || tokenId === "")
    throw new Error("No verified SCIM request is running.");
  return tokenId;
}

/**
 * The admission changes of the SCIM request running now (see
 * scimRequestContext). Throws outside one, as currentScimTokenId does.
 */
export function currentScimAdmissionChanges() {
  const changes = scimRequestContext.getStore()?.admissionChanges;
  if (!(changes instanceof Map))
    throw new Error("No verified SCIM request is running.");
  return changes;
}

/** SHA-256 of a provisioning secret, as the token table stores it. */
export function hashProvisioningSecret(secret) {
  return createHash("sha256").update(secret, "utf8").digest();
}

function storedHash(value) {
  if (typeof value === "string" && /^[0-9a-f]{64}$/.test(value))
    return Buffer.from(value, "hex");
  if (value instanceof Uint8Array) return Buffer.from(value);
  return null;
}

function instant(value) {
  if (value === null || value === undefined) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(time) ? Number.NaN : time;
}

/**
 * Checks one presented secret against the injected lookup. `lookupToken`
 * receives `{ prefix, secretHash }` (the stored 17-character prefix and the
 * SHA-256 as a Buffer) and answers the stored row `{ id, secretHash,
 * expiresAt, revokedAt }` or null. Whatever the lookup matched on, the stored
 * hash is compared here in constant time, and a revoked, expired or
 * unreadable row is refused here too.
 *
 * Answers `{ id, expiresAt }` (expiresAt a Date or null) or null. A personal
 * API key shape, or anything not shaped like a provisioning secret, is never
 * looked up.
 */
export async function verifyProvisioningSecret(secret, { lookupToken, now }) {
  if (typeof secret !== "string" || !SECRET_SHAPE.test(secret)) return null;
  const secretHash = hashProvisioningSecret(secret);
  const row = await lookupToken({
    prefix: secret.slice(0, STORED_PREFIX_LENGTH),
    secretHash,
  });
  if (!row || typeof row !== "object") return null;
  const stored = storedHash(row.secretHash);
  if (
    stored === null ||
    stored.length !== secretHash.length ||
    !timingSafeEqual(stored, secretHash)
  )
    return null;
  if (typeof row.id !== "string" || row.id === "") return null;
  if (row.revokedAt !== null && row.revokedAt !== undefined) return null;
  const expires = instant(row.expiresAt);
  if (Number.isNaN(expires) || (expires !== null && expires <= now()))
    return null;
  return { id: row.id, expiresAt: expires === null ? null : new Date(expires) };
}

/**
 * The plugin's options (`SCIMOptions`): no code-defined connections and no
 * managed connections, so the plugin's connection-management endpoints do
 * not exist; the bearer verifier (the second layer) repeats the lookup and
 * answers the one fixed connection with all four scopes, or null (the
 * plugin's 401). It also answers null outside a request the adapter verified,
 * or for another token than the one the adapter verified, so the plugin never
 * serves a request that bypassed the adapter.
 *
 * `identity` and `projection` are the injection points slices S2 and S3 fill
 * (`identity.reconcileUser`, `projection.reconcileUser`, `projection.roles`);
 * omitted, the plugin runs without them.
 */
export function scimPluginOptions({
  lookupToken,
  now = Date.now,
  identity,
  projection,
}) {
  if (typeof lookupToken !== "function")
    throw new TypeError("scimPluginOptions needs a lookupToken function.");
  return {
    connections: [],
    authentication: {
      async verifyBearerToken({ token }) {
        const verified = scimRequestContext.getStore()?.tokenId;
        if (typeof verified !== "string") return null;
        const stored = await verifyProvisioningSecret(token, {
          lookupToken,
          now,
        });
        if (stored === null || stored.id !== verified) return null;
        return {
          connection: {
            id: SCIM_CONNECTION_ID,
            provisioningDomainId: SCIM_CONNECTION_ID,
          },
          credentialId: stored.id,
          scopes: [...SCIM_SCOPES],
          ...(stored.expiresAt ? { expiresAt: stored.expiresAt } : {}),
        };
      },
    },
    ...(identity ? { identity } : {}),
    // The plugin gets the projection's two hooks; `afterCommit` is Atlas's
    // own (the mount calls it).
    ...(projection
      ? {
          projection: {
            ...(projection.roles ? { roles: projection.roles } : {}),
            reconcileUser: projection.reconcileUser,
          },
        }
      : {}),
  };
}

/**
 * The native-transaction guard, with the plugin's own test (1.7.29,
 * `supportsNativeSCIMTransactions`): the engine adapter's
 * `options.adapterConfig.transaction` is a function. Without one the plugin
 * would answer every SCIM request 501; Atlas does not mount SCIM at all and
 * logs `scim-unavailable` with reason `no-native-transactions` once.
 */
export function supportsNativeScimTransactions(adapter) {
  return typeof adapter?.options?.adapterConfig?.transaction === "function";
}

/** A SCIM error answer (RFC 7644 section 3.12); nothing else in its body. */
function sendScimError(res, status, { scimType, detail, headers = {} } = {}) {
  const text = JSON.stringify({
    schemas: [SCIM_ERROR_SCHEMA],
    status: String(status),
    ...(scimType ? { scimType } : {}),
    ...(detail ? { detail } : {}),
  });
  res.writeHead(status, {
    ...headers,
    "Content-Type": SCIM_MEDIA_TYPE,
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
  });
  res.end(text);
  return status;
}

const REFUSALS = Object.freeze({
  notFound: [404, { detail: "Resource not found." }],
  cookie: [403, { detail: "Cookies are not accepted." }],
  tooLarge: [
    413,
    {
      detail: "The request body is too large.",
      headers: { Connection: "close" },
    },
  ],
  unauthenticated: [
    401,
    {
      detail: "A valid bearer token is required.",
      headers: { "WWW-Authenticate": WWW_AUTHENTICATE },
    },
  ],
  mediaType: [
    415,
    {
      detail:
        "SCIM requests must use application/scim+json or application/json.",
    },
  ],
  unavailable: [503, { detail: "SCIM is unavailable." }],
  failed: [500, { detail: "The request failed." }],
});

function refuse(res, name, extra = {}) {
  const [status, options] = REFUSALS[name];
  return sendScimError(res, status, {
    ...options,
    headers: { ...options.headers, ...extra },
  });
}

/**
 * DG-400 S1: the 404 of a SCIM path where SCIM is not mounted (no single
 * sign-on), with the SCIM error body.
 */
export function refuseScimNotFound(res) {
  return refuse(res, "notFound");
}

/** DG-400 S1: the 503 of a SCIM path when the engine cannot start. */
export function refuseScimUnavailable(res) {
  return refuse(res, "unavailable");
}

class BodyTooLarge extends Error {}

/** The body, at most `limit` bytes declared or streamed. */
async function readBoundedBody(req, limit) {
  const declared = req.headers?.["content-length"];
  if (declared !== undefined && !(Number(declared) <= limit))
    throw new BodyTooLarge();
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new BodyTooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The one bearer credential, or null when missing, repeated or malformed. */
function bearerToken(req) {
  const distinct = req.headersDistinct?.authorization;
  if (Array.isArray(distinct) && distinct.length !== 1) return null;
  const header = req.headers?.authorization;
  if (typeof header !== "string") return null;
  const match = /^Bearer ([^\s]+)$/i.exec(header);
  return match ? match[1] : null;
}

function mediaType(req) {
  const header = req.headers?.["content-type"];
  if (typeof header !== "string") return null;
  return header.split(";", 1)[0].trim().toLowerCase();
}

/**
 * The per-replica rate limit: at most `max` accepted requests in any
 * sliding `windowMs`, kept as a ring of the last `max` acceptance times. A
 * refused request is not recorded. With N replicas the deployment accepts up
 * to N times the limit.
 */
export function createScimRateLimiter({
  max = SCIM_RATE_LIMIT.max,
  windowMs = SCIM_RATE_LIMIT.windowMs,
  now = Date.now,
} = {}) {
  const ring = new Array(max).fill(Number.NEGATIVE_INFINITY);
  let next = 0;
  return Object.freeze({
    /** `{ allowed: true }`, or `{ allowed: false, retryAfterSeconds }`. */
    take() {
      const time = now();
      const oldest = ring[next];
      if (time - oldest < windowMs)
        return {
          allowed: false,
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((oldest + windowMs - time) / 1000),
          ),
        };
      ring[next] = time;
      next = (next + 1) % max;
      return { allowed: true };
    },
  });
}

/**
 * DG-621: the per-peer limit of failed token checks. Each peer keeps the
 * times of its last `max` failures; a peer with `max` failures inside
 * `windowMs` is refused before its next token lookup. A success records
 * nothing and clears nothing, and one peer's failures never touch another's.
 * The key is the TCP peer by default (`scimPeerKey`); behind a proxy every
 * client shares the proxy's bucket until a trusted-proxy rule exists.
 */
export function createScimFailedAuthLimiter({
  max = SCIM_FAILED_AUTH_LIMIT.max,
  windowMs = SCIM_FAILED_AUTH_LIMIT.windowMs,
  peers = SCIM_FAILED_AUTH_LIMIT.peers,
  now = Date.now,
} = {}) {
  const failures = new Map();
  const recent = (key, time) => {
    const times = failures.get(key);
    if (times === undefined) return [];
    while (times.length > 0 && time - times[0] >= windowMs) times.shift();
    if (times.length === 0) failures.delete(key);
    return times;
  };
  return Object.freeze({
    /** `{ allowed: true }`, or `{ allowed: false, retryAfterSeconds }`. */
    check(key) {
      const time = now();
      const times = recent(key, time);
      if (times.length < max) return { allowed: true };
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((times[0] + windowMs - time) / 1000),
        ),
      };
    },
    /** Records one failed token check for `key`. */
    fail(key) {
      const time = now();
      const times = recent(key, time);
      if (!failures.has(key)) {
        if (failures.size >= peers)
          failures.delete(failures.keys().next().value);
        failures.set(key, times);
      }
      times.push(time);
      if (times.length > max) times.shift();
    },
    /** How many peers are remembered (tests). */
    get size() {
      return failures.size;
    },
  });
}

/** The TCP peer of a request, never a forwarded header (DG-621). */
export function scimPeerKey(req) {
  const address = req?.socket?.remoteAddress;
  return typeof address === "string" && address !== "" ? address : "unknown";
}

// What of the engine's answer reaches the identity provider.
const ANSWER_HEADERS = Object.freeze([
  "content-type",
  "location",
  "www-authenticate",
  "retry-after",
]);

async function sendEngineAnswer(res, answer) {
  const contentType = answer.headers.get("content-type") ?? "";
  // Every refusal has the SCIM error body: an engine error that is not the
  // plugin's SCIM answer is replaced by a bare one with the same status.
  if (
    answer.status >= 400 &&
    !contentType.toLowerCase().startsWith(SCIM_MEDIA_TYPE)
  ) {
    const headers = {};
    const challenge = answer.headers.get("www-authenticate");
    if (answer.status === 401)
      headers["WWW-Authenticate"] = challenge ?? WWW_AUTHENTICATE;
    return sendScimError(res, answer.status, { headers });
  }
  const body = Buffer.from(await answer.arrayBuffer());
  const headers = { "Cache-Control": "no-store" };
  for (const name of ANSWER_HEADERS) {
    const value = answer.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  if (body.length > 0 || answer.status !== 204)
    headers["Content-Length"] = body.length;
  res.writeHead(answer.status, headers);
  res.end(body.length > 0 ? body : undefined);
  return answer.status;
}

function logSafely(log, entry) {
  try {
    log?.(entry);
  } catch {
    // A failing logger never changes an answer.
  }
}

/**
 * The SCIM mount. `adapter` is the engine's database adapter (the guard reads
 * it); `lookupToken` the injected token lookup (see
 * verifyProvisioningSecret); `engineHandle(Request) -> Response` the engine's
 * handler; `origin` the configured public origin (never the Host header);
 * `log(entry)` the server log; `now()` the clock in milliseconds.
 * `recordWrite({tokenId})` (DG-617) is called after the engine answered a
 * user or group write with success, before the admission audit: it records
 * the first successful SCIM write, from which SCIM groups decide admission.
 * A failure is logged as `scim-write-record-failed`, never answered: the
 * engine's change stands and the next successful write records it.
 *
 * Answers `{ mounted, reason, plugin, handle }`. Without native transactions
 * `mounted` is false, `plugin` null (the engine must not get it) and every
 * allowlisted request, reads and writes alike, answers 503 with the SCIM
 * error body (any other path under the base 404) and reaches neither the
 * token lookup nor the engine.
 * `handle({ req, res })` answers a request under the base path and returns
 * true, or returns false for any other path.
 */
export function createScimMount({
  adapter,
  lookupToken,
  engineHandle,
  origin,
  log,
  now = Date.now,
  identity,
  projection,
  recordWrite,
  rateLimiter = createScimRateLimiter({ now }),
  failedAuthLimiter = createScimFailedAuthLimiter({ now }),
  peerKey = scimPeerKey,
}) {
  if (typeof lookupToken !== "function")
    throw new TypeError("createScimMount needs a lookupToken function.");
  if (!supportsNativeScimTransactions(adapter)) {
    logSafely(log, {
      event: "scim-unavailable",
      reason: "no-native-transactions",
    });
    return Object.freeze({
      mounted: false,
      reason: "no-native-transactions",
      plugin: null,
      async handle({ req, res }) {
        const url = new URL(req.url, "http://atlas.invalid");
        if (!underBase(url.pathname)) return false;
        const started = now();
        // The allowlist still answers first: any other path is 404, every
        // allowlisted one 503 (scim-unavailable), before any other check.
        const status =
          scimEndpoint(req.method, url.pathname) === null
            ? refuse(res, "notFound")
            : refuse(res, "unavailable");
        logSafely(log, {
          event: "scim-request",
          method: req.method,
          resourceType: resourceType(url.pathname),
          status,
          tokenId: null,
          durationMs: Math.max(0, now() - started),
        });
        return true;
      },
    });
  }
  if (typeof engineHandle !== "function")
    throw new TypeError("createScimMount needs an engineHandle function.");
  const plugin = scim(
    scimPluginOptions({ lookupToken, now, identity, projection }),
  );
  return Object.freeze({
    mounted: true,
    reason: null,
    plugin,
    async handle({ req, res }) {
      const url = new URL(req.url, "http://atlas.invalid");
      if (!underBase(url.pathname)) return false;
      const started = now();
      const endpoint = scimEndpoint(req.method, url.pathname);
      let tokenId = null;
      // The class name of an error a catch below swallowed, never its
      // message: a message may carry a token, an address or a query.
      let failure = null;
      let status;
      try {
        status = await answer();
      } catch (error) {
        failure = errorClass(error);
        status = res.headersSent ? 500 : refuse(res, "failed");
        if (res.headersSent && !res.writableEnded) res.destroy();
      }
      logSafely(log, {
        event: "scim-request",
        method: req.method,
        resourceType: resourceType(url.pathname),
        status,
        tokenId,
        durationMs: Math.max(0, now() - started),
        ...(failure === null ? {} : { errorClass: failure }),
      });
      return true;

      async function answer() {
        // 1. The allowlist.
        if (endpoint === null) return refuse(res, "notFound");
        // 2. A browser session never reaches SCIM.
        if (req.headers?.cookie !== undefined) return refuse(res, "cookie");
        // 3. The body limit, declared or streamed, before anything is parsed.
        let body;
        try {
          body = await readBoundedBody(req, SCIM_MAX_BODY_BYTES);
        } catch (error) {
          if (error instanceof BodyTooLarge) return refuse(res, "tooLarge");
          throw error;
        }
        // 4. A bearer credential shaped like a provisioning secret; a
        //    personal API key (`atlas_`) is refused here, never looked up.
        const secret = bearerToken(req);
        if (secret === null || !SECRET_SHAPE.test(secret))
          return refuse(res, "unauthenticated");
        // 4a. A peer with too many failed token checks: 429, no lookup.
        const peer = peerKey(req);
        const peerAllowed = failedAuthLimiter.check(peer);
        if (!peerAllowed.allowed)
          return sendScimError(res, 429, {
            detail: "Too many requests.",
            headers: { "Retry-After": String(peerAllowed.retryAfterSeconds) },
          });
        // 5. Hash, lookup, constant-time compare, revoked and expired.
        let verified;
        try {
          verified = await verifyProvisioningSecret(secret, {
            lookupToken,
            now,
          });
        } catch (error) {
          failure = errorClass(error);
          return refuse(res, "unavailable");
        }
        if (verified === null) {
          failedAuthLimiter.fail(peer);
          return refuse(res, "unauthenticated");
        }
        tokenId = verified.id;
        // 6. The media type of a write.
        const write = WRITE_METHODS.includes(req.method);
        if (write && !WRITE_MEDIA_TYPES.includes(mediaType(req)))
          return refuse(res, "mediaType");
        // 7. The per-replica rate limit.
        const allowed = rateLimiter.take();
        if (!allowed.allowed)
          return sendScimError(res, 429, {
            detail: "Too many requests.",
            headers: { "Retry-After": String(allowed.retryAfterSeconds) },
          });
        const headers = new Headers({
          authorization: `Bearer ${secret}`,
          accept: SCIM_MEDIA_TYPE,
        });
        if (write) headers.set("content-type", req.headers["content-type"]);
        const request = new Request(
          new URL(url.pathname + url.search, origin),
          {
            method: req.method,
            headers,
            ...(write ? { body } : {}),
          },
        );
        const context = Object.freeze({
          tokenId: verified.id,
          admissionChanges: new Map(),
        });
        const engineAnswer = await scimRequestContext.run(context, () =>
          engineHandle(request),
        );
        // DG-617: SCIM is in use from the first successful write on.
        if (
          engineAnswer?.ok === true &&
          RECORDED_WRITE_METHODS.includes(req.method) &&
          typeof recordWrite === "function"
        ) {
          try {
            await recordWrite({ tokenId: verified.id });
          } catch (error) {
            logSafely(log, {
              event: "scim-write-record-failed",
              tokenId: verified.id,
              errorClass: errorClass(error),
            });
          }
        }
        // DG-400 S3: the admission audit, only after the engine committed
        // (a success answer). A retried engine transaction records each
        // person once, with the last attempt's decision. The engine's change
        // stands even if the audit fails: that is logged, never answered.
        if (
          engineAnswer?.ok === true &&
          context.admissionChanges.size > 0 &&
          typeof projection?.afterCommit === "function"
        ) {
          try {
            await projection.afterCommit(context);
          } catch (error) {
            logSafely(log, {
              event: "scim-admission-audit-failed",
              tokenId: verified.id,
              errorClass: errorClass(error),
            });
          }
        }
        return sendEngineAnswer(res, engineAnswer);
      }
    },
  });
}

/** An error's class name for a log line; never its message. */
function errorClass(error) {
  const name = error?.constructor?.name;
  return typeof name === "string" && /^[A-Za-z_$][\w$]{0,63}$/.test(name)
    ? name
    : "unknown";
}

function underBase(pathname) {
  return (
    pathname === SCIM_BASE_PATH || pathname.startsWith(`${SCIM_BASE_PATH}/`)
  );
}
