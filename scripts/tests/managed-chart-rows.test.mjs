// DG-593: GET /api/v1/charts/{documentId}/rows, the rows a chart that reads a
// table is drawn from. Over the real route (routes/table-rows.mjs), the real
// row service (table-row-services.mjs `chartRows`), the real row store
// statement (`readPage`) and the real policy, with a stub transaction that
// answers the statements. What only a database can show (the pages' order,
// filters, rows through links) is in scripts/integration, in
// managed-table-formula.test.mjs and managed-table-publishing.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  tableRowRoutes,
  tableRowsAdapter,
} from "../../server/managed/routes/table-rows.mjs";
import {
  CHART_ROWS_LIMITS,
  createTableRowServices,
} from "../../server/managed/table-row-services.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  readModelRepositories,
  writeGeneration,
} from "../../server/managed/repositories/read-models.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { resolveChart } from "../../src/spec/chart-table-rows.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CHART = id(1);
const TABLE = id(2);
const OTHER = id(3);
const PLACE = id(4);
const CHART_PUB = id(11);
const PLACE_PUB = id(12);
const OTHER_PUB = id(13);
const STORE = id(21);
const ANA = id(31);
const BRUNO = id(32);
const LINKED_ROW = id(41);
const rowId = (n) => id(100000 + n);
// A table's text is parsed once per revision id, so each world has its own.
let made = 0;
const nextId = () => id(900000 + ++made);

const columns = (list) =>
  list.map(([key, type, formula]) => ({
    key,
    type,
    ...(formula ? { formula } : {}),
  }));
const chartText = (edit = () => {}) => {
  const value = {
    chart: 1,
    title: "Revenue by month",
    form: "line",
    data: {
      table: {
        ref: `ws/${TABLE}`,
        columns: columns([
          ["month", "date"],
          ["revenue", "number"],
          ["run", "number", "RUNNING({revenue})"],
        ]),
      },
    },
    encoding: { x: "month", y: "run" },
    parts: [{ id: "chart", kind: "chart" }],
  };
  edit(value);
  return JSON.stringify(value);
};
const ownRows = chartText((value) => {
  value.data = {
    columns: columns([
      ["month", "date"],
      ["revenue", "number"],
    ]),
    rows: [["2026-01", 1]],
  };
  value.encoding.y = "revenue";
});
const TABLE_TEXT = [
  "table: 1",
  "title: Secret suppliers",
  "one: supplier",
  "columns:",
  "  - { key: month, label: Month, type: date }",
  "  - { key: revenue, label: Revenue, type: number }",
  "  - { key: lead, label: Lead, type: person }",
  "  - { key: backup, label: Backup, type: person }",
  "  - { key: note, label: Note, type: text }",
  '  - { key: initial, label: Initial, type: formula, formula: "LEFT({lead}, 1)" }',
  '  - { key: twice, label: Twice, type: formula, formula: "{revenue} * 2" }',
  `  - { key: part, label: Part, type: link, table: ws/${OTHER} }`,
  "  - { key: price, label: Price, type: lookup, via: part, column: price }",
  "views:",
  "  - { id: all, name: Everything, kind: grid }",
  '  - { id: mine, name: Mine, kind: grid, filters: [{ key: lead, op: is, value: "@me" }] }',
  "  - { id: dear, name: Dear, kind: grid, sort: { key: price } }",
  "",
].join("\n");

const monthly = (count) =>
  Array.from({ length: count }, (_, n) => ({
    month: `2026-${String((n % 12) + 1).padStart(2, "0")}-01`,
    revenue: n + 1,
  }));

/**
 * The chart in the team folder (bob reads and writes there), the table it
 * reads beside it, and a table it links to that only restricted-owner opens.
 * With `sharedFacts` a transaction keeps the head it first read of the table
 * until its shared reads are dropped, as facts.mjs does over read-models.mjs.
 */
function world({
  chart = chartText(),
  cells = monthly(3),
  text = TABLE_TEXT,
  facts: edit = () => {},
  texts = {},
  onPage = () => {},
  afterPage = () => {},
  sharedFacts = false,
  ...seams
} = {}) {
  const f = fixture();
  const [chartRevision, tableRevision] = [nextId(), nextId()];
  const document = (documentId, kind, headRevisionId, more = {}) => {
    f.facts.documents[documentId] = {
      ...f.facts.documents.shared,
      id: documentId,
      kind,
      headRevisionId,
      publicationId: null,
      ...more,
    };
    revision(headRevisionId, documentId);
  };
  const revision = (revisionId, documentId) => {
    f.facts.revisions[revisionId] = {
      ...f.facts.revisions.k1,
      id: revisionId,
      documentId,
    };
    (f.facts.history[documentId] ??= []).push(revisionId);
  };
  const publish = (publicationId, documentId, revisionId) => {
    f.facts.documents[documentId].publicationId = publicationId;
    f.facts.publications[publicationId] = {
      ...f.facts.publications.kp,
      id: publicationId,
      documentId,
      revisionId,
      revisionDocumentId: documentId,
      proposalId: `q-${publicationId}`,
    };
    f.facts.proposals[`q-${publicationId}`] = {
      ...f.facts.proposals.kq,
      id: `q-${publicationId}`,
      targetDocumentId: documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: revisionId,
    };
  };
  document(CHART, "chart", chartRevision);
  document(TABLE, "table", tableRevision);
  document(OTHER, "table", nextId(), { folderId: "restricted" });
  const sources = {
    [chartRevision]: chart,
    [tableRevision]: text,
    ...texts,
  };
  edit(f.facts, { document, revision, publish, chartRevision, tableRevision });
  const state = {
    seq: 4,
    head: tableRevision,
    page: 0,
    stored: cells.map((row, n) => ({
      id: rowId(n),
      position: String(n),
      version: 1,
      cells: row,
      updated_by: null,
      updated_at: "2026-12-20T10:00:00.000Z",
    })),
  };
  const statements = [];
  const tx = {
    policyEpoch: 1,
    canWrite: () => false,
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (/SELECT source_bytes FROM revisions/.test(sql)) {
        const found = sources[params[0]];
        return {
          rows: found ? [{ source_bytes: Buffer.from(found) }] : [],
        };
      }
      if (/SELECT id FROM table_stores/.test(sql))
        return { rows: [{ id: STORE }] };
      if (/^SELECT change_seq\b.* FROM table_stores/.test(sql))
        return {
          rows: [
            { change_seq: String(state.seq), row_count: state.stored.length },
          ],
        };
      if (/^SELECT set_config\(/.test(sql)) return { rows: [] };
      if (/SELECT d\.id, d\.head_revision_id AS head/.test(sql))
        return { rows: [{ id: TABLE, head: state.head, shown: null }] };
      if (/SELECT o\.id FROM documents d JOIN documents o/.test(sql))
        return { rows: [] };
      assert.match(sql, /FROM table_rows r/);
      state.page += 1;
      onPage(state);
      const head = { change_seq: String(state.seq), marked: 0 };
      const limit = params.findLast((value) => typeof value === "number");
      const from = state.stored.findIndex((row) => params.includes(row.id)) + 1;
      const rows = state.stored.slice(from, from + limit);
      afterPage(state);
      return {
        rows: (rows.length ? rows : [{ id: null }]).map((row) => ({
          ...head,
          settings_on: true,
          ...row,
        })),
      };
    },
    bounded: async (_ms, fn) => ({ finished: true, value: await fn(tx) }),
    comments: {
      async peopleNames({ ids }) {
        return [
          { id: ANA, displayName: "Ana Lima", email: "ana@example.test" },
          { id: BRUNO, displayName: "Bruno Costa" },
        ].filter((person) => ids.includes(person.id));
      },
    },
  };
  if (sharedFacts)
    readModelRepositories(tx).readModels.withMetadataBudget({
      maxBytes: "1000000",
      repeatable: true,
      shared: true,
    });
  const heads = new Map();
  const tableRows = createTableRowServices({
    context: {
      settings: { tenantId: "T" },
      clock: () => NOW,
      store: {
        read: async (fn) => fn(tx),
        transaction: async () => assert.fail("reading rows never writes"),
      },
      // As facts.mjs: a revision of another document is one that is not there.
      load: async (_tx, _actor, _state, _action, { id, revisionId }) => {
        const revision = f.facts.revisions[revisionId];
        if (revision && revision.documentId !== id)
          throw new StoreError("not-found");
        if (sharedFacts) {
          const generation = writeGeneration(tx);
          assert.notEqual(generation, null);
          if (!heads.has(generation)) heads.set(generation, state.head);
          f.facts.documents[TABLE].headRevisionId = heads.get(generation);
        }
        return f.facts;
      },
      authenticate: async (_tx, actor) => ({ actor, now: NOW }),
      decide: (facts, actor, now, action, resource, operation) =>
        requireDecision(
          evaluatePolicy({ facts, actor, now, action, resource, operation }),
        ),
    },
    cursorCodec: {
      encode: () => assert.fail("a chart answers no cursor"),
      decode: () => assert.fail("a chart takes no cursor"),
    },
    ...seams,
  });
  const actor = (who) => ({
    ...f.actors[who],
    credential: "session",
    sessionId: `session-${who}`,
  });
  return {
    tableRows,
    actor,
    tx,
    state,
    chartRevision,
    pages: () =>
      statements.filter(({ sql }) => /FROM table_rows r/.test(sql)).length,
    read: (given = {}, who = "bob") =>
      tableRows.chartRows({
        actor: actor(who),
        documentId: CHART,
        ...(given.publicationId ? {} : { revisionId: chartRevision }),
        ...given,
      }),
  };
}

/** The raw answer of the route for `query`, as `who`. */
async function get(t, w, query, { who = "bob", chart = CHART } = {}) {
  const match = compileRoutes([tableRowRoutes]);
  const dependencies = {
    tableRows: tableRowsAdapter({ tableRows: w.tableRows }),
    identity: {
      authenticate: async () => w.actor(who),
      authenticateUnsafe: async () => assert.fail("reading never writes"),
    },
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const route = match(requestPath(req.url), req.method);
    if (!route) return fail(404, "no-route", "No route.");
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path: `/api/v1/charts/${chart}/rows${query}`,
        headers: { cookie: "__Host-atlas_session=x" },
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            cache: res.headers["cache-control"],
            text,
            json: JSON.parse(text),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const refused =
  (code, details = {}, name = code) =>
  (error) => {
    assert.equal(error.code, code, name);
    for (const [key, value] of Object.entries(details))
      assert.equal(error.details?.[key], value, key);
    return true;
  };
const using = (...names) =>
  chartText((value) => {
    value.data.table.columns.push(...columns(names));
  });

test("a chart gets the rows of its table, its own columns alone, and is drawn from them", async (t) => {
  const w = world({
    cells: [
      { month: "2026-01-01", revenue: 1, lead: ANA, note: "not for a chart" },
      { month: "2026-02-01", revenue: 2, backup: BRUNO },
      { revenue: 4 },
    ],
  });
  const answer = await get(t, w, `?revisionId=${w.chartRevision}`);
  assert.equal(answer.status, 200, answer.text);
  assert.equal(answer.cache, "no-store");
  assert.deepEqual(answer.json, {
    status: "rows",
    table: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "revenue", label: "Revenue", type: "number" },
      ],
      views: [],
    },
    rows: [
      { cells: { month: "2026-01-01", revenue: 1 } },
      { cells: { month: "2026-02-01", revenue: 2 } },
      { cells: { revenue: 4 } },
    ],
    people: {},
    linkedColumns: {},
    personOrigins: { month: "none", revenue: "none" },
    hiddenColumns: [],
    closedLinks: [],
    leftOut: [],
    leavesForReaders: [],
    rowsVersion: 4,
  });
  const { hiddenColumns: hidden, ...source } = answer.json;
  const drawn = resolveChart(chartText(), { ...source, hidden });
  assert.deepEqual(
    drawn.chart.data.rows.map((row) => row[2]),
    [1, 3],
  );
  assert.deepEqual(drawn.gaps, [
    { column: "month", reason: "no-date", count: 1 },
  ]);
});

test("people are named, and nothing worked out from a person or closed to the reader is answered", async () => {
  const w = world({
    chart: using(
      ["lead", "text"],
      ["initial", "text"],
      ["twice", "number"],
      ["part", "text"],
      ["price", "number"],
      ["note", "text"],
    ),
    cells: [
      {
        month: "2026-01-01",
        revenue: 1,
        lead: ANA,
        backup: BRUNO,
        part: [
          { id: LINKED_ROW, t: "Name from the closed table", p: true },
          { t: "typed" },
        ],
        note: "x".repeat(200),
      },
      {
        month: "2026-02-01",
        revenue: { v: "n/a", bad: true },
        note: "x".repeat(201),
      },
    ],
  });
  const answer = await w.read();
  assert.deepEqual(answer.people, { [ANA]: "Ana Lima" });
  const [first, second] = answer.rows.map((row) => row.cells);
  assert.deepEqual(first, {
    month: "2026-01-01",
    revenue: 1,
    lead: ANA,
    initial: { error: "derived" },
    twice: 2,
    part: [{ text: "typed" }],
    price: { error: "hidden-source" },
    note: "x".repeat(200),
  });
  assert.deepEqual(second.revenue, { error: "not-usable" });
  assert.deepEqual(second.note, { error: "too-long" });
  assert.equal(answer.personOrigins.lead, "person");
  assert.equal(answer.personOrigins.initial, "derived");
  assert.equal(answer.personOrigins.twice, "none");
  assert.deepEqual(answer.hiddenColumns, ["price"]);
  assert.deepEqual(answer.closedLinks, ["part"]);
  const raw = JSON.stringify(answer);
  for (const secret of [BRUNO, LINKED_ROW, "closed table", "example.test"])
    assert.ok(!raw.includes(secret), secret);
});

test("a person without the table gets the answer of a table that does not exist", async (t) => {
  const gone = {
    closed: (facts) => (facts.documents[TABLE].folderId = "restricted"),
    missing: (facts) => delete facts.documents[TABLE],
    trashed: (facts) => (facts.documents[TABLE].deletedAt = NOW - 1),
    "no table": (facts) => (facts.documents[TABLE].kind = "diagram"),
  };
  for (const [name, edit] of Object.entries(gone)) {
    const w = world({ facts: edit });
    const answer = await get(t, w, `?revisionId=${w.chartRevision}`);
    assert.equal(answer.status, 200, name);
    assert.equal(answer.text, '{"status":"unavailable"}', name);
    assert.equal(w.pages(), 0, name);
    // The chart in Public, where it holds its own rows; one that reads the
    // table as well is no help.
    for (const [published, expected] of [
      [
        ownRows,
        { status: "published", documentId: CHART, publicationId: CHART_PUB },
      ],
      [chartText(), { status: "unavailable" }],
    ]) {
      const revisionId = nextId();
      const again = world({
        facts: (facts, { revision, publish }) => {
          edit(facts);
          revision(revisionId, CHART);
          publish(CHART_PUB, CHART, revisionId);
        },
        texts: { [revisionId]: published },
      });
      assert.deepEqual(await again.read(), expected, name);
      assert.deepEqual(
        await again.read({ publicationId: CHART_PUB }).catch((e) => e.code),
        published === ownRows ? "invalid-input" : expected,
        name,
      );
    }
  }
});

test("the version in Public of a draft is offered only to who may read it", async () => {
  for (const [folderId, expected] of [
    [
      "team",
      { status: "published", documentId: PLACE, publicationId: PLACE_PUB },
    ],
    ["restricted", { status: "unavailable" }],
  ]) {
    const revisionId = nextId();
    const w = world({
      facts: (facts, { document, publish }) => {
        delete facts.documents[TABLE];
        document(PLACE, "chart", revisionId, { folderId });
        publish(PLACE_PUB, PLACE, revisionId);
        facts.documents[CHART].publishedAs = PLACE;
      },
      texts: { [revisionId]: ownRows },
    });
    assert.deepEqual(await w.read(), expected, folderId);
  }
});

test("the version asked for is decided first, and its stored text names the table", async (t) => {
  const revisionId = nextId();
  const w = world({
    facts: (_facts, { document, publish }) => {
      document(PLACE, "chart", revisionId);
      publish(OTHER_PUB, PLACE, revisionId);
    },
    texts: { [revisionId]: chartText() },
  });
  for (const [name, given, who] of [
    ["no right on the chart", {}, "restricted-owner"],
    ["a reader of publications, a draft", {}, "alice"],
    ["a publication of another chart", { publicationId: OTHER_PUB }],
    ["a revision of another chart", { revisionId }],
    ["a table", { documentId: TABLE, revisionId: w.state.head }],
  ])
    await assert.rejects(w.read(given, who), refused("not-found", {}, name));
  assert.equal(w.pages(), 0);
  // A reader of Public names the publication; the same version as a revision
  // belongs to the history, which is for those who may author.
  const shown = world({
    facts: (_facts, { publish, chartRevision }) =>
      publish(CHART_PUB, CHART, chartRevision),
  });
  await assert.rejects(shown.read({}, "alice"), refused("not-found"));
  assert.equal(
    (await shown.read({ publicationId: CHART_PUB }, "alice")).status,
    "unavailable",
  );
  assert.equal((await shown.read()).status, "rows");
  const version = `revisionId=${w.chartRevision}`;
  for (const query of [
    "",
    `?${version}&publicationId=${OTHER_PUB}`,
    `?${version}&table=${OTHER}`,
    "?revisionId=draft",
  ]) {
    const { status, json } = await get(t, w, query);
    assert.deepEqual([status, json.code], [400, "invalid-request"], query);
  }
  const own = world({ chart: ownRows });
  await assert.rejects(
    own.read(),
    refused("invalid-input", { reason: "no-table" }),
  );
});

test("a chart gets 5,000 rows or is refused, never a part of them", async (t) => {
  const { rows: max } = CHART_ROWS_LIMITS;
  const whole = world({ cells: monthly(max) });
  const answer = await whole.read();
  assert.equal(answer.rows.length, max);
  assert.deepEqual(
    answer.rows.map((row) => row.cells.revenue),
    monthly(max).map((row) => row.revenue),
  );
  const more = world({ cells: monthly(max + 1) });
  const refusal = await get(t, more, `?revisionId=${more.chartRevision}`);
  assert.equal(refusal.status, 422);
  const { code, reason, max: most } = refusal.json;
  assert.deepEqual([code, reason, most], ["too-large-to-draw", "rows", max]);
  assert.equal(refusal.json.rows, undefined);
  assert.match(refusal.json.error, /5,000 rows/);
});

test("a read that takes too long is refused, between two pages and within one", async (t) => {
  let now = 0;
  const slow = world({
    cells: monthly(500),
    chartClock: () => now,
    beforeChartPage: () => (now += 900),
  });
  const refusal = await get(t, slow, `?revisionId=${slow.chartRevision}`);
  assert.equal(refusal.status, 422);
  assert.deepEqual(
    [refusal.json.code, refusal.json.reason],
    ["too-large-to-draw", "time"],
  );
  const stopped = world();
  let bound;
  stopped.tx.bounded = async (ms) => ((bound = ms), { finished: false });
  await assert.rejects(
    stopped.read(),
    refused("too-large-to-draw", { reason: "time" }),
  );
  assert.ok(bound > 0 && bound <= CHART_ROWS_LIMITS.timeMs);
});

test("rows that change between two pages are read once more, then refused", async (t) => {
  const cells = monthly(250);
  const once = world({
    cells,
    onPage: (state) => {
      if (state.page === 2) state.seq += 1;
    },
  });
  const answer = await once.read();
  assert.equal(answer.rowsVersion, 5);
  assert.equal(answer.rows.length, 250);
  assert.equal(once.pages(), 4);
  const always = world({ cells, onPage: (state) => (state.seq += 1) });
  await assert.rejects(always.read(), refused("transaction-retry-required"));
  assert.equal(always.pages(), 4);
  const refusal = await get(t, always, `?revisionId=${always.chartRevision}`);
  assert.deepEqual(
    [refusal.status, refusal.json.code],
    [503, "service-unavailable"],
  );
  // The definition changed: the sequence of the rows does not say so.
  const redefined = world({ onPage: (state) => (state.head = nextId()) });
  await assert.rejects(redefined.read(), refused("transaction-retry-required"));
  assert.equal(redefined.pages(), 2);
});

// The formulas read the table's rows before its pages and after them.
for (const [name, seams] of Object.entries({
  "before the first page": (write) => ({ beforeChartPage: write }),
  "after the only page": (write) => ({ afterPage: write }),
}))
  test(`a write ${name} is a change of the table too`, async () => {
    const times = (most) => {
      let count = 0;
      const w = world(
        seams(() => {
          if (count++ < most) w.state.seq += 1;
        }),
      );
      return w;
    };
    const once = times(1);
    const answer = await once.read();
    assert.equal(answer.rowsVersion, 5);
    assert.equal(answer.rows.length, 3);
    assert.equal(once.pages(), 2);
    const always = times(Infinity);
    await assert.rejects(always.read(), refused("transaction-retry-required"));
    assert.equal(always.pages(), 2);
  });

test("a row that leaves a published copy is a change, though its number stays", async () => {
  const leaving = (most) => {
    let count = 0;
    return world({
      cells: monthly(5),
      afterPage: (state) => {
        if (count++ < most) state.stored.pop();
      },
    });
  };
  const once = leaving(1);
  const answer = await once.read();
  assert.equal(answer.rows.length, 4);
  assert.equal(answer.rowsVersion, 4);
  assert.equal(once.pages(), 2);
  const always = leaving(Infinity);
  await assert.rejects(always.read(), refused("transaction-retry-required"));
  assert.equal(always.pages(), 2);
});

test("a definition that changes once is read afresh, not from the facts of the first read", async () => {
  const second = nextId();
  const w = world({
    facts: (_facts, { revision }) => revision(second, TABLE),
    texts: { [second]: TABLE_TEXT.replace("label: Revenue", "label: Sales") },
    onPage: (state) => (state.head = second),
    sharedFacts: true,
  });
  const answer = await w.read();
  assert.equal(w.pages(), 2);
  assert.deepEqual(
    answer.table.columns.map(({ label }) => label),
    ["Month", "Sales"],
  );
  assert.equal(answer.rows.length, 3);
});

test("a formula the database cannot work out is worked out here instead", async () => {
  let failed = 0;
  const w = world({
    onPage: () => {
      if (failed++) return;
      throw Object.assign(new Error("out of range"), { code: "22003" });
    },
  });
  assert.equal((await w.read()).rows.length, 3);
  assert.equal(failed, 2);
});

test("the chart's view keeps the rows: a view that is gone answers none, a closed column refuses", async () => {
  const through = (view) =>
    world({ chart: chartText((value) => (value.data.table.view = view)) });
  const all = await through("all").read();
  assert.deepEqual(all.table.views, [{ id: "all", name: "Everything" }]);
  assert.equal(all.rows.length, 3);
  const gone = through("gone");
  const answer = await gone.read();
  assert.deepEqual([answer.table.views, answer.rows], [[], []]);
  assert.equal(gone.pages(), 0);
  const resolved = resolveChart(
    chartText((value) => (value.data.table.view = "gone")),
    answer,
  );
  assert.equal(resolved.state, "chart");
  // "@me" is the reader; the fixture's bob is no person, so no row is his.
  const mine = through("mine");
  assert.deepEqual((await mine.read()).rows, []);
  assert.equal(mine.pages(), 0);
  await assert.rejects(
    through("dear").read(),
    refused("hidden-source", { key: "price" }),
  );
});
