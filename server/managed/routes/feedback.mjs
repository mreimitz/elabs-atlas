import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { validateManagedModel } from "../projections.mjs";
import { FEEDBACK_LIMITS } from "../feedback-services.mjs";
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
  paginate,
  parseQuery,
  queryValue,
  writeError,
} from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { readMultipartForm } from "./multipart.mjs";
import { adminError } from "./admin.mjs";

/**
 * DG-308 user feedback over HTTP (docs/managed-platform-contract.md, User
 * feedback; contract operations `submitFeedback`, `listMyFeedback`,
 * `getFeedbackScreenshot`, `listFeedback`, `resendFeedback`,
 * `getFeedbackSettings`, `updateFeedbackSettings`, `testFeedbackSettings`;
 * DG-309: `listFeedbackFixNotices`, `sendFeedbackFixNotices`).
 * Mounted from `routes/index.mjs` over `dependencies.feedback`
 * (`feedbackAdapter`); 503 after the session check while the composition
 * provides none.
 *
 * Order for every route: session cookie (401), services present (503), for
 * unsafe methods exact Origin plus the session-bound `X-CSRF-Token` (403),
 * identity recheck, for `/api/v1/admin/*` the administrator gate (404 for
 * everyone else, before anything else is examined), canonical UUID path
 * parameters, strict query, then the headers and body each route names. The
 * services authorize again in their own transactions.
 *
 * - `POST /api/v1/feedback`: one canonical UUID `Idempotency-Key`
 *   (required), no `If-Match`, `multipart/form-data` with the text part
 *   `feedback` (the `FeedbackSubmission` JSON; a plain field, no file name)
 *   and the file part `screenshot` (a PNG of at most 5 MiB). 201 Feedback;
 *   the same key and request again answer the same submission (201), the
 *   same key with another request 409; an eleventh submission within an
 *   hour 429.
 * - `GET /api/v1/feedback/mine`: `FeedbackList`.
 * - `GET /api/v1/feedback/{feedbackId}/screenshot`: the PNG, to its
 *   submitter or an administrator; everyone else 404.
 * - `GET /api/v1/admin/feedback?cursor&limit`: `FeedbackPage`.
 * - `POST /api/v1/admin/feedback/{feedbackId}/resend`: 200 Feedback.
 * - `GET /api/v1/admin/feedback-settings`: `FeedbackSettings` with its ETag.
 * - `PUT /api/v1/admin/feedback-settings` (`If-Match` required):
 *   `FeedbackSettingsRequest` JSON; 200 `FeedbackSettings` with the new ETag.
 * - `POST /api/v1/admin/feedback-settings/test`: no body;
 *   `FeedbackConnectionTest`.
 * - DG-309 `GET /api/v1/admin/feedback-fix-notices`: `FeedbackFixNotices`.
 * - DG-309 `POST /api/v1/admin/feedback-fix-notices`:
 *   `FeedbackFixNoticeRequest` JSON; 200 `FeedbackFixNoticeResult`. 403
 *   `consent-required` / `directory-sign-in-required` as invitations.
 */
export const FEEDBACK_BODY_BYTES = Object.freeze({
  // The submission JSON: 30 comments of 4,000 characters, \u-escaped.
  field: 1024 * 1024,
  // The PNG, the submission field and 64 KiB of multipart framing.
  submission: FEEDBACK_LIMITS.pngBytes + 1024 * 1024 + 64 * 1024,
  // {"repository": "owner/name", "token": up to 255 characters}.
  settings: 4 * 1024,
  // {"version": up to 128 characters}.
  fixNotices: 1024,
});
const ADAPTER_METHODS = Object.freeze([
  "submit",
  "mine",
  "screenshot",
  "adminList",
  "resend",
  "getSettings",
  "saveSettings",
  "testSettings",
  "fixNotices",
  "sendFixNotices",
]);
const SCREENSHOT_POLICY =
  "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";

/**
 * - `feedback`: `createFeedbackServices(config)`;
 * - `pagination`: the cursor codec (`createCursorCodec`) for the
 *   administrator list; `tenantId`: the deployment tenant.
 */
export function feedbackAdapter({ feedback, pagination, tenantId } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof feedback?.[name] !== "function"))
    throw new Error("Feedback routes require the feedback services.");
  if (!pagination || typeof tenantId !== "string")
    throw new Error("Feedback routes require pagination and the tenant.");
  return Object.freeze({
    pagination,
    tenantId,
    ...Object.fromEntries(
      ADAPTER_METHODS.map((name) => [name, (input) => feedback[name](input)]),
    ),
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
 * One feedback route. `admin`: the administrator gate runs right after the
 * identity recheck. `unsafe`: Origin + CSRF first. `idempotency`:
 * "required" (a canonical UUID) or "forbidden". `ifMatch`: "required" or
 * "forbidden". `body`: "none", "json" or "submission" (multipart).
 */
function feedbackRoute(
  {
    admin = false,
    unsafe = false,
    idempotency = "forbidden",
    ifMatch = "forbidden",
    body = "none",
    query = {},
    status = 200,
  },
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
      feedback = dependencies?.feedback;
    if (
      typeof identity?.authenticate !== "function" ||
      (unsafe && typeof identity?.authenticateUnsafe !== "function") ||
      !feedback ||
      ADAPTER_METHODS.some((name) => typeof feedback[name] !== "function") ||
      (admin && typeof dependencies?.admin?.gate !== "function") ||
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
      if (admin) await dependencies.admin.gate({ actor });
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      const parsed = parseQuery(req.url, query);
      let idempotencyKey, precondition, input;
      if (unsafe) {
        idempotencyKey = singleHeader(req, "idempotency-key");
        if (idempotency === "forbidden" && idempotencyKey !== undefined)
          throw invalid();
        if (
          idempotency === "required" &&
          (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey))
        )
          throw invalid();
        precondition = singleHeader(req, "if-match");
        if (ifMatch === "forbidden" && precondition !== undefined)
          throw invalid();
        if (ifMatch === "required" && precondition === undefined)
          throw writeError({
            name: "StoreError",
            code: "precondition-required",
          });
      }
      if (body === "json") {
        requireJsonContentType(req);
        unread = false;
        input = await readJsonBody(req, bodyLimit);
      } else if (body === "submission") {
        unread = false;
        const form = await readMultipartForm(req, {
          limit: bodyLimit,
          fields: ["feedback"],
          file: "screenshot",
          fieldBytes: FEEDBACK_BODY_BYTES.field,
        });
        input = { submission: form.fields.feedback, bytes: form.file };
      }
      // Audit request IDs are server-generated, never the client's.
      const auditRequestId = unsafe ? randomUUID() : undefined;
      const result = await run({
        actor,
        params,
        query: parsed,
        input,
        idempotencyKey,
        ifMatch: precondition,
        requestId: auditRequestId,
        feedback,
        res,
        req,
      });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      if (result?.sent) return;
      if (result.etag) res.setHeader("ETag", result.etag);
      json(req, res, result.status ?? status, result.body);
    } catch (error) {
      // A refused request's body is discarded unread.
      if (unread) {
        req.on("error", () => {});
        req.resume();
      }
      const mapped = adminError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

const submitFeedback = feedbackRoute(
  { unsafe: true, idempotency: "required", body: "submission", status: 201 },
  async ({ actor, input, idempotencyKey, requestId, feedback }) => {
    const { value } = await feedback.submit({
      actor,
      idempotencyKey,
      submission: input.submission,
      bytes: input.bytes,
      requestId,
    });
    return { body: value };
  },
);

const listMine = feedbackRoute({}, async ({ actor, feedback }) => ({
  body: await feedback.mine({ actor }),
}));

const getScreenshot = feedbackRoute(
  {},
  async ({ actor, params, feedback, req, res }) => {
    const bytes = await feedback.screenshot({ actor, id: params.feedbackId });
    res.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": String(bytes.length),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": SCREENSHOT_POLICY,
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Disposition": 'inline; filename="feedback.png"',
      "Cache-Control": "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : bytes);
    return { sent: true };
  },
);

const listFeedback = feedbackRoute(
  {
    admin: true,
    query: { cursor: queryValue.cursor, limit: queryValue.limit },
  },
  async ({ actor, query, feedback }) => ({
    body: validateManagedModel(
      "FeedbackPage",
      await paginate({
        actor,
        reads: feedback,
        purpose: "admin.feedback.list",
        filters: {},
        query,
        list: ({ position, limit }) =>
          feedback.adminList({ actor, position, limit }),
      }),
    ),
  }),
);

const resendFeedback = feedbackRoute(
  { admin: true, unsafe: true },
  async ({ actor, params, requestId, feedback }) => ({
    body: await feedback.resend({ actor, id: params.feedbackId, requestId }),
  }),
);

const getSettings = feedbackRoute(
  { admin: true },
  async ({ actor, feedback }) => {
    const { value, etag } = await feedback.getSettings({ actor });
    return { body: value, etag };
  },
);

const updateSettings = feedbackRoute(
  { admin: true, unsafe: true, ifMatch: "required", body: "json" },
  async ({ actor, input, ifMatch, requestId, feedback }) => {
    const { value, etag } = await feedback.saveSettings({
      actor,
      ifMatch,
      input,
      requestId,
    });
    return { body: value, etag };
  },
);

const testSettings = feedbackRoute(
  { admin: true, unsafe: true },
  async ({ actor, feedback }) => ({
    body: await feedback.testSettings({ actor }),
  }),
);

const listFixNotices = feedbackRoute(
  { admin: true },
  async ({ actor, feedback }) => ({
    body: await feedback.fixNotices({ actor }),
  }),
);

const sendFixNotices = feedbackRoute(
  { admin: true, unsafe: true, body: "json" },
  async ({ actor, input, requestId, feedback }) => ({
    body: await feedback.sendFixNotices({ actor, input, requestId }),
  }),
);

/** User feedback routes (mounted in routes/index.mjs). */
export const feedbackRoutes = defineRoutes([
  {
    name: "feedback-submit",
    method: "POST",
    path: "/api/v1/feedback",
    maxBodyBytes: FEEDBACK_BODY_BYTES.submission,
    handler: submitFeedback,
  },
  {
    name: "feedback-mine",
    method: "GET",
    path: "/api/v1/feedback/mine",
    handler: listMine,
  },
  {
    name: "feedback-screenshot",
    method: "GET",
    path: "/api/v1/feedback/{feedbackId}/screenshot",
    handler: getScreenshot,
  },
  {
    name: "admin-feedback-list",
    method: "GET",
    path: "/api/v1/admin/feedback",
    handler: listFeedback,
  },
  {
    name: "admin-feedback-resend",
    method: "POST",
    path: "/api/v1/admin/feedback/{feedbackId}/resend",
    handler: resendFeedback,
  },
  {
    name: "admin-feedback-settings-get",
    method: "GET",
    path: "/api/v1/admin/feedback-settings",
    handler: getSettings,
  },
  {
    name: "admin-feedback-settings-update",
    method: "PUT",
    path: "/api/v1/admin/feedback-settings",
    maxBodyBytes: FEEDBACK_BODY_BYTES.settings,
    handler: updateSettings,
  },
  {
    name: "admin-feedback-settings-test",
    method: "POST",
    path: "/api/v1/admin/feedback-settings/test",
    handler: testSettings,
  },
  {
    name: "admin-feedback-fix-notices",
    method: "GET",
    path: "/api/v1/admin/feedback-fix-notices",
    handler: listFixNotices,
  },
  {
    name: "admin-feedback-fix-notices-send",
    method: "POST",
    path: "/api/v1/admin/feedback-fix-notices",
    maxBodyBytes: FEEDBACK_BODY_BYTES.fixNotices,
    handler: sendFixNotices,
  },
]);
