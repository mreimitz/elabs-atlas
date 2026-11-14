import { randomUUID } from "node:crypto";
import { defineRoutes } from "./table.mjs";
import { json, logSafely } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { UUID, invalid, parseQuery, writeError } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";

/**
 * DG-204 draft lock routes over server/managed/lock-services.mjs. Browser
 * session only, like the comment routes: no `/api` route accepts a personal
 * API key (an MCP write meets the lock through the revision hook instead).
 * Order, every route: the session cookie (401), the adapter (503), for an
 * unsafe method exact Origin plus the session-bound `X-CSRF-Token` (403
 * `csrf-invalid`), the identity recheck (401/503), the canonical UUID path
 * parameter (400), no query, `Idempotency-Key` and `If-Match` refused (400),
 * then for `answer` a JSON body of at most `JSON_BODY_BYTES` (400/413).
 *
 * GET answers 200 to anyone who reads the document; only an editor sees
 * the holder, request and viewers (lock-services.mjs `view`).
 *
 * Failures: a document the caller may not read is 404 `not-found`; one they
 * read but may not write is 403 `forbidden` for every unsafe route; another
 * person's live lock is 409 `locked` naming them; a request or answer that
 * does not match the lock's current state is 409 `conflict`; a schema
 * before 43 is 503 `service-unavailable`; then `writeError`. An unsafe
 * route logs `command-audited` (the audit request ID of a takeover or
 * hand-over row; an acquire that claims another person's expired lock
 * writes a takeover row).
 */
const ADAPTER_METHODS = Object.freeze([
  "get",
  "acquire",
  "release",
  "requestTakeover",
  "answer",
  "takeover",
]);
export const JSON_BODY_BYTES = 1024;

/** - `locks`: `createLockServices(catalogConfig)`. */
export function locksAdapter({ locks } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof locks?.[name] !== "function"))
    throw new Error("Lock routes require the lock services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [name, (input) => locks[name](input)]),
    ),
  );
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

/** The lock failure mapping (see the module comment). */
export function lockError(error) {
  if (error?.name === "StoreError" && error.code === "forbidden")
    return new TransportError(
      403,
      "forbidden",
      "You may not edit this document.",
    );
  return writeError(error);
}

/**
 * One lock route. `body`: "json" (an object) or none. `run({ actor,
 * documentId, body, requestId, locks })` returns `{ status, body }`.
 */
function lockRoute({ unsafe, body }, run) {
  return async ({
    req,
    res,
    params = {},
    dependencies,
    bodyLimit,
    requestId: responseRequestId,
    logger,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      locks = dependencies?.locks;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      ADAPTER_METHODS.some((name) => typeof locks?.[name] !== "function") ||
      (body && !Number.isSafeInteger(bodyLimit))
    )
      throw unavailable();
    let result;
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      const documentId = params.documentId;
      if (!UUID.test(documentId ?? "")) throw invalid();
      parseQuery(req.url, {});
      if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
      if (singleHeader(req, "if-match") !== undefined) throw invalid();
      let input;
      if (body === "json") {
        requireJsonContentType(req);
        input = await readJsonBody(req, bodyLimit);
        if (input === null || typeof input !== "object" || Array.isArray(input))
          throw invalid();
      }
      const auditRequestId = randomUUID();
      result = await run({
        actor,
        documentId,
        body: input,
        requestId: auditRequestId,
        locks,
      });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId: responseRequestId,
          auditRequestId,
        });
    } catch (error) {
      const mapped = lockError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
    if (result.status === 204) {
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }
    json(req, res, result.status, result.body);
  };
}

const LOCK = "/api/v1/documents/{documentId}/lock";

/** DG-204 fragment; mounted through `routes/index.mjs`. */
export const lockRoutes = defineRoutes([
  {
    name: "document-lock-read",
    method: "GET",
    path: LOCK,
    handler: lockRoute({}, async ({ actor, documentId, locks }) => ({
      status: 200,
      body: await locks.get({ actor, documentId }),
    })),
  },
  {
    name: "document-lock-acquire",
    method: "POST",
    path: LOCK,
    handler: lockRoute(
      { unsafe: true },
      async ({ actor, documentId, requestId, locks }) => ({
        status: 200,
        body: await locks.acquire({ actor, documentId, requestId }),
      }),
    ),
  },
  {
    name: "document-lock-release",
    method: "DELETE",
    path: LOCK,
    handler: lockRoute(
      { unsafe: true },
      async ({ actor, documentId, requestId, locks }) => {
        await locks.release({ actor, documentId, requestId });
        return { status: 204 };
      },
    ),
  },
  {
    name: "document-lock-takeover-request",
    method: "POST",
    path: `${LOCK}/takeover-request`,
    handler: lockRoute(
      { unsafe: true },
      async ({ actor, documentId, locks }) => ({
        status: 200,
        body: await locks.requestTakeover({ actor, documentId }),
      }),
    ),
  },
  {
    name: "document-lock-answer",
    method: "POST",
    path: `${LOCK}/answer`,
    maxBodyBytes: JSON_BODY_BYTES,
    handler: lockRoute(
      { unsafe: true, body: "json" },
      async ({ actor, documentId, body, requestId, locks }) => {
        for (const key of Object.keys(body))
          if (key !== "requestedBy" && key !== "handOver") throw invalid();
        if (
          typeof body.requestedBy !== "string" ||
          !UUID.test(body.requestedBy) ||
          typeof body.handOver !== "boolean"
        )
          throw invalid();
        return {
          status: 200,
          body: await locks.answer({
            actor,
            documentId,
            requestedBy: body.requestedBy,
            handOver: body.handOver,
            requestId,
          }),
        };
      },
    ),
  },
  {
    name: "document-lock-takeover",
    method: "POST",
    path: `${LOCK}/takeover`,
    handler: lockRoute(
      { unsafe: true },
      async ({ actor, documentId, requestId, locks }) => ({
        status: 200,
        body: await locks.takeover({ actor, documentId, requestId }),
      }),
    ),
  },
]);
