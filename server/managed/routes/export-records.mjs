import { randomUUID } from "node:crypto";
import { defineRoutes } from "./table.mjs";
import { json, logSafely } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { UUID, invalid, parseQuery, writeError } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { TableRowsError } from "../table-rows.mjs";
import { answeredViewRefusal, tableDownloadError } from "./table-downloads.mjs";

/**
 * DG-141 step 1 export records (server/managed/export-records.mjs):
 *
 * - `POST /api/v1/documents/{documentId}/export-records` with
 *   `{acknowledgeUngoverned: true, format, audience, revisionId |
 *   publicationId, parts, partsView?}` → 201 `ExportRecord`: the record of
 *   one branded PDF or flattened Markdown export, written with its audit row
 *   before the browser hands the file over.
 *
 * Browser session only: the session cookie (401), the adapter (503), exact
 * Origin plus the session-bound `X-CSRF-Token` (403 `csrf-invalid`),
 * identity recheck (401/503), canonical UUID path parameter and an empty
 * query (400), `Idempotency-Key` and `If-Match` refused (400),
 * `Content-Type: application/json` and a body of at most `maxBodyBytes`
 * (400/413). A personal API key, an unknown or unreadable document and a
 * publication of another document are the same 404 `not-found`. A part set
 * that differs from the server's own resolution is 409
 * `export-parts-changed`; a read-only session is 503 `session-read-only`.
 * DG-591: `{acknowledgeUngoverned: true, format, audience, columns, view?}`
 * records a table's or a workbook's download, with the plan of what it
 * holds; its refusals are the download routes' (routes/table-downloads.mjs).
 * Each call writes a new record (no idempotency key): a retried export is a
 * second record. The audit request ID is a fresh server UUID, linked to the
 * response request ID by a `command-audited` log entry.
 */
const ADAPTER_METHODS = Object.freeze(["record"]);

/** - `records`: `createExportRecords(catalogConfig)`. */
export function exportRecordsAdapter({ records } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof records?.[name] !== "function"))
    throw new Error("Export record routes require the export record services.");
  return Object.freeze({
    record: ({ actor, documentId, input, requestId }) =>
      records.record({ actor, documentId, input, requestId }),
    // DG-226: the story PDF's record, written by routes/story-exports.mjs (no route of its own).
    ...(typeof records.recordStoryPdf === "function"
      ? {
          recordStoryPdf: ({
            actor,
            storyId,
            manifest,
            plan,
            requestId,
            route,
            revisionId,
          }) =>
            records.recordStoryPdf({
              actor,
              storyId,
              manifest,
              plan,
              requestId,
              route,
              ...(revisionId === undefined ? {} : { revisionId }),
            }),
        }
      : {}),
    // DG-542: a whiteboard export's record, written by the whiteboard export service.
    ...(typeof records.recordWhiteboardExport === "function"
      ? {
          recordWhiteboardExport: ({
            actor,
            documentId,
            revisionId,
            publicationId,
            format,
            requestId,
          }) =>
            records.recordWhiteboardExport({
              actor,
              documentId,
              revisionId,
              publicationId,
              format,
              requestId,
            }),
        }
      : {}),
  });
}

const usable = (records) =>
  records &&
  ADAPTER_METHODS.every((name) => typeof records[name] === "function");
const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

/** Command failures, plus the export record's own 409. */
export function exportRecordError(error) {
  if (error?.name === "StoreError" && error.code === "export-parts-changed")
    return new TransportError(
      409,
      "export-parts-changed",
      "A part of the document changed since the export was rendered. Render the export again.",
    );
  // DG-591: a table's or a workbook's download refused.
  if (error instanceof TableRowsError) return tableDownloadError(error);
  return writeError(error);
}

/** POST /api/v1/documents/{documentId}/export-records (createExportRecord) → ExportRecord. */
async function createExportRecord({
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
  const identity = dependencies?.identity,
    records = dependencies?.exportRecords;
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    !usable(records) ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw unavailable();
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
    const auditRequestId = randomUUID();
    const body = await records.record({
      actor,
      documentId: params.documentId,
      input,
      requestId: auditRequestId,
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    json(req, res, 201, body);
  } catch (error) {
    const mapped = exportRecordError(error);
    // As everywhere: clear cookies only after a definitive 401.
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    if (answeredViewRefusal(req, res, mapped, requestId)) return;
    throw mapped;
  }
}

/** DG-141 step 1 fragment; mounted through `routes/index.mjs`. */
export const exportRecordRoutes = defineRoutes([
  {
    name: "documents-export-records",
    method: "POST",
    path: "/api/v1/documents/{documentId}/export-records",
    maxBodyBytes: 512 * 1024,
    handler: createExportRecord,
  },
]);
