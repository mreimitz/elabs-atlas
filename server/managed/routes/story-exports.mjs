import { randomUUID } from "node:crypto";
import { defineRoutes } from "./table.mjs";
import { holdForService, logSafely } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { UUID, invalid, parseQuery } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import {
  DEFAULT_RENDER_DEADLINE_MS,
  RenderJobError,
  renderSetupError,
} from "../render-jobs.mjs";
import { RENDER_SERVICE_TRANSFER_MARGIN_MS } from "../render-service-client.mjs";
import { RENDER_SETUP_MESSAGES } from "../render-reasons.mjs";
import { STORY_ID } from "../story-envelope.mjs";
import { exportRecordError } from "./export-records.mjs";
import { bearerSecret, credentialKey } from "../mcp/transport.mjs";
import { SLOT_RETRY_SECONDS } from "../mcp/rate-limit.mjs";

/**
 * DG-226 milestones 3 and 5 (server/managed/story-exports.mjs):
 *
 * - `POST /api/v1/stories/{documentId}/pdf` (createStoryPdf) with
 *   `{acknowledgeUngoverned: true, route?, revisionId?}` and no other key →
 *   200 `application/pdf`, the route `route` names (a story id, else the
 *   default route) of the story's current publication, or with `revisionId`
 *   (a lowercase canonical UUID) of its head draft, which must still be that
 *   revision (else 409 `conflict`); owner decision 2026-11-20. A route the
 *   story does not list is 422 `unknown-route`. Sent only after its export
 *   record is written (`X-Atlas-Export-Record` names it). Browser session
 *   only: the session cookie (401), exact Origin plus the session-bound
 *   `X-CSRF-Token` (403), identity recheck, canonical UUID path parameter
 *   and an empty query (400), JSON body (400/413).
 * - `GET /api/v1/stories/{documentId}/thumbnail?scene=<key>&width=<px>[&revision=<id>]`
 *   (getStoryThumbnail) → 200 `image/png`, one scene's page, the placeholder
 *   page for a scene the caller may not read. Session cookie only. Without
 *   `revision` the story's current publication; with it (a revision id of the
 *   story, lowercase canonical UUID, the head draft by its own id as the
 *   history lists it) that revision, for a caller who may read it through
 *   the revision read, else the same 404 as an unknown story.
 *
 * - `GET /api/v1/stories/{documentId}/render-image?token=<link token>`
 *   (getStoryRenderImage, DG-227 story (verb render)) → 200 `image/png`, one slide
 *   of the kept render a story (verb render) call drew, for the person it was drawn
 *   for (story-render-images.mjs `serve`). Exactly one credential: the
 *   session cookie, or (owner decision 2026-11-07, the one /api route that
 *   takes it) one `Authorization: Bearer <personal API key>` checked by the
 *   same authentication as /mcp (`dependencies.renderImageKeys`: the MCP
 *   adapter's authenticate, actor check, Origin rule and per-key, per-person
 *   and process limiter, each key request one token). Both together are 400;
 *   a missing, malformed, unknown, expired or revoked key is 401 with
 *   `WWW-Authenticate: Bearer realm="atlas"`, like /mcp; a key request with
 *   an Origin header is 403 (no CORS, so no web page can send a key). The
 *   token is bound to the person, not the credential, so a link an MCP call
 *   minted opens with that person's key or browser session alike. Any
 *   refusal of the token, the read or the kept render is the same 404
 *   `not-found`.
 *
 * - `GET /api/v1/charts/{documentId}/render-image?token=<link token>`
 *   (getChartRenderImage, DG-560 chart (verb render)) → 200 `image/png`, the kept picture a
 *   chart (verb render) call drew, for the person it was drawn for (chart-render-images.mjs
 *   `serve`). Session cookie only: no API key opens it. Any refusal of the token, the read or
 *   the kept picture is the same 404 `not-found`.
 *
 * All four answer `Cache-Control: no-store`. Without the render service
 * (`dependencies.storyExports` absent or unconfigured, so no
 * `dependencies.storyRenderImages` or `chartRenderImages` either) all four are 503
 * `render-unavailable` with the setup reason's message (DG-382: "This
 * deployment has no render service") and no `Retry-After`, because retrying
 * never cures it; web readiness never waits for it. A retryable render
 * failure (a busy, unreachable or slow service) carries `Retry-After`.
 */
export const RETRY_AFTER_SECONDS = 5;
const MAX_BODY_BYTES = 1024;
const SCENE_KEY = /^[a-z][a-z0-9-]{0,63}(?:\/[a-z][a-z0-9-]{0,63}){0,8}$/;
/** The createStoryPdf body's keys; `acknowledgeUngoverned` is required. */
const PDF_KEYS = new Set(["acknowledgeUngoverned", "route", "revisionId"]);

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );
const serviceUnavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
/**
 * DG-382: a render route whose render path was not composed: 503 `render-unavailable` with the
 * deployment's setup reason (`dependencies.renderStatus`, render-status.mjs), not retryable, so
 * no `Retry-After`.
 */
const renderUnavailable = (dependencies) =>
  renderSetupError(dependencies?.renderStatus?.absentReason);

/** Public text of each render job code; nothing from the service is echoed. */
const RENDER_MESSAGES = Object.freeze({
  "not-found": [404, "not-found", "Not found."],
  "invalid-request": [400, "invalid-request", "Invalid request."],
  "validation-failed": [422, "validation-failed", "Content failed validation."],
  "capacity-exceeded": [
    429,
    "capacity-exceeded",
    "Request limit was exceeded.",
  ],
  "render-scope-too-large": [
    413,
    "render-scope-too-large",
    "This story places too many charts, diagrams and pictures to draw at once. Split it into smaller stories, or export a shorter route as a PDF.",
  ],
  "too-many-pages": [
    422,
    "too-many-pages",
    "The story has too many pages to draw.",
  ],
  "render-too-many-pages": [
    422,
    "too-many-pages",
    "The story has too many pages to draw.",
  ],
  "render-no-pages": [422, "render-no-pages", "The story drew no pages."],
  "render-too-large": [
    422,
    "render-too-large",
    "The rendered file is too large.",
  ],
  "render-unavailable": [
    503,
    "render-unavailable",
    "The render service is unavailable.",
  ],
  "render-timeout": [503, "render-timeout", "The render took too long."],
  "render-cancelled": [
    503,
    "render-unavailable",
    "The render service is unavailable.",
  ],
  "unknown-route": [422, "unknown-route", "The story has no such route."],
  "revision-changed": [
    409,
    "conflict",
    "The draft changed since it was opened. Reload it and export again.",
  ],
});

/**
 * A render job error as the public error; a retryable one sets Retry-After. DG-382: a
 * `render-unavailable` refusal for a setup reason (render-reasons.mjs RENDER_SETUP_REASONS) is
 * never retryable and answers that reason's message ("This deployment has no render service").
 */
export function storyExportError(error, res) {
  if (error instanceof RenderJobError) {
    const known = RENDER_MESSAGES[error.code];
    const [status, code, generic] = known ?? [
      error.status === 422 ? 422 : 500,
      "render-failed",
      "The story could not be rendered.",
    ];
    const setup =
      error.code === "render-unavailable" &&
      Object.hasOwn(RENDER_SETUP_MESSAGES, error.reason ?? "")
        ? RENDER_SETUP_MESSAGES[error.reason]
        : undefined;
    const message = setup ?? generic;
    if (error.retryable && !setup && res && !res.headersSent)
      res.setHeader("Retry-After", String(RETRY_AFTER_SECONDS));
    return new TransportError(status, code, message, { cause: error });
  }
  return exportRecordError(error);
}

/**
 * How long a PDF or a thumbnail may wait on the render service, sending nothing: the render
 * call's own cut (deadline plus transfer margin) and room to record the export. The server's
 * 15 s idle limit would otherwise cut a longer render (`holdForService`).
 */
export const STORY_RENDER_WAIT_MS =
  DEFAULT_RENDER_DEADLINE_MS + RENDER_SERVICE_TRANSFER_MARGIN_MS + 15_000;

const usable = (exports) =>
  exports?.configured === true &&
  typeof exports.pdf === "function" &&
  typeof exports.thumbnail === "function";

/** POST /api/v1/stories/{documentId}/pdf (createStoryPdf) → application/pdf. */
async function createStoryPdf({
  req,
  res,
  params = {},
  dependencies,
  requestId,
  bodyLimit,
  logger,
}) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const identity = dependencies?.identity;
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw serviceUnavailable();
  try {
    const actor = await identity.authenticateUnsafe({
      origin: singleHeader(req, "origin"),
      sessionToken: cookies.session,
      csrfToken: singleHeader(req, "x-csrf-token"),
    });
    if (!UUID.test(params.documentId ?? "")) throw invalid();
    parseQuery(req.url);
    if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
    if (singleHeader(req, "if-match") !== undefined) throw invalid();
    requireJsonContentType(req);
    const input = await readJsonBody(req, bodyLimit);
    if (
      input === null ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => !PDF_KEYS.has(key)) ||
      input.acknowledgeUngoverned !== true ||
      (Object.hasOwn(input, "route") &&
        (typeof input.route !== "string" || !STORY_ID.test(input.route))) ||
      (Object.hasOwn(input, "revisionId") &&
        (typeof input.revisionId !== "string" || !UUID.test(input.revisionId)))
    )
      throw invalid();
    const exports = dependencies.storyExports;
    if (!usable(exports)) throw renderUnavailable(dependencies);
    const auditRequestId = randomUUID();
    holdForService(req, res, STORY_RENDER_WAIT_MS);
    const result = await exports.pdf({
      actor,
      storyId: params.documentId.toLowerCase(),
      requestId: auditRequestId,
      ...(Object.hasOwn(input, "route") ? { route: input.route } : {}),
      ...(Object.hasOwn(input, "revisionId")
        ? { revisionId: input.revisionId }
        : {}),
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": String(result.pdf.length),
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      "X-Atlas-Export-Record": result.record.id,
    });
    res.end(result.pdf);
  } catch (error) {
    const mapped = storyExportError(error, res);
    // As everywhere: clear cookies only after a definitive 401.
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

const width = (value) => {
  if (!/^[1-9][0-9]{2,3}$/.test(value)) throw invalid();
  const number = Number(value);
  if (number < 320 || number > 960) throw invalid();
  return number;
};
const scene = (value) => {
  if (!SCENE_KEY.test(value)) throw invalid();
  return value;
};
const revision = (value) => {
  if (!UUID.test(value)) throw invalid();
  return value;
};

/** GET /api/v1/stories/{documentId}/thumbnail (getStoryThumbnail) → image/png. */
async function getStoryThumbnail({ req, res, params = {}, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const identity = dependencies?.identity;
  if (typeof identity?.authenticate !== "function") throw serviceUnavailable();
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    if (!UUID.test(params.documentId ?? "")) throw invalid();
    const query = parseQuery(req.url, { scene, width, revision }, ["scene"]);
    const exports = dependencies.storyExports;
    if (!usable(exports)) throw renderUnavailable(dependencies);
    holdForService(req, res, STORY_RENDER_WAIT_MS);
    const page = await exports.thumbnail({
      actor,
      storyId: params.documentId.toLowerCase(),
      scene: query.scene,
      ...(query.width === undefined ? {} : { width: query.width }),
      ...(query.revision === undefined ? {} : { revisionId: query.revision }),
    });
    res.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": String(page.png.length),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Disposition": 'inline; filename="scene.png"',
      "Cache-Control": "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : page.png);
  } catch (error) {
    const mapped = storyExportError(error, res);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/** The link token as given; the service refuses a bad one with the uniform 404. */
const linkToken = (value) => value;

const KEY_CHALLENGE = 'Bearer realm="atlas"';
const combinedCredentials = () =>
  new TransportError(
    400,
    "invalid-request",
    "Send either a session or one API key, not both.",
  );
const keyOriginRefused = () =>
  new TransportError(403, "csrf-invalid", "Request verification failed.");
const keyLimited = (res, refusal) => {
  res.setHeader("Retry-After", String(refusal.retryAfterSeconds));
  return new TransportError(
    429,
    "capacity-exceeded",
    "Request limit was exceeded.",
  );
};

const keysUsable = (keys) =>
  typeof keys?.authenticate === "function" &&
  typeof keys.actorShaped === "function" &&
  typeof keys.originAllowed === "function" &&
  typeof keys.limiter?.check === "function";

/**
 * The person behind a render-image request's one credential (see the module
 * comment). `held` collects every limiter slot a key request took; the
 * caller releases them once the response is written.
 */
async function renderImageActor({ req, res, dependencies, requestId, held }) {
  const cookies = managedCookies(req);
  if (req.headersDistinct?.authorization === undefined) {
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity;
    if (typeof identity?.authenticate !== "function")
      throw serviceUnavailable();
    try {
      return await identity.authenticate({ sessionToken: cookies.session });
    } catch (error) {
      const mapped = storyExportError(error, res);
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  }
  if (
    cookies.session !== undefined ||
    cookies.csrf !== undefined ||
    cookies.login !== undefined
  )
    throw combinedCredentials();
  const challenge = () => {
    res.setHeader("WWW-Authenticate", KEY_CHALLENGE);
    return anonymous();
  };
  const secret = bearerSecret(req);
  const keys = dependencies?.renderImageKeys;
  // Without hosted MCP no key is accepted anywhere: the same 401.
  if (secret === null || !keysUsable(keys)) throw challenge();
  if (!keys.originAllowed(req)) throw keyOriginRefused();
  const limiter = keys.limiter;
  const key = credentialKey(secret);
  const before = limiter.check(key);
  if (!before.allowed) throw keyLimited(res, before);
  if (before.release) held.push(before.release);
  // A key without a bucket needs one of the few authentication slots first.
  const authenticating = before.known ? null : limiter.authentication();
  if (!before.known && !authenticating) {
    res.setHeader("Retry-After", String(SLOT_RETRY_SECONDS));
    throw serviceUnavailable();
  }
  let actor;
  try {
    actor = await keys.authenticate(secret, { requestId });
  } catch (error) {
    if (publicError(error).status === 401) throw challenge();
    throw serviceUnavailable();
  } finally {
    authenticating?.();
  }
  if (!keys.actorShaped(actor)) throw serviceUnavailable();
  if (!before.known) {
    const after = limiter.admit(key);
    if (!after.allowed) throw keyLimited(res, after);
    held.push(after.release);
  }
  for (const take of [
    () => limiter.person(actor.id),
    () => limiter.process(),
  ]) {
    const slot = take();
    if (!slot.allowed) throw keyLimited(res, slot);
    held.push(slot.release);
  }
  return actor;
}

/** GET /api/v1/stories/{documentId}/render-image (getStoryRenderImage) → image/png. */
async function getStoryRenderImage(context) {
  const held = [];
  try {
    return await serveStoryRenderImage(context, held);
  } finally {
    for (const release of held) release();
  }
}

async function serveStoryRenderImage(
  { req, res, params = {}, dependencies, requestId },
  held,
) {
  const actor = await renderImageActor({
    req,
    res,
    dependencies,
    requestId,
    held,
  });
  try {
    if (!UUID.test(params.documentId ?? "")) throw invalid();
    const query = parseQuery(req.url, { token: linkToken }, ["token"]);
    const images = dependencies.storyRenderImages;
    if (typeof images?.serve !== "function")
      throw renderUnavailable(dependencies);
    const page = await images.serve({
      actor,
      storyId: params.documentId.toLowerCase(),
      token: query.token,
    });
    res.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": String(page.png.length),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Disposition": 'inline; filename="slide.png"',
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : page.png);
  } catch (error) {
    // A credential that ended during the read is answered like admission's
    // 401: cleared session cookies for a session, the /mcp challenge for a key.
    const mapped = storyExportError(error, res);
    if (publicError(mapped).status === 401 && !res.headersSent) {
      if (req.headersDistinct?.authorization === undefined)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      else res.setHeader("WWW-Authenticate", KEY_CHALLENGE);
    }
    throw mapped;
  }
}

/** GET /api/v1/charts/{documentId}/render-image (getChartRenderImage) → image/png. */
async function getChartRenderImage({ req, res, params = {}, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const identity = dependencies?.identity;
  if (typeof identity?.authenticate !== "function") throw serviceUnavailable();
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    if (!UUID.test(params.documentId ?? "")) throw invalid();
    const query = parseQuery(req.url, { token: linkToken }, ["token"]);
    const images = dependencies.chartRenderImages;
    if (typeof images?.serve !== "function")
      throw renderUnavailable(dependencies);
    const picture = await images.serve({
      actor,
      documentId: params.documentId.toLowerCase(),
      token: query.token,
    });
    res.writeHead(200, {
      "Content-Type": "image/png",
      "Content-Length": String(picture.png.length),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Disposition": 'inline; filename="chart.png"',
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : picture.png);
  } catch (error) {
    const mapped = storyExportError(error, res);
    if (publicError(mapped).status === 401 && !res.headersSent)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/** DG-226 fragment; mounted through `routes/index.mjs`. */
export const storyExportRoutes = defineRoutes([
  {
    name: "stories-pdf",
    method: "POST",
    path: "/api/v1/stories/{documentId}/pdf",
    maxBodyBytes: MAX_BODY_BYTES,
    handler: createStoryPdf,
  },
  {
    name: "stories-thumbnail",
    method: "GET",
    path: "/api/v1/stories/{documentId}/thumbnail",
    handler: getStoryThumbnail,
  },
  {
    name: "stories-render-image",
    method: "GET",
    path: "/api/v1/stories/{documentId}/render-image",
    handler: getStoryRenderImage,
  },
  {
    name: "charts-render-image",
    method: "GET",
    path: "/api/v1/charts/{documentId}/render-image",
    handler: getChartRenderImage,
  },
]);
