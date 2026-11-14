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
 * DG-201: `POST /api/v1/folders/{folderId}/markdown-imports`, contract operation
 * `importMarkdownFolder`. Mounted from `routes/index.mjs` over
 * `dependencies.markdownImports` (markdown-import-services.mjs); 503 until the composition
 * provides it. Nothing here evaluates policy or reads the archive.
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

/** `otherFiles`: at most 5,000 paths of at most 1,024 bytes, JSON-quoted (up to 6 bytes a byte). */
const FIELD_BYTES = 5000 * (1024 * 6 + 3) + 2;
const MODES = new Set(["preview", "apply"]);

/** The importer's refusal (413 or 422), a reader's 403, else the write mapping. */
function importError(error) {
  if (error?.name === "StoreError" && error.code === "invalid-upload") {
    const { status, code, message } = error.upload;
    return new TransportError(status, code, message);
  }
  if (error?.name === "StoreError" && error.code === "forbidden")
    return new TransportError(
      403,
      "forbidden",
      "This action is not permitted.",
    );
  return writeError(error);
}

/**
 * Upload order, as `importStoryTemplate`'s: a session cookie (401), identity and the
 * import service (503), exact Origin plus the session-bound `X-CSRF-Token` (403), the identity
 * recheck, a canonical UUID and an empty query (400), no `If-Match` and no `Idempotency-Key`
 * (400), the folder visible (else 404) and open to document creation by the caller (else 403),
 * the body discarded unread on either refusal, then the streamed body capped at the route's
 * limit (413) holding `mode`, `file` and optionally `expectedPlanDigest` and `otherFiles` (else
 * 400). 200 with the plan; on apply also the per-file `results`.
 */
async function importMarkdown({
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
  const { identity, markdownImports } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    typeof markdownImports?.authorize !== "function" ||
    typeof markdownImports?.preview !== "function" ||
    typeof markdownImports?.apply !== "function" ||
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
    try {
      await markdownImports.authorize({ actor, folderId: params.folderId });
    } catch (error) {
      req.on("error", () => {});
      req.resume();
      throw error;
    }
    const form = await readMultipartForm(req, {
      limit: bodyLimit,
      fields: ["mode"],
      optional: ["expectedPlanDigest", "otherFiles"],
      file: "file",
      fieldBytes: FIELD_BYTES,
    });
    const { mode, expectedPlanDigest, otherFiles } = form.fields;
    if (
      !MODES.has(mode) ||
      (mode === "apply") !== (expectedPlanDigest !== undefined)
    )
      throw invalid();
    const auditRequestId = randomUUID();
    const args = {
      actor,
      folderId: params.folderId,
      bytes: form.file,
      ...(otherFiles !== undefined ? { otherFiles } : {}),
      requestId: auditRequestId,
    };
    const value =
      mode === "apply"
        ? await markdownImports.apply({ ...args, expectedPlanDigest })
        : await markdownImports.preview(args);
    if (logger && mode === "apply")
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    json(req, res, 200, value);
  } catch (error) {
    const mapped = importError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/** Markdown folder imports (DG-201). */
export const markdownImportRoutes = defineRoutes([
  {
    name: "markdown-imports-create",
    method: "POST",
    path: "/api/v1/folders/{folderId}/markdown-imports",
    upload: true,
    maxBodyBytes: MAX_UPLOAD_BODY_BYTES,
    handler: importMarkdown,
  },
]);
