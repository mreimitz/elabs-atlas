/**
 * DG-217 client: the Activity tab's All / Users / MCP toggle picks the right series, the CSV
 * download has the server's columns and RFC 4180 quoting, the readers list appears only when
 * the server sends one, Administration › Statistics is offered to administrators only, and the
 * card and Explorer counts reach the server in one batched request per screen (at most 100 ids
 * each). Static rendering and a fake clock, no browser (the walk's `statsWalk` checks the live
 * screens).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/stats-entry.ts`, { root })
).module;

const ids = (count, prefix = "doc") =>
  Array.from({ length: count }, (_, index) => `${prefix}-${index}`);

function day(date, overrides = {}) {
  return {
    date,
    viewsUser: 0,
    viewsMcp: 0,
    uniqueViewers: 0,
    commentsCreated: 0,
    commentsResolved: 0,
    revisions: 0,
    ...overrides,
  };
}

function assetActivity(overrides = {}) {
  const days = [
    day("2026-10-25", { viewsUser: 3, uniqueViewers: 2 }),
    day("2026-10-26", { viewsUser: 1, viewsMcp: 4, uniqueViewers: 1 }),
    day("2026-10-27", { commentsCreated: 2, commentsResolved: 1 }),
  ];
  return {
    documentId: "doc-1",
    window: "30d",
    days,
    totals: {
      viewsUser: 4,
      viewsMcp: 4,
      uniqueViewers: 2,
      commentsCreated: 2,
      commentsResolved: 1,
      revisions: 0,
    },
    ...overrides,
  };
}

/** Timers that run only when the test moves time on. */
function fakeClock() {
  const timers = new Map();
  let next = 1;
  return {
    setTimeout(run) {
      const id = next++;
      timers.set(id, run);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    async runAll() {
      for (const [id, run] of [...timers]) {
        timers.delete(id);
        run();
      }
      for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    },
    pending: () => timers.size,
  };
}

function batchFetch(answer = (asked) => asked) {
  const calls = [];
  return {
    calls,
    fetch: async (documentIds) => {
      calls.push([...documentIds]);
      return {
        window: "30d",
        items: answer(documentIds).map((documentId, index) => ({
          documentId,
          total: index + 1,
          uniqueViewers: 1,
          byChannel: { user: index + 1, mcp: 0 },
          lastViewedAt: null,
        })),
      };
    },
  };
}

test("the toggle shows both channels stacked, people only, or MCP reads only", () => {
  assert.deepEqual(ui.ACTIVITY_MODES, ["all", "users", "mcp"]);
  assert.deepEqual(ui.activitySeries("all"), ["viewsUser", "viewsMcp"]);
  assert.deepEqual(ui.activitySeries("users"), ["viewsUser"]);
  assert.deepEqual(ui.activitySeries("mcp"), ["viewsMcp"]);
  const row = { viewsUser: 4, viewsMcp: 3 };
  assert.equal(ui.viewsIn("all", row), 7);
  assert.equal(ui.viewsIn("users", row), 4);
  assert.equal(ui.viewsIn("mcp", row), 3);
  const views = (mode) =>
    ui.activityTotals(assetActivity(), mode).find((r) => r.id === "views")
      .value;
  assert.deepEqual([views("all"), views("users"), views("mcp")], [8, 4, 4]);
});

test("the Activity tab draws the series the toggle chose, and names readers only when the server sent them", () => {
  const render = (activity, mode = "all") =>
    renderToStaticMarkup(
      h(ui.ActivityView, {
        activity,
        mode,
        onMode() {},
        onDownload() {},
      }),
    );
  const all = render(assetActivity());
  assert.match(
    all,
    /data-slot="activity-sparkline"[^>]*data-series="viewsUser viewsMcp"/,
  );
  assert.match(
    render(assetActivity(), "mcp"),
    /data-slot="activity-sparkline"[^>]*data-series="viewsMcp"/,
  );
  for (const mode of ui.ACTIVITY_MODES)
    assert.match(all, new RegExp(`data-activity-mode="${mode}"`));
  assert.match(all, /data-slot="activity-csv"/);
  // A Reader's answer has no `readers` key: no list, no names.
  assert.doesNotMatch(all, /activity-readers/);

  const owner = render(
    assetActivity({
      readers: [
        {
          name: "Dana Reviewer",
          lastViewedAt: "2026-10-26T09:00:00Z",
          count: 3,
        },
      ],
    }),
  );
  assert.match(owner, /data-slot="activity-readers"/);
  assert.match(owner, /data-slot="activity-reader"/);
  assert.match(owner, /Dana Reviewer/);
  const nobody = render(assetActivity({ readers: [] }));
  assert.match(nobody, /data-slot="activity-readers"/);
  assert.match(nobody, new RegExp(ui.ACTIVITY_LABELS.readersEmpty));
});

test("the answer keeps `readers` only when the server sent the key, and a malformed answer is refused", () => {
  assert.equal("readers" in ui.parseAssetActivity(assetActivity()), false);
  const reader = {
    name: "Dana",
    lastViewedAt: "2026-10-26T09:00:00Z",
    count: 2,
  };
  assert.deepEqual(
    ui.parseAssetActivity(assetActivity({ readers: [reader] })).readers,
    [reader],
  );
  assert.throws(
    () => ui.parseAssetActivity({ ...assetActivity(), days: "none" }),
    (error) => error.status === 503 && error.code === "invalid-response",
  );
  assert.throws(
    () => ui.parseViewCountBatch({ window: "30d", items: [{ documentId: 1 }] }),
    (error) => error.code === "invalid-response",
  );
});

test("the CSV download carries the server's columns, one row a day, quoted where it must be", () => {
  const text = ui.csvText(ui.ASSET_ACTIVITY_CSV, assetActivity().days);
  const lines = text.split("\r\n");
  assert.equal(
    lines[0],
    "date,views_user,views_mcp,unique_viewers,comments_created,comments_resolved,revisions",
  );
  assert.equal(lines[2], "2026-10-26,1,4,1,0,0,0");
  assert.equal(
    lines.length,
    5,
    "header, three days and the closing line break",
  );
  assert.equal(lines.at(-1), "");
  assert.equal(
    ui.csvText([["name, quoted", "name"]], [{ name: 'Ann "A", B' }]),
    '"name, quoted"\r\n"Ann ""A"", B"\r\n',
  );
  assert.equal(
    ui.PLATFORM_STATISTICS_CSV.some(([header]) => header === "active_users"),
    true,
  );
  assert.equal(
    ui.PERSONAL_ACTIVITY_CSV.some(([header]) => header === "assets_viewed"),
    true,
  );
  assert.match(ui.csvFileName("activity-doc/1"), /^atlas-[a-z0-9-]+-30d\.csv$/);
});

/** The same answer as a reader of the current publication alone gets it: no comment or revision counts. */
function publicationReaderActivity() {
  const strip = (row) =>
    Object.fromEntries(
      Object.entries(row).filter(
        ([key]) =>
          !["commentsCreated", "commentsResolved", "revisions"].includes(key),
      ),
    );
  const full = assetActivity();
  return { ...full, days: full.days.map(strip), totals: strip(full.totals) };
}

test("a reader of the publication alone gets no comment or revision numbers: no rows, no CSV columns", () => {
  const parsed = ui.parseAssetActivity(publicationReaderActivity());
  for (const row of [parsed.totals, ...parsed.days])
    for (const key of ["commentsCreated", "commentsResolved", "revisions"])
      assert.equal(key in row, false, key);
  assert.equal(ui.hasCollaborationCounts(parsed), false);
  assert.equal(parsed.totals.viewsMcp, 4);
  assert.equal(parsed.days[1].uniqueViewers, 1);

  // The tab: views and unique readers only, and no placeholder for the rest.
  assert.deepEqual(
    ui.activityTotals(parsed, "all").map((row) => row.id),
    ["views", "uniqueViewers"],
  );
  const html = renderToStaticMarkup(
    h(ui.ActivityView, {
      activity: parsed,
      mode: "all",
      onMode() {},
      onDownload() {},
    }),
  );
  assert.match(html, /data-stat="views"/);
  assert.match(html, /data-stat="uniqueViewers"/);
  assert.doesNotMatch(html, /data-stat="comments/);
  assert.doesNotMatch(html, /Comments|Resolved|Revisions/i);

  // The CSV: the four view columns.
  const csv = ui.csvText(ui.assetActivityCsvColumns(parsed), parsed.days);
  assert.equal(
    csv.split("\r\n")[0],
    "date,views_user,views_mcp,unique_viewers",
  );
  assert.equal(csv.split("\r\n")[2], "2026-10-26,1,4,1");

  // An author's answer keeps all of them, in the tab and the CSV.
  const author = ui.parseAssetActivity(assetActivity());
  assert.equal(ui.hasCollaborationCounts(author), true);
  assert.deepEqual(
    ui.activityTotals(author, "all").map((row) => row.id),
    ["views", "uniqueViewers", "commentsCreated", "commentsResolved"],
  );
  assert.equal(
    ui
      .csvText(ui.assetActivityCsvColumns(author), author.days)
      .split("\r\n")[0],
    "date,views_user,views_mcp,unique_viewers,comments_created,comments_resolved,revisions",
  );
});

test("the comment and revision counts come all three or none, in every day and the totals alike", () => {
  const refused = (activity) =>
    assert.throws(
      () => ui.parseAssetActivity(activity),
      (error) => error.code === "invalid-response",
    );
  const full = assetActivity();
  const { revisions: _dropped, ...partialTotals } = full.totals;
  refused({ ...full, totals: partialTotals });
  // Totals without them, a day with them.
  const reader = publicationReaderActivity();
  refused({ ...reader, days: [full.days[0], ...reader.days.slice(1)] });
  // Totals with them, a day without them.
  refused({ ...full, days: [reader.days[0], ...full.days.slice(1)] });
});

test("Activity without a session says it could not be loaded, with no local wording", () => {
  const html = renderToStaticMarkup(
    h(ui.PersonalActivityTab, { managed: false, client: {} }),
  );
  assert.match(html, /data-settings-section="personal-activity"/);
  assert.match(html, /data-slot="session-unavailable"/);
  assert.ok(html.includes(ui.SESSION_UNAVAILABLE_LABELS.activity));
  assert.doesNotMatch(html, /local|no accounts/i);
});

test("Statistics sits beside Users for administrators only; Activity is everyone's", () => {
  const employee = { version: 2, deploymentRole: "employee" };
  const administrator = {
    version: 2,
    deploymentRole: "platform-administrator",
  };
  for (const session of [null, { version: 1 }, employee]) {
    assert.equal(ui.visibleTabs(session).includes("statistics"), false);
    assert.equal(ui.visibleTabs(session).includes("activity"), true);
  }
  const tabs = ui.visibleTabs(administrator);
  assert.equal(tabs.indexOf("statistics"), tabs.indexOf("users") + 1);
  assert.equal(tabs.includes("activity"), true);
  assert.deepEqual(
    ui
      .platformTotals({
        window: "30d",
        days: [],
        totals: {
          viewsUser: 1,
          viewsMcp: 2,
          uniqueViewers: 3,
          activeUsers: 4,
          commentsCreated: 5,
          commentsResolved: 6,
          revisions: 7,
        },
      })
      .map((row) => row.value),
    [1, 2, 3, 4, 5, 6, 7],
  );
});

test("a screen's counts are fetched in one request, whatever the number of cards", async () => {
  const clock = fakeClock();
  const server = batchFetch();
  const loader = ui.createViewCountLoader({ fetch: server.fetch, clock });
  let changes = 0;
  loader.subscribe(() => changes++);
  for (const id of ids(40)) loader.want(id);
  loader.want("doc-3"); // a card rendered twice asks once
  assert.equal(
    server.calls.length,
    0,
    "nothing is asked while the screen renders",
  );
  assert.equal(clock.pending(), 1, "one collection timer for the whole screen");
  await clock.runAll();
  assert.equal(server.calls.length, 1);
  assert.deepEqual(server.calls[0], ids(40));
  assert.equal(loader.get("doc-0"), 1);
  assert.equal(loader.get("doc-39"), 40);
  assert.ok(changes >= 1);

  // Shown again (a re-render, a remount of the same rows): no second request.
  for (const id of ids(40)) loader.want(id);
  assert.equal(clock.pending(), 0);
  assert.equal(server.calls.length, 1);
});

test("more than 100 ids are split into as few requests as the route allows", async () => {
  assert.deepEqual(
    ui.viewCountBatches(ids(250)).map((batch) => batch.length),
    [100, 100, 50],
  );
  const clock = fakeClock();
  const server = batchFetch();
  const loader = ui.createViewCountLoader({ fetch: server.fetch, clock });
  for (const id of ids(150)) loader.want(id);
  await clock.runAll();
  assert.deepEqual(
    server.calls.map((call) => call.length),
    [100, 50],
  );
});

test("an id the server leaves out, or a failed read, shows no count and is not asked again", async () => {
  const clock = fakeClock();
  const server = batchFetch((asked) => asked.filter((id) => id !== "hidden"));
  const loader = ui.createViewCountLoader({ fetch: server.fetch, clock });
  loader.want("open");
  loader.want("hidden");
  await clock.runAll();
  assert.equal(loader.get("open"), 1);
  assert.equal(loader.get("hidden"), null);
  assert.equal(loader.get("never-shown"), undefined);

  const failing = ui.createViewCountLoader({
    fetch: async () => {
      throw new Error("offline");
    },
    clock,
  });
  failing.want("a");
  await clock.runAll();
  assert.equal(failing.get("a"), null);
  failing.want("a");
  assert.equal(clock.pending(), 0);

  // Only documents are counted.
  assert.equal(ui.documentIdOf({ kind: "document", id: "d" }), "d");
  assert.equal(ui.documentIdOf({ kind: "folder", id: "f" }), null);
});

test("the client asks the contract's routes, and refuses an empty or oversized batch", async () => {
  const asked = [];
  const client = ui.createStatsClient(async (path, init) => {
    asked.push({ path, init });
    return new Response(JSON.stringify({ window: "30d", items: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  await client.viewCounts(["a b", "c"]);
  assert.equal(asked.length, 1);
  assert.equal(
    asked[0].path,
    "/api/v1/stats/views?documentIds=a%20b,c&window=30d",
  );
  assert.equal(asked[0].init.method, "GET");
  await assert.rejects(client.viewCounts([]), (error) => error.status === 400);
  await assert.rejects(
    client.viewCounts(ids(101)),
    (error) => error.status === 400,
  );
  assert.equal(asked.length, 1, "a refused batch never reaches the server");
  assert.equal(
    ui.STATS_PATHS.assetActivity("doc/1"),
    "/api/v1/documents/doc%2F1/activity?window=30d",
  );

  const refused = ui.createStatsClient(
    async () =>
      new Response(
        JSON.stringify({
          error: "Not found.",
          code: "not-found",
          requestId: "req-1",
        }),
        {
          status: 404,
        },
      ),
  );
  await assert.rejects(
    refused.platformStatistics(),
    (error) => error.status === 404 && error.code === "not-found",
  );
});
