import { defineRoutes } from "./table.mjs";
import { json } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { UUID, invalid, optionalKey, parseQuery } from "./domain.mjs";
import { TableRowsError } from "../table-rows.mjs";
import {
  DetailedError,
  deferredSession,
  rowsActor,
  tableRowsError,
} from "./table-rows.mjs";
import { LIVE_PAGE_MAX } from "../table-live-services.mjs";

/**
 * DG-589: what others changed in a table and who is in it, over
 * server/managed/table-live-services.mjs and table-live.mjs.
 *
 * `GET /api/v1/tables/{tableId}/changes` answers one of two forms:
 *
 * - JSON (the default): the changes after change number `after`, oldest
 *   first, at most `limit` (1 to 500, default 500), with `changeSeq` (the
 *   next `after`), `more`, `revisionId`, `erased` and `here`. Without
 *   `after`: no change, only where the table is now. The browser session or
 *   one personal API key, as the rows API takes them. `after` older than the
 *   changes kept is 409 `changes-expired`: read the table again.
 * - `Accept: text/event-stream`: the table's stream. Browser session only;
 *   `Last-Event-ID` (else `after`) is the last change number the browser
 *   holds. 503 `table-live-disabled` while `ATLAS_TABLE_LIVE` is off, 429
 *   `capacity-exceeded` past the stream limits; the browser then asks for
 *   the JSON form every 10 seconds. Every check answers before any byte.
 *
 * No read access is 404 `not-found` in both forms, as the rows API.
 */
const SEQ = /^(?:0|[1-9][0-9]{0,14})$/;
const LIMIT = /^[1-9][0-9]{0,2}$/;

/** - `tableLive`: `createTableLiveServices(...)`. */
export function tableLiveAdapter({ tableLive } = {}) {
  const names = ["page", "about"];
  if (names.some((name) => typeof tableLive?.[name] !== "function"))
    throw new Error("Table changes routes require the live table services.");
  return Object.freeze(
    Object.fromEntries(
      names.map((name) => [name, (input) => tableLive[name](input)]),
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

/** The changes failure mapping (see the module comment). */
export function tableLiveError(error) {
  if (error instanceof TableRowsError && error.code === "changes-expired")
    return new TransportError(
      409,
      "changes-expired",
      "These changes are no longer kept. Read the table again.",
    );
  return tableRowsError(error);
}

const seqOf = (value) => {
  if (!SEQ.test(value)) throw invalid();
  return Number(value);
};
/** The query of both forms: `after` and `limit`. */
export function tableChangesQuery(target) {
  return parseQuery(target, {
    after: seqOf,
    limit: (value) => {
      if (!LIMIT.test(value) || Number(value) > LIVE_PAGE_MAX) throw invalid();
      return Number(value);
    },
  });
}

const wantsStream = (req) =>
  String(req.headers?.accept ?? "")
    .split(",")
    .some((part) => part.split(";")[0].trim() === "text/event-stream");

async function stream({ req, res, params, dependencies, requestId }) {
  const hub = dependencies?.tableStreams;
  if (typeof hub?.open !== "function")
    throw new TransportError(
      503,
      "table-live-disabled",
      "Live table changes are not enabled on this server.",
    );
  const sessionToken = managedCookies(req).session;
  if (!sessionToken) throw anonymous();
  const { identity } = dependencies;
  if (typeof identity?.authenticate !== "function") throw unavailable();
  try {
    const actor = await identity.authenticate({ sessionToken });
    if (!UUID.test(params.tableId ?? "")) throw invalid();
    const query = tableChangesQuery(req.url);
    const last = singleHeader(req, "last-event-id");
    await hub.open({
      res,
      actor,
      documentId: params.tableId.toLowerCase(),
      after: last === undefined ? query.after : seqOf(last),
      requestId,
      reauthenticate: () => identity.authenticate({ sessionToken }),
    });
  } catch (error) {
    const mapped =
      error instanceof TransportError ? error : tableLiveError(error);
    // Clear only after a definitive denial of the cookie.
    if (!res.headersSent && publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

async function page({ req, res, params, dependencies, requestId }) {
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
    const tableLive = dependencies?.tableLive;
    if (typeof tableLive?.page !== "function") throw unavailable();
    const fullCheck = () =>
      rowsActor({ req, res, dependencies, requestId, held, unsafe: false });
    const deferred = deferredSession({ req, dependencies, unsafe: false });
    let actor = deferred ? deferred.credential : await fullCheck();
    let body;
    try {
      let input = null;
      const run = () => tableLive.page({ actor, ...input });
      try {
        if (!UUID.test(params.tableId ?? "")) throw invalid();
        const query = tableChangesQuery(req.url);
        optionalKey(req, "forbidden");
        if (singleHeader(req, "if-match") !== undefined) throw invalid();
        input = { documentId: params.tableId, ...query };
        body = await run();
      } catch (error) {
        // As the rows routes: a deferred session the service did not accept
        // takes the full check, which answers first.
        if (!deferred || deferred.outcome() === "authenticated") throw error;
        actor = await fullCheck();
        if (input === null || deferred.outcome() !== "full-check") throw error;
        body = await run();
      }
    } catch (error) {
      const mapped =
        error instanceof TransportError ? error : tableLiveError(error);
      if (mapped.status === 401 && actor.credential === "api-key")
        res.setHeader("WWW-Authenticate", 'Bearer realm="atlas"');
      else if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
    res.setHeader("Cache-Control", "no-store");
    json(req, res, 200, body);
  } catch (error) {
    if (!(error instanceof DetailedError)) throw error;
    res.setHeader("Cache-Control", "no-store");
    json(req, res, error.status, {
      error: error.message,
      code: error.code,
      requestId,
      ...error.details,
    });
  } finally {
    if (res.writableEnded) release();
  }
}

/** DG-589 fragment; mounted through `routes/index.mjs`. */
export const tableLiveRoutes = defineRoutes([
  {
    name: "table-changes",
    method: "GET",
    path: "/api/v1/tables/{tableId}/changes",
    handler: (request) =>
      wantsStream(request.req) ? stream(request) : page(request),
  },
]);
