import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { holdForService, json, logSafely } from "../http.mjs";
import { defineRoutes, MAX_UPLOAD_BODY_BYTES } from "./table.mjs";
import {
  UUID,
  domainError,
  invalid,
  parseQuery,
  writeError,
} from "./domain.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readMultipartForm } from "./multipart.mjs";
import {
  ConvertError,
  CONVERT_SERVICE_TRANSFER_MARGIN_MS,
  CONVERT_SETUP_MESSAGES,
  DEFAULT_CONVERT_DEADLINE_MS,
} from "../convert-service-client.mjs";
import { ImageFetchError } from "../image-fetch.mjs";

/**
 * How long an upload may wait, sending nothing, once its body is read: the convert call's own
 * cut (deadline plus transfer margin) and room to save the draft and its pictures. The server's
 * 15 s idle limit would otherwise cut every conversion longer than that (`holdForService`).
 */
export const FILE_IMPORT_WAIT_MS =
  DEFAULT_CONVERT_DEADLINE_MS + CONVERT_SERVICE_TRANSFER_MARGIN_MS + 15_000;

/**
 * DG-388 milestone 4: `GET /api/v1/file-import-service` (`readFileImportService`) and
 * `POST /api/v1/folders/{folderId}/file-imports` (`importFile`); milestone 3 (RS-34 D2):
 * `GET /api/v1/documents/{documentId}/import-source` (`readImportSource`). Mounted from `routes/index.mjs`
 * over `dependencies.fileImports` (file-import-services.mjs); 503 `service-unavailable` until the
 * composition provides it. Nothing here evaluates policy, reads the file or logs its name.
 */

/** Seconds a client waits before retrying a retryable convert failure. */
export const CONVERT_RETRY_AFTER_SECONDS = 30;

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

/** A convert failure as `[status, code, message]` (convert-service-client.mjs maps the service). */
const CONVERT_MESSAGES = Object.freeze({
  "convert-unavailable": [
    503,
    "convert-unavailable",
    "The convert service is unavailable.",
  ],
  "convert-cancelled": [
    503,
    "convert-unavailable",
    "The convert service is unavailable.",
  ],
  "convert-timeout": [503, "convert-timeout", "The conversion took too long."],
  "capacity-exceeded": [
    429,
    "capacity-exceeded",
    "The convert service is busy. Try again shortly.",
  ],
  "convert-too-large": [
    413,
    "request-too-large",
    "The file is larger than the convert service accepts.",
  ],
  "convert-unsupported": [
    415,
    "unsupported-media-type",
    "Atlas imports PDF, Word, PowerPoint and Excel files.",
  ],
  "convert-encrypted": [
    422,
    "convert-encrypted",
    "The file is protected by a password. Remove the password and import it again.",
  ],
  "convert-no-content": [
    422,
    "convert-no-content",
    "The file holds no text Atlas can import.",
  ],
});

/**
 * A file import refusal as the public error. Without a usable convert service: 503
 * `convert-unavailable` with the setup reason's sentence and no `Retry-After`; another
 * retryable convert failure sets `Retry-After`. A file the engine could not read is 422
 * `convert-failed`; a defect or another failure of the service is 500 `convert-failed`.
 */
export function fileImportError(error, res) {
  if (error instanceof ConvertError) {
    const known = CONVERT_MESSAGES[error.code];
    const [status, code, generic] =
      known ??
      (error.status === 422
        ? [422, "convert-failed", "Atlas could not convert this file."]
        : [500, "convert-failed", "The conversion failed."]);
    const setup =
      error.code === "convert-unavailable" &&
      Object.hasOwn(CONVERT_SETUP_MESSAGES, error.reason ?? "")
        ? `${CONVERT_SETUP_MESSAGES[error.reason]}.`
        : undefined;
    if (error.retryable && !setup && res && !res.headersSent)
      res.setHeader("Retry-After", String(CONVERT_RETRY_AFTER_SECONDS));
    return new TransportError(status, code, setup ?? generic, {
      cause: error,
    });
  }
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

/** A refused download of the file to import, as the public error. */
const FILE_FETCH_FAILURES = Object.freeze({
  unreachable: [
    422,
    "validation-failed",
    "Atlas could not download a file from that address (it did not answer, answered with an error, redirected too often or is not public).",
    false,
  ],
  "not-image": [
    422,
    "validation-failed",
    "That address did not answer with a PDF, Word, PowerPoint or Excel file. Use the address of the file itself, not of a page that shows it.",
    false,
  ],
  "too-large": [
    413,
    "request-too-large",
    "Atlas imports files of at most 16 MiB.",
    false,
  ],
  "rate-limited": [
    429,
    "capacity-exceeded",
    "Too many files were downloaded for this person. Try again in a minute.",
    true,
  ],
  busy: [
    429,
    "capacity-exceeded",
    "Several files are downloading at the moment. Try again shortly.",
    true,
  ],
});

/**
 * DG-388 milestone 5: a failed import job's outcome, `{ status, code, message, retryable }`,
 * the same public error the upload route answers (`fileImportError`) plus whether trying again
 * may succeed. A download refusal of `file_import`'s url names the download, never the
 * address's answer.
 */
export function fileImportFailure(error) {
  if (error instanceof ImageFetchError) {
    const [status, code, message, retryable] =
      FILE_FETCH_FAILURES[error.code] ?? FILE_FETCH_FAILURES.unreachable;
    return { status, code, message, retryable };
  }
  const { status, code, message } = publicError(fileImportError(error));
  const retryable =
    error instanceof ConvertError
      ? error.retryable === true
      : status === 429 || status === 503;
  return { status, code, message, retryable };
}

/** Any signed-in person: `{ available }`, whether this deployment imports files. */
async function readFileImportService({ req, res, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, fileImports } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof fileImports?.available !== "function"
  )
    throw unavailable();
  try {
    await identity.authenticate({ sessionToken: cookies.session });
    parseQuery(req.url);
    json(req, res, 200, { available: fileImports.available() === true });
  } catch (error) {
    if (publicError(error).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw error;
  }
}

/**
 * Upload order, as `importMarkdownFolder`'s: a session cookie (401), identity and the import
 * service (503), exact Origin plus the session-bound `X-CSRF-Token` (403), a canonical UUID and
 * an empty query (400), no `If-Match` and no `Idempotency-Key` (400), the folder visible (else
 * 404) and open to document creation by the caller (else 403), the body discarded unread on
 * either refusal, then the streamed body capped at the route's limit (413) holding exactly one
 * `file` part with a file name (else 400). 201 `{ documentId, revisionId, title, report }`.
 */
async function importFile({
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
  const { identity, fileImports } = dependencies ?? {};
  if (
    typeof identity?.authenticateUnsafe !== "function" ||
    typeof fileImports?.authorize !== "function" ||
    typeof fileImports?.importFile !== "function" ||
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
      await fileImports.authorize({ actor, folderId: params.folderId });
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
    if (typeof form.fileName !== "string" || !form.fileName.length)
      throw invalid();
    const auditRequestId = randomUUID();
    holdForService(req, res, FILE_IMPORT_WAIT_MS);
    const value = await fileImports.importFile({
      actor,
      folderId: params.folderId,
      fileName: form.fileName,
      bytes: form.file,
      requestId: auditRequestId,
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    json(req, res, 201, value);
  } catch (error) {
    const mapped = fileImportError(error, res);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/**
 * `Content-Disposition` for a download of `fileName`: `attachment`, an ASCII `filename` (every
 * character outside printable ASCII, a quote, a backslash or a percent sign becomes `_`) and the
 * exact name as RFC 8187 `filename*`. The stored name has no path separator or control character
 * (migration 100), so neither form can carry one.
 */
export function attachmentDisposition(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\%]/gu, "_");
  const exact = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${exact}`;
}

/**
 * The file a document was imported from, to anyone who may read its draft (the head revision). Session (401),
 * identity and the import service (503), a canonical UUID and an empty query (400), then the
 * service decides before it reads the bytes: no source, an unknown document and one the caller
 * may not read are the same 404. The bytes stream as the image routes stream them, with their
 * own type and length, `attachment` (never shown inline), `nosniff`, a sandboxing CSP and
 * `no-store`.
 */
async function readImportSource({ req, res, params = {}, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, fileImports } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof fileImports?.source !== "function"
  )
    throw unavailable();
  let file;
  const gone = new AbortController();
  res.once("close", () => gone.abort());
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    for (const value of Object.values(params))
      if (!UUID.test(value)) throw invalid();
    parseQuery(req.url);
    file = await fileImports.source({
      actor,
      documentId: params.documentId,
      signal: gone.signal,
    });
  } catch (error) {
    const mapped = domainError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
  res.once("close", file.release);
  res.writeHead(200, {
    "Content-Type": file.mediaType,
    "Content-Length": String(file.byteLength),
    "Content-Disposition": attachmentDisposition(file.fileName),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
  });
  try {
    await pipeline(Readable.from(file.body), res);
  } catch {
    // The client went away or a chunk read failed: the response is cut short.
  } finally {
    file.release();
  }
}

/** File import through the convert service (DG-388). */
export const fileImportRoutes = defineRoutes([
  {
    name: "file-import-service-read",
    method: "GET",
    path: "/api/v1/file-import-service",
    handler: readFileImportService,
  },
  {
    name: "file-imports-create",
    method: "POST",
    path: "/api/v1/folders/{folderId}/file-imports",
    upload: true,
    maxBodyBytes: MAX_UPLOAD_BODY_BYTES,
    handler: importFile,
  },
  {
    name: "file-import-source-read",
    method: "GET",
    path: "/api/v1/documents/{documentId}/import-source",
    handler: readImportSource,
  },
]);
