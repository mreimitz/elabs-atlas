// DG-593: GET /api/v1/charts/{documentId}/rows, the rows a chart that reads a
// table is drawn from. Over the real route (routes/table-rows.mjs), the real
// row service (table-row-services.mjs `chartRows`), the real row store
// statement (`readPage`) and the real policy, with a stub transaction that
// answers the statements. What only a database can show (the pages' order,
// filters, rows through links) is in scripts/integration, in
// managed-table-formula.test.mjs and managed-table-publishing.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, request } from "node:http";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  chartRowsQuery,
  tableRowRoutes,
  tableRowsAdapter,
} from "../../server/managed/routes/table-rows.mjs";
import {
  CHART_ROWS_LIMITS,
  createTableRowServices,
} from "../../server/managed/table-row-services.mjs";
import { blockingChartChecks } from "../../server/managed/chart-publish-checks.mjs";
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
const REQUEST = id(51);
const COPY = id(61);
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

const DAY = "2026-11-30T08:00:00.000Z";
const hashOf = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** What the month of TABLE_TEXT works out, as a copy keeps it (`meaningOf` in table-publishing.mjs). */
const MONTH_MEANS = hashOf([
  JSON.stringify(["date", null, null, null, null, null, null, false]),
  null,
]);
/** A fixed copy of the table's rows, of the publication or the request it is given. */
const fixedCopy = (more = {}) => ({
  storeId: COPY,
  table: TABLE,
  view: null,
  chart: CHART,
  publicationId: null,
  proposalId: null,
  title: "Secret suppliers",
  columns: [
    { key: "month", label: "Month", type: "date" },
    { key: "revenue", label: "Revenue", type: "number" },
  ],
  rows: [
    { month: "2026-01-01", revenue: 10 },
    { month: "2026-02-01", revenue: 20 },
  ],
  notes: [],
  seq: "4",
  chartRevisionId: null,
  ...more,
});
/** The rows a statement about fixed copies gets, or null for another statement. */
function copyStatement(copies, state, sql, params) {
  const shownColumns = (copy) => ({
    documentId: copy.table,
    title: copy.title,
    columns: copy.columns,
    asOf: DAY,
    taken: {
      chartRevisionId: copy.chartRevisionId,
      seqs: { [STORE]: copy.seq },
      behind: {},
      erased: {},
      published: {},
      notes: copy.notes,
      used: [{ documentId: TABLE, column: "month", meaning: MONTH_MEANS }],
      readBack: false,
    },
  });
  const found = (keep) =>
    copies.filter(keep).map((copy) => ({
      id: copy.storeId,
      shown_columns: shownColumns(copy),
      created_at: DAY,
      source_document_id: copy.table,
      source_view: copy.view,
      taken: shownColumns(copy).taken,
    }));
  if (/FROM publications p JOIN table_stores s/.test(sql))
    return found(
      (copy) =>
        copy.publicationId === params[0] &&
        copy.table === params[1] &&
        copy.view === params[3],
    );
  if (/^SELECT s\.source_document_id, s\.source_view/.test(sql))
    return found(
      (copy) => copy.proposalId === params[0] && copy.chart === params[1],
    );
  if (/^SELECT s\.id, s\.shown_columns/.test(sql))
    return found(
      (copy) =>
        copy.proposalId === params[0] &&
        copy.chart === params[1] &&
        copy.table === params[2] &&
        copy.view === params[4],
    );
  if (/^SELECT id, source_document_id, shown_columns/.test(sql))
    return found((copy) => params[0].includes(copy.storeId));
  if (/FROM table_stores s LEFT JOIN table_rows r/.test(sql)) {
    const copy = copies.find(({ storeId }) => storeId === params[0]);
    if (!copy) return [];
    const rows = copy.rows
      .filter((row) => !(row.private && /NOT r\.private_answer/.test(sql)))
      .slice(0, params[2] ?? undefined)
      .map(({ private: _private, ...cells }, n) => ({ id: rowId(n), cells }));
    return rows.length ? rows : [{ id: null, cells: null }];
  }
  // `newerRows`: a table that is gone, and the change numbers now.
  if (/^SELECT id, version, published_as/.test(sql)) return [];
  if (/^SELECT id, change_seq::text AS seq/.test(sql))
    return [{ id: STORE, seq: String(state.seq) }];
  return null;
}

/**
 * The chart in the team folder (bob reads and writes there), the table it
 * reads beside it, and a table it links to that only restricted-owner opens.
 * With `sharedFacts` a transaction keeps the head it first read of the table
 * until its shared reads are dropped, as facts.mjs does over read-models.mjs.
 * `copies` are the fixed copies there are (`fixedCopy`).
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
  copies = [],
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
      const fixed = copyStatement(copies, state, sql, params);
      if (fixed) return { rows: fixed };
      // `copiesStillGo`: the tables behind a copy, and their definitions now.
      if (/^SELECT id, deleted_at IS NOT NULL AS in_trash/.test(sql))
        return {
          rows: params[0].flatMap((id) => {
            const found = f.facts.documents[id];
            return found ? [{ id, in_trash: Boolean(found.deletedAt) }] : [];
          }),
        };
      if (/^WITH root AS \(SELECT COALESCE\(published_as, id\)/.test(sql))
        return {
          rows: [
            {
              document_id: TABLE,
              revision_id: state.head,
              revision_document_id: TABLE,
            },
          ],
        };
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
    statements,
    facts: f.facts,
    /** The copies of requests were taken for the chart's version as it was made. */
    setCopyVersion: () => {
      for (const copy of copies)
        if (copy.proposalId) copy.chartRevisionId = chartRevision;
    },
    chartRevision,
    pages: () =>
      statements.filter(({ sql }) => /FROM table_rows r/.test(sql)).length,
    read: (given = {}, who = "bob") =>
      tableRows.chartRows({
        actor: actor(who),
        documentId: CHART,
        ...(given.publicationId || given.proposalId
          ? {}
          : { revisionId: chartRevision }),
        ...given,
        // As the route hands them in.
        publishChecks: blockingChartChecks,
      }),
  };
}

/** The raw answer of the route for `query`, as `who`; of another route with its `path`. */
async function get(
  t,
  w,
  query,
  { who = "bob", chart = CHART, path = `/api/v1/charts/${chart}/rows` } = {},
) {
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
        path: `${path}${query}`,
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
            head: [
              `${res.statusCode} ${res.statusMessage}`,
              ...res.rawHeaders,
            ].join("\n"),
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

// ── DG-593: a published chart, and the chart of a request ───────────────────

/** What takes the table from a person, or takes the table away. */
const WITHOUT_TABLE = {
  closed: (facts) => (facts.documents[TABLE].folderId = "restricted"),
  trashed: (facts) => (facts.documents[TABLE].deletedAt = NOW - 1),
  gone: (facts) => delete facts.documents[TABLE],
};
/** A world whose chart is published with `copies`; its live table holds other rows. */
const publishedWorld = ({ facts: edit = () => {}, copies, ...more } = {}) =>
  world({
    copies: copies ?? [fixedCopy({ publicationId: CHART_PUB })],
    facts: (facts, tools) => {
      tools.publish(CHART_PUB, CHART, tools.chartRevision);
      edit(facts, tools);
    },
    ...more,
  });
/** No statement asked the table itself: not its store, its definition or its rows. */
const tableUntouched = (w, name) => {
  assert.equal(w.pages(), 0, name);
  for (const { sql, params } of w.statements) {
    assert.doesNotMatch(sql, /SELECT id FROM table_stores/, name);
    assert.ok(!params.includes(w.state.head), name);
  }
};
const revenues = (answer) => answer.rows.map(({ cells }) => cells.revenue);
/** Nothing in `answer` says how the copy was taken, which one it is or how much changed. */
const tellsNoNumber = (answer) => {
  const raw = JSON.stringify(answer);
  for (const secret of [
    ...["taken", "seqs", "seq", "behind", "erased", "readBack", "meaning"],
    ...["rowsVersion", "chartRevisionId", "storeId", "Secret suppliers"],
    ...[COPY, STORE, REQUEST, TABLE],
  ])
    assert.ok(!raw.includes(secret), secret);
};

// Undo: read the live table for a publication, for everyone or for who may open it.
test("a published chart is answered from its fixed rows, for everyone alike", async () => {
  const expected = {
    status: "rows",
    table: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "revenue", label: "Revenue", type: "number" },
      ],
      views: [],
    },
    rows: [
      { cells: { month: "2026-01-01", revenue: 10 } },
      { cells: { month: "2026-02-01", revenue: 20 } },
    ],
    people: {},
    linkedColumns: {},
    personOrigins: { month: "none", revenue: "none" },
    hiddenColumns: [],
    closedLinks: [],
    leftOut: [],
    leavesForReaders: [],
    asOf: DAY,
  };
  const open = { open: () => {} };
  for (const [name, edit] of Object.entries({ ...open, ...WITHOUT_TABLE }))
    // bob opens the table, alice reads publications alone.
    for (const who of ["bob", "alice"]) {
      const w = publishedWorld({ facts: edit });
      const answer = await w.read({ publicationId: CHART_PUB }, who);
      assert.deepEqual(answer, expected, `${name}, ${who}`);
      tableUntouched(w, `${name}, ${who}`);
      tellsNoNumber(answer);
    }
  const { hiddenColumns: hidden, ...source } = expected;
  const drawn = resolveChart(chartText(), { ...source, hidden });
  assert.deepEqual(
    drawn.chart.data.rows.map((row) => row[2]),
    [10, 30],
  );
});

// Undo: fall back to the live table where there is no copy.
test("a publication without its copy has no rows, also for who may open the table", async () => {
  for (const copies of [
    [],
    // Of another publication, another table or another view.
    [fixedCopy({ publicationId: OTHER_PUB })],
    [fixedCopy({ publicationId: CHART_PUB, table: OTHER })],
    [fixedCopy({ publicationId: CHART_PUB, view: "all" })],
    // Of a request that waits.
    [fixedCopy({ proposalId: REQUEST })],
  ]) {
    const w = publishedWorld({ copies });
    assert.deepEqual(await w.read({ publicationId: CHART_PUB }), {
      status: "unavailable",
    });
    tableUntouched(w);
  }
});

// Undo: look the copy up before the right on the publication is decided.
test("the right on the publication is decided before its copy is looked up", async () => {
  const w = publishedWorld({
    facts: (facts) => (facts.documents[CHART].folderId = "restricted"),
  });
  const refusals = [];
  for (const publicationId of [CHART_PUB, id(99)])
    await assert.rejects(w.read({ publicationId }, "alice"), (error) => {
      refusals.push([error.code, error.message, error.details]);
      return error.code === "not-found";
    });
  assert.deepEqual(refusals[0], refusals[1]);
  assert.deepEqual(w.statements, []);
});

test("each publication answers its own copy, an older one too", async () => {
  const before = nextId();
  const w = publishedWorld({
    facts: (facts, { revision, publish, chartRevision }) => {
      revision(before, CHART);
      publish(OTHER_PUB, CHART, before);
      publish(CHART_PUB, CHART, chartRevision);
    },
    texts: { [before]: chartText() },
    copies: [
      fixedCopy({ publicationId: CHART_PUB }),
      fixedCopy({
        storeId: id(62),
        publicationId: OTHER_PUB,
        rows: [{ month: "2025-01-01", revenue: 7 }],
      }),
    ],
  });
  assert.deepEqual(
    revenues(await w.read({ publicationId: CHART_PUB })),
    [10, 20],
  );
  assert.deepEqual(revenues(await w.read({ publicationId: OTHER_PUB })), [7]);
});

// Undo: leave out the copy in `chartWithoutTable`.
test("without the table a saved version leads to the published one that has a copy", async () => {
  for (const [name, edit] of Object.entries(WITHOUT_TABLE)) {
    const w = publishedWorld({ facts: edit });
    assert.deepEqual(
      await w.read(),
      { status: "published", documentId: CHART, publicationId: CHART_PUB },
      name,
    );
    assert.equal(w.pages(), 0, name);
    const none = publishedWorld({ facts: edit, copies: [] });
    assert.deepEqual(await none.read(), { status: "unavailable" }, name);
  }
});

test("a copy's cells are answered as the live ones, its people by their name now", async () => {
  const w = publishedWorld({
    chart: using(["lead", "text"], ["note", "text"], ["part", "text"]),
    copies: [
      fixedCopy({
        publicationId: CHART_PUB,
        columns: [
          ...fixedCopy().columns,
          { key: "lead", label: "Lead", type: "person" },
          { key: "note", label: "Note", type: "text" },
          { key: "part", type: "text" },
          { key: "backup", label: "Backup", type: "person" },
        ],
        rows: [
          {
            month: "2026-01-01",
            revenue: 10,
            lead: ANA,
            note: "x".repeat(200),
            part: "North, South",
            backup: BRUNO,
          },
          { month: "2026-02-01", note: "x".repeat(201) },
        ],
      }),
    ],
  });
  const answer = await w.read({ publicationId: CHART_PUB });
  assert.deepEqual(answer.rows, [
    {
      cells: {
        month: "2026-01-01",
        revenue: 10,
        lead: ANA,
        note: "x".repeat(200),
        part: "North, South",
      },
    },
    { cells: { month: "2026-02-01", note: { error: "too-long" } } },
  ]);
  assert.deepEqual(answer.people, { [ANA]: "Ana Lima" });
  assert.equal(answer.personOrigins.lead, "person");
  assert.equal(answer.personOrigins.part, "none");
  assert.deepEqual(answer.table.columns.at(-1), {
    key: "part",
    label: "part",
    type: "text",
  });
  // A column the chart does not use is in no part of the answer.
  assert.doesNotMatch(JSON.stringify(answer), new RegExp(`${BRUNO}|ackup`));
});

test("the view of a copy is answered by its id", async () => {
  const w = publishedWorld({
    chart: chartText((value) => (value.data.table.view = "all")),
    copies: [fixedCopy({ publicationId: CHART_PUB, view: "all" })],
  });
  const answer = await w.read({ publicationId: CHART_PUB });
  assert.deepEqual(answer.table.views, [{ id: "all", name: "all" }]);
  assert.equal(
    resolveChart(
      chartText((value) => (value.data.table.view = "all")),
      answer,
    ).state,
    "ready",
  );
});

// Undo: leave `NOT r.private_answer` out of `readCopyRows`.
test("a private answer in a copy is never answered", async () => {
  const rows = [
    { month: "2026-01-01", revenue: 10 },
    { month: "2026-02-01", revenue: 666, private: true },
  ];
  const w = publishedWorld({
    copies: [fixedCopy({ publicationId: CHART_PUB, rows })],
  });
  const shown = await w.read({ publicationId: CHART_PUB });
  assert.deepEqual(revenues(shown), [10]);
  const review = await requestWorld({ copy: { rows } }).read(asked, "dana");
  assert.deepEqual(revenues(review), [10]);
});

test("a copy has the live read's limits: 5,000 rows or none, and its time", async (t) => {
  const { rows: max } = CHART_ROWS_LIMITS;
  const holding = (count) =>
    publishedWorld({
      copies: [fixedCopy({ publicationId: CHART_PUB, rows: monthly(count) })],
    });
  const whole = await holding(max).read({ publicationId: CHART_PUB });
  assert.equal(whole.rows.length, max);
  const refusal = await get(t, holding(max + 1), `?publicationId=${CHART_PUB}`);
  assert.deepEqual(
    [refusal.status, refusal.json.code, refusal.json.reason, refusal.json.max],
    [422, "too-large-to-draw", "rows", max],
  );
  assert.equal(refusal.json.rows, undefined);
  const slow = holding(1);
  slow.tx.bounded = async (ms) => {
    assert.equal(ms, CHART_ROWS_LIMITS.timeMs);
    return { finished: false };
  };
  await assert.rejects(
    slow.read({ publicationId: CHART_PUB }),
    refused("too-large-to-draw", { reason: "time" }),
  );
});

/** A pie of a running total: without its first row a slice is negative. */
const pie = chartText((value) => {
  value.form = "pie";
  value.data.table.columns[0].type = "text";
  value.encoding = { x: "month", y: "run" };
});
const PIE_ROWS = [
  { month: "North", revenue: 10 },
  { month: "South", revenue: -5 },
  { month: "West", revenue: 3 },
];
const PIE_COLUMNS = [
  { key: "month", label: "Month", type: "text" },
  { key: "revenue", label: "Revenue", type: "number" },
];

// Undo: run the publishing check on reading and answer `unavailable` when it refuses.
test("no publishing check runs on reading: a copy that fails one is still answered", async () => {
  for (const [name, rows] of [
    ["without rows", []],
    ["without values", [{ month: "North" }, { month: "South" }]],
    ["a pie that lost its first row", PIE_ROWS.slice(1)],
  ]) {
    const w = publishedWorld({
      chart: pie,
      copies: [
        fixedCopy({ publicationId: CHART_PUB, columns: PIE_COLUMNS, rows }),
      ],
    });
    const answer = await w.read({ publicationId: CHART_PUB }, "alice");
    assert.equal(answer.status, "rows", name);
    assert.deepEqual(
      answer.rows.map(({ cells }) => cells),
      rows,
      name,
    );
    assert.ok(!("cannotPublish" in answer), name);
  }
});

/** The request of bob's chart, as the policy reads it. */
function waiting(more = {}) {
  return (facts, { chartRevision }) => {
    Object.assign(facts.revisions[chartRevision], {
      actorId: "bob",
      reviewTargetId: CHART,
    });
    facts.proposals[REQUEST] = {
      ...facts.proposals.kq,
      id: REQUEST,
      targetDocumentId: CHART,
      submittedDocumentId: CHART,
      submittedRevisionId: chartRevision,
      authorId: "bob",
      status: "submitted",
      expectedPublicationId: null,
      ...more,
    };
  };
}
/** A world with that request and its copy; `edit` changes the facts after. */
function requestWorld({ edit = () => {}, copy = {}, request, ...more } = {}) {
  const w = world({
    copies: [fixedCopy({ proposalId: REQUEST, ...copy })],
    facts: (facts, tools) => {
      waiting(request)(facts, tools);
      edit(facts, tools);
    },
    ...more,
  });
  w.setCopyVersion();
  return w;
}
const asked = { proposalId: REQUEST };

const SENTENCE =
  "A table behind this request has changed since it was sent. Send it again.";
/** The one answer, byte for byte, when a table behind the request changed. */
const CLOSED = JSON.stringify({
  status: "unavailable",
  asOf: DAY,
  cannotPublish: [SENTENCE],
});
const readsClosed = (answer, name) =>
  assert.equal(JSON.stringify(answer), CLOSED, name);
/** A table that is only closed to a person, and the two ways it is not there at all. */
const { closed: CLOSED_TO_THEM, ...NOT_THERE } = WITHOUT_TABLE;

// Undo: answer `newerRows`, `notes` or the rows only to who may open the table.
test("a reviewer gets the rows the request holds, also of a table closed to them", async () => {
  for (const [name, edit] of Object.entries({
    open: () => {},
    closed: CLOSED_TO_THEM,
  })) {
    const w = requestWorld({ edit });
    const answer = await w.read(asked, "dana");
    assert.deepEqual(revenues(answer), [10, 20], name);
    assert.equal(answer.asOf, DAY, name);
    assert.deepEqual(
      [answer.notes, answer.newerRows, answer.cannotPublish],
      [[], false, null],
      name,
    );
    assert.equal(w.pages(), 0, name);
    tellsNoNumber(answer);
  }
});

// Undo: answer a request's rows without asking `copiesStillGo`.
test("a table in the Trash or gone closes the rows for the reviewer", async () => {
  for (const [name, edit] of Object.entries(NOT_THERE)) {
    const w = requestWorld({ edit });
    readsClosed(await w.read(asked, "dana"), name);
    assert.equal(rowsAsked(w), 0, name);
  }
  // The same for a column that became internal, or works out something else.
  for (const [name, from, to] of [
    ["internal", "label: Month,", "label: Month, internal: true,"],
    ["changed", "label: Month, type: date", "label: Month, type: text"],
    ["gone", "  - { key: month, label: Month, type: date }\n", ""],
  ]) {
    assert.ok(TABLE_TEXT.includes(from), name);
    const w = requestWorld({ text: TABLE_TEXT.replace(from, to) });
    for (const who of ["dana", "bob"])
      readsClosed(await w.read(asked, who), `${name}, ${who}`);
  }
});

/** How often the rows of a copy were asked for. */
const rowsAsked = (w) =>
  w.statements.filter(({ sql }) =>
    /FROM table_stores s LEFT JOIN table_rows r/.test(sql),
  ).length;
/** A seam for `copiesStillGo` that counts, and answers what `answer(storeId)` does. */
function stillGo(answer) {
  const asks = [];
  return {
    asks,
    copiesStillGo: async (_tx, { storeIds }) => {
      asks.push(storeIds);
      return answer(...storeIds);
    },
  };
}
const CODES = [
  "copy-missing",
  "table-gone",
  "table-in-trash",
  "table-not-readable",
  "column-internal",
  "column-whole-table-value",
  "column-gone",
  "column-changed",
  "source-left-public",
];

// Undo: close the rows for the known codes alone; or answer the code, the
// table's columns or the rows with the sentence.
test("every code closes the rows with one answer, for who would read them", async () => {
  const seen = new Set();
  for (const code of [...CODES, "a-code-nobody-knows-yet", "", 0, false])
    for (const [who, status] of [
      ["dana", "submitted"],
      ["bob", "submitted"],
      ["bob", "changes-requested"],
    ]) {
      const { asks, copiesStillGo } = stillGo(
        (storeId) => new Map([[storeId, code]]),
      );
      const w = requestWorld({ request: { status }, copiesStillGo });
      const answer = JSON.stringify(await w.read(asked, who));
      assert.equal(answer, CLOSED, `${code}, ${who}, ${status}`);
      assert.deepEqual(asks, [[COPY]]);
      assert.equal(rowsAsked(w), 0);
      if (code) assert.ok(!answer.includes(code), code);
      for (const word of ["onth", "evenue", "2026-01", "10", "20", "Secret"])
        assert.ok(!answer.replace(DAY, "").includes(word), word);
      seen.add(answer);
    }
  assert.equal(seen.size, 1);
});

// Undo: take an answer without this copy as a yes.
test("a copy that is missing in the answer closes the rows", async () => {
  for (const found of [new Map(), new Map([[id(62), null]])])
    readsClosed(await requestWorld(stillGo(() => found)).read(asked, "dana"));
});

// Undo: let the error through, ask the database again after it, keep it from
// the server's log, or log its words.
test("a question that fails closes the rows, and nothing is asked after it", async (t) => {
  for (const [error, code] of [
    [new TypeError("column month of Secret suppliers"), "unexpected"],
    [new StoreError("store-unavailable"), "store-unavailable"],
    [new StoreError("not-found"), "not-found"],
  ]) {
    let before;
    const logged = [];
    const w = requestWorld({
      logger: (event) => logged.push(event),
      copiesStillGo: async () => {
        before = w.statements.length;
        throw error;
      },
    });
    const answer = await get(t, w, `?proposalId=${REQUEST}`, { who: "dana" });
    assert.equal(answer.status, 200, answer.text);
    assert.equal(answer.text.trim(), CLOSED);
    assert.equal(w.statements.length, before);
    assert.deepEqual(logged, [
      {
        event: "chart-rows-recheck-failed",
        storeId: COPY,
        code,
        name: error.name,
      },
    ]);
  }
  // A no is an answer, not a failure: nothing is logged.
  const quiet = [];
  const no = requestWorld({
    logger: (event) => quiet.push(event),
    copiesStillGo: async () => new Map([[COPY, "column-internal"]]),
  });
  readsClosed(await no.read(asked, "dana"));
  assert.deepEqual(quiet, []);
  // A copy that cannot be looked up is no answer about it: that error stays.
  const w = requestWorld();
  w.tx.bounded = async () => {
    throw new StoreError("store-unavailable");
  };
  await assert.rejects(w.read(asked, "dana"), refused("store-unavailable"));
});

// Undo: answer `too-large-to-draw` for it; or read the rows after a late yes.
test("a question that is not finished in time closes the rows", async () => {
  // The database stops it: `bounded` takes the statement back.
  let before;
  const late = new Error("statement timeout");
  const w = requestWorld({
    copiesStillGo: async () => {
      before = w.statements.length;
      throw late;
    },
  });
  w.tx.bounded = async (ms, fn) => {
    assert.equal(ms, CHART_ROWS_LIMITS.timeMs);
    return fn(w.tx).then(
      (value) => ({ finished: true, value }),
      (error) => {
        assert.equal(error, late);
        return { finished: false };
      },
    );
  };
  readsClosed(await w.read(asked, "dana"));
  assert.equal(w.statements.length, before);
  // Many quick statements that take too long together: a yes that is too late.
  for (const [ms, inTime] of [
    [CHART_ROWS_LIMITS.timeMs - 1, true],
    [CHART_ROWS_LIMITS.timeMs, false],
  ]) {
    let now = 5000;
    const slow = requestWorld({
      chartClock: () => now,
      ...stillGo((storeId) => {
        now += ms;
        return new Map([[storeId, null]]);
      }),
    });
    const answer = await slow.read(asked, "dana");
    if (inTime) assert.deepEqual(revenues(answer), [10, 20]);
    else readsClosed(answer);
    assert.equal(rowsAsked(slow), inTime ? 1 : 0);
  }
  // Rows that take too long after a yes stay what they were.
  const rowsLate = requestWorld();
  rowsLate.tx.bounded = async (_ms, fn) => {
    await fn(rowsLate.tx);
    return { finished: false };
  };
  await assert.rejects(
    rowsLate.read(asked, "dana"),
    refused("too-large-to-draw", { reason: "time" }),
  );
});

// Undo: ask before the author without the table is answered.
test("an author without the table gets the day alone, and nothing is asked", async () => {
  for (const status of ["submitted", "changes-requested"])
    for (const [name, edit] of Object.entries(WITHOUT_TABLE))
      for (const code of [null, ...CODES]) {
        const { asks, copiesStillGo } = stillGo(
          (storeId) => new Map([[storeId, code]]),
        );
        const w = requestWorld({ edit, request: { status }, copiesStillGo });
        readsTheDayAlone(await w.read(asked, "bob"), `${status}, ${name}`);
        assert.deepEqual(asks, []);
      }
});

// Undo: hand the question to the copy of a publication as well.
test("a publication is never asked whether its copy may still go", async () => {
  for (const edit of [() => {}, ...Object.values(WITHOUT_TABLE)]) {
    const { asks, copiesStillGo } = stillGo(
      (storeId) => new Map([[storeId, "table-gone"]]),
    );
    const w = publishedWorld({ facts: edit, copiesStillGo });
    for (const who of ["alice", "bob"])
      assert.deepEqual(
        revenues(await w.read({ publicationId: CHART_PUB }, who)),
        [10, 20],
      );
    assert.deepEqual(asks, []);
  }
});

// Undo: answer the change numbers, or the field to a reader of the publication.
test("newer rows are a yes or no, for who reads the request alone", async () => {
  const w = requestWorld();
  w.state.seq = 90417;
  for (const who of ["dana", "bob"]) {
    const answer = await w.read(asked, who);
    assert.equal(answer.newerRows, true, who);
    assert.ok(!JSON.stringify(answer).includes("90417"), who);
    tellsNoNumber(answer);
  }
  const shown = publishedWorld();
  shown.state.seq = 90417;
  const answer = await shown.read({ publicationId: CHART_PUB }, "bob");
  for (const key of ["newerRows", "notes", "cannotPublish"])
    assert.ok(!(key in answer), key);
  assert.ok(!JSON.stringify(answer).includes("90417"));
});

// Undo: skip the decision in `requestReader`, or look the copy up before it.
test("nobody else reads a request, and nothing is looked up for them", async () => {
  const refusals = [];
  const refuse = async (w, who, given = asked) => {
    await assert.rejects(w.read(given, who), (error) => {
      refusals.push([error.code, error.message, error.details]);
      return true;
    });
    assert.deepEqual(w.statements, [], who);
  };
  for (const who of ["alice", "restricted-owner", "erin"])
    await refuse(requestWorld(), who);
  await refuse(requestWorld(), "dana", { proposalId: id(52) });
  // Once it is decided nobody does; sent back, its author alone.
  for (const status of ["approved", "rejected", "withdrawn", "superseded"])
    for (const who of ["dana", "bob"])
      await refuse(requestWorld({ request: { status } }), who);
  const sentBack = { request: { status: "changes-requested" } };
  await refuse(requestWorld(sentBack), "dana");
  assert.deepEqual(
    revenues(await requestWorld(sentBack).read(asked, "bob")),
    [10, 20],
  );
  for (const refusal of refusals) assert.deepEqual(refusal, refusals[0]);
  assert.equal(refusals[0][0], "not-found");
});

// Undo: decide the reviewer once, or by the author's rule.
test("a reviewer who may review no longer gets nothing at the next read", async () => {
  // carol reviews as the chart's owner; she keeps reading its folder.
  const w = requestWorld();
  assert.deepEqual(revenues(await w.read(asked, "carol")), [10, 20]);
  w.facts.documents[CHART].ownerId = "bob";
  const before = w.statements.length;
  await assert.rejects(w.read(asked, "carol"), refused("not-found"));
  assert.equal(w.statements.length, before);
  assert.equal(w.facts.proposals[REQUEST].status, "submitted");
});

// Undo: leave out the table's right for the author, or tell closed, Trash and gone apart.
test("the author gets the rows while they may open the table, else the day alone", async () => {
  const answer = await requestWorld().read(asked, "bob");
  assert.deepEqual(revenues(answer), [10, 20]);
  assert.deepEqual([answer.notes, answer.newerRows], [[], false]);
  for (const status of ["submitted", "changes-requested"])
    for (const [name, edit] of Object.entries(WITHOUT_TABLE)) {
      const w = requestWorld({ edit, request: { status } });
      assert.equal(
        JSON.stringify(await w.read(asked, "bob")),
        JSON.stringify({ status: "unavailable", asOf: DAY }),
        `${status}, ${name}`,
      );
    }
});

/** bob's request without the table `without` takes from him; `owner` owns the chart. */
const ownedBy = (owner, without, status = "submitted", seams = {}) =>
  requestWorld({
    ...seams,
    request: { status },
    edit: (facts, tools) => {
      facts.documents[CHART].ownerId = owner;
      without(facts, tools);
    },
  });
const readsAsReviewer = (answer, name) => {
  assert.equal(answer.status, "rows", name);
  assert.deepEqual(revenues(answer), [10, 20], name);
  assert.equal(answer.cannotPublish, null, name);
};
const readsTheDayAlone = (answer, name) =>
  assert.equal(
    JSON.stringify(answer),
    JSON.stringify({ status: "unavailable", asOf: DAY }),
    name,
  );

// Undo: ask for the author before the reviewer in `requestReader`.
test("an author who has the right to approve gets the rows of a table closed to them", async () => {
  readsAsReviewer(await ownedBy("bob", CLOSED_TO_THEM).read(asked, "bob"));
  for (const [name, without] of Object.entries(NOT_THERE))
    readsClosed(await ownedBy("bob", without).read(asked, "bob"), name);
});

// Undo: ask nothing of an author without the table, or answer them the day alone.
test("an author who has the right to approve is asked about as the reviewer is", async () => {
  for (const code of [null, ...CODES]) {
    const { asks, copiesStillGo } = stillGo(
      (storeId) => new Map([[storeId, code]]),
    );
    const w = ownedBy("bob", CLOSED_TO_THEM, "submitted", { copiesStillGo });
    const answer = await w.read(asked, "bob");
    if (code === null) readsAsReviewer(answer);
    else readsClosed(answer, code);
    assert.deepEqual(asks, [[COPY]]);
  }
});

// Undo: answer the author as the reviewer whatever `reviewer: true` says.
test("an author without the right to approve gets the day alone without the table", async () => {
  for (const [name, without] of Object.entries(WITHOUT_TABLE))
    readsTheDayAlone(await ownedBy("carol", without).read(asked, "bob"), name);
});

// Undo: let the reviewer read a request that was sent back.
test("sent back, an author who has the right to approve gets the day alone", async () => {
  for (const [name, without] of Object.entries(WITHOUT_TABLE)) {
    const w = ownedBy("bob", without, "changes-requested");
    readsTheDayAlone(await w.read(asked, "bob"), name);
  }
});

// Undo: the same as for the author without the right to approve.
test("an author who loses the right to approve gets the day alone at the next read", async () => {
  for (const [name, without] of Object.entries(WITHOUT_TABLE)) {
    const w = ownedBy("bob", without);
    const before = await w.read(asked, "bob");
    if (name === "closed") readsAsReviewer(before, name);
    else readsClosed(before, name);
    w.facts.documents[CHART].ownerId = "carol";
    readsTheDayAlone(await w.read(asked, "bob"), name);
    assert.equal(w.facts.proposals[REQUEST].status, "submitted");
  }
});

test("a request answers only the chart and the version its copy was taken for", async () => {
  const other = nextId();
  const w = requestWorld({
    edit: (_facts, { document }) => document(PLACE, "chart", other),
    texts: { [other]: chartText() },
  });
  for (const documentId of [PLACE, TABLE, id(98)])
    assert.deepEqual(await w.read({ ...asked, documentId }, "dana"), {
      status: "unavailable",
    });
  // The chart was saved again since: its rows go with the text they were taken for.
  const later = nextId();
  const saved = requestWorld({
    edit: (facts, { revision }) => {
      revision(later, CHART);
      facts.documents[CHART].headRevisionId = later;
    },
    texts: { [later]: ownRows },
  });
  assert.deepEqual(revenues(await saved.read(asked, "dana")), [10, 20]);
  // Kept with another version than its text says: no rows.
  const broken = requestWorld({ chart: ownRows });
  assert.deepEqual(await broken.read(asked, "dana"), { status: "unavailable" });
});

/** What the publishing check says of `chart` on these rows, by asking it. */
const checked = (chart, columnsOfCopy, rows, title = "Secret suppliers") =>
  blockingChartChecks(chart, {
    table: { title, columns: columnsOfCopy, views: [] },
    rows: rows.map((cells) => ({ cells })),
    people: {},
    personOrigins: {},
    linkedColumns: {},
    hidden: [],
    closedLinks: [],
    leftOut: [],
    leavesForReaders: [],
    internal: [],
  });

// Undo: leave the field out, hand the check no copy, or say that the reader may open the table.
test("the reviewer alone reads why the approval would refuse the chart", async () => {
  // A running total over empty cells is a total of 0: only a column itself is empty.
  const plain = chartText((value) => {
    value.form = "pie";
    value.data.table.columns = [
      { key: "month", type: "text" },
      { key: "revenue", type: "number" },
    ];
    value.encoding = { x: "month", y: "revenue" };
  });
  for (const [name, rows, ids, chart = pie] of [
    ["an empty copy", [], ["table-empty"]],
    [
      "no value in any row",
      [{ month: "North" }, { month: "South" }],
      ["table-empty"],
      plain,
    ],
    ["a pie that lost its first row", PIE_ROWS.slice(1), ["pie-negative"]],
    ["a good chart", PIE_ROWS, []],
  ]) {
    const checks = checked(chart, PIE_COLUMNS, rows);
    assert.deepEqual(
      checks.map((check) => check.id),
      ids,
      name,
    );
    const w = requestWorld({
      chart,
      copy: { columns: PIE_COLUMNS, rows },
    });
    const answer = await w.read(asked, "dana");
    assert.equal(answer.status, "rows", name);
    assert.equal(answer.rows.length, rows.length, name);
    assert.deepEqual(
      answer.cannotPublish,
      ids.length ? checks.map(({ message }) => message) : null,
      name,
    );
    assert.doesNotMatch(
      JSON.stringify(answer.cannotPublish),
      /Secret|North|South|West|Revenue/,
      name,
    );
    assert.ok(!("cannotPublish" in (await w.read(asked, "bob"))), name);
  }
});

// Undo: hand `fixedCopyNotes` the copy's own table for everyone.
test("a note names the table only to who may open it now", async () => {
  const copy = { notes: [{ code: "made-from-person", column: "revenue" }] };
  const words =
    "uses a person in a way that cannot be published yet, so it is left empty.";
  for (const who of ["bob", "dana"]) {
    const open = await requestWorld({ copy }).read(asked, who);
    assert.deepEqual(open.notes, [`Revenue in Secret suppliers ${words}`], who);
  }
  const answer = await requestWorld({ copy, edit: CLOSED_TO_THEM }).read(
    asked,
    "dana",
  );
  assert.deepEqual(answer.notes, [`Revenue in the table ${words}`]);
  assert.ok(!JSON.stringify(answer).includes("Secret suppliers"));
  // In the Trash or gone there are no notes either: they name a column.
  for (const [name, edit] of Object.entries(NOT_THERE))
    readsClosed(await requestWorld({ copy, edit }).read(asked, "dana"), name);
});

// Undo: let the route or the service take two of them.
test("exactly one of revision, publication and request is named", async (t) => {
  const w = requestWorld();
  const version = `revisionId=${w.chartRevision}`;
  const request = `proposalId=${REQUEST}`;
  for (const query of [
    "",
    `?${version}&${request}`,
    `?publicationId=${CHART_PUB}&${request}`,
    `?${version}&publicationId=${CHART_PUB}&${request}`,
    `?${request}&${request}`,
    "?proposalId=latest",
    "?proposalId=",
  ]) {
    const { status, json } = await get(t, w, query, { who: "dana" });
    assert.deepEqual([status, json.code], [400, "invalid-request"], query);
    // The route refuses by itself, before the service is asked.
    assert.throws(
      () => chartRowsQuery(`/api/v1/charts/${CHART}/rows${query}`),
      refused("invalid-request"),
      query,
    );
  }
  for (const given of [
    { revisionId: null },
    { revisionId: w.chartRevision, proposalId: REQUEST },
    { publicationId: CHART_PUB, proposalId: REQUEST },
  ])
    await assert.rejects(
      w.tableRows.chartRows({
        actor: w.actor("dana"),
        documentId: CHART,
        ...given,
      }),
      refused("invalid-input", { reason: "version" }),
    );
  const answer = await get(t, w, `?${request}`, { who: "dana" });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(answer.cache, "no-store");
  assert.deepEqual(revenues(answer.json), [10, 20]);
  const refusal = await get(t, w, `?${request}`, { who: "alice" });
  assert.deepEqual([refusal.status, refusal.json.code], [404, "not-found"]);
});

// GET /api/v1/proposals/{proposalId}/chart-rows: the chart a request itself
// submits, here the author's private copy of the chart in Public, whose id no
// reviewer is told.
const DRAFT = id(71);
const SUBMITTED_PATH = `/api/v1/proposals/${REQUEST}/chart-rows`;
/** A world with that request; `chart` is the submitted text, `kind` its document's. */
function submittedWorld({
  edit = () => {},
  copy = {},
  request: more = {},
  chart = chartText(),
  kind = "chart",
  ...seams
} = {}) {
  const draft = nextId();
  const w = world({
    copies: copy
      ? [
          fixedCopy({
            proposalId: REQUEST,
            chart: DRAFT,
            chartRevisionId: draft,
            ...copy,
          }),
        ]
      : [],
    texts: { [draft]: chart },
    facts: (facts, tools) => {
      waiting({
        submittedDocumentId: DRAFT,
        submittedRevisionId: draft,
        expectedPublicationId: CHART_PUB,
        ...more,
      })(facts, tools);
      // The copy was made of the chart as it is published.
      tools.publish(CHART_PUB, CHART, tools.chartRevision);
      facts.revisions[tools.chartRevision].actorId = "carol";
      const lineage = {
        sourceDocumentId: CHART,
        sourcePublicationId: CHART_PUB,
        sourceRevisionId: tools.chartRevision,
      };
      tools.document(DRAFT, kind, draft, {
        visibility: "private",
        authorId: "bob",
        ownerId: "bob",
        lineage,
      });
      Object.assign(facts.revisions[draft], {
        actorId: "bob",
        lineage,
        reviewBasePublicationId: CHART_PUB,
      });
      edit(facts, tools);
    },
    ...seams,
  });
  return {
    ...w,
    /** What the service answers `who` asking by the request alone. */
    ask: (who, proposalId = REQUEST) =>
      w.tableRows.requestChartRows({
        actor: w.actor(who),
        proposalId,
        publishChecks: blockingChartChecks,
      }),
    /** The same rows by the submitted document, which the author knows. */
    askByDocument: (who) =>
      w.read({ proposalId: REQUEST, documentId: DRAFT }, who),
  };
}
/** The whole response (status line, headers, body) without the submitted document's id. */
function namesNoDraft({ head, text }, name) {
  const whole = `${head}\n${text}`.toLowerCase();
  for (const word of [DRAFT, DRAFT.replaceAll("-", "")])
    assert.ok(!whole.includes(word), `${name}: ${whole}`);
}
/** The whole response without what differs between any two requests. */
const sameBytes = ({ head, text, json }) =>
  `${head}\n${text}`
    .replaceAll(json.requestId, "<request>")
    .replace(/\nDate\n[^\n]*/i, "");
const submittedIs = (status) => ({ request: { status } });
const approvesIt = (facts) => (facts.documents[CHART].ownerId = "bob");

// Undo: hand `requestRowsIn` the target's id, or no `publishChecks`.
test("asked by the request, a submitted chart answers as by its document", async () => {
  for (const [name, who, options, check] of [
    ["reviewer", "dana", {}, readsAsReviewer],
    ["without the table", "dana", { edit: CLOSED_TO_THEM }, readsAsReviewer],
    ["table gone", "dana", { edit: WITHOUT_TABLE.gone }, readsClosed],
    [
      "author",
      "bob",
      {},
      (answer) => {
        assert.deepEqual(revenues(answer), [10, 20]);
        assert.ok(!("cannotPublish" in answer));
      },
    ],
    ["author alone", "bob", { edit: CLOSED_TO_THEM }, readsTheDayAlone],
    ["author who approves", "bob", { edit: approvesIt }, readsAsReviewer],
    [
      "author, sent back",
      "bob",
      submittedIs("changes-requested"),
      (answer) => assert.deepEqual(revenues(answer), [10, 20]),
    ],
    [
      "no copy",
      "dana",
      { copy: null },
      (answer) => assert.deepEqual(answer, { status: "unavailable" }),
    ],
    [
      "a copy of the target",
      "dana",
      { copy: { chart: CHART } },
      (answer) => assert.deepEqual(answer, { status: "unavailable" }),
    ],
    [
      "refused by the approval",
      "dana",
      { copy: { rows: [] } },
      (answer) => assert.ok(answer.cannotPublish.length, "a sentence"),
    ],
  ]) {
    const w = submittedWorld(options);
    const answer = await w.ask(who);
    check(answer, name);
    assert.equal(
      JSON.stringify(answer),
      JSON.stringify(await w.askByDocument(who)),
      name,
    );
    assert.equal(w.pages(), 0, name);
  }
});

// Undo: look the submitted text up before `requestReader`; or decide there by
// less than the right (the author's own too), the author or the state.
test("nobody else reads it by the request, and nothing is looked up for them", async (t) => {
  const said = new Set();
  const refuse = async (w, who, proposalId = REQUEST) => {
    const answer = await get(t, w, "", {
      who,
      path: `/api/v1/proposals/${proposalId}/chart-rows`,
    });
    assert.deepEqual([answer.status, answer.json.code], [404, "not-found"]);
    assert.deepEqual(w.statements, [], who);
    namesNoDraft(answer, who);
    said.add(sameBytes(answer));
  };
  await refuse(submittedWorld(), "dana", id(52));
  // A document in its place is not told either: 404 before the kind is.
  for (const more of [{}, { kind: "doc" }, { chart: ownRows }])
    for (const who of ["alice", "restricted-owner", "erin"])
      await refuse(submittedWorld(more), who);
  for (const status of ["approved", "rejected", "withdrawn"])
    for (const who of ["dana", "bob"])
      await refuse(submittedWorld(submittedIs(status)), who);
  await refuse(submittedWorld(submittedIs("changes-requested")), "dana");
  // The author, once the chart it goes to stands where they may not read. The request, its state
  // and the private copy stay theirs.
  for (const status of ["submitted", "changes-requested"]) {
    const w = submittedWorld(submittedIs(status));
    assert.deepEqual(revenues(await w.ask("bob")), [10, 20], status);
    w.facts.documents[CHART].folderId = "restricted";
    w.statements.length = 0;
    await refuse(w, "bob");
  }
  // One answer, byte for byte, apart from the request's own number and the time.
  assert.equal(said.size, 1, [...said].join("\n\n"));
});

// Undo: keep what the first read decided.
test("a right lost between two reads by the request ends them", async () => {
  const w = submittedWorld();
  readsAsReviewer(await w.ask("carol"));
  w.facts.documents[CHART].ownerId = "bob";
  const before = w.statements.length;
  await assert.rejects(w.ask("carol"), refused("not-found"));
  assert.equal(w.statements.length, before);
  // The author, without the table since.
  const own = submittedWorld();
  assert.deepEqual(revenues(await own.ask("bob")), [10, 20]);
  CLOSED_TO_THEM(own.facts);
  readsTheDayAlone(await own.ask("bob"));
});

// Undo: say the kind or the reason in the refusal, or answer `unavailable`.
test("a request without a chart that reads a table is one refusal", async (t) => {
  const said = new Set();
  for (const [name, more] of Object.entries({
    document: { kind: "doc", chart: "# Plan for the merger" },
    // The kind decides, not what its text looks like.
    "document with a chart's text": { kind: "doc" },
    table: { kind: "table", chart: TABLE_TEXT },
    "chart with its own rows": { chart: ownRows },
  })) {
    const w = submittedWorld(more);
    for (const who of ["dana", "bob"]) {
      const answer = await get(t, w, "", { who, path: SUBMITTED_PATH });
      assert.deepEqual(
        [answer.status, answer.json.code],
        [400, "invalid-request"],
        name,
      );
      assert.deepEqual(
        Object.keys(answer.json).sort(),
        ["code", "error", "requestId"],
        name,
      );
      namesNoDraft(answer, name);
      said.add(sameBytes(answer));
      // Nor is more said inside the server, where a log could take it.
      await assert.rejects(w.ask(who), (error) => {
        assert.equal(error.code, "invalid-input", name);
        assert.deepEqual(error.details, { reason: "no-table-chart" }, name);
        return true;
      });
    }
  }
  assert.equal(said.size, 1, [...said].join("\n\n"));
});

// Undo: put the submitted document into any answer, a header or an error's details.
test("no response to the request names the submitted document", async (t) => {
  const tooMany = { rows: monthly(CHART_ROWS_LIMITS.rows + 1) };
  const broken = Object.assign(new Error(`lost ${DRAFT}`), {
    code: "XX000",
    detail: DRAFT,
    documentId: DRAFT,
  });
  const cases = [
    ["reviewer", "dana", 200, {}],
    ["without the table", "dana", 200, { edit: CLOSED_TO_THEM }],
    ["table gone", "dana", 200, { edit: WITHOUT_TABLE.gone }],
    ["author", "bob", 200, {}],
    ["author alone", "bob", 200, { edit: CLOSED_TO_THEM }],
    ["author who approves", "bob", 200, { edit: approvesIt }],
    ["sent back", "bob", 200, submittedIs("changes-requested")],
    ["sent back, reviewer", "dana", 404, submittedIs("changes-requested")],
    ["approved", "dana", 404, submittedIs("approved")],
    ["rejected", "dana", 404, submittedIs("rejected")],
    ["withdrawn", "bob", 404, submittedIs("withdrawn")],
    ["no right", "alice", 404, {}],
    ["no copy", "dana", 200, { copy: null }],
    ["refused by the approval", "dana", 200, { copy: { rows: [] } }],
    ["a document", "dana", 400, { kind: "doc" }],
    ["its own rows", "dana", 400, { chart: ownRows }],
    ["too many rows", "dana", 422, { copy: tooMany }],
    [
      "too slow",
      "dana",
      422,
      {},
      (w) =>
        (w.tx.bounded = async (_ms, fn) => {
          await fn(w.tx);
          return { finished: false };
        }),
    ],
    [
      "a broken database",
      "dana",
      503,
      {},
      (w) => (w.tx.query = async () => Promise.reject(broken)),
    ],
    [
      "a question that fails",
      "dana",
      200,
      { copiesStillGo: async () => Promise.reject(broken), logger: () => {} },
    ],
  ];
  for (const [name, who, status, options, edit = () => {}] of cases) {
    const w = submittedWorld(options);
    edit(w);
    const answer = await get(t, w, "", { who, path: SUBMITTED_PATH });
    assert.equal(answer.status, status, `${name}: ${answer.text}`);
    namesNoDraft(answer, name);
    // The route hands in the approval's own checks.
    if (name === "refused by the approval")
      assert.deepEqual(answer.json.cannotPublish, [
        "The table gives this chart nothing to draw, so it cannot be published.",
      ]);
    // The right lost since the first read.
    if (who !== "dana" || status !== 200) continue;
    w.facts.proposals[REQUEST].status = "changes-requested";
    const after = await get(t, w, "", { who, path: SUBMITTED_PATH });
    assert.equal(after.status, 404, name);
    namesNoDraft(after, name);
  }
  // The search finds one wherever it stands.
  const clean = { head: "200 OK", text: "{}" };
  for (const found of [
    { ...clean, text: JSON.stringify({ documentId: DRAFT.toUpperCase() }) },
    { ...clean, head: `200 OK\nLocation\n/documents/${DRAFT}` },
  ])
    assert.throws(() => namesNoDraft(found), assert.AssertionError);
});

// Undo: read the query as the chart's route does, or take the limits away.
test("the request is all that is asked, and the answer is never stored", async (t) => {
  const w = submittedWorld();
  for (const query of [
    `?proposalId=${REQUEST}`,
    `?revisionId=${w.chartRevision}`,
    `?documentId=${DRAFT}`,
    "?from=1",
  ]) {
    const { status, json } = await get(t, w, query, {
      who: "dana",
      path: SUBMITTED_PATH,
    });
    assert.deepEqual([status, json.code], [400, "invalid-request"], query);
  }
  assert.deepEqual(w.statements, []);
  const malformed = await get(t, w, "", {
    who: "dana",
    path: "/api/v1/proposals/latest/chart-rows",
  });
  assert.equal(malformed.status, 400);
  const answer = await get(t, w, "", { who: "dana", path: SUBMITTED_PATH });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(answer.cache, "no-store");
  readsAsReviewer(answer.json);
  const tooMany = submittedWorld({
    copy: { rows: monthly(CHART_ROWS_LIMITS.rows + 1) },
  });
  const refusal = await get(t, tooMany, "", {
    who: "dana",
    path: SUBMITTED_PATH,
  });
  const { code, reason, max } = refusal.json;
  assert.deepEqual(
    [refusal.status, code, reason, max],
    [422, "too-large-to-draw", "rows", CHART_ROWS_LIMITS.rows],
  );
  // An adapter without the method is a service that is not there.
  const without = {
    ...w,
    tableRows: { ...w.tableRows, requestChartRows: undefined },
  };
  const missing = await get(t, without, "", {
    who: "dana",
    path: SUBMITTED_PATH,
  });
  assert.equal(missing.status, 503);
});
