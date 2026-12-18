import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import {
  INLINE_THEME_FONT_BYTES,
  MAX_THEME_FONT_BYTES,
} from "../../../src/spec/theme-font-rules.mjs";
import { readMultipartForm } from "./multipart.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { domainError, parseQuery, protectedWrite } from "./domain.mjs";
import { uploadError } from "./theme-artwork.mjs";

/**
 * DG-549 theme font routes (theme-font-services.mjs): upload a font file a theme draft will name,
 * read a stored font by its content hash, and the drawing address
 * `/api/catalog/design-font/<hash>.<ext>` (mounted with the catalog family, routes/catalog.mjs).
 * Browser session only, like every /api route; the MCP design facade's font verbs upload through
 * the same service as the key's person (server/managed/mcp/design-area-tools.mjs).
 */
const ADAPTER_METHODS = Object.freeze([
  "authorizeUpload",
  "upload",
  "read",
  "known",
]);
/**
 * The JSON upload body: a font of at most 512 KiB as base64, plus the JSON around it. A larger
 * font (up to 8 MiB) is sent as a multipart form.
 */
export const THEME_FONT_BODY_BYTES =
  Math.ceil((INLINE_THEME_FONT_BYTES * 4) / 3) + 64 * 1024;
/** The multipart upload body: the largest font plus its framing. */
export const THEME_FONT_FORM_BYTES = MAX_THEME_FONT_BYTES + 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FONT = /^sha256:[a-f0-9]{64}$/;
const DESIGN_FONT_FILE = /^([a-f0-9]{64})\.(woff2|ttf|otf)$/;
const FONT_EXTENSIONS = Object.freeze({
  "font/woff2": "woff2",
  "font/ttf": "ttf",
  "font/otf": "otf",
});
/** The inert headers of a stored font on the contract read: `no-store`, like every /api/v1 read. */
export const THEME_FONT_HEADERS = Object.freeze({
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
});

export function themeFontsAdapter({ themeFonts } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof themeFonts?.[name] !== "function"))
    throw new Error("Theme font routes require the theme font services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [name, (input) => themeFonts[name](input)]),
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
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

/**
 * POST /api/v1/documents/{documentId}/theme-fonts: `protectedWrite`'s order (session cookie
 * 401; adapter 503; exact Origin and session-bound X-CSRF-Token 403; canonical UUID and empty
 * query 400; Idempotency-Key and If-Match refused 400; JSON body `{ data }` at most
 * THEME_FONT_BODY_BYTES 413; a multipart body, the file's own bytes in `file`, goes to
 * `uploadThemeFontForm`), then the service: the file's checks (400, 413, 422) and the
 * `document.write` decision on a theme document (404 otherwise). 200 with the file's `font`
 * (`sha256:<hash>`), also when the same bytes were stored before (`created: false`).
 */
async function uploadThemeFont(context) {
  if (
    /^multipart\/form-data\b/i.test(
      singleHeader(context.req, "content-type") ?? "",
    )
  )
    return uploadThemeFontForm(context);
  const service = context.dependencies?.themeFonts;
  if (!managedCookies(context.req).session) throw anonymous();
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
  )({ ...context, bodyLimit: THEME_FONT_BODY_BYTES });
}

/**
 * The same route with a `multipart/form-data` body: the font's own bytes in `file` (its type is
 * read from the bytes, never declared). The `document.write` decision comes before the body is
 * read, so only someone who may edit the theme sends 8 MiB.
 */
async function uploadThemeFontForm({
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
  const { identity, themeFonts } = dependencies ?? {};
  if (
    typeof identity?.authenticateUnsafe !== "function" ||
    !themeFonts ||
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
      await themeFonts.authorizeUpload({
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
      fields: [],
      file: "file",
    });
    const auditRequestId = randomUUID();
    const result = await themeFonts.upload({
      actor,
      documentId: params.documentId,
      body: { bytes: form.file },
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

/** The signed-in person of a read, or the mapped refusal (clearing a dead session). */
async function readFont({ req, res, dependencies, font }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, themeFonts } = dependencies ?? {};
  if (typeof identity?.authenticate !== "function" || !themeFonts)
    throw unavailable();
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    const wanted = font(req.url);
    return wanted ? await themeFonts.read({ actor, font: wanted }) : null;
  } catch (error) {
    const mapped = domainError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/**
 * GET /api/v1/theme-fonts?font=sha256:<hash>: a stored font of the tenant, for any signed-in
 * person. Session cookie (401), identity and the adapter (503), exactly one `font` query value
 * of that form (400), then the bytes with their own type and inert headers, or 404 for a hash
 * the tenant holds no font under.
 */
async function getThemeFont({ req, res, dependencies }) {
  const stored = await readFont({
    req,
    res,
    dependencies,
    font: (url) =>
      parseQuery(
        url,
        {
          font: (value) => {
            if (!FONT.test(value))
              throw new TransportError(
                400,
                "invalid-request",
                "Invalid request.",
              );
            return value;
          },
        },
        ["font"],
      ).font,
  });
  if (!stored) throw notFound();
  res.writeHead(200, {
    "Content-Type": stored.mediaType,
    "Content-Length": stored.bytes.length,
    ETag: `"${stored.hash}"`,
    ...THEME_FONT_HEADERS,
  });
  res.end(req.method === "HEAD" ? undefined : stored.bytes);
}

/**
 * GET /api/catalog/design-font/<hash>.<ext>: the drawing address of a stored font, for any
 * signed-in person, the read rules of `/api/catalog/design-art`. Content-addressed, so cached for
 * good (`private, max-age=31536000, immutable`); its own font type, `nosniff`, same-origin. An
 * extension that is not the stored font's is 404.
 */
export async function getDesignFont({ req, res, dependencies, params = {} }) {
  const file = DESIGN_FONT_FILE.exec(params.file ?? "");
  const stored = await readFont({
    req,
    res,
    dependencies,
    font: (url) => {
      parseQuery(url, {});
      return file ? `sha256:${file[1]}` : null;
    },
  });
  if (!stored || FONT_EXTENSIONS[stored.mediaType] !== file[2])
    throw notFound();
  res.writeHead(200, {
    "Content-Type": stored.mediaType,
    "Content-Length": stored.bytes.length,
    ETag: `"${stored.hash}"`,
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  res.end(stored.bytes);
}

export const themeFontRoutes = defineRoutes([
  {
    name: "theme-fonts-upload",
    method: "POST",
    path: "/api/v1/documents/{documentId}/theme-fonts",
    maxBodyBytes: THEME_FONT_FORM_BYTES,
    upload: true,
    handler: uploadThemeFont,
  },
  {
    name: "theme-fonts-read",
    method: "GET",
    path: "/api/v1/theme-fonts",
    handler: getThemeFont,
  },
]);
