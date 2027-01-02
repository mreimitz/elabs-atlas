import { randomUUID } from "node:crypto";
import { defineRoutes, MAX_ROUTE_BODY_BYTES } from "./table.mjs";
import { holdForService, json, logSafely } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import {
  UUID,
  domainError,
  idempotencyError,
  invalid,
  optionalKey,
  parseQuery,
  writeError,
} from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { bearerSecret, credentialKey } from "../mcp/transport.mjs";
import { SLOT_RETRY_SECONDS } from "../mcp/rate-limit.mjs";
import { blockingChartChecks } from "../chart-publish-checks.mjs";
import { StoreError } from "../store-errors.mjs";
import {
  TableRowsError,
  PAGE_MAX,
  ROWS_BY_ID_MAX,
  ROWS_PER_CALL,
  TOO_LARGE_TO_SORT_WORDS,
} from "../table-rows.mjs";

/**
 * DG-584: the rows API of a table (RS-45 contract, section 6.2) over
 * server/managed/table-row-services.mjs.
 *
 * - `GET /api/v1/tables/{tableId}/rows`: a page. Query `view` (a view id),
 *   `filter` (a JSON array of `{key, op, value?}`, at most 4 KiB), `sort`
 *   (`key` or `-key`), `after` (the previous page's `nextCursor`), `limit`
 *   (1 to 200, default 100). DG-585 (gap G1): `ids` (a comma-separated
 *   list of 1 to 100 row ids, any case, read lowercased) reads those rows
 *   only, for a formula cell that follows an edit; alone, never with
 *   `view`, `filter`, `sort`, `after` or `limit` (400). A view only adds a
 *   filter and a sort, which a read by id has no use for, and mixing them
 *   would leave out a named row for a reason other than access. An id the
 *   person may not see, or the table does not hold, is left out silently.
 * - `POST /api/v1/tables/{tableId}/rows/query`: `{view?, filter?, sum?,
 *   groupBy?, having?, ranges?}`; count, sum and `marked`, all calculated
 *   in the database; DG-586: `groupBy` alone answers `groups` (rows a value),
 *   `having` (with groupBy) keeps the groups whose total or count fits; `ranges: true` (never with `sum` or `groupBy`) adds the lowest
 *   and highest value of each number and date column. DG-583: the filter,
 *   `sum` and `groupBy` (and the page's `filter` and `sort`) may name a
 *   formula column; the database works it out through its SQL form, or,
 *   without one, the server works it out for every row up to 100,000 rows.
 * - `POST /api/v1/tables/{tableId}/rows`: `{rows: [{cells, position?}],
 *   dryRun?, confirm?}`, at most 500 rows; an optional `Idempotency-Key` (a UUID).
 * - `PATCH /api/v1/tables/{tableId}/rows`: `{rows: [{rowId, version,
 *   cells?, after?}], dryRun?, confirm?}`, `cells` or `after` or both;
 *   `after` (a row id, null for the top) moves the row in the table's own
 *   order (DG-585). DG-588: `confirm: true` on either is the person's yes
 *   to a `409 needs-confirmation`.
 * - `DELETE /api/v1/tables/{tableId}/rows`: `{rows: [{rowId, version?}],
 *   dryRun?}`.
 * - `GET /api/v1/tables/{tableId}/offers` (DG-586): the text columns whose
 *   names are in another table the person can open, `{documentId, offers}`;
 *   empty for someone who may not change the table. `POST …/offers/dismiss`
 *   `{key, table}` keeps one from being offered again.
 * - `GET /api/v1/tables/{tableId}/people?q=` (DG-585): the people a person
 *   cell can name, `{people: [{id, displayName, email}]}`, for those who may
 *   change rows; `q` is 2 to 100 characters after trimming, at most 20
 *   answer, and each search counts against the principal search limit.
 * - `GET /api/v1/charts/{documentId}/rows?revisionId=`, `?publicationId=` or
 *   `?proposalId=` (DG-593), exactly one of them: the rows that version of a
 *   chart is drawn from, where it reads them from a table; of a publication and
 *   of a request the fixed copy it holds. Answers `{status: "rows", table,
 *   rows, people, …}`, `{status: "published", documentId, publicationId}` or
 *   `{status: "unavailable", asOf?, cannotPublish?}` (table-row-services.mjs
 *   `chartRows`).
 * - `GET /api/v1/proposals/{proposalId}/chart-rows` (DG-593): the same for the
 *   chart a request itself submits, asked by the request alone; no answer,
 *   refusal or header names the submitted document. A request that submits no
 *   chart reading a table is the 400 of a malformed request.
 * - `POST /api/v1/tables/{tableId}/rows/erase` (DG-615, slice S5): `{rows:
 *   [{rowId}], dryRun?}`, 1 to 500 rows; erases them for good (with their
 *   changes, link entries and comments), under the same rights as the
 *   delete. Answers `{documentId, erased}`, a dry run `{documentId, erased,
 *   counts, dryRun: true}`; never row content. Switched off (the default,
 *   ATLAS_TABLE_ERASURE) it is 409 `erasure-off` before any table is read.
 * - `GET /api/v1/me/answers?cursor&limit` (DG-615, milestone 3): my form
 *   answers in the tables I may open now, newest first, `{erasure, tables:
 *   [{tableId, title, columns, answers}], nextCursor}`; `limit` 1 to 200,
 *   default 100.
 * - `GET /api/v1/me/answers/export`: all of them as a download
 *   (`my-answers.json`), cells by column label; more than 10000 answers is
 *   422 `too-many-answers` with `max`.
 * - `POST /api/v1/me/answers/erase`: `{answers: [{tableId, rowId}] (1 to
 *   500)}` or `{all: true}`, `dryRun?`; erases my own answers for good. A
 *   named row that is not my answer in a table I may open is 403
 *   `not-own-answer`, nothing erased; off it is 409 `erasure-off`. Answers
 *   `{erased, remaining}`, a dry run `{dryRun: true, counts, remaining}`
 *   (all: details counted for the first 2000 answers, `remaining` the rest).
 *
 * Each accepts exactly one credential: the browser session (commands need
 * the exact Origin and the session's `X-CSRF-Token`) or one personal API key
 * (`Authorization: Bearer`, acting as its person, checked and rate limited
 * as `/mcp` checks it; a key request with an Origin is 403 `csrf-invalid`;
 * both credentials together are 400). Without hosted MCP no key is accepted.
 *
 * Failures: no read access 404 `not-found`; read but no row rights 403
 * `forbidden` (also a row someone else added under `rows.own`); a stale row
 * 409 `cell-changed` with `rows` (each row's current version, the current
 * values of the cells sent and who wrote each); a limit 429
 * `capacity-exceeded` naming `limit` and `max`; an unknown column 422
 * `unknown-column` naming `key`; DG-583: a sort, filter, sum or group by a
 * formula column reading a table this person may not open 403
 * `hidden-source` naming `key`, and by a formula column without a SQL form
 * on a table past 100,000 rows 422 `too-large-to-sort` naming `key` (its
 * message is the column menu's words); DG-593: a chart whose table holds more
 * rows than a chart draws, or takes too long to read, 422 `too-large-to-draw`
 * with `reason` (`rows` with `max`, or `time`); a revoked session or key 401; another
 * request under the same key 409 `idempotency-conflict`; a tampered or
 * foreign cursor 400 `invalid-cursor`; then `writeError`.
 */
// `findRows`, `hiddenColumns`, `linkGaps` and `rowsRight` have no route: the MCP slice
// reaches them through the adapter (DG-583: hiddenColumns names, for the table tool's
// describe, the columns a person may not read; DG-593: rowsRight, the rows they may change).
const ADAPTER_METHODS = Object.freeze([
  "list",
  "query",
  "findRows",
  "add",
  "change",
  "remove",
  "people",
  "offers",
  "dismissOffer",
  "linkedFrom",
  "linkGaps",
  "hiddenColumns",
  "rowsRight",
]);
// DG-615 (slice S5): the erase route's methods. Optional in the adapter
// (a services double without them keeps the other routes); without them the
// erase route answers 503.
const ERASE_METHODS = Object.freeze(["erase", "erasureOn"]);
// DG-615 (milestone 3): my answers, their export and their erase. Optional
// in the adapter as the erase; without them their routes answer 503.
const ANSWER_METHODS = Object.freeze([
  "myAnswers",
  "exportMyAnswers",
  "eraseMyAnswers",
]);
// DG-588: what sending a table to Public asks, and what a request shows.
// Optional in the adapter as the erase; without them their routes answer 503.
const PUBLISH_METHODS = Object.freeze(["publishPlan", "publishRequest"]);
// DG-593: the rows of a chart that reads a table. Optional in the adapter as
// the erase; without them their routes answer 503.
const CHART_METHODS = Object.freeze(["chartRows", "requestChartRows"]);
export const ROWS_BODY_BYTES = MAX_ROUTE_BODY_BYTES;
export const QUERY_BODY_BYTES = 64 * 1024;
const FILTER_QUERY_CHARS = 4096;
const MAX_FILTERS = 20;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** - `tableRows`: `createTableRowServices(catalogConfig)`. */
export function tableRowsAdapter({ tableRows } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof tableRows?.[name] !== "function"))
    throw new Error("Table row routes require the table row services.");
  return Object.freeze(
    Object.fromEntries(
      [
        ...ADAPTER_METHODS,
        ...[
          ...ERASE_METHODS,
          ...ANSWER_METHODS,
          ...PUBLISH_METHODS,
          ...CHART_METHODS,
        ].filter((name) => typeof tableRows[name] === "function"),
      ].map((name) => [name, (input) => tableRows[name](input)]),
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
const KEY_CHALLENGE = 'Bearer realm="atlas"';
const combinedCredentials = () =>
  new TransportError(
    400,
    "invalid-request",
    "Send either a session or one API key, not both.",
  );
const keyOriginRefused = () =>
  new TransportError(403, "csrf-invalid", "Request verification failed.");
const keyLimited = (res, refusal) => {
  res.setHeader("Retry-After", String(refusal.retryAfterSeconds));
  return new TransportError(
    429,
    "capacity-exceeded",
    "Request limit was exceeded.",
  );
};
const keysUsable = (keys) =>
  typeof keys?.authenticate === "function" &&
  typeof keys.actorShaped === "function" &&
  typeof keys.originAllowed === "function" &&
  typeof keys.limiter?.check === "function";

/** An error whose answer carries more than `problems`: written here. */
class DetailedError extends TransportError {
  constructor(status, code, message, details) {
    super(status, code, message);
    this.details = details;
  }
}

/** DG-593: why a column cannot be written now, and what the person can do. */
function changedColumnWords({ label, removed, unknown, published }) {
  if (published)
    return removed
      ? `The column ${label} is no longer in the newest version of this table. Nothing was saved.`
      : `The column ${label} has changed since this version of the table was published. Nothing was saved. You can change it here again once the newest version is published.`;
  if (unknown)
    return `The table in Public has too many versions to tell whether it ever had the column ${label}. Nothing was saved. Publish this draft first, then enter the values.`;
  return removed
    ? `The column ${label} was removed in Public. Nothing was saved. Add a new column here for these values.`
    : `The column ${label} was changed in Public. Nothing was saved. Give it the same type here as in Public, then try again.`;
}

/** DG-590: an answer the person sent through a form that does not show names. */
const OWN_ANSWER_WORDS =
  "You sent one of these rows yourself, through a form that does not show names. Change or erase it under My answers. Nothing was saved.";
/** A link names a row that is gone, or a form answer, whose name would be kept in this table. */
const LINK_TARGET_WORDS =
  "A row you link to is not in its table any more, or is an answer sent through a form. An answer cannot be linked to. Nothing was saved.";

/** The rows failure mapping (see the module comment). */
export function tableRowsError(error) {
  if (error instanceof TableRowsError)
    switch (error.code) {
      case "cell-changed":
        return new DetailedError(
          409,
          "cell-changed",
          "A row changed since it was read. Nothing was saved.",
          { rows: error.details.rows ?? [] },
        );
      case "capacity-exceeded":
        return new DetailedError(
          429,
          "capacity-exceeded",
          "The table is past one of its limits. Nothing was saved.",
          { limit: error.details.limit, max: error.details.max },
        );
      case "unknown-column":
        return new DetailedError(
          422,
          "unknown-column",
          "The table has no such column.",
          {
            key:
              typeof error.details.key === "string" ? error.details.key : null,
          },
        );
      // DG-583: a sort, filter, sum or group by a formula column reading a
      // table this person may not open (its order or totals would show the
      // hidden values).
      case "hidden-source":
        return new DetailedError(
          403,
          "hidden-source",
          "This comes from a table you cannot open.",
          {
            key:
              typeof error.details.key === "string" ? error.details.key : null,
          },
        );
      // DG-583: a formula without a SQL form on a table past 100,000 rows.
      case "too-large-to-sort":
        return new DetailedError(
          422,
          "too-large-to-sort",
          TOO_LARGE_TO_SORT_WORDS,
          {
            key:
              typeof error.details.key === "string" ? error.details.key : null,
          },
        );
      // DG-593: never a part of the rows, which would be another chart.
      case "too-large-to-draw":
        return error.details.reason === "rows"
          ? new DetailedError(
              422,
              "too-large-to-draw",
              `This chart reads more than ${error.details.max.toLocaleString("en-US")} rows, which is the most a chart can draw. Name a view that keeps fewer rows.`,
              { reason: "rows", max: error.details.max },
            )
          : new DetailedError(
              422,
              "too-large-to-draw",
              "The rows of this chart take too long to work out. Name a view that keeps fewer rows, or use fewer columns from other tables.",
              { reason: "time" },
            );
      // DG-588: a row of the person's private table that Public would show
      // from now on: asked once, then sent again with `confirm: true`.
      case "needs-confirmation":
        return new DetailedError(
          409,
          "needs-confirmation",
          "This would show rows of a private table in Public. Nothing was saved.",
          { shows: error.details.shows ?? [] },
        );
      case "not-own-answer":
        // DG-615 (milestone 3): the same answer for a row that is someone
        // else's, a team-list row, a missing row and a table I may not open.
        return new TransportError(
          403,
          "not-own-answer",
          "You may erase only your own answers in tables you can open. Nothing was erased.",
        );
      case "too-many-answers":
        return new DetailedError(
          422,
          "too-many-answers",
          "You have too many answers to download at once.",
          { max: error.details.max },
        );
      case "not-own-row":
        return new TransportError(
          403,
          "forbidden",
          "You may change only rows you added.",
        );
      // DG-590: only its sender ever meets this, so it tells nobody else.
      case "own-hidden-answer":
        return new TransportError(403, "forbidden", OWN_ANSWER_WORDS);
      case "erasure-off":
        // DG-615: 409 as `email-invitations-off`: an operator's setting, not
        // an outage; the same request stays refused until it changes.
        return new TransportError(
          409,
          "erasure-off",
          "Erasing rows is switched off on this server.",
        );
      case "credential-revoked":
        return anonymous();
      case "table-gone":
        return domainError(new StoreError("not-found"));
      case "position-exhausted":
        return new TransportError(
          409,
          "conflict",
          "Rows here are too close together. Move one and try again.",
        );
      case "table-unreadable":
        return new TransportError(
          409,
          "conflict",
          "The table's definition does not load. Fix it and try again.",
        );
      // DG-593: a draft of a table whose rows are in Public, or a table read as
      // it was published (table-in-public.mjs).
      case "column-changed-in-public":
        return new TransportError(
          409,
          "conflict",
          changedColumnWords(error.details),
        );
      case "idempotency-conflict":
        return idempotencyError({
          name: "StoreError",
          code: "idempotency-conflict",
        });
      case "policy-changed":
      case "transaction-retry-required":
        // The cause stays, so a statement timeout is told apart from a clash.
        return writeError(
          new StoreError("transaction-retry-required", { cause: error }),
        );
      case "invalid-input":
        return error.details?.reason === "link-target"
          ? new TransportError(400, "invalid-request", LINK_TARGET_WORDS)
          : invalid();
      default:
        return invalid();
    }
  if (error?.name === "StoreError" && error.code === "forbidden")
    return new TransportError(
      403,
      "forbidden",
      "You may not change rows of this table.",
    );
  return writeError(error);
}

/**
 * The person behind a request's one credential (the render-image routes'
 * rule, routes/story-exports.mjs). `held` collects every limiter slot a key
 * request took; the caller releases them once the response is written.
 */
async function rowsActor({ req, res, dependencies, requestId, held, unsafe }) {
  const cookies = managedCookies(req);
  const identity = dependencies?.identity;
  if (req.headersDistinct?.authorization === undefined) {
    if (!cookies.session) throw anonymous();
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function"
    )
      throw unavailable();
    try {
      return unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
    } catch (error) {
      const mapped = tableRowsError(error);
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  }
  if (
    cookies.session !== undefined ||
    cookies.csrf !== undefined ||
    cookies.login !== undefined
  )
    throw combinedCredentials();
  const challenge = () => {
    res.setHeader("WWW-Authenticate", KEY_CHALLENGE);
    return anonymous();
  };
  const secret = bearerSecret(req);
  const keys = dependencies?.tableRowKeys;
  if (secret === null || !keysUsable(keys)) throw challenge();
  if (!keys.originAllowed(req)) throw keyOriginRefused();
  const limiter = keys.limiter;
  const key = credentialKey(secret);
  const before = limiter.check(key);
  if (!before.allowed) throw keyLimited(res, before);
  if (before.release) held.push(before.release);
  const authenticating = before.known ? null : limiter.authentication();
  if (!before.known && !authenticating) {
    res.setHeader("Retry-After", String(SLOT_RETRY_SECONDS));
    throw unavailable();
  }
  let actor;
  try {
    actor = await keys.authenticate(secret, { requestId });
  } catch (error) {
    if (publicError(error).status === 401) throw challenge();
    throw unavailable();
  } finally {
    authenticating?.();
  }
  if (!keys.actorShaped(actor)) throw unavailable();
  if (!before.known) {
    const after = limiter.admit(key);
    if (!after.allowed) throw keyLimited(res, after);
    held.push(after.release);
  }
  for (const take of [
    () => limiter.person(actor.id),
    () => limiter.process(),
  ]) {
    const slot = take();
    if (!slot.allowed) throw keyLimited(res, slot);
    held.push(slot.release);
  }
  return actor;
}

/**
 * DG-584: a browser session request's check, deferred into the service's
 * own transaction (identity `deferSession`), or null when the request takes
 * the full check first (`rowsActor`): an API key, no `deferSession`, or
 * anything the full check refuses without reading (a malformed or duplicate
 * cookie or header, a wrong Origin, no CSRF header).
 */
function deferredSession({ req, dependencies, unsafe }) {
  const identity = dependencies?.identity;
  if (
    req.headersDistinct?.authorization !== undefined ||
    typeof identity?.deferSession !== "function" ||
    typeof identity.authenticate !== "function" ||
    typeof identity.authenticateUnsafe !== "function"
  )
    return null;
  try {
    const sessionToken = managedCookies(req).session;
    if (!sessionToken) return null;
    return (
      identity.deferSession({
        sessionToken,
        unsafe: unsafe
          ? {
              origin: singleHeader(req, "origin"),
              csrfToken: singleHeader(req, "x-csrf-token"),
            }
          : null,
      }) ?? null
    );
  } catch {
    return null;
  }
}

const plain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
function closed(value, allowed, required = []) {
  if (!plain(value)) throw invalid();
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) throw invalid();
  for (const key of required) if (!Object.hasOwn(value, key)) throw invalid();
  return value;
}
const columnKey = (value) => {
  if (typeof value !== "string" || !KEY.test(value)) throw invalid();
  return value;
};
const optionalBoolean = (value) => {
  if (value !== undefined && typeof value !== "boolean") throw invalid();
  return value === true;
};
const version = (value) => {
  if (!Number.isSafeInteger(value) || value < 1) throw invalid();
  return value;
};
// A row or table id, lowercased as the other id routes do, so a check that
// compares two ids (a row moved after itself, a row named twice) needs no
// case folding of its own.
const rowId = (value) => {
  if (typeof value !== "string") throw invalid();
  const id = value.toLowerCase();
  if (!UUID.test(id)) throw invalid();
  return id;
};

/** DG-586: nothing, or a column with the table it would name (`key` and `table` together). */
export function offersQuery(target) {
  const query = parseQuery(target, { key: columnKey, table: rowId });
  if ((query.key === undefined) !== (query.table === undefined))
    throw invalid();
  return query;
}

/** DG-593: what to read: exactly one of `revisionId`, `publicationId` and `proposalId`. */
export function chartRowsQuery(target) {
  const query = parseQuery(target, {
    revisionId: rowId,
    publicationId: rowId,
    proposalId: rowId,
  });
  if (Object.values(query).filter((id) => id !== undefined).length !== 1)
    throw invalid();
  return query;
}

/** `[{key, op, value?}]`, at most 20; the row store checks ops and values. */
export function filterOf(value) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_FILTERS) throw invalid();
  return value.map((item) => {
    closed(item, ["key", "op", "value"], ["key", "op"]);
    if (typeof item.op !== "string") throw invalid();
    const v = item.value;
    if (v !== undefined && !["string", "number", "boolean"].includes(typeof v))
      throw invalid();
    return v === undefined
      ? { key: columnKey(item.key), op: item.op }
      : { key: columnKey(item.key), op: item.op, value: v };
  });
}

/**
 * DG-585: the people search's query, exactly one `q`; the service checks
 * its length and characters (table-row-services.mjs `tablePeopleQuery`).
 */
export function peopleQuery(target) {
  return parseQuery(target, { q: (value) => value }, ["q"]);
}

/**
 * DG-585 (gap G1): `ids`, 1 to ROWS_BY_ID_MAX row ids, comma-separated, each
 * a UUID in any case, read lowercased; a repeated id counts once.
 */
const idsOf = (value) => {
  const ids = value.split(",");
  if (ids.length > ROWS_BY_ID_MAX) throw invalid();
  return [...new Set(ids.map((id) => rowId(id.toLowerCase())))];
};

/** The page query (see the module comment). */
export function pageQuery(target) {
  const q = parseQuery(target, {
    ids: idsOf,
    view: (value) => {
      if (!KEY.test(value)) throw invalid();
      return value;
    },
    filter: (value) => {
      if (value.length > FILTER_QUERY_CHARS) throw invalid();
      let parsed;
      try {
        parsed = JSON.parse(value);
      } catch {
        throw invalid();
      }
      return filterOf(parsed);
    },
    sort: (value) => {
      const desc = value.startsWith("-");
      return {
        key: columnKey(desc ? value.slice(1) : value),
        dir: desc ? "desc" : "asc",
      };
    },
    after: (value) => {
      if (!value || value.length > 4096) throw invalid();
      return value;
    },
    limit: (value) => {
      if (!/^[1-9][0-9]{0,2}$/.test(value)) throw invalid();
      const n = Number(value);
      if (n > PAGE_MAX) throw invalid();
      return n;
    },
  });
  // DG-585 (gap G1): a read by id stands alone.
  if (
    q.ids &&
    ["view", "filter", "sort", "after", "limit"].some((k) =>
      Object.hasOwn(q, k),
    )
  )
    throw invalid();
  return q;
}

function cellsOf(value) {
  if (!plain(value)) throw invalid();
  for (const key of Object.keys(value)) columnKey(key);
  return value;
}
function rowsOf(value, shape) {
  if (!Array.isArray(value) || value.length < 1) throw invalid();
  if (value.length > ROWS_PER_CALL)
    throw new TableRowsError("invalid-input", { reason: "rows" });
  return value.map(shape);
}

/** DG-586: the conditions on a group's total or count, 1 to 5. */
function havingOf(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length < 1 || value.length > 5)
    throw invalid();
  return value.map((item) => {
    closed(item, ["of", "op", "value"], ["of", "op", "value"]);
    if (
      !["total", "count"].includes(item.of) ||
      !["is", "is-not", "lt", "lte", "gt", "gte"].includes(item.op) ||
      !Number.isFinite(item.value)
    )
      throw invalid();
    return { of: item.of, op: item.op, value: item.value };
  });
}

/** Request bodies (see the module comment). */
export const BODIES = Object.freeze({
  /** DG-586: the offer someone does not want again. */
  dismissOffer(body) {
    closed(body, ["key", "table"]);
    if (typeof body.table !== "string" || !UUID.test(body.table))
      throw invalid();
    return { key: columnKey(body.key), table: body.table.toLowerCase() };
  },
  query(body) {
    closed(body, ["view", "filter", "sum", "groupBy", "having", "ranges"]);
    // DG-584: `ranges` alone, never with a sum or its groups.
    if (
      optionalBoolean(body.ranges) === true &&
      (body.sum !== undefined || body.groupBy !== undefined)
    )
      throw invalid();
    if (
      body.view !== undefined &&
      (typeof body.view !== "string" || !KEY.test(body.view))
    )
      throw invalid();
    const having = havingOf(body.having);
    if (
      having.length &&
      (body.groupBy === undefined ||
        (body.sum === undefined && having.some((h) => h.of === "total")))
    )
      throw invalid();
    return {
      view: body.view ?? null,
      filter: filterOf(body.filter),
      sum: body.sum === undefined ? null : columnKey(body.sum),
      groupBy: body.groupBy === undefined ? null : columnKey(body.groupBy),
      ...(having.length ? { having } : {}),
      ...(body.ranges === true ? { ranges: true } : {}),
    };
  },
  add(body) {
    closed(body, ["rows", "dryRun", "confirm"], ["rows"]);
    return {
      dryRun: optionalBoolean(body.dryRun),
      confirm: optionalBoolean(body.confirm),
      rows: rowsOf(body.rows, (row) => {
        closed(row, ["cells", "position"], ["cells"]);
        if (
          row.position !== undefined &&
          (typeof row.position !== "string" || row.position.length > 64)
        )
          throw invalid();
        return row.position === undefined
          ? { cells: cellsOf(row.cells) }
          : { cells: cellsOf(row.cells), position: row.position };
      }),
    };
  },
  change(body) {
    closed(body, ["rows", "dryRun", "confirm"], ["rows"]);
    const rows = rowsOf(body.rows, (row) => {
      // DG-585 (row move): `after` (a row id, or null for the top) moves
      // the row; at least one of `cells` and `after`, never after itself.
      closed(row, ["rowId", "version", "cells", "after"], ["rowId", "version"]);
      if (row.cells === undefined && row.after === undefined) throw invalid();
      const id = rowId(row.rowId);
      const out = { rowId: id, version: version(row.version) };
      if (row.cells !== undefined) out.cells = cellsOf(row.cells);
      if (row.after !== undefined) {
        out.after = row.after === null ? null : rowId(row.after);
        if (out.after === id) throw invalid();
      }
      return out;
    });
    if (new Set(rows.map((r) => r.rowId)).size !== rows.length) throw invalid();
    return {
      dryRun: optionalBoolean(body.dryRun),
      confirm: optionalBoolean(body.confirm),
      rows,
    };
  },
  remove(body) {
    closed(body, ["rows", "dryRun"], ["rows"]);
    const rows = rowsOf(body.rows, (row) => {
      closed(row, ["rowId", "version"], ["rowId"]);
      return {
        rowId: rowId(row.rowId),
        ...(row.version === undefined ? {} : { version: version(row.version) }),
      };
    });
    if (new Set(rows.map((r) => r.rowId)).size !== rows.length) throw invalid();
    return { dryRun: optionalBoolean(body.dryRun), rows };
  },
  // DG-615 (milestone 3): my answers to erase, named (each once) or all.
  answersErase(body) {
    closed(body, ["answers", "all", "dryRun"]);
    const dryRun = optionalBoolean(body.dryRun);
    if (body.all !== undefined) {
      if (body.all !== true || body.answers !== undefined) throw invalid();
      return { dryRun, all: true };
    }
    if (
      !Array.isArray(body.answers) ||
      body.answers.length < 1 ||
      body.answers.length > ROWS_PER_CALL
    )
      throw invalid();
    const answers = body.answers.map((answer) => {
      closed(answer, ["tableId", "rowId"], ["tableId", "rowId"]);
      return { tableId: rowId(answer.tableId), rowId: rowId(answer.rowId) };
    });
    if (
      new Set(answers.map((a) => `${a.tableId}/${a.rowId}`)).size !==
      answers.length
    )
      throw invalid();
    return { dryRun, answers };
  },
  // DG-615 (slice S5): an erase names rows only; no version (a row erased
  // goes whatever it holds).
  erase(body) {
    closed(body, ["rows", "dryRun"], ["rows"]);
    const rows = rowsOf(body.rows, (row) => {
      closed(row, ["rowId"], ["rowId"]);
      return { rowId: rowId(row.rowId) };
    });
    if (new Set(rows.map((r) => r.rowId)).size !== rows.length) throw invalid();
    return { dryRun: optionalBoolean(body.dryRun), rows };
  },
});

/**
 * How long a rows list or query may wait, sending nothing (`holdForService`;
 * the server's 15 s idle limit would otherwise cut the socket with no
 * answer). One attempt reads in one transaction: the page, the formula
 * columns' values, the count behind `unsortableColumns` and the rights
 * lookups, taken as 4 heavy statements, each cut by the store's statement
 * timeout (5 s, `postgres-options.mjs`). After a float overflow in a
 * formula's SQL the whole read runs once more (`withFallback`, no further
 * retry): 2 attempts x 4 statements x 5 s = 40 s, plus 15 s room to answer,
 * as the file import's wait does. Under a minute, as `MCP_LONG_CALL_BUDGET_MS`
 * keeps a client's own 60 s default request timeout. A hung call is still cut.
 * The writes were not changed: they have no second attempt.
 */
export const TABLE_ROWS_WAIT_MS = 2 * 4 * 5000 + 15_000;

/**
 * One rows route. `run({ actor, tableId, body, query, key, tableRows })`
 * returns `{ status, body }`. `holdMs` raises the socket's idle limit for
 * a slow read (`TABLE_ROWS_WAIT_MS`).
 */
function rowsRoute(
  {
    unsafe,
    body,
    keyed = false,
    query: queryOf = pageQuery,
    // DG-615 (milestone 3): a route of the person's own answers names no
    // table.
    tableless = false,
    // DG-588: the path parameter whose id `run` is given as `tableId`.
    names = "tableId",
    holdMs = null,
  },
  run,
) {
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
    if (holdMs) holdForService(req, res, holdMs);
    try {
      const tableRows = dependencies?.tableRows;
      if (
        ADAPTER_METHODS.some(
          (name) => typeof tableRows?.[name] !== "function",
        ) ||
        (body && !Number.isSafeInteger(bodyLimit))
      )
        throw unavailable();
      const fullCheck = () =>
        rowsActor({ req, res, dependencies, requestId, held, unsafe });
      // DG-584: a browser session is checked in the service's transaction;
      // the full check in a transaction of its own runs first otherwise.
      const deferred = deferredSession({ req, dependencies, unsafe });
      let actor = deferred ? deferred.credential : await fullCheck();
      // The id a command's audit event carries (the erase's, DG-615); the
      // log line below names it.
      const auditRequestId = randomUUID();
      let result;
      try {
        let parsed = null;
        try {
          const tableId = tableless ? null : params[names];
          if (!tableless && !UUID.test(tableId ?? "")) throw invalid();
          const query = unsafe
            ? (parseQuery(req.url, {}), null)
            : queryOf(req.url);
          const key = optionalKey(req, keyed ? "optional" : "forbidden");
          if (singleHeader(req, "if-match") !== undefined) throw invalid();
          let input;
          if (body) {
            requireJsonContentType(req);
            input = BODIES[body](await readJsonBody(req, bodyLimit));
          }
          parsed = { tableId, body: input, query, key };
          result = await run({ actor, ...parsed, tableRows, auditRequestId });
        } catch (error) {
          // A deferred session the service did not accept: the full check
          // answers first, so the request gets the answer it got before
          // (its refusal, else this error). Stale evidence or a due idle
          // extension (`full-check`) answered nothing: the service runs
          // again for the fully checked person.
          if (!deferred || deferred.outcome() === "authenticated") throw error;
          actor = await fullCheck();
          if (parsed === null || deferred.outcome() !== "full-check")
            throw error;
          result = await run({ actor, ...parsed, tableRows, auditRequestId });
        }
        const input = parsed.body;
        if (unsafe && logger && input?.dryRun !== true)
          logSafely(logger, {
            event: "command-audited",
            requestId,
            auditRequestId,
          });
      } catch (error) {
        const mapped =
          error instanceof TransportError ? error : tableRowsError(error);
        if (
          publicError(mapped).status === 401 &&
          actor.credential !== "api-key"
        )
          res.setHeader("Set-Cookie", clearedSessionCookies());
        if (mapped.status === 401 && actor.credential === "api-key")
          res.setHeader("WWW-Authenticate", KEY_CHALLENGE);
        throw mapped;
      }
      res.setHeader("Cache-Control", "no-store");
      // DG-615: the answer export's Content-Disposition.
      for (const [name, value] of Object.entries(result.headers ?? {}))
        res.setHeader(name, value);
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

const ROWS = "/api/v1/tables/{tableId}/rows";
const noQuery = (target) => parseQuery(target, {});
/** An optional method of the adapter; 503 without it. */
const optionalOf = (tableRows, name) => {
  if (typeof tableRows[name] !== "function") throw unavailable();
  return tableRows[name];
};

/** DG-584 fragment; mounted through `routes/index.mjs`. */
export const tableRowRoutes = defineRoutes([
  {
    name: "table-rows-list",
    method: "GET",
    path: ROWS,
    handler: rowsRoute(
      { holdMs: TABLE_ROWS_WAIT_MS },
      async ({ actor, tableId, query, tableRows }) => ({
        status: 200,
        body: await tableRows.list({
          actor,
          documentId: tableId,
          // DG-585 (gap G1): the rows named, alone (pageQuery refused the rest).
          ...(query.ids
            ? { ids: query.ids }
            : {
                view: query.view ?? null,
                filter: query.filter ?? null,
                sort: query.sort ?? null,
                after: query.after ?? null,
                limit: query.limit,
              }),
        }),
      }),
    ),
  },
  {
    name: "table-rows-query",
    method: "POST",
    path: `${ROWS}/query`,
    maxBodyBytes: QUERY_BODY_BYTES,
    // A read: no state changes, but a POST body, so it carries the
    // command's Origin and CSRF checks as every POST does.
    handler: rowsRoute(
      { unsafe: true, body: "query", holdMs: TABLE_ROWS_WAIT_MS },
      async ({ actor, tableId, body, tableRows }) => ({
        status: 200,
        body: await tableRows.query({ actor, documentId: tableId, ...body }),
      }),
    ),
  },
  {
    // DG-585: the people a person cell can name, for row writers only.
    name: "table-people",
    method: "GET",
    path: "/api/v1/tables/{tableId}/people",
    handler: rowsRoute(
      { query: peopleQuery },
      async ({ actor, tableId, query, tableRows }) => ({
        status: 200,
        body: await tableRows.people({
          actor,
          documentId: tableId,
          q: query.q,
        }),
      }),
    ),
  },
  {
    // DG-586: the text columns that could be connected to another table.
    name: "table-offers",
    method: "GET",
    path: "/api/v1/tables/{tableId}/offers",
    handler: rowsRoute(
      { query: offersQuery, holdMs: TABLE_ROWS_WAIT_MS },
      async ({ actor, tableId, query, tableRows }) => ({
        status: 200,
        body: await tableRows.offers({
          actor,
          documentId: tableId,
          ...query,
        }),
      }),
    ),
  },
  {
    // DG-586: the link columns naming this table, and the rows linking to one row.
    name: "table-linking-columns",
    method: "GET",
    path: "/api/v1/tables/{tableId}/linking-columns",
    handler: rowsRoute(
      {
        query: (target) =>
          parseQuery(target, { row: (value) => rowId(value.toLowerCase()) }),
        holdMs: TABLE_ROWS_WAIT_MS,
      },
      async ({ actor, tableId, query, tableRows }) => ({
        status: 200,
        body: await tableRows.linkedFrom({
          actor,
          documentId: tableId,
          rowId: query.row,
        }),
      }),
    ),
  },
  {
    // DG-588: what sending this table to Public asks its author.
    name: "table-publish-plan",
    method: "GET",
    path: "/api/v1/tables/{tableId}/publish-plan",
    handler: rowsRoute(
      { query: noQuery, holdMs: TABLE_ROWS_WAIT_MS },
      async ({ actor, tableId, tableRows }) => ({
        status: 200,
        body: await optionalOf(
          tableRows,
          "publishPlan",
        )({ actor, documentId: tableId }),
      }),
    ),
  },
  {
    // DG-588: what a request for review shows with its table.
    name: "proposal-table",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/table",
    handler: rowsRoute(
      { query: noQuery, names: "proposalId", holdMs: TABLE_ROWS_WAIT_MS },
      async ({ actor, tableId: proposalId, tableRows }) => ({
        status: 200,
        body: await optionalOf(
          tableRows,
          "publishRequest",
        )({ actor, proposalId }),
      }),
    ),
  },
  {
    // DG-593: the rows a chart that reads a table is drawn from.
    name: "chart-rows",
    method: "GET",
    path: "/api/v1/charts/{documentId}/rows",
    handler: rowsRoute(
      {
        query: chartRowsQuery,
        names: "documentId",
        holdMs: TABLE_ROWS_WAIT_MS,
      },
      async ({ actor, tableId: documentId, query, tableRows }) => ({
        status: 200,
        body: await optionalOf(
          tableRows,
          "chartRows",
        )({
          actor,
          documentId,
          ...query,
          publishChecks: blockingChartChecks,
        }),
      }),
    ),
  },
  {
    // DG-593: the same for the chart a request itself submits.
    name: "proposal-chart-rows",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/chart-rows",
    handler: rowsRoute(
      { query: noQuery, names: "proposalId", holdMs: TABLE_ROWS_WAIT_MS },
      async ({ actor, tableId: proposalId, tableRows }) => ({
        status: 200,
        body: await optionalOf(
          tableRows,
          "requestChartRows",
        )({ actor, proposalId, publishChecks: blockingChartChecks }),
      }),
    ),
  },
  {
    // DG-586: "Don't ask again".
    name: "table-offer-dismiss",
    method: "POST",
    path: "/api/v1/tables/{tableId}/offers/dismiss",
    maxBodyBytes: QUERY_BODY_BYTES,
    handler: rowsRoute(
      { unsafe: true, body: "dismissOffer" },
      async ({ actor, tableId, body, tableRows }) => ({
        status: 200,
        body: await tableRows.dismissOffer({
          actor,
          documentId: tableId,
          ...body,
        }),
      }),
    ),
  },
  {
    name: "table-rows-add",
    method: "POST",
    path: ROWS,
    maxBodyBytes: ROWS_BODY_BYTES,
    handler: rowsRoute(
      { unsafe: true, body: "add", keyed: true },
      async ({ actor, tableId, body, key, tableRows, auditRequestId }) => ({
        status: body.dryRun ? 200 : 201,
        body: await tableRows.add({
          actor,
          documentId: tableId,
          rows: body.rows,
          dryRun: body.dryRun,
          confirm: body.confirm,
          requestId: auditRequestId,
          idempotencyKey: key ?? null,
        }),
      }),
    ),
  },
  {
    name: "table-rows-change",
    method: "PATCH",
    path: ROWS,
    maxBodyBytes: ROWS_BODY_BYTES,
    handler: rowsRoute(
      { unsafe: true, body: "change" },
      async ({ actor, tableId, body, tableRows, auditRequestId }) => ({
        status: 200,
        body: await tableRows.change({
          actor,
          documentId: tableId,
          rows: body.rows,
          dryRun: body.dryRun,
          confirm: body.confirm,
          requestId: auditRequestId,
        }),
      }),
    ),
  },
  {
    name: "table-rows-delete",
    method: "DELETE",
    path: ROWS,
    maxBodyBytes: QUERY_BODY_BYTES,
    deleteBody: true,
    handler: rowsRoute(
      { unsafe: true, body: "remove" },
      async ({ actor, tableId, body, tableRows }) => ({
        status: 200,
        body: await tableRows.remove({
          actor,
          documentId: tableId,
          rows: body.rows,
          dryRun: body.dryRun,
        }),
      }),
    ),
  },
  {
    // DG-615 (slice S5): switched off unless the operator's
    // ATLAS_TABLE_ERASURE=on; then the rows' rights decide, as the delete's.
    name: "table-rows-erase",
    method: "POST",
    path: `${ROWS}/erase`,
    maxBodyBytes: QUERY_BODY_BYTES,
    handler: rowsRoute(
      { unsafe: true, body: "erase" },
      async ({ actor, tableId, body, tableRows, auditRequestId }) => {
        if (typeof tableRows.erase !== "function") throw unavailable();
        return {
          status: 200,
          body: await tableRows.erase({
            actor,
            documentId: tableId,
            rows: body.rows,
            dryRun: body.dryRun,
            requestId: auditRequestId,
          }),
        };
      },
    ),
  },
]);

/** DG-615: the query of my answers, `cursor` and `limit` (1 to 200). */
export function answersQuery(target) {
  return parseQuery(target, {
    cursor: (value) => {
      if (!value || value.length > 4096) throw invalid();
      return value;
    },
    limit: (value) => {
      if (!/^[1-9][0-9]{0,2}$/.test(value)) throw invalid();
      const n = Number(value);
      if (n > ANSWERS_PAGE_MAX) throw invalid();
      return n;
    },
  });
}
const ANSWERS_PAGE_MAX = 200;
const ANSWERS = "/api/v1/me/answers";

/** DG-615 (milestone 3) fragment; mounted through `routes/index.mjs`. */
export const myAnswerRoutes = defineRoutes([
  {
    name: "me-answers-list",
    method: "GET",
    path: ANSWERS,
    handler: rowsRoute(
      { tableless: true, query: answersQuery },
      async ({ actor, query, tableRows }) => ({
        status: 200,
        body: await optionalOf(
          tableRows,
          "myAnswers",
        )({
          actor,
          cursor: query.cursor,
          limit: query.limit,
        }),
      }),
    ),
  },
  {
    name: "me-answers-export",
    method: "GET",
    path: `${ANSWERS}/export`,
    handler: rowsRoute(
      { tableless: true, query: noQuery },
      async ({ actor, tableRows }) => ({
        status: 200,
        headers: {
          "Content-Disposition": 'attachment; filename="my-answers.json"',
        },
        body: await optionalOf(tableRows, "exportMyAnswers")({ actor }),
      }),
    ),
  },
  {
    // Switched off unless the operator's ATLAS_TABLE_ERASURE=on.
    name: "me-answers-erase",
    method: "POST",
    path: `${ANSWERS}/erase`,
    maxBodyBytes: QUERY_BODY_BYTES,
    handler: rowsRoute(
      { unsafe: true, body: "answersErase", tableless: true },
      async ({ actor, body, tableRows, auditRequestId }) => ({
        status: 200,
        body: await optionalOf(
          tableRows,
          "eraseMyAnswers",
        )({
          actor,
          ...(body.all ? { all: true } : { answers: body.answers }),
          dryRun: body.dryRun,
          requestId: auditRequestId,
        }),
      }),
    ),
  },
]);

// DG-594: the history and restore routes (routes/table-history.mjs) take
// their credential exactly as these routes do.
export { DetailedError, deferredSession, rowsActor };
