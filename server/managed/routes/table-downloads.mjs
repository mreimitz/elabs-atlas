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
import { UUID, invalid, parseQuery } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { TableRowsError } from "../table-rows.mjs";
import { DetailedError, tableRowsError } from "./table-rows.mjs";

/**
 * DG-591: downloads of tables and workbooks, over
 * server/managed/table-downloads.mjs, which decides what a file may hold.
 *
 * - `POST /api/v1/tables/{tableId}/download-plan` and
 *   `POST /api/v1/workbooks/{workbookId}/download-plan`: `{format, columns,
 *   audience, view?}` (`view` for a table only) answers a `DownloadPlan`:
 *   the columns, what stays out and why, counts and colours. Reads only.
 * - `POST /api/v1/tables/{tableId}/download-rows`: the same body with
 *   `workbook?` and `cursor?` answers `{rows, nextCursor}`, at most 200 rows,
 *   by the same decision; every page checks the sign-in, the right to read
 *   and the download switch again before it reads the cursor.
 * - `GET /api/v1/documents/{documentId}/download-setting`: `{documentId,
 *   downloadAllowed, mayDownload, mayChange}` for whoever can open it, with
 *   an `ETag` unless the document is held by another, whose switch counts.
 *   `PUT` `{downloadAllowed}` with `If-Match` changes it.
 *
 * Browser session only, as export records (export-records.mjs): exact Origin
 * and the session's `X-CSRF-Token` for all but the `GET`; an
 * `Idempotency-Key` is refused (400).
 *
 * Failures: no read access 404 `not-found`; downloads switched off for
 * someone who is no owner 403 `download-not-allowed`; a customer file by a
 * view that filters by a column staying out 422 `view-uses-internal` with
 * `key` and `column`; a filter by a column from a table this person cannot
 * open 403 `hidden-source`; an unknown format, view or key and CSV for a
 * workbook 400 `invalid-request`; a cursor that is not this request's 400
 * `invalid-cursor`; changing the switch without owning the document 403
 * `forbidden`, on a table inside another document 409 `conflict`; then the
 * rows API's own mapping.
 */
const ADAPTER_METHODS = Object.freeze([
  "plan",
  "rows",
  "setting",
  "setSetting",
]);
const BODY_BYTES = 16 * 1024;

/** - `tableDownloads`: `createTableDownloadServices(...)`. */
export function tableDownloadsAdapter({ tableDownloads } = {}) {
  if (
    ADAPTER_METHODS.some((name) => typeof tableDownloads?.[name] !== "function")
  )
    throw new Error("Table download routes require the download services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [
        name,
        (input) => tableDownloads[name](input),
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
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

/** The two refusals of a download itself, or null for any other error. */
export function downloadRefusal(error) {
  if (!(error instanceof TableRowsError)) return null;
  if (error.code === "download-not-allowed")
    return new TransportError(
      403,
      "download-not-allowed",
      "The owner does not allow downloads. Ask the owner to allow them.",
    );
  if (error.code === "view-uses-internal") {
    const text = (value) => (typeof value === "string" ? value : null);
    return new DetailedError(
      422,
      "view-uses-internal",
      "This view keeps its rows by a column that may not go to a customer. Choose another view.",
      {
        key: text(error.details.key),
        table: text(error.details.table),
        column: text(error.details.column),
      },
    );
  }
  return null;
}

/**
 * Answers a `view-uses-internal` refusal itself and says so: its body names
 * the column (`key`, `table`, `column`), which the app's answer to a thrown
 * error drops. Only that refusal: every other one, `hidden-source` among
 * them, stays without details.
 */
export function answeredViewRefusal(req, res, error, requestId) {
  if (!(error instanceof DetailedError) || error.code !== "view-uses-internal")
    return false;
  res.setHeader("Cache-Control", "no-store");
  json(req, res, error.status, {
    error: error.message,
    code: error.code,
    requestId,
    ...error.details,
  });
  return true;
}

/** The downloads' failure mapping (see the module comment). */
export function tableDownloadError(error) {
  const refusal = downloadRefusal(error);
  if (refusal) return refusal;
  if (error?.name === "StoreError" && error.code === "owned-by-parent")
    return new TransportError(
      409,
      "conflict",
      "Downloads follow the document it belongs to. Change the setting there.",
    );
  if (error?.name === "StoreError" && error.code === "forbidden")
    return new TransportError(
      403,
      "forbidden",
      "Only an owner may change whether this can be downloaded.",
    );
  return tableRowsError(error);
}

/**
 * One route: the person's session, the path id, an empty query and, unless
 * it only reads (`get`), the JSON body; `run` answers `{value, etag?}`.
 */
function handler(
  { param, get = false, ifMatch = false, audited = false },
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
    const identity = dependencies?.identity;
    const downloads = dependencies?.tableDownloads;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      ADAPTER_METHODS.some((name) => typeof downloads?.[name] !== "function")
    )
      throw unavailable();
    try {
      const actor = get
        ? await identity.authenticate({ sessionToken: cookies.session })
        : await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          });
      const id = params[param] ?? "";
      if (!UUID.test(id)) throw invalid();
      parseQuery(req.url);
      let input;
      if (!get) {
        if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
        if (!ifMatch && singleHeader(req, "if-match") !== undefined)
          throw invalid();
        requireJsonContentType(req);
        input = await readJsonBody(req, bodyLimit);
      }
      const auditRequestId = audited ? randomUUID() : null;
      const { value, etag = null } = await run(downloads, {
        actor,
        documentId: id.toLowerCase(),
        ...(get ? {} : { input }),
        ...(ifMatch ? { ifMatch: singleHeader(req, "if-match") } : {}),
        ...(audited ? { requestId: auditRequestId } : {}),
      });
      if (audited && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      if (etag) res.setHeader("ETag", etag);
      json(req, res, 200, value);
    } catch (error) {
      const mapped =
        error instanceof TransportError ? error : tableDownloadError(error);
      // Clear only after a definitive denial of the cookie.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      if (answeredViewRefusal(req, res, mapped, requestId)) return;
      throw mapped;
    }
  };
}

const planOf = (kind) => async (downloads, input) => ({
  value: await downloads.plan({ ...input, kind }),
});

/** DG-591 fragment; mounted through `routes/index.mjs`. */
export const tableDownloadRoutes = defineRoutes([
  {
    name: "table-download-plan",
    method: "POST",
    path: "/api/v1/tables/{tableId}/download-plan",
    maxBodyBytes: BODY_BYTES,
    handler: handler({ param: "tableId" }, planOf("table")),
  },
  {
    name: "workbook-download-plan",
    method: "POST",
    path: "/api/v1/workbooks/{workbookId}/download-plan",
    maxBodyBytes: BODY_BYTES,
    handler: handler({ param: "workbookId" }, planOf("workbook")),
  },
  {
    name: "table-download-rows",
    method: "POST",
    path: "/api/v1/tables/{tableId}/download-rows",
    maxBodyBytes: BODY_BYTES,
    handler: handler({ param: "tableId" }, async (downloads, input) => ({
      value: await downloads.rows(input),
    })),
  },
  {
    name: "document-download-setting",
    method: "GET",
    path: "/api/v1/documents/{documentId}/download-setting",
    handler: handler({ param: "documentId", get: true }, (downloads, input) =>
      downloads.setting(input),
    ),
  },
  {
    name: "document-download-setting-set",
    method: "PUT",
    path: "/api/v1/documents/{documentId}/download-setting",
    maxBodyBytes: BODY_BYTES,
    handler: handler(
      { param: "documentId", ifMatch: true, audited: true },
      (downloads, input) => downloads.setSetting(input),
    ),
  },
]);
