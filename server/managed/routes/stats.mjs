import { json } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
} from "./transport.mjs";
import { UUID, domainError, invalid, parseQuery } from "./domain.mjs";
import { parseWindow } from "../view-services.mjs";
import { activityCsv } from "../stats-rollup.mjs";

/**
 * DG-217 collaboration statistics (server/managed/stats-rollup.mjs):
 *
 * - `GET /api/v1/documents/{documentId}/activity?window=30d&format=csv`
 *   → `AssetActivity`: the asset's views per channel, unique viewers,
 *   comments created and resolved and revisions per UTC day, with totals,
 *   and (owners and folder owners only) the readers list of its views.
 *   Authorized as `GET /api/v1/documents/{documentId}/views`.
 * - `GET /api/v1/me/activity?window=30d&format=csv` → `PersonalActivity`:
 *   what the signed-in person did per day.
 * - `GET /api/v1/admin/statistics?window=30d&format=csv` →
 *   `PlatformStatistics`: the whole platform per day. Administrators only:
 *   anyone else gets 404 `not-found`, decided before the query is examined.
 *
 * Browser session reads, no CSRF. `window` is `Nd` (1 to 365), default
 * `30d`. `format=csv` answers `text/csv; charset=utf-8` instead of JSON:
 * a header row and one row per day, the same numbers as the JSON `days`.
 * Order: session cookie (401), services present (503), identity recheck,
 * the administrator gate (statistics only), path parameters, query, then the
 * service, which authorizes again in its own transaction.
 */
const ADAPTER_METHODS = Object.freeze([
  "assetActivity",
  "personalActivity",
  "platformStatistics",
]);

/** - `stats`: `createStatsServices(config)`. */
export function statsAdapter({ stats } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof stats?.[name] !== "function"))
    throw new Error("Statistics routes require the statistics services.");
  return Object.freeze({
    assetActivity: (input) => stats.assetActivity(input),
    personalActivity: (input) => stats.personalActivity(input),
    platformStatistics: (input) => stats.platformStatistics(input),
  });
}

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

const windowValue = (value) => {
  try {
    return parseWindow(value).window;
  } catch {
    throw invalid();
  }
};
const formatValue = (value) => {
  if (value !== "csv") throw invalid();
  return value;
};
const QUERY = Object.freeze({ window: windowValue, format: formatValue });

function csv(req, res, text) {
  res.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(req.method === "HEAD" ? undefined : text);
}

/** One statistics read (`scope`: the CSV columns; `admin`: gate first). */
function statsRead({ scope, admin = false }, run) {
  return async ({ req, res, params = {}, dependencies }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      activity = dependencies?.activity;
    if (
      typeof identity?.authenticate !== "function" ||
      !activity ||
      ADAPTER_METHODS.some((name) => typeof activity[name] !== "function") ||
      (admin && typeof dependencies?.admin?.gate !== "function")
    )
      throw unavailable();
    try {
      const actor = await identity.authenticate({
        sessionToken: cookies.session,
      });
      // As every administration route: a non-administrator gets 404 before
      // any parameter or query is examined.
      if (admin) await dependencies.admin.gate({ actor });
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      const query = parseQuery(req.url, QUERY);
      const body = await run({ actor, params, query, activity });
      if (query.format === "csv") csv(req, res, activityCsv(scope, body));
      else json(req, res, 200, body);
    } catch (error) {
      const mapped = domainError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

const getDocumentActivity = statsRead(
  { scope: "asset" },
  ({ actor, params, query, activity }) =>
    activity.assetActivity({
      actor,
      documentId: params.documentId,
      window: query.window,
    }),
);

const getMyActivity = statsRead(
  { scope: "user" },
  ({ actor, query, activity }) =>
    activity.personalActivity({ actor, window: query.window }),
);

const getPlatformStatistics = statsRead(
  { scope: "platform", admin: true },
  ({ actor, query, activity }) =>
    activity.platformStatistics({ actor, window: query.window }),
);

export const statsRoutes = defineRoutes([
  {
    name: "documents-activity",
    method: "GET",
    path: "/api/v1/documents/{documentId}/activity",
    handler: getDocumentActivity,
  },
  {
    name: "me-activity",
    method: "GET",
    path: "/api/v1/me/activity",
    handler: getMyActivity,
  },
  {
    name: "admin-statistics",
    method: "GET",
    path: "/api/v1/admin/statistics",
    handler: getPlatformStatistics,
  },
]);
