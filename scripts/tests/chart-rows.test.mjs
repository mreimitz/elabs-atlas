/**
 * DG-593: the browser's one loader of a table chart's rows (`chart-rows.ts`) and the route's
 * client: one test per answer. The places that draw it are in `chart-rows-places.test.mjs`.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { TABLE_CHART } from "./helpers/table-chart.mjs";
import {
  chartClient,
  CHART_DOC,
  CHART_PUBLICATION,
  CHART_REVISION,
  PUBLISHED_CHART,
  rowsAnswer,
  DATED_CHART,
  withClosedColumn,
} from "./helpers/chart-rows-answers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);

const rows = await load("src/managed/charts/chart-rows.ts");
const { ManagedApiError, createManagedClient } = await load(
  "src/managed/client.ts",
);
const { parseChartRows } = await load("src/managed/guards.ts");
const { CHART_ROWS_LABELS: WORDS } = rows;
const { tableChartOutline } = await load(
  "src/managed/figures/chart-step-figure.tsx",
);

const target = (more = {}) => ({
  documentId: CHART_DOC,
  revisionId: CHART_REVISION,
  publicationId: null,
  text: TABLE_CHART,
  ...more,
});
const shownFor = (answer, more) =>
  rows.loadShownChart(target(more), { client: chartClient(answer) });
const refusal = (status, code, message, reason = null) =>
  new ManagedApiError(
    status,
    code,
    message,
    null,
    [],
    null,
    null,
    null,
    [],
    reason,
  );

test("rows are read of the saved version and drawn", async () => {
  const client = chartClient();
  const shown = await rows.loadShownChart(target(), { client });
  assert.equal(shown.status, "chart");
  assert.equal(shown.published, null);
  assert.deepEqual(shown.chart.data.rows, [
    ["North", 61],
    ["South", 87],
  ]);
  assert.deepEqual(client.calls[0].shown, { revisionId: CHART_REVISION });
  const pinned = chartClient();
  await rows.loadShownChart(target({ publicationId: CHART_PUBLICATION }), {
    client: pinned,
  });
  assert.deepEqual(pinned.calls[0].shown, {
    publicationId: CHART_PUBLICATION,
  });
});

test("a chart with its own rows is not asked about", async () => {
  const client = chartClient();
  const shown = await rows.loadShownChart(target({ text: PUBLISHED_CHART }), {
    client,
  });
  assert.equal(shown.status, "chart");
  assert.equal(shown.answer, null);
  assert.equal(client.calls.length, 0);
});

test("the published answer is followed to that version", async () => {
  const client = chartClient({
    status: "published",
    documentId: "pub-doc",
    publicationId: CHART_PUBLICATION,
  });
  const shown = await rows.loadShownChart(target(), { client });
  assert.equal(shown.status, "chart");
  assert.deepEqual(shown.published, {
    documentId: "pub-doc",
    publicationId: CHART_PUBLICATION,
  });
  assert.deepEqual(shown.chart.data.rows, [["Westfold", 40]]);
  assert.deepEqual(client.snapshots, [CHART_PUBLICATION]);
  assert.equal(client.calls.length, 1);
});

test("closed, missing and trashed are one answer with one sentence", async () => {
  for (const answer of [
    { status: "unavailable" },
    refusal(403, "forbidden", "Table Secret orders is closed to you."),
    refusal(404, "not-found", "Table 12 is in the Trash."),
  ]) {
    const shown = await shownFor(answer);
    assert.deepEqual(shown, { status: "unavailable" });
    assert.equal(rows.chartRowsWords(shown), WORDS.unavailable);
    assert.equal(rows.canRetry(shown), false);
  }
});

test("too many rows, too slow and failed each have their own state", async () => {
  const many = await shownFor(
    refusal(422, "too-large-to-draw", "Over 5,000 rows.", "rows"),
  );
  assert.equal(many.problem, "too-many");
  assert.equal(rows.chartRowsWords(many), "Over 5,000 rows.");
  assert.equal(rows.canRetry(many), false);
  const slow = await shownFor(
    refusal(422, "too-large-to-draw", "Over 2 seconds.", "time"),
  );
  assert.equal(slow.problem, "too-slow");
  assert.equal(rows.canRetry(slow), true);
  const down = await shownFor(refusal(503, "service-unavailable", "Down."));
  assert.equal(down.problem, "failed");
  assert.equal(down.message, WORDS.failed);
  assert.equal(rows.canRetry(down), true);
});

test("a read that never answers ends in words", async () => {
  const timers = [];
  const clock = {
    setTimeout: (run) => timers.push(run),
    clearTimeout: () => {},
  };
  const client = chartClient(() => new Promise(() => {}));
  const answered = rows.loadShownChart(target(), { client, clock });
  timers[0]();
  const shown = await answered;
  assert.equal(shown.problem, "too-slow");
  assert.equal(shown.message, WORDS.tooSlow);
});

test("an abandoned read rejects and says nothing", async () => {
  const abort = new AbortController();
  const client = chartClient(() => new Promise(() => {}));
  const answered = rows.loadShownChart(target(), {
    client,
    signal: abort.signal,
  });
  abort.abort();
  await assert.rejects(answered, { name: "AbortError" });
});

test("no row is said in words, never drawn as zero", async () => {
  const shown = await shownFor(rowsAnswer({}));
  assert.equal(shown.problem, "empty");
  assert.equal(shown.message, WORDS.empty);
});

test("a failed read keeps a drawn chart; every other answer replaces it", async () => {
  const drawn = rows.keepDrawn(null, await shownFor(rowsAnswer()));
  const after = rows.keepDrawn(drawn, await shownFor(new Error("offline")));
  assert.equal(after.shown.status, "chart");
  assert.equal(after.old, true);
  const closed = rows.keepDrawn(
    drawn,
    await shownFor({ status: "unavailable" }),
  );
  assert.deepEqual(closed, { shown: { status: "unavailable" }, old: false });
});

test("the loaded rows serve a draft with the same table, view and columns", () => {
  const edit = (change) => {
    const doc = JSON.parse(TABLE_CHART);
    change(doc);
    return JSON.stringify(doc);
  };
  const titled = edit((doc) => (doc.title = "Another title"));
  const labelled = edit((doc) => (doc.data.table.columns[0].label = "Area"));
  const viewed = edit((doc) => (doc.data.table.view = "by-region"));
  const fewer = edit((doc) => (doc.data.table.columns[0].key = "depot"));
  assert.equal(rows.sameRows(TABLE_CHART, titled), true);
  assert.equal(rows.sameRows(TABLE_CHART, labelled), true);
  assert.equal(rows.sameRows(TABLE_CHART, viewed), false);
  assert.equal(rows.sameRows(TABLE_CHART, fewer), false);
});

test("the client asks the rows route and reads its three answers", async () => {
  const asked = [];
  const client = createManagedClient(async (path) => {
    asked.push(path);
    return new Response(JSON.stringify(rowsAnswer()), {
      headers: { "content-type": "application/json" },
    });
  });
  const answer = await client.readChartRows(CHART_DOC, {
    revisionId: CHART_REVISION,
  });
  assert.equal(answer.status, "rows");
  assert.deepEqual(asked, [
    `/api/v1/charts/${CHART_DOC}/rows?revisionId=${CHART_REVISION}`,
  ]);
  assert.deepEqual(parseChartRows({ status: "unavailable" }), {
    status: "unavailable",
  });
  assert.equal(
    parseChartRows({
      status: "published",
      documentId: "d",
      publicationId: "p",
    }).publicationId,
    "p",
  );
  assert.throws(() => parseChartRows({ status: "rows" }));
});

test("a refused draw keeps its reason", async () => {
  const client = createManagedClient(
    async () =>
      new Response(
        JSON.stringify({
          error: "Too many rows.",
          code: "too-large-to-draw",
          requestId: "r-1",
          reason: "rows",
          max: 5000,
        }),
        { status: 422, headers: { "content-type": "application/json" } },
      ),
  );
  await assert.rejects(
    client.readChartRows(CHART_DOC, { publicationId: CHART_PUBLICATION }),
    { code: "too-large-to-draw", reason: "rows" },
  );
});

const gap = (reason, count, column = "region") => ({ column, reason, count });

test("rows and cells left out are counted in words, one and many", () => {
  assert.deepEqual(rows.gapWords([]), []);
  assert.deepEqual(
    rows.gapWords([gap("no-date", 1), gap("not-usable", 1, "share")]),
    [
      "1 row of the table cannot be placed and is not drawn.",
      "1 cell holds something this chart cannot use.",
    ],
  );
  assert.deepEqual(
    rows.gapWords([
      gap("no-date", 1),
      gap("no-name", 1),
      gap("name-twice", 1),
      gap("no-parent", 1),
      gap("not-usable", 2, "share"),
      gap("not-usable", 1),
    ]),
    [
      "4 rows of the table cannot be placed and are not drawn.",
      "3 cells hold something this chart cannot use.",
    ],
  );
});

test("each gap is named by its column and reason", () => {
  const chart = {
    data: { columns: [{ key: "share", label: "Share" }, { key: "region" }] },
  };
  assert.deepEqual(
    rows.gapLines([gap("not-usable", 1, "share"), gap("no-parent", 2)], chart),
    [
      "Share: 1 cell the chart cannot use.",
      "region: 2 rows whose parent is missing.",
    ],
  );
});

test("a small picture's line says which version it is and that it is not whole", () => {
  const published = { documentId: "d", publicationId: "p" };
  const gaps = [gap("no-date", 1)];
  const note = (version, more = {}) =>
    rows.tileNote({
      published: version,
      gaps: [],
      omittedColumns: [],
      ...more,
    });
  assert.equal(note(null), null);
  assert.equal(note(published), WORDS.published);
  for (const more of [{ gaps }, { omittedColumns: ["extra"] }]) {
    assert.equal(note(null, more), WORDS.leftOut);
    assert.equal(
      note(published, more),
      "Published version. Some rows or values are left out.",
    );
  }
});

test("no row that can be placed is not an empty table", async () => {
  const shown = await shownFor(rowsAnswer({ soon: 1, later: 2 }), {
    text: DATED_CHART,
  });
  assert.equal(shown.problem, "empty");
  assert.equal(shown.message, WORDS.noneDrawn);
  const none = await shownFor(rowsAnswer({}), { text: DATED_CHART });
  assert.equal(none.message, WORDS.empty);
});

test("a column left out whole is no gap", async () => {
  const { text, answer } = withClosedColumn();
  const shown = await shownFor(answer, { text });
  assert.equal(shown.status, "chart");
  assert.equal(shown.warnings.length, 1);
  assert.deepEqual(shown.omittedColumns, ["extra"]);
  assert.deepEqual(rows.gapLines(shown.gaps, shown.chart), []);
  assert.deepEqual(rows.gapWords(shown.gaps), []);
});

test("a column the route hides closes a chart that needs it", async () => {
  const shown = await shownFor(
    rowsAnswer({ North: 61 }, { hiddenColumns: ["share"] }),
  );
  assert.equal(shown.status, "problem");
  assert.equal(shown.problem, "closed");
});

test("a scene's words never hold an unfilled placeholder", () => {
  const words = (text, title = "Orders on time") =>
    tableChartOutline(
      JSON.stringify({ ...JSON.parse(TABLE_CHART), title, text }),
    ).words;
  const open = { text: "{highest.name} leads." };
  assert.equal(
    words({ description: { text: "Orders by region." }, headline: open }),
    "Orders by region.",
  );
  assert.equal(
    words({ description: open, headline: { text: "Recovered" } }),
    "Recovered",
  );
  assert.equal(words({ description: open, headline: open }), "Orders on time");
});

// ── DG-593: a version in Public that reads a table itself ───────────────────

const PUBLISHED = {
  status: "published",
  documentId: "pub-doc",
  publicationId: CHART_PUBLICATION,
};
const DAY = "2026-11-30T08:00:00.000Z";
/** The rows published with a chart, as the route answers them. */
const fixedRows = (regions) => {
  const { rowsVersion: _rowsVersion, ...answer } = rowsAnswer(regions);
  return { ...answer, asOf: DAY };
};

// Undo: draw the published text with the rows of the first answer, or not at all.
test("a published version that reads a table is drawn from the rows published with it", async () => {
  const client = chartClient(
    (call) => (call === 1 ? PUBLISHED : fixedRows({ Westfold: 40 })),
    TABLE_CHART,
  );
  const shown = await rows.loadShownChart(target(), { client });
  assert.equal(shown.status, "chart");
  assert.deepEqual(shown.chart.data.rows, [["Westfold", 40]]);
  assert.deepEqual(shown.published, {
    documentId: "pub-doc",
    publicationId: CHART_PUBLICATION,
  });
  assert.equal(shown.answer.asOf, DAY);
  assert.deepEqual(
    client.calls.map(({ documentId, shown: version }) => [documentId, version]),
    [
      [CHART_DOC, { revisionId: CHART_REVISION }],
      ["pub-doc", { publicationId: CHART_PUBLICATION }],
    ],
  );
  assert.deepEqual(client.snapshots, [CHART_PUBLICATION]);
});

// Undo: follow every `published` answer.
test("a second published answer is not followed", async () => {
  const client = chartClient(PUBLISHED, TABLE_CHART);
  const shown = await rows.loadShownChart(target(), { client });
  assert.deepEqual(shown, { status: "unavailable" });
  assert.equal(rows.chartRowsWords(shown), WORDS.unavailable);
  assert.equal(client.calls.length, 2);
  assert.equal(client.snapshots.length, 1);
});

test("the published rows keep their own state when they cannot be given", async () => {
  for (const [second, check] of [
    [
      { status: "unavailable" },
      (shown) => assert.deepEqual(shown, { status: "unavailable" }),
    ],
    [
      refusal(422, "too-large-to-draw", "Over 5,000 rows.", "rows"),
      (shown) => assert.equal(shown.problem, "too-many"),
    ],
  ]) {
    const client = chartClient(
      (call) => (call === 1 ? PUBLISHED : second),
      TABLE_CHART,
    );
    check(await rows.loadShownChart(target(), { client }));
    assert.equal(client.calls.length, 2);
  }
});

// Undo: drop a field from `parseChartRows`, or `proposalId` from the client.
test("the client names a request and reads what its answer adds", async () => {
  const paths = [];
  const more = {
    notes: ["Lead in the table is left empty."],
    newerRows: true,
    cannotPublish: null,
  };
  const client = createManagedClient(async (path) => {
    paths.push(path);
    return new Response(JSON.stringify({ ...fixedRows(), ...more }), {
      headers: { "content-type": "application/json" },
    });
  });
  const answer = await client.readChartRows(CHART_DOC, {
    proposalId: CHART_REVISION,
  });
  assert.deepEqual(paths, [
    `/api/v1/charts/${CHART_DOC}/rows?proposalId=${CHART_REVISION}`,
  ]);
  const { asOf, notes, newerRows, cannotPublish } = answer;
  assert.deepEqual(
    { asOf, notes, newerRows, cannotPublish },
    { asOf: DAY, ...more },
  );
  const refusedOn = parseChartRows({
    ...fixedRows(),
    ...more,
    cannotPublish: ["There is nothing to draw."],
  });
  assert.deepEqual(refusedOn.cannotPublish, ["There is nothing to draw."]);
  for (const key of ["notes", "newerRows", "cannotPublish"])
    assert.ok(!(key in parseChartRows(fixedRows())), key);
  assert.deepEqual(parseChartRows({ status: "unavailable", asOf: DAY }), {
    status: "unavailable",
    asOf: DAY,
  });
  for (const wrong of [{ newerRows: 7 }, { asOf: 4 }, { cannotPublish: 1 }])
    assert.throws(() => parseChartRows({ ...fixedRows(), ...wrong }));
});

// Undo: let `parseProposalChartRows` take a document's id or live rows.
test("the client asks for a request's own chart by the request, and takes no document back", async () => {
  const paths = [];
  let body = { ...fixedRows(), cannotPublish: null };
  const client = createManagedClient(async (path) => {
    paths.push(path);
    return new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
    });
  });
  const ask = () => client.readProposalChartRows(CHART_REVISION);
  assert.equal((await ask()).cannotPublish, null);
  assert.deepEqual(paths, [`/api/v1/proposals/${CHART_REVISION}/chart-rows`]);
  body = { status: "unavailable", asOf: DAY };
  assert.deepEqual(await ask(), body);
  for (body of [
    { status: "published", documentId: "d", publicationId: "p" },
    { ...fixedRows(), documentId: CHART_DOC },
    { status: "unavailable", documentId: CHART_DOC },
    rowsAnswer(),
  ])
    await assert.rejects(ask(), JSON.stringify(body));
});

// Undo: take `cannotPublish` without `asOf`, or an empty list of sentences.
test("closed rows say why only together with their day", () => {
  const closed = {
    status: "unavailable",
    asOf: DAY,
    cannotPublish: ["A table changed."],
  };
  assert.deepEqual(parseChartRows(closed), closed);
  const { asOf: _asOf, ...dayless } = closed;
  assert.throws(() => parseChartRows(dayless), undefined, "no day");
  for (const wrong of [null, [], "text", [7]])
    assert.throws(() => parseChartRows({ ...closed, cannotPublish: wrong }));
  for (const more of [{ rows: [] }, { newerRows: true }, { code: "x" }])
    assert.throws(() => parseChartRows({ ...closed, ...more }));
});

// Undo: take `rowsVersion` and `asOf` both as optional, or the three fields of
// a request without `asOf`.
test("rows are live or fixed: exactly one of their version and their day", () => {
  const { asOf, ...neither } = fixedRows();
  assert.equal(asOf, DAY);
  const live = { ...neither, rowsVersion: "7" };
  // The guard asks for the version of live rows and hands it to nobody.
  const { rowsVersion: _version, ...rest } = live;
  assert.deepEqual(parseChartRows(live), rest);
  assert.equal(parseChartRows({ ...neither, asOf }).asOf, DAY);
  assert.throws(() => parseChartRows({ ...live, asOf }), undefined, "both");
  assert.throws(() => parseChartRows(neither), undefined, "neither");
  for (const more of [
    { notes: [] },
    { newerRows: false },
    { cannotPublish: null },
  ]) {
    const [key] = Object.keys(more);
    assert.ok(key in parseChartRows({ ...neither, asOf, ...more }), key);
    assert.throws(() => parseChartRows({ ...live, ...more }), undefined, key);
  }
});
