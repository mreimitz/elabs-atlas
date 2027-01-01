import { randomUUID } from "node:crypto";
import { defineRoutes } from "./table.mjs";
import { json, logSafely } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { UUID, invalid, optionalKey, parseQuery } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { TableRowsError } from "../table-rows.mjs";
import {
  DetailedError,
  deferredSession,
  rowsActor,
  tableRowsError,
} from "./table-rows.mjs";
import { HISTORY_PAGE_MAX } from "../table-history.mjs";

/**
 * DG-594: a row's changes and restore (RS-45 contract, section 6.2), over
 * server/managed/table-history.mjs.
 *
 * - `GET /api/v1/tables/{tableId}/rows/{rowId}/changes`: the row's changes of
 *   the last 90 days, newest first. Query `before` (the previous page's
 *   `nextBefore`), `limit` (1 to 100, default 50).
 * - `GET /api/v1/tables/{tableId}/rows/deleted` (DG-585): the table's deleted
 *   rows of the last 90 days, newest delete first, each with the delete's
 *   change number `seq` (a row restore to `seq - 1` brings it back). Query
 *   as the changes route's. `deleted` is a literal segment: no `{rowId}`
 *   route has as many segments.
 * - `POST /api/v1/tables/{tableId}/restore`: `{scope, rowId?, key?, seq?,
 *   at?, basedOn?, dryRun?}`: `scope` `cell` (with `rowId`, `key`, `seq`),
 *   `row` (with `rowId`, `seq`) or `table` (with `seq` or `at`). The state
 *   restored is the one right after change `seq`, or at moment `at` (an ISO
 *   time with its offset). `dryRun: true` answers the list of what would
 *   change; `basedOn` (the list's `basedOn`) refuses the restore with 409
 *   `cell-changed` if the table changed since.
 * - `POST /api/v1/tables/{tableId}/rows/undelete`: `{ids, dryRun?}`, 1 to
 *   500 distinct row ids: brings deleted rows back with the same ids, cells
 *   and positions, all or none. Answers `{documentId, changeSeq, rows:
 *   [{rowId, version, position}]}` (a dry run `changeSeq: null, dryRun:
 *   true`). Refused as a whole with 409 `not-deleted`, `rows: [{rowId,
 *   reason}]`, `reason` `live`, `expired` or `unknown`. Rights as deleting
 *   rows.
 *
 * Credentials as the rows API takes them (routes/table-rows.mjs): the
 * browser session (the command with the exact Origin and the session's
 * `X-CSRF-Token`) or one personal API key.
 *
 * Failures: no read access, an unknown row or a private form answer 404
 * `not-found`; read but no row rights 403 `forbidden` (also a table restore
 * by someone limited to their own rows, and a row someone else added under
 * `rows.own`, a deleted row among them); a state older than the 90 days
 * kept, or a row that did not exist then, 409 `conflict` (a row restore of a
 * row that does not exist now and did not then is 404, as an unknown row); one
 * cell whose earlier value cannot be told (DG-593) 409 `conflict`; an
 * id an undelete cannot bring back 409 `not-deleted`; a table changed since
 * `basedOn` 409 `cell-changed`; a column the head does not have 422
 * `unknown-column`; too much to restore or undelete at once 429
 * `capacity-exceeded` (`limit`
 * `changesPerRestore`, `bytesPerRestore` or `rowsPerRestore`, each an
 * operator setting); then the rows API's mapping.
 */
const ADAPTER_METHODS = Object.freeze([
  "changes",
  "restore",
  "deletedRows",
  "undelete",
]);
export const RESTORE_BODY_BYTES = 4 * 1024;
/** 500 ids of 36 characters with their quotes and commas, and the rest. */
export const UNDELETE_BODY_BYTES = 32 * 1024;
const UNDELETE_IDS_MAX = 500;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SEQ = /^[1-9][0-9]{0,15}$/;

/** - `tableHistory`: `createTableHistoryServices(serviceConfig)`. */
export function tableHistoryAdapter({ tableHistory } = {}) {
  if (
    ADAPTER_METHODS.some((name) => typeof tableHistory?.[name] !== "function")
  )
    throw new Error("Table history routes require the table history services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [
        name,
        (input) => tableHistory[name](input),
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

/** The history and restore failure mapping (see the module comment). */
export function tableHistoryError(error) {
  if (error instanceof TableRowsError)
    switch (error.code) {
      case "restore-too-old":
        return new TransportError(
          409,
          "conflict",
          "That is longer ago than the 90 days changes are kept.",
        );
      case "row-absent-then":
        return new TransportError(
          409,
          "conflict",
          "The row did not exist then.",
        );
      case "value-not-known":
        return new TransportError(
          409,
          "conflict",
          `The earlier value of "${error.details.label}" can no longer be told, so it cannot be put back. Nothing was saved.`,
        );
      case "capacity-exceeded":
        return new DetailedError(
          429,
          "capacity-exceeded",
          "Too much changed since then to restore at once. Nothing was saved.",
          { limit: error.details.limit, max: error.details.max },
        );
      case "not-deleted":
        return new DetailedError(
          409,
          "not-deleted",
          "Some of these rows cannot be brought back. Nothing was saved.",
          {
            rows: (error.details.rows ?? []).map(({ rowId, reason }) => ({
              rowId,
              reason,
            })),
          },
        );
    }
  return tableRowsError(error);
}

const plain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const whole = (value) => {
  if (!Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
};

/** The restore body (see the module comment). */
export function restoreBody(body) {
  const allowed = ["scope", "rowId", "key", "seq", "at", "basedOn", "dryRun"];
  if (!plain(body)) throw invalid();
  for (const key of Object.keys(body))
    if (!allowed.includes(key)) throw invalid();
  const needs = {
    cell: { rowId: true, key: true },
    row: { rowId: true, key: false },
    table: { rowId: false, key: false },
  }[body.scope];
  if (!needs) throw invalid();
  if (needs.rowId !== (body.rowId !== undefined)) throw invalid();
  if (needs.key !== (body.key !== undefined)) throw invalid();
  if (body.rowId !== undefined && !UUID.test(body.rowId ?? "")) throw invalid();
  if (
    body.key !== undefined &&
    (typeof body.key !== "string" || !KEY.test(body.key))
  )
    throw invalid();
  // Exactly one of `seq` and `at`; `at` only for a table.
  if ((body.seq === undefined) === (body.at === undefined)) throw invalid();
  if (
    body.at !== undefined &&
    (body.scope !== "table" ||
      typeof body.at !== "string" ||
      body.at.length > 40)
  )
    throw invalid();
  if (body.dryRun !== undefined && typeof body.dryRun !== "boolean")
    throw invalid();
  return {
    scope: body.scope,
    ...(body.rowId === undefined ? {} : { rowId: body.rowId }),
    ...(body.key === undefined ? {} : { key: body.key }),
    ...(body.seq === undefined ? {} : { seq: whole(body.seq) }),
    ...(body.at === undefined ? {} : { at: body.at }),
    ...(body.basedOn === undefined ? {} : { basedOn: whole(body.basedOn) }),
    dryRun: body.dryRun === true,
  };
}

/** The undelete body (see the module comment). */
export function undeleteBody(body) {
  if (!plain(body)) throw invalid();
  for (const key of Object.keys(body))
    if (!["ids", "dryRun"].includes(key)) throw invalid();
  const ids = body.ids;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > UNDELETE_IDS_MAX ||
    ids.some((id) => typeof id !== "string" || !UUID.test(id))
  )
    throw invalid();
  if (new Set(ids).size !== ids.length) throw invalid();
  if (body.dryRun !== undefined && typeof body.dryRun !== "boolean")
    throw invalid();
  return { ids, dryRun: body.dryRun === true };
}

/** The changes query: `before` and `limit`. */
export function changesQuery(target) {
  const query = parseQuery(target, {
    before: (value) => {
      if (!SEQ.test(value)) throw invalid();
      return Number(value);
    },
    limit: (value) => {
      if (!SEQ.test(value) || Number(value) > HISTORY_PAGE_MAX) throw invalid();
      return Number(value);
    },
  });
  return query;
}

/**
 * One history route (the rows routes' handler shape, rowsRoute in
 * routes/table-rows.mjs). `run({ actor, params, body, query, tableHistory })`
 * returns `{ status, body }`.
 */
function historyRoute({ unsafe, body = null }, run) {
  return async ({
    req,
    res,
    params = {},
    dependencies,
    bodyLimit,
    requestId,
    logger,
  }) => {
    const held = [];
    const release = () => {
      for (const done of held.splice(0)) {
        try {
          done();
        } catch {
          // A slot's release never fails a response.
        }
      }
    };
    res.once?.("close", release);
    try {
      const tableHistory = dependencies?.tableHistory;
      if (
        ADAPTER_METHODS.some(
          (name) => typeof tableHistory?.[name] !== "function",
        ) ||
        (body && !Number.isSafeInteger(bodyLimit))
      )
        throw unavailable();
      const fullCheck = () =>
        rowsActor({ req, res, dependencies, requestId, held, unsafe });
      const deferred = deferredSession({ req, dependencies, unsafe });
      let actor = deferred ? deferred.credential : await fullCheck();
      let result;
      try {
        let parsed = null;
        try {
          if (!UUID.test(params.tableId ?? "")) throw invalid();
          if (params.rowId !== undefined && !UUID.test(params.rowId))
            throw invalid();
          const query = unsafe
            ? (parseQuery(req.url, {}), null)
            : changesQuery(req.url);
          optionalKey(req, "forbidden");
          if (singleHeader(req, "if-match") !== undefined) throw invalid();
          let input;
          if (body) {
            requireJsonContentType(req);
            input = body(await readJsonBody(req, bodyLimit));
          }
          parsed = { params, body: input, query };
          result = await run({ actor, ...parsed, tableHistory });
        } catch (error) {
          // As the rows routes: a deferred session the service did not
          // accept takes the full check, which answers first.
          if (!deferred || deferred.outcome() === "authenticated") throw error;
          actor = await fullCheck();
          if (parsed === null || deferred.outcome() !== "full-check")
            throw error;
          result = await run({ actor, ...parsed, tableHistory });
        }
        if (unsafe && logger && parsed.body?.dryRun !== true)
          logSafely(logger, {
            event: "command-audited",
            requestId,
            auditRequestId: randomUUID(),
          });
      } catch (error) {
        const mapped =
          error instanceof TransportError ? error : tableHistoryError(error);
        if (
          publicError(mapped).status === 401 &&
          actor.credential !== "api-key"
        )
          res.setHeader("Set-Cookie", clearedSessionCookies());
        if (mapped.status === 401 && actor.credential === "api-key")
          res.setHeader("WWW-Authenticate", 'Bearer realm="atlas"');
        throw mapped;
      }
      res.setHeader("Cache-Control", "no-store");
      json(req, res, result.status, result.body);
    } catch (error) {
      if (error instanceof DetailedError) {
        res.setHeader("Cache-Control", "no-store");
        json(req, res, error.status, {
          error: error.message,
          code: error.code,
          requestId,
          ...error.details,
        });
        return;
      }
      throw error;
    } finally {
      if (res.writableEnded) release();
    }
  };
}

/** DG-594 fragment; mounted through `routes/index.mjs`. */
export const tableHistoryRoutes = defineRoutes([
  {
    name: "table-row-changes",
    method: "GET",
    path: "/api/v1/tables/{tableId}/rows/{rowId}/changes",
    handler: historyRoute(
      {},
      async ({ actor, params, query, tableHistory }) => ({
        status: 200,
        body: await tableHistory.changes({
          actor,
          documentId: params.tableId,
          rowId: params.rowId,
          before: query.before ?? null,
          limit: query.limit,
        }),
      }),
    ),
  },
  {
    name: "table-deleted-rows",
    method: "GET",
    path: "/api/v1/tables/{tableId}/rows/deleted",
    handler: historyRoute(
      {},
      async ({ actor, params, query, tableHistory }) => ({
        status: 200,
        body: await tableHistory.deletedRows({
          actor,
          documentId: params.tableId,
          before: query.before ?? null,
          limit: query.limit,
        }),
      }),
    ),
  },
  {
    name: "table-restore",
    method: "POST",
    path: "/api/v1/tables/{tableId}/restore",
    maxBodyBytes: RESTORE_BODY_BYTES,
    handler: historyRoute(
      { unsafe: true, body: restoreBody },
      async ({ actor, params, body, tableHistory }) => ({
        status: 200,
        body: await tableHistory.restore({
          actor,
          documentId: params.tableId,
          ...body,
        }),
      }),
    ),
  },
  {
    // Undoing a delete: the same rows back, so their comments, history and
    // the links other tables hold to them find them again.
    name: "table-rows-undelete",
    method: "POST",
    path: "/api/v1/tables/{tableId}/rows/undelete",
    maxBodyBytes: UNDELETE_BODY_BYTES,
    handler: historyRoute(
      { unsafe: true, body: undeleteBody },
      async ({ actor, params, body, tableHistory }) => ({
        status: 200,
        body: await tableHistory.undelete({
          actor,
          documentId: params.tableId,
          ids: body.ids,
          dryRun: body.dryRun,
        }),
      }),
    ),
  },
]);
