import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLLUP_CHUNK_DAYS,
  STATS_MAX_DAYS,
  STATS_METRICS,
  STATISTICS_ACTION,
  activityCsv,
  addDays,
  createStatsServices,
  csvColumns,
  dayStart,
  daysBetween,
  utcDay,
  windowDays,
} from "../../server/managed/stats-rollup.mjs";
import { ADMINISTRATION_ACTIONS } from "../../server/managed/policy.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  statsAdapter,
  statsRoutes,
} from "../../server/managed/routes/stats.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

/**
 * DG-217 statistics without a database: UTC day arithmetic, the window, the
 * CSV form, and the routes' order of checks (session, services, the
 * administrator gate before the query, path and query validation, JSON or
 * CSV). The PostgreSQL behaviour is scripts/integration/managed-stats-rollup.
 */
const DOC = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";

test("UTC days: the calendar day of a time, its start, and day arithmetic", () => {
  assert.equal(utcDay(Date.UTC(2026, 9, 27, 23, 59, 59, 999)), "2026-10-27");
  assert.equal(utcDay(new Date(Date.UTC(2026, 9, 28))), "2026-10-28");
  assert.equal(dayStart("2026-10-27"), Date.UTC(2026, 9, 27));
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  // A daylight-saving change elsewhere never moves a UTC day.
  assert.equal(addDays("2026-03-29", 1), "2026-03-30");
  assert.deepEqual(daysBetween("2026-10-30", "2026-11-02"), [
    "2026-10-30",
    "2026-10-31",
    "2026-11-01",
    "2026-11-02",
  ]);
  assert.deepEqual(daysBetween("2026-10-02", "2026-10-01"), []);
  for (const bad of [
    "2026-02-30",
    "2026-13-01",
    "26-10-27",
    "2026-10-27T00:00Z",
    "",
    null,
    20261027,
  ])
    assert.throws(() => dayStart(bad), { code: "invalid-input" }, String(bad));
  assert.throws(() => utcDay(Number.NaN), { code: "invalid-input" });
  assert.throws(() => addDays("2026-10-27", 0.5), { code: "invalid-input" });
});

test("the window is the N UTC days ending today, oldest first", () => {
  const now = Date.UTC(2026, 9, 27, 0, 0, 1);
  assert.deepEqual(windowDays(now, 1), ["2026-10-27"]);
  const month = windowDays(now, 30);
  assert.equal(month.length, 30);
  assert.equal(month[0], "2026-09-28");
  assert.equal(month.at(-1), "2026-10-27");
  assert.equal(windowDays(now, STATS_MAX_DAYS).length, 365);
  for (const bad of [0, 366, 1.5, "30"])
    assert.throws(() => windowDays(now, bad), { code: "invalid-input" });
  assert.equal(STATS_MAX_DAYS, 365);
  assert.ok(ROLLUP_CHUNK_DAYS >= 1 && ROLLUP_CHUNK_DAYS <= STATS_MAX_DAYS);
});

test("CSV: a date column, then the metrics in table order, one CRLF row per day", () => {
  assert.deepEqual(csvColumns("asset"), [
    "date",
    "views_user",
    "views_mcp",
    "unique_viewers",
    "comments_created",
    "comments_resolved",
    "revisions",
  ]);
  assert.deepEqual(csvColumns("user"), [
    "date",
    "views_user",
    "views_mcp",
    "assets_viewed",
    "comments_created",
    "comments_resolved",
    "revisions",
  ]);
  assert.deepEqual(csvColumns("platform"), [
    "date",
    "views_user",
    "views_mcp",
    "unique_viewers",
    "active_users",
    "comments_created",
    "comments_resolved",
    "revisions",
  ]);
  const day = (date, n) => ({
    date,
    viewsUser: n,
    viewsMcp: 0,
    uniqueViewers: 1,
    commentsCreated: 2,
    commentsResolved: 0,
    revisions: 3,
  });
  assert.equal(
    activityCsv("asset", {
      days: [day("2026-10-26", 4), day("2026-10-27", 0)],
    }),
    "date,views_user,views_mcp,unique_viewers,comments_created,comments_resolved,revisions\r\n" +
      "2026-10-26,4,0,1,2,0,3\r\n" +
      "2026-10-27,0,0,1,2,0,3\r\n",
  );
  // Only dates and whole numbers ever reach a cell.
  for (const bad of [
    { days: [{ ...day("2026-10-27", 1), viewsUser: "=1+1" }] },
    { days: [{ ...day("2026-10-27", 1), viewsUser: -1 }] },
    { days: [{ ...day("2026-10-27", 1), viewsUser: 1.5 }] },
    { days: [{ ...day("2026-10-27", 1), date: "=HYPERLINK()" }] },
    { days: [{ ...day("2026-10-27", 1), revisions: undefined }] },
    {},
  ])
    assert.throws(() => activityCsv("asset", bad), { code: "invalid-input" });
  assert.throws(() => activityCsv("nobody", { days: [] }), {
    code: "invalid-input",
  });
  for (const scope of Object.keys(STATS_METRICS))
    assert.equal(activityCsv(scope, { days: [] }), `${csvColumns(scope)}\r\n`);
});

test("CSV without head access leaves the draft-work columns out", () => {
  assert.deepEqual(csvColumns("asset", { head: false }), [
    "date",
    "views_user",
    "views_mcp",
    "unique_viewers",
  ]);
  // The other scopes have no draft-work metrics to withhold.
  for (const scope of ["user", "platform"])
    assert.deepEqual(csvColumns(scope, { head: false }), csvColumns(scope));
  const day = {
    date: "2026-10-27",
    viewsUser: 2,
    viewsMcp: 1,
    uniqueViewers: 1,
  };
  const totals = { viewsUser: 2, viewsMcp: 1, uniqueViewers: 1 };
  assert.equal(
    activityCsv("asset", { days: [day], totals }),
    "date,views_user,views_mcp,unique_viewers\r\n2026-10-27,2,1,1\r\n",
  );
  // A day that still carries a withheld metric does not bring its column back.
  assert.equal(
    activityCsv("asset", { days: [{ ...day, revisions: 4 }], totals }),
    "date,views_user,views_mcp,unique_viewers\r\n2026-10-27,2,1,1\r\n",
  );
  // Totals lacking any one of them withhold all three.
  assert.equal(
    activityCsv("asset", {
      days: [{ ...day, commentsCreated: 1, commentsResolved: 0 }],
      totals: { ...totals, commentsCreated: 1, commentsResolved: 0 },
    }).split("\r\n")[0],
    "date,views_user,views_mcp,unique_viewers",
  );
  // With head access a missing day value is still refused.
  assert.throws(
    () =>
      activityCsv("asset", {
        days: [day],
        totals: {
          ...totals,
          commentsCreated: 0,
          commentsResolved: 0,
          revisions: 0,
        },
      }),
    { code: "invalid-input" },
  );
});

test("statistics services need the view services; the action is an administration action", () => {
  assert.throws(
    () => createStatsServices({ context: { settings: {} } }),
    /view services/,
  );
  assert.equal(STATISTICS_ACTION, "admin.statistics.read");
  assert.ok(ADMINISTRATION_ACTIONS.includes(STATISTICS_ACTION));
});

// The routes with fake services: what each layer checks, in order.
const table = compileRoutes([statsRoutes]);
const zeroDay = (scope, date) => {
  const day = { date };
  for (const m of STATS_METRICS[scope])
    day[m.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = 0;
  return day;
};
function fakeActivity(calls) {
  const answer = (scope, extra) => async (input) => {
    calls.push([scope, input]);
    const { date: _date, ...totals } = zeroDay(scope, "2026-10-27");
    return {
      ...extra(input),
      window: input.window ?? "30d",
      days: [{ ...zeroDay(scope, "2026-10-27"), viewsUser: 2 }],
      totals: { ...totals, viewsUser: 2 },
    };
  };
  return statsAdapter({
    stats: {
      assetActivity: answer("asset", (input) => ({
        documentId: input.documentId,
      })),
      personalActivity: answer("user", () => ({})),
      platformStatistics: answer("platform", () => ({})),
    },
  });
}
const response = () => ({
  headers: {},
  setHeader(key, value) {
    this.headers[key.toLowerCase()] = value;
  },
  writeHead(status, headers = {}) {
    this.status = status;
    for (const [key, value] of Object.entries(headers))
      this.headers[key.toLowerCase()] = value;
  },
  end(body) {
    this.body = body;
  },
});
async function call(target, { cookie = true, method = "GET", deps } = {}) {
  const path = target.split("?")[0];
  const route = table(path, "GET");
  assert.ok(route, path);
  const req = {
    method,
    url: target,
    headersDistinct: cookie
      ? { cookie: [`__Host-atlas_session=${"S".repeat(43)}`] }
      : {},
  };
  const res = response();
  try {
    await route.handler({
      req,
      res,
      params: path.startsWith("/api/v1/documents/")
        ? { documentId: path.split("/")[4] }
        : {},
      dependencies: deps,
    });
    return { status: res.status, headers: res.headers, body: res.body };
  } catch (error) {
    return { ...publicError(error), headers: res.headers };
  }
}
function dependencies({ admin = true, calls = [] } = {}) {
  return {
    identity: { authenticate: async () => ({ id: "me" }) },
    activity: fakeActivity(calls),
    admin: {
      gate: async () => {
        if (!admin) throw new StoreError("not-found");
      },
    },
  };
}

test("statistics routes: session first, then services, then the query", async () => {
  for (const target of [
    `/api/v1/documents/${DOC}/activity`,
    "/api/v1/me/activity",
    "/api/v1/admin/statistics",
  ]) {
    assert.equal((await call(target, { cookie: false })).status, 401, target);
    assert.equal((await call(target, { deps: {} })).status, 503, target);
    const deps = dependencies();
    for (const bad of ["window=0d", "window=366d", "window=7", "format=json"])
      assert.equal(
        (await call(`${target}?${bad}`, { deps })).status,
        400,
        `${target} ${bad}`,
      );
    assert.equal(
      (await call(`${target}?window=7d&window=8d`, { deps })).status,
      400,
    );
  }
  assert.equal(
    (
      await call("/api/v1/documents/not-a-uuid/activity", {
        deps: dependencies(),
      })
    ).status,
    400,
  );
  // An identity that refuses clears the session cookies.
  const refused = await call("/api/v1/me/activity", {
    deps: {
      ...dependencies(),
      identity: {
        authenticate: async () => {
          throw new StoreError("authentication-required");
        },
      },
    },
  });
  assert.equal(refused.status, 401);
  assert.ok(refused.headers["set-cookie"]);
});

test("platform statistics: a non-administrator gets 404 before the query is examined", async () => {
  const calls = [];
  const deps = dependencies({ admin: false, calls });
  for (const target of [
    "/api/v1/admin/statistics",
    "/api/v1/admin/statistics?window=999d",
    "/api/v1/admin/statistics?format=xlsx",
  ])
    assert.equal((await call(target, { deps })).status, 404, target);
  assert.equal(calls.length, 0);
  // Without the gate the route is unavailable, never open.
  const { admin: _admin, ...ungated } = dependencies({ calls });
  assert.equal(
    (await call("/api/v1/admin/statistics", { deps: ungated })).status,
    503,
  );
  assert.equal(calls.length, 0);
});

test("statistics routes: JSON by default, CSV with format=csv, no body for HEAD", async () => {
  const calls = [];
  const deps = dependencies({ calls });
  const asJson = await call(`/api/v1/documents/${DOC}/activity?window=7d`, {
    deps,
  });
  assert.equal(asJson.status, 200);
  assert.equal(
    asJson.headers["content-type"],
    "application/json; charset=utf-8",
  );
  assert.equal(JSON.parse(asJson.body).documentId, DOC);
  assert.deepEqual(calls.at(-1), [
    "asset",
    { actor: { id: "me" }, documentId: DOC, window: "7d" },
  ]);
  for (const [target, scope] of [
    [`/api/v1/documents/${DOC}/activity`, "asset"],
    ["/api/v1/me/activity", "user"],
    ["/api/v1/admin/statistics", "platform"],
  ]) {
    const csv = await call(`${target}?format=csv`, { deps });
    assert.equal(csv.status, 200, target);
    assert.equal(csv.headers["content-type"], "text/csv; charset=utf-8");
    assert.equal(csv.headers["content-length"], Buffer.byteLength(csv.body));
    const [header, row] = csv.body.split("\r\n");
    assert.equal(header, csvColumns(scope).join(","));
    assert.equal(row.split(",")[1], "2", target);
    // The default window reaches the service as absent.
    assert.equal(calls.at(-1)[1].window, undefined, target);
    const head = await call(`${target}?format=csv`, { deps, method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body, undefined);
  }
});

test("statsAdapter requires every statistics method", () => {
  assert.throws(() => statsAdapter({}), /statistics services/);
  assert.throws(
    () =>
      statsAdapter({ stats: { assetActivity() {}, personalActivity() {} } }),
    /statistics services/,
  );
});
