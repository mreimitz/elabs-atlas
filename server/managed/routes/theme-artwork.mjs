import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { MAX_THEME_ARTWORK_BYTES } from "../../../src/spec/theme-artwork-rules.mjs";
import { readMultipartForm } from "./multipart.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import {
  domainError,
  parseQuery,
  protectedWrite,
  writeError,
} from "./domain.mjs";

/**
 * DG-328 theme artwork routes (theme-artwork-services.mjs): upload a picture a theme draft will
 * name, and read a stored picture by its content hash. Browser session only, like every /api
 * route. DG-335: the MCP design facade's artwork verbs upload through the same service as the
 * key's person (server/managed/mcp/design-area-tools.mjs); reading the bytes stays excluded
 * (raw-bytes).
 */
const ADAPTER_METHODS = Object.freeze(["authorizeUpload", "upload", "read"]);
/** The JSON upload body: a 512 KiB picture as a base64 data URL, plus the JSON around it. */
export const THEME_ARTWORK_BODY_BYTES = 768 * 1024;
/** The multipart upload body (DG-551): the largest picture plus its framing. */
export const THEME_ARTWORK_FORM_BYTES = MAX_THEME_ARTWORK_BYTES + 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const IMAGE = /^sha256:[a-f0-9]{64}$/;
/**
 * The inert image headers of a stored picture. `no-store` like every contract read (the
 * contract's rule for /api/v1); the drawing path GET /api/catalog/design-art/<slug>/<hash>.<ext>
 * serves the same bytes with `private, max-age=31536000, immutable`.
 */
export const THEME_ARTWORK_HEADERS = Object.freeze({
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
});

export function themeArtworkAdapter({ themeArtwork } = {}) {
  if (
    ADAPTER_METHODS.some((name) => typeof themeArtwork?.[name] !== "function")
  )
    throw new Error("Theme artwork routes require the theme artwork services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [
        name,
        (input) => themeArtwork[name](input),
      ]),
    ),
  );
}

const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const notFound = () =>
  new TransportError(404, "not-found", "Resource was not found.");

/**
 * A refused picture keeps the validator's status, code and plain message. Exported for the
 * DG-335 design facade's artwork verbs, which map an upload refusal exactly as this route does.
 */
export function uploadError(error) {
  if (error?.name === "StoreError" && error.code === "invalid-upload") {
    const { status, code, message } = error.upload ?? {};
    if ([400, 413, 422].includes(status) && code && message)
      return new TransportError(status, code, message);
  }
  return writeError(error);
}

/**
 * POST /api/v1/documents/{documentId}/theme-artwork: `protectedWrite`'s order (session cookie
 * 401; adapter 503; exact Origin and session-bound X-CSRF-Token 403; canonical UUID and empty
 * query 400; Idempotency-Key and If-Match refused 400; JSON body at most
 * THEME_ARTWORK_BODY_BYTES 413; a multipart body goes to `uploadThemeArtworkForm`), then the
 * service: the picture's checks (400, 413, 422) and the
 * `document.write` decision on a theme document (404 otherwise). 200 with the picture's
 * `image` (`sha256:<hash>`), also when the same bytes were stored before (`created: false`).
 */
async function uploadThemeArtwork(context) {
  if (
    /^multipart\/form-data\b/i.test(
      singleHeader(context.req, "content-type") ?? "",
    )
  )
    return uploadThemeArtworkForm(context);
  const service = context.dependencies?.themeArtwork;
  if (!managedCookies(context.req).session)
    throw new TransportError(
      401,
      "authentication-required",
      "Authentication is required.",
    );
  if (!service) throw unavailable();
  return protectedWrite(
    { mapError: uploadError },
    async ({ actor, params, body, requestId }) => ({
      body: await service.upload({
        actor,
        documentId: params.documentId,
        body,
        requestId,
      }),
    }),
  )({ ...context, bodyLimit: THEME_ARTWORK_BODY_BYTES });
}

/**
 * The same route with a `multipart/form-data` body (DG-551): the picture's own bytes in `file`
 * and its type in `contentType`, so an 8 MiB background is not sent as base64. Same order and
 * answers as the JSON form, with one step more: the `document.write` decision comes before the
 * body is read, so only someone who may edit the theme sends 8 MiB.
 */
async function uploadThemeArtworkForm({
  req,
  res,
  params = {},
  dependencies,
  requestId,
  bodyLimit,
  logger,
}) {
  const cookies = managedCookies(req);
  if (!cookies.session)
    throw new TransportError(
      401,
      "authentication-required",
      "Authentication is required.",
    );
  const { identity, themeArtwork } = dependencies ?? {};
  if (
    typeof identity?.authenticateUnsafe !== "function" ||
    !themeArtwork ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw unavailable();
  try {
    const actor = await identity.authenticateUnsafe({
      origin: singleHeader(req, "origin"),
      sessionToken: cookies.session,
      csrfToken: singleHeader(req, "x-csrf-token"),
    });
    parseQuery(req.url);
    if (
      !UUID.test(params.documentId) ||
      singleHeader(req, "idempotency-key") !== undefined ||
      singleHeader(req, "if-match") !== undefined
    )
      throw new TransportError(400, "invalid-request", "Invalid request.");
    try {
      await themeArtwork.authorizeUpload({
        actor,
        documentId: params.documentId,
      });
    } catch (error) {
      req.on("error", () => {});
      req.resume();
      throw error;
    }
    const form = await readMultipartForm(req, {
      limit: bodyLimit,
      fields: ["contentType"],
      file: "file",
    });
    const auditRequestId = randomUUID();
    const result = await themeArtwork.upload({
      actor,
      documentId: params.documentId,
      body: { contentType: form.fields.contentType, bytes: form.file },
      requestId: auditRequestId,
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    json(req, res, 200, result);
  } catch (error) {
    const mapped = uploadError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/**
 * GET /api/v1/theme-artwork?image=sha256:<hash>: a stored picture of the tenant, for any
 * signed-in person. Session cookie (401), identity and the adapter (503), exactly one `image`
 * query value of that form (400), then the bytes with their own type and the inert image
 * headers, or 404 for a hash the tenant holds no picture under.
 */
async function getThemeArtwork({ req, res, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session)
    throw new TransportError(
      401,
      "authentication-required",
      "Authentication is required.",
    );
  const { identity, themeArtwork } = dependencies ?? {};
  if (typeof identity?.authenticate !== "function" || !themeArtwork)
    throw unavailable();
  let picture;
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    const { image } = parseQuery(
      req.url,
      {
        image: (value) => {
          if (!IMAGE.test(value))
            throw new TransportError(
              400,
              "invalid-request",
              "Invalid request.",
            );
          return value;
        },
      },
      ["image"],
    );
    picture = await themeArtwork.read({ actor, image });
  } catch (error) {
    const mapped = domainError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
  if (!picture) throw notFound();
  res.writeHead(200, {
    "Content-Type": picture.mediaType,
    "Content-Length": picture.bytes.length,
    ETag: `"${picture.hash}"`,
    ...THEME_ARTWORK_HEADERS,
  });
  res.end(req.method === "HEAD" ? undefined : picture.bytes);
}

export const themeArtworkRoutes = defineRoutes([
  {
    name: "theme-artwork-upload",
    method: "POST",
    path: "/api/v1/documents/{documentId}/theme-artwork",
    maxBodyBytes: THEME_ARTWORK_FORM_BYTES,
    upload: true,
    handler: uploadThemeArtwork,
  },
  {
    name: "theme-artwork-read",
    method: "GET",
    path: "/api/v1/theme-artwork",
    handler: getThemeArtwork,
  },
]);
