import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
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
const ADAPTER_METHODS = Object.freeze(["upload", "read"]);
/** The upload body: a 512 KiB picture as a base64 data URL, plus the JSON around it. */
export const THEME_ARTWORK_BODY_BYTES = 768 * 1024;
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
 * THEME_ARTWORK_BODY_BYTES 413), then the service: the picture's checks (400, 413, 422) and the
 * `document.write` decision on a theme document (404 otherwise). 200 with the picture's
 * `image` (`sha256:<hash>`), also when the same bytes were stored before (`created: false`).
 */
async function uploadThemeArtwork(context) {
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
  )(context);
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
    maxBodyBytes: THEME_ARTWORK_BODY_BYTES,
    handler: uploadThemeArtwork,
  },
  {
    name: "theme-artwork-read",
    method: "GET",
    path: "/api/v1/theme-artwork",
    handler: getThemeArtwork,
  },
]);
