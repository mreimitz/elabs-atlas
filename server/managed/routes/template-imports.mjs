import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { defineRoutes, MAX_UPLOAD_BODY_BYTES } from "./table.mjs";
import { UUID, invalid, parseQuery, writeError } from "./domain.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readMultipartForm } from "./multipart.mjs";

/**
 * DG-222-C: `POST /api/v1/folders/{folderId}/template-imports`, contract operation
 * `importStoryTemplate`. Mounted from `routes/index.mjs` over
 * `dependencies.templateImports` (template-import-services.mjs over the content services); 503
 * until the composition provides it. Nothing here evaluates policy or reads the file.
 */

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

/** A title field may hold a document title (512 code points, up to 4 UTF-8 bytes each). */
const TITLE_FIELD_BYTES = 2048;

/** The importer's refusal (413 or 422), else the write mapping. */
export function importError(error) {
  if (error?.name === "StoreError" && error.code === "invalid-upload") {
    const { status, code, message } = error.upload;
    return new TransportError(status, code, message);
  }
  return writeError(error);
}

/**
 * Upload order, as `uploadAsset`'s: a session cookie (401), identity and the import service
 * (503), exact Origin plus the session-bound `X-CSRF-Token` (403), the identity recheck, a
 * canonical UUID and an empty query (400), no `If-Match` and no `Idempotency-Key` (400), a
 * read-only `document.create` decision on the folder (404 or 403 as a create's, the body
 * discarded unread), then the streamed body capped at the route's limit (413) holding exactly
 * `title` and `file` (else 400). 201 with `{ document, report }` and the new document's ETag.
 */
async function importTemplate({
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
  const { identity, templateImports } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    typeof templateImports?.authorize !== "function" ||
    typeof templateImports?.importTemplate !== "function" ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw unavailable();
  try {
    const actor = await identity.authenticateUnsafe({
      origin: singleHeader(req, "origin"),
      sessionToken: cookies.session,
      csrfToken: singleHeader(req, "x-csrf-token"),
    });
    for (const value of Object.values(params))
      if (!UUID.test(value)) throw invalid();
    parseQuery(req.url);
    if (
      req.headers["if-match"] !== undefined ||
      req.headers["idempotency-key"] !== undefined
    )
      throw invalid();
    // Authorized before the body is read: a caller who may not create in the folder gets the
    // create's refusal and the body is discarded unread.
    try {
      await templateImports.authorize({ actor, folderId: params.folderId });
    } catch (error) {
      req.on("error", () => {});
      req.resume();
      throw error;
    }
    const form = await readMultipartForm(req, {
      limit: bodyLimit,
      fields: ["title"],
      file: "file",
      fieldBytes: TITLE_FIELD_BYTES,
    });
    const auditRequestId = randomUUID();
    const { value, etag } = await templateImports.importTemplate({
      actor,
      folderId: params.folderId,
      title: form.fields.title,
      bytes: form.file,
      requestId: auditRequestId,
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    res.setHeader("ETag", etag);
    json(req, res, 201, value);
  } catch (error) {
    const mapped = importError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/** Brand template imports (DG-222-C). */
export const templateImportRoutes = defineRoutes([
  {
    name: "template-imports-create",
    method: "POST",
    path: "/api/v1/folders/{folderId}/template-imports",
    upload: true,
    maxBodyBytes: MAX_UPLOAD_BODY_BYTES,
    handler: importTemplate,
  },
]);
