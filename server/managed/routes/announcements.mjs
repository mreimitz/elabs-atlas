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
import { UUID, invalid, parseQuery } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { adminError } from "./admin.mjs";

/**
 * DG-312 announcement emails over HTTP (docs/managed-platform-contract.md,
 * Announcements; contract operations `listAnnouncements`,
 * `previewAnnouncement`, `testAnnouncement`, `sendAnnouncement`,
 * `retryAnnouncement`). Mounted from `routes/index.mjs` over
 * `dependencies.announcements` (`announcementAdapter`); 503 after the
 * session check while the composition provides none.
 *
 * Order for every route: session cookie (401), services present (503), for
 * unsafe methods exact Origin plus the session-bound `X-CSRF-Token` (403),
 * identity recheck, the administrator gate (404 for everyone else, before
 * anything else is examined), canonical UUID path parameters, an empty
 * query, then the headers and body each route names. The services
 * authorize again in their own transactions.
 *
 * - `GET /api/v1/admin/announcements`: AnnouncementOverview.
 * - `POST /api/v1/admin/announcements/preview`: AnnouncementDraft JSON;
 *   AnnouncementPreview.
 * - `POST /api/v1/admin/announcements/test`: AnnouncementDraft JSON;
 *   AnnouncementTestResult (429 after 10 an hour).
 * - `POST /api/v1/admin/announcements`: one canonical UUID
 *   `Idempotency-Key` (required), AnnouncementDraft JSON;
 *   AnnouncementSummary.
 * - `POST /api/v1/admin/announcements/{announcementId}/retry`: no body;
 *   AnnouncementSummary.
 *
 * Sends and tests answer 403 `consent-required` /
 * `directory-sign-in-required` as invitations do.
 */
export const ANNOUNCEMENT_BODY_BYTES = Object.freeze({
  // A 255-point subject and a 10000-point text, every point \u-escaped as a
  // surrogate pair, and the release version.
  draft: 256 * 1024,
});
const ADAPTER_METHODS = Object.freeze([
  "overview",
  "preview",
  "sendTest",
  "send",
  "retry",
]);
/** The sentences of the refusals only this tab produces. */
export const ANNOUNCEMENT_REFUSALS = Object.freeze({
  "idempotency-conflict":
    "This request key was already used for another announcement.",
  "announcement-duplicate":
    "This announcement was already sent in the last 24 hours. If some of it failed, retry its failed batches from the list of sent announcements.",
  "announcement-sender":
    "Only the person who sent this announcement can retry it, because it is sent from their mailbox.",
  "too-long":
    "This email is too long to send. Shorten the message or leave out the release notes.",
  email: "Email isn't available on this server.",
});

/** `announcements`: `createAnnouncementServices(config)`. */
export function announcementAdapter({ announcements } = {}) {
  if (
    ADAPTER_METHODS.some((name) => typeof announcements?.[name] !== "function")
  )
    throw new Error("Announcement routes require the announcement services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [
        name,
        (input) => announcements[name](input),
      ]),
    ),
  );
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

function announcementError(error) {
  const sentence =
    error?.name === "StoreError" ? ANNOUNCEMENT_REFUSALS[error.reason] : null;
  if (sentence) {
    if (error.code === "conflict")
      return new TransportError(409, "conflict", sentence);
    if (error.code === "invalid-input")
      return new TransportError(400, "invalid-request", sentence);
    if (error.code === "unavailable")
      return new TransportError(503, "service-unavailable", sentence);
  }
  return adminError(error);
}

/**
 * One announcement route. `unsafe`: Origin + CSRF first. `idempotency`:
 * "required" (a canonical UUID) or "forbidden". `body`: "none" or "json".
 */
function announcementRoute(
  { unsafe = false, idempotency = "forbidden", body = "none" },
  run,
) {
  return async ({
    req,
    res,
    params = {},
    dependencies,
    requestId,
    bodyLimit,
    logger,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      announcements = dependencies?.announcements;
    if (
      typeof identity?.authenticate !== "function" ||
      (unsafe && typeof identity?.authenticateUnsafe !== "function") ||
      !announcements ||
      ADAPTER_METHODS.some(
        (name) => typeof announcements[name] !== "function",
      ) ||
      typeof dependencies?.admin?.gate !== "function" ||
      (body !== "none" && !Number.isSafeInteger(bodyLimit))
    )
      throw unavailable();
    let unread = body !== "none";
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      // As every administration route: a non-administrator gets 404 before
      // any parameter, query, header or body is examined.
      await dependencies.admin.gate({ actor });
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      parseQuery(req.url, {});
      let idempotencyKey, input;
      if (unsafe) {
        idempotencyKey = singleHeader(req, "idempotency-key");
        if (idempotency === "forbidden" && idempotencyKey !== undefined)
          throw invalid();
        if (
          idempotency === "required" &&
          (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey))
        )
          throw invalid();
        if (singleHeader(req, "if-match") !== undefined) throw invalid();
      }
      if (body === "json") {
        requireJsonContentType(req);
        unread = false;
        input = await readJsonBody(req, bodyLimit);
      }
      // Audit request IDs are server-generated, never the client's.
      const auditRequestId = unsafe ? randomUUID() : undefined;
      const result = await run({
        actor,
        params,
        input,
        idempotencyKey: idempotencyKey?.toLowerCase(),
        requestId: auditRequestId,
        announcements,
      });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      json(req, res, 200, result);
    } catch (error) {
      // A refused request's body is discarded unread.
      if (unread) {
        req.on("error", () => {});
        req.resume();
      }
      const mapped = announcementError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

const overview = announcementRoute({}, ({ actor, announcements }) =>
  announcements.overview({ actor }),
);
const preview = announcementRoute(
  { unsafe: true, body: "json" },
  ({ actor, input, announcements }) => announcements.preview({ actor, input }),
);
const sendTest = announcementRoute(
  { unsafe: true, body: "json" },
  ({ actor, input, requestId, announcements }) =>
    announcements.sendTest({ actor, input, requestId }),
);
const send = announcementRoute(
  { unsafe: true, idempotency: "required", body: "json" },
  ({ actor, input, idempotencyKey, requestId, announcements }) =>
    announcements.send({ actor, input, idempotencyKey, requestId }),
);
const retry = announcementRoute(
  { unsafe: true },
  ({ actor, params, requestId, announcements }) =>
    announcements.retry({ actor, id: params.announcementId, requestId }),
);

/** Announcement routes (mounted in routes/index.mjs). */
export const announcementRoutes = defineRoutes([
  {
    name: "admin-announcements",
    method: "GET",
    path: "/api/v1/admin/announcements",
    handler: overview,
  },
  {
    name: "admin-announcements-send",
    method: "POST",
    path: "/api/v1/admin/announcements",
    maxBodyBytes: ANNOUNCEMENT_BODY_BYTES.draft,
    handler: send,
  },
  {
    name: "admin-announcements-preview",
    method: "POST",
    path: "/api/v1/admin/announcements/preview",
    maxBodyBytes: ANNOUNCEMENT_BODY_BYTES.draft,
    handler: preview,
  },
  {
    name: "admin-announcements-test",
    method: "POST",
    path: "/api/v1/admin/announcements/test",
    maxBodyBytes: ANNOUNCEMENT_BODY_BYTES.draft,
    handler: sendTest,
  },
  {
    name: "admin-announcements-retry",
    method: "POST",
    path: "/api/v1/admin/announcements/{announcementId}/retry",
    handler: retry,
  },
]);
