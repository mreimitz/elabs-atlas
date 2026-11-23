import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { MAX_AVATAR_BYTES } from "../repositories/profiles.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { UUID, invalid, parseQuery } from "./domain.mjs";
import { catalogError } from "./catalog.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";

/**
 * The signed-in person's profile over HTTP: `/api/me/profile`, `/api/me/avatar` and
 * `/api/avatars/<subjectId>`. These are NOT `/api/v1` contract routes: like the `/api/catalog/*`
 * family they are an explicit, enumerated exception (scripts/tests/managed-contract.test.mjs),
 * because they serve the browser app only (Settings, the sidebar, Home). The Session schema is
 * unchanged apart from `subject.displayName`, which carries the person's own name where that is
 * allowed; the picture URL comes from `GET /api/me/profile`.
 *
 * Order for every route: session cookie (401), adapter present (503), for writes exact Origin
 * plus the session-bound `X-CSRF-Token` (403 `csrf-invalid`), identity recheck (401 / 503), the
 * strict query, `Idempotency-Key` and `If-Match` refused, the JSON body, then the service, which
 * authorizes again in its own transaction. A name change where the directory owns the name is
 * 403 `forbidden`. Personal API keys are not accepted.
 */
export const AVATAR_BODY_BYTES = Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 1024;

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
const METHODS = ["read", "setName", "setAvatar", "clearAvatar", "readAvatar"];

function ready(dependencies, unsafe) {
  const identity = dependencies?.identity,
    profiles = dependencies?.profiles;
  if (
    typeof identity?.authenticate !== "function" ||
    (unsafe && typeof identity?.authenticateUnsafe !== "function") ||
    !profiles ||
    METHODS.some((name) => typeof profiles[name] !== "function")
  )
    throw unavailable();
  return { identity, profiles };
}

function profileHandler({ unsafe = false, body = false, query = {} }, run) {
  return async ({
    req,
    res,
    dependencies,
    requestId,
    bodyLimit,
    logger,
    params,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, profiles } = ready(dependencies, unsafe);
    if (body && !Number.isSafeInteger(bodyLimit)) throw unavailable();
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      parseQuery(req.url, query);
      let input;
      if (unsafe) {
        if (
          singleHeader(req, "idempotency-key") !== undefined ||
          singleHeader(req, "if-match") !== undefined
        )
          throw invalid();
        if (body) {
          requireJsonContentType(req);
          input = await readJsonBody(req, bodyLimit);
        }
      }
      const auditRequestId = unsafe ? randomUUID() : undefined;
      await run({ req, res, actor, input, profiles, params });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
    } catch (error) {
      const mapped = catalogError(error);
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

const plainObject = (value, keys) => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw invalid();
  return value;
};

/** `{ data }`: standard base64, optionally behind a `data:image/...;base64,` prefix. */
export function decodeAvatarBody(input) {
  const { data } = plainObject(input, ["data"]);
  if (typeof data !== "string") throw invalid();
  const encoded = data.replace(/^data:image\/(?:png|jpeg|webp);base64,/, "");
  if (!encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4)
    throw invalid();
  return Buffer.from(encoded, "base64");
}

const getProfile = profileHandler({}, async ({ req, res, actor, profiles }) =>
  json(req, res, 200, await profiles.read({ actor })),
);
const putProfile = profileHandler(
  { unsafe: true, body: true },
  async ({ req, res, actor, input, profiles }) => {
    const { displayName } = plainObject(input, ["displayName"]);
    if (typeof displayName !== "string") throw invalid();
    json(req, res, 200, await profiles.setName({ actor, displayName }));
  },
);
const putAvatar = profileHandler(
  { unsafe: true, body: true },
  async ({ req, res, actor, input, profiles }) =>
    json(
      req,
      res,
      200,
      await profiles.setAvatar({ actor, bytes: decodeAvatarBody(input) }),
    ),
);
const deleteAvatar = profileHandler(
  { unsafe: true },
  async ({ req, res, actor, profiles }) =>
    json(req, res, 200, await profiles.clearAvatar({ actor })),
);
/**
 * GET /api/avatars/<subjectId>[?v=<revision>]: a picture, for any signed-in person. Served as an
 * inert image: its own (sniffed) type and `nosniff`. Revalidated by ETag (the revision); a URL
 * whose `v` is the current revision may be cached for a year because a change makes a new URL.
 */
const getAvatar = profileHandler(
  { query: { v: (value) => value } },
  async ({ req, res, actor, profiles, params }) => {
    // DG-64: a non-canonical id names no one; refuse it before the service
    // (which answers it null, so the answer stays 404).
    if (!UUID.test(params?.subjectId ?? ""))
      throw new TransportError(404, "not-found", "Resource was not found.");
    const found = await profiles.readAvatar({
      actor,
      subjectId: params?.subjectId,
    });
    if (!found)
      throw new TransportError(404, "not-found", "Resource was not found.");
    const etag = `"${found.revision}"`;
    const version = new URL(req.url, "http://x").searchParams.get("v");
    const headers = {
      "Content-Type": found.mediaType,
      ETag: etag,
      "Cache-Control":
        version === found.revision
          ? "private, max-age=31536000, immutable"
          : "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    };
    if (singleHeader(req, "if-none-match") === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, { ...headers, "Content-Length": found.bytes.length });
    res.end(found.bytes);
  },
);

/** Profile routes (mounted in routes/index.mjs). */
export const profileRoutes = defineRoutes([
  {
    name: "profile-read",
    method: "GET",
    path: "/api/me/profile",
    handler: getProfile,
  },
  {
    name: "profile-write",
    method: "PUT",
    path: "/api/me/profile",
    maxBodyBytes: 4 * 1024,
    handler: putProfile,
  },
  {
    name: "avatar-write",
    method: "PUT",
    path: "/api/me/avatar",
    maxBodyBytes: AVATAR_BODY_BYTES,
    handler: putAvatar,
  },
  {
    name: "avatar-remove",
    method: "DELETE",
    path: "/api/me/avatar",
    handler: deleteAvatar,
  },
  {
    name: "avatar-read",
    method: "GET",
    path: "/api/avatars/{subjectId}",
    handler: getAvatar,
  },
]);
