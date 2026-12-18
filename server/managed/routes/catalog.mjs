import { randomUUID } from "node:crypto";
import {
  DESIGN_MOVED_CODE,
  DesignMovedError,
} from "../design-change-services.mjs";
import { json, logSafely } from "../http.mjs";
import { themeArtworkExtension } from "../../../src/spec/theme-artwork-rules.mjs";
import { CatalogError } from "../../catalog-core.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
  answerConditionally,
} from "./transport.mjs";
import { invalid, parseQuery, writeError } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { getDesignFont } from "./theme-fonts.mjs";

/**
 * The hosted catalog over HTTP (DG-108): the `/api/catalog/*` paths, request bodies and
 * response shapes the removed local mode served (`catalogRoute` in `server/workspace-plugin.mjs`,
 * removed by DG-113), served from the tenant's catalog in the database (`catalog-services.mjs`). These are NOT `/api/v1` contract routes:
 * they are the explicit, tested exception to "mounted routes equal the contract" (the
 * enumerated family test in scripts/tests/managed-contract.test.mjs), because the
 * browser app already speaks this local API.
 *
 * Order for every route: session cookie (401), adapter present (503), for writes exact Origin
 * plus the session-bound `X-CSRF-Token` (403 `csrf-invalid`), identity recheck (401 / 503), then
 * for writes the administrator gate (403 `forbidden`, decided before the query, headers or body
 * are examined), then the strict query, `Idempotency-Key` and `If-Match` refused, the JSON body,
 * and the service, which authorizes again in its own transaction. Reads need any signed-in
 * person. DG-129: `?scope=mine` (reads and the text writes) is the person's own view; its
 * writes need only a session at the gate, and the service then refuses every catalog file that
 * is not the person's own. The image upload and a new item from a picture (POST
 * /api/catalog/entry) have no scope. The standalone image upload is administrators only
 * (DG-299: its images serve the whole Catalog); the gate lets a curator through and the service
 * refuses anyone else with 403 `forbidden`. A new item from a picture is for curators
 * (administrators and, DG-299, owners of the Catalog folder holding every file it changes; the
 * service refuses any other file with 403 `forbidden` before it stores the picture). The text
 * writes in the Public scope follow the same per-file rule. Personal API
 * keys are not accepted (no other `/api/*` browser route takes them). Revision conflicts are
 * 409, as local.
 */
export const CATALOG_BODY_BYTES = Object.freeze({
  // Small YAML field edits and folder names.
  entry: 64 * 1024,
  folder: 8 * 1024,
  // 512 KB of image as base64 plus the data-URL prefix.
  image: 768 * 1024,
  // MAX_DOCUMENTATION_BYTES (100,000) of text, fully \u-escaped.
  documentation: 640 * 1024,
  // DG-178: a design piece's picture (as image), a page design's layout (at most 64 KB of
  // placements, escaped), an undo.
  designLayout: 128 * 1024,
  designUndo: 8 * 1024,
});

const ADAPTER_METHODS = Object.freeze([
  "gate",
  "readAll",
  "readRevision",
  "readDocumentation",
  "readImage",
  "writeDocumentation",
  "createFolder",
  "editEntry",
  "removeEntry",
  "addImage",
]);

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
const forbidden = () =>
  new TransportError(403, "forbidden", "This action is not permitted.");

/** `?scope=public|mine` (DG-129): which catalog a read shows and a write changes. */
const scopeQuery = (value) => {
  if (value !== "public" && value !== "mine") throw invalid();
  return value;
};
const SCOPED = { scope: scopeQuery };
/**
 * The scope the write gate decides for, before the query is examined: "mine" only for exactly
 * one `scope=mine`; anything else is the administrator gate (the strict query parse follows).
 */
function gateScope(target) {
  const index = target.indexOf("?");
  const scopes = new URLSearchParams(
    index < 0 ? "" : target.slice(index + 1),
  ).getAll("scope");
  return scopes.length === 1 && scopes[0] === "mine" ? "mine" : undefined;
}

const CATALOG_CODES = {
  400: "invalid-request",
  404: "not-found",
  409: "conflict",
  413: "request-too-large",
};
/** Core refusals keep their message (the app shows it); store failures map as for any command. */
export function catalogError(error) {
  if (error instanceof TransportError) return error;
  // DG-323: a design change write's refusal keeps its own stable code (design-moved).
  if (error instanceof DesignMovedError)
    return new TransportError(error.status, DESIGN_MOVED_CODE, error.message);
  if (error instanceof CatalogError)
    return new TransportError(
      error.status,
      CATALOG_CODES[error.status] ?? "invalid-request",
      error.message,
    );
  if (error?.name === "StoreError" && error.code === "forbidden")
    return forbidden();
  return writeError(error);
}

function readyAdapter(dependencies, unsafe) {
  const identity = dependencies?.identity,
    catalog = dependencies?.catalog;
  if (
    typeof identity?.authenticate !== "function" ||
    (unsafe && typeof identity?.authenticateUnsafe !== "function") ||
    !catalog ||
    ADAPTER_METHODS.some((name) => typeof catalog[name] !== "function")
  )
    throw unavailable();
  return { identity, catalog };
}

function catalogHandler(
  {
    unsafe = false,
    status = 200,
    query = {},
    conditional = false,
    // DG-323: a design change write skips the curator gate; its service authenticates the
    // session and always refuses (409 design-moved), whoever sends it.
    gated = true,
  },
  run,
) {
  return async ({ req, res, dependencies, requestId, bodyLimit, logger }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, catalog } = readyAdapter(dependencies, unsafe);
    if (unsafe && !Number.isSafeInteger(bodyLimit)) throw unavailable();
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      if (unsafe && gated)
        await catalog.gate({
          actor,
          // Only a route that takes the scope opens the Mine gate.
          scope: "scope" in query ? gateScope(req.url) : undefined,
        });
      const parsed = parseQuery(req.url, query);
      let input;
      if (unsafe) {
        if (
          singleHeader(req, "idempotency-key") !== undefined ||
          singleHeader(req, "if-match") !== undefined
        )
          throw invalid();
        requireJsonContentType(req);
        input = await readJsonBody(req, bodyLimit);
      }
      const auditRequestId = unsafe ? randomUUID() : undefined;
      const ifNoneMatch =
        conditional === "tagged"
          ? singleHeader(req, "if-none-match")
          : undefined;
      const body = await run({
        actor,
        query: parsed,
        input,
        catalog,
        ifNoneMatch,
      });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      if (conditional === "tagged") {
        // A tag without a state is valid only as the 304 for that same tag.
        if (
          typeof body?.etag !== "string" ||
          (body.state == null && body.etag !== ifNoneMatch)
        )
          throw unavailable();
        return answerConditionally(
          req,
          res,
          body.state ?? undefined,
          body.etag,
        );
      }
      if (conditional) return answerConditionally(req, res, body);
      json(req, res, status, body);
    } catch (error) {
      const mapped = catalogError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

const getAll = catalogHandler({ query: SCOPED }, ({ actor, query, catalog }) =>
  catalog.readAll({ actor, scope: query.scope }),
);
const getRevision = catalogHandler({}, ({ actor, catalog }) =>
  catalog.readRevision({ actor }),
);
const getDocumentation = catalogHandler(
  { query: { ref: (value) => value, ...SCOPED } },
  ({ actor, query, catalog }) =>
    catalog.readDocumentation({ actor, ref: query.ref, scope: query.scope }),
);
const putDocumentation = catalogHandler(
  { unsafe: true, query: SCOPED },
  ({ actor, input, query, catalog }) =>
    catalog.writeDocumentation({ actor, input, scope: query.scope }),
);
const postFolder = catalogHandler(
  { unsafe: true, status: 201, query: SCOPED },
  ({ actor, input, query, catalog }) =>
    catalog.createFolder({ actor, input, scope: query.scope }),
);
const putEntry = catalogHandler(
  { unsafe: true, query: SCOPED },
  ({ actor, input, query, catalog }) =>
    catalog.editEntry({ actor, input, scope: query.scope }),
);
const deleteEntry = catalogHandler(
  { unsafe: true, query: SCOPED },
  ({ actor, input, query, catalog }) =>
    catalog.removeEntry({ actor, input, scope: query.scope }),
);
const postImage = catalogHandler(
  { unsafe: true, status: 201 },
  ({ actor, input, catalog }) => catalog.addImage({ actor, input }),
);
// Owner 2026-10-28: a new item drawn by an uploaded picture. Optional on the adapter, so an
// adapter without it answers 503 rather than every catalog route.
const postEntry = catalogHandler(
  { unsafe: true, status: 201 },
  ({ actor, input, catalog }) => {
    if (typeof catalog.createEntry !== "function") throw unavailable();
    return catalog.createEntry({ actor, input });
  },
);

/**
 * DG-178 design changes. Reads need any signed-in person; DG-323: every write is refused 409
 * `design-moved` to any signed-in person (no curator gate first). An adapter without the
 * design operations is unavailable (503), as a missing catalog is.
 */
const DESIGN_METHODS = Object.freeze([
  "readDesign",
  "readDesignArt",
  "writeDesignArt",
  "writeDesignLayout",
  "undoDesign",
  "addDesignPiece",
  "retireDesignPiece",
]);
const designReady = (catalog) => {
  if (DESIGN_METHODS.some((name) => typeof catalog[name] !== "function"))
    throw unavailable();
  return catalog;
};
// DG-279: open pages poll the design state, so it answers 304 while it is unchanged.
// DG-338: version first; the service checks the design generation before building the state
// and returns its own tag (`{ etag, state }`, state null only when `ifNoneMatch` names etag).
const getDesign = catalogHandler(
  { conditional: "tagged" },
  ({ actor, catalog, ifNoneMatch }) =>
    designReady(catalog).readDesign({ actor, ifNoneMatch }),
);
const putDesignArt = catalogHandler(
  { unsafe: true, gated: false },
  ({ actor, input, catalog }) =>
    designReady(catalog).writeDesignArt({ actor, input }),
);
const putDesignLayout = catalogHandler(
  { unsafe: true, gated: false },
  ({ actor, input, catalog }) =>
    designReady(catalog).writeDesignLayout({ actor, input }),
);
const postDesignPiece = catalogHandler(
  { unsafe: true, status: 201, gated: false },
  ({ actor, input, catalog }) =>
    designReady(catalog).addDesignPiece({ actor, input }),
);
const postDesignRetire = catalogHandler(
  { unsafe: true, gated: false },
  ({ actor, input, catalog }) =>
    designReady(catalog).retireDesignPiece({ actor, input }),
);
const postDesignUndo = catalogHandler(
  { unsafe: true, gated: false },
  ({ actor, input, catalog }) =>
    designReady(catalog).undoDesign({ actor, input }),
);

const DESIGN_ART_FILE = /^([a-f0-9]{64})\.(svg|png|jpg|webp)$/;
/**
 * GET /api/catalog/design-art/<slug>/<revision>.<ext> (DG-178): a stored design picture, for
 * any signed-in person. Content-addressed (the revision is the picture's SHA-256), so it is
 * cached for good; served inert like an uploaded image (own type, `nosniff`, a sandboxing CSP).
 */
async function getDesignArt({ req, res, dependencies, params }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, catalog } = readyAdapter(dependencies, false);
  const file = DESIGN_ART_FILE.exec(params.file);
  let image = null;
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    parseQuery(req.url, {});
    if (file && /^[a-z0-9][a-z0-9-]{0,63}$/.test(params.slug))
      image = await designReady(catalog).readDesignArt({
        actor,
        slug: params.slug,
        revision: file[1],
      });
  } catch (error) {
    const mapped = catalogError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
  if (!image || themeArtworkExtension(image.mediaType) !== file[2])
    throw new TransportError(404, "not-found", "Resource was not found.");
  res.writeHead(200, {
    "Content-Type": image.mediaType,
    "Content-Length": image.bytes.length,
    ETag: `"${image.revision}"`,
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    // DG-328: theme artwork bytes, like their own read route, load only into Atlas pages.
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  res.end(image.bytes);
}

/**
 * GET|HEAD /icons/custom/<file>: an uploaded image, for any signed-in person. Served as an
 * inert image: its own type, `nosniff`, and a CSP that forbids scripts and every load, so an SVG
 * opened directly cannot run anything. Revalidated by ETag (the image's SHA-256).
 */
export async function serveCatalogImage({ req, res, file, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, catalog } = readyAdapter(dependencies, false);
  let image;
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    image = await catalog.readImage({ actor, file });
  } catch (error) {
    const mapped = catalogError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
  if (!image)
    throw new TransportError(404, "not-found", "Resource was not found.");
  const etag = `"${image.revision}"`;
  const headers = {
    "Content-Type": image.type,
    ETag: etag,
    "Cache-Control": "private, no-cache",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  };
  if (singleHeader(req, "if-none-match") === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, { ...headers, "Content-Length": image.bytes.length });
  res.end(req.method === "HEAD" ? undefined : image.bytes);
}

/** Catalog routes (mounted in routes/index.mjs). */
export const catalogRoutes = defineRoutes([
  {
    name: "catalog-all",
    method: "GET",
    path: "/api/catalog/all",
    handler: getAll,
  },
  {
    name: "catalog-revision",
    method: "GET",
    path: "/api/catalog/revision",
    handler: getRevision,
  },
  {
    name: "catalog-documentation-read",
    method: "GET",
    path: "/api/catalog/documentation",
    handler: getDocumentation,
  },
  {
    name: "catalog-documentation-write",
    method: "PUT",
    path: "/api/catalog/documentation",
    maxBodyBytes: CATALOG_BODY_BYTES.documentation,
    handler: putDocumentation,
  },
  {
    name: "catalog-folder-create",
    method: "POST",
    path: "/api/catalog/folders",
    maxBodyBytes: CATALOG_BODY_BYTES.folder,
    handler: postFolder,
  },
  {
    name: "catalog-entry-edit",
    method: "PUT",
    path: "/api/catalog/entry",
    maxBodyBytes: CATALOG_BODY_BYTES.entry,
    handler: putEntry,
  },
  {
    name: "catalog-entry-remove",
    method: "DELETE",
    path: "/api/catalog/entry",
    maxBodyBytes: CATALOG_BODY_BYTES.entry,
    deleteBody: true,
    handler: deleteEntry,
  },
  {
    name: "catalog-entry-create",
    method: "POST",
    path: "/api/catalog/entry",
    maxBodyBytes: CATALOG_BODY_BYTES.image,
    handler: postEntry,
  },
  {
    name: "catalog-image-add",
    method: "POST",
    path: "/api/catalog/image",
    maxBodyBytes: CATALOG_BODY_BYTES.image,
    handler: postImage,
  },
  {
    name: "catalog-design-read",
    method: "GET",
    path: "/api/catalog/design",
    handler: getDesign,
  },
  {
    name: "catalog-design-art-read",
    method: "GET",
    path: "/api/catalog/design-art/{slug}/{file}",
    handler: getDesignArt,
  },
  {
    // DG-549: a theme font's drawing address, the read rules of design-art
    // (routes/theme-fonts.mjs getDesignFont, over dependencies.themeFonts).
    name: "catalog-design-font-read",
    method: "GET",
    path: "/api/catalog/design-font/{file}",
    handler: getDesignFont,
  },
  {
    name: "catalog-design-art-write",
    method: "PUT",
    path: "/api/catalog/design/art",
    maxBodyBytes: CATALOG_BODY_BYTES.image,
    handler: putDesignArt,
  },
  {
    name: "catalog-design-layout-write",
    method: "PUT",
    path: "/api/catalog/design/layout",
    maxBodyBytes: CATALOG_BODY_BYTES.designLayout,
    handler: putDesignLayout,
  },
  {
    name: "catalog-design-piece-add",
    method: "POST",
    path: "/api/catalog/design/piece",
    maxBodyBytes: CATALOG_BODY_BYTES.image,
    handler: postDesignPiece,
  },
  {
    name: "catalog-design-piece-retire",
    method: "POST",
    path: "/api/catalog/design/retire",
    maxBodyBytes: CATALOG_BODY_BYTES.designUndo,
    handler: postDesignRetire,
  },
  {
    name: "catalog-design-undo",
    method: "POST",
    path: "/api/catalog/design/undo",
    maxBodyBytes: CATALOG_BODY_BYTES.designUndo,
    handler: postDesignUndo,
  },
]);
