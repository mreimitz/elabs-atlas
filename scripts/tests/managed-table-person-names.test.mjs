// DG-585 (lead call 2026-12-20): names in person cells. A page of rows
// (GET /api/v1/tables/{tableId}/rows) answers `people`, `{subjectId:
// displayName}`, for the person ids in the person cells it answers, under
// the same read right as the rows; the MCP `table` verb `read` answers the
// same map, and verb `query` grouped by a person column names the groups'
// people (stub database groups). Over the real route (routes/table-rows.mjs), the real row
// service (table-row-services.mjs `list`) and the real policy, with a stub
// transaction; every assertion reads the raw answer. The stored lookup
// (comments.mjs `peopleNames`: tenant, by id, suspended people kept) and
// the query's groupBy map are the DB suite
// scripts/integration/managed-table-rows-api.test.mjs.
//
// DG-585 "is me" (orchestrator call 2026-12-20) uses the same harness: a
// person condition's "@me" is the caller's person, put in by the service
// before any statement, and a caller with no person gets no rows.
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
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { tableTools } from "../../server/managed/mcp/table-tools.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const TABLE = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";
const STORE = "8d2e3f4a-5b6c-4d7e-8f9a-0b1c2d3e4f5a";
const ROWS = `/api/v1/tables/${TABLE}/rows`;
let revisions = 0;
const nextRevision = () =>
  `00000000-0000-4000-8000-${String(++revisions + 500).padStart(12, "0")}`;

const pid = (n) =>
  `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;
// The directory as the repository reads it. Each entry carries facts a
// rows answer must never pass on (an address, the sign-in object id).
const person = (n, displayName, tenantId = "T") => ({
  id: pid(n),
  displayName,
  email: `person${n}@example.test`,
  objectId: `entra-${n}`,
  tenantId,
});
const DIRECTORY = [
  person(1, "Ana Lima"),
  person(2, "Bruno Costa"),
  person(3, "Joana Ruiz"),
  person(4, "Other Tenant", "U"),
  person(5, "Marta Silva"),
  person(6, "Rui Neves"),
];
const UNKNOWN = pid(99);
const ME = pid(7);

const row = (n, cells) => ({
  id: `00000000-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`,
  position: String(n),
  version: 1,
  cells,
  updated_by: null,
  updated_at: "2026-12-20T10:00:00.000Z",
});
// lead and backup are person columns. name is a text column that holds a
// person's id as text, and former is a stored key the definition no
// longer has: the caller receives neither as a person cell, so neither
// names anyone.
const STORED = [
  row(1, { name: "One", lead: pid(1), backup: pid(2) }),
  row(2, { name: pid(5), lead: pid(1), former: pid(6) }),
  row(3, { name: "Three", lead: UNKNOWN, backup: pid(4) }),
  row(4, { name: "Four", lead: { v: "someone", bad: true } }),
];

/**
 * One table in the team folder (dana folder owner, bob contributor, alice
 * reader of the publication only; restricted-owner holds no grant there).
 */
function world({
  rows = "{ change: owners, own: false }",
  stored = STORED,
  groups = null,
} = {}) {
  const f = fixture();
  // "is me": a person whose subject id is a person id, with bob's rights.
  // The fixture's own subject ids ("dana", "bob") are no person ids, so a
  // caller among them is a caller with no person.
  f.facts.subjects[ME] = { ...f.facts.subjects.bob, id: ME };
  const revision = nextRevision();
  f.facts.documents[TABLE] = {
    ...f.facts.documents.shared,
    id: TABLE,
    kind: "table",
    headRevisionId: revision,
    publicationId: null,
  };
  f.facts.revisions[revision] = {
    ...f.facts.revisions.k1,
    id: revision,
    documentId: TABLE,
  };
  const text = [
    "table: 1",
    "title: Suppliers",
    "one: supplier",
    "columns:",
    "  - { key: name, label: Name, type: text }",
    "  - { key: lead, label: Lead, type: person }",
    "  - { key: backup, label: Backup, type: person }",
    "  - { key: amount, label: Amount, type: number }",
    `rows: ${rows}`,
    "views:",
    "  - { id: all, name: All suppliers, kind: grid }",
    '  - { id: mine, name: Mine, kind: grid, filters: [{ key: lead, op: is, value: "@me" }] }',
    "",
  ].join("\n");
  const lookups = [];
  const statements = [];
  const tx = {
    policyEpoch: 1,
    async query(sql, params) {
      statements.push({ sql, params: params ?? [] });
      if (/SELECT source_bytes FROM revisions/.test(sql))
        return params[0] === revision && params[1] === TABLE
          ? { rows: [{ source_bytes: Buffer.from(text) }] }
          : { rows: [] };
      if (/SELECT id FROM table_stores/.test(sql))
        return { rows: [{ id: STORE }] };
      // A whole-table read (table-rows.mjs wholeTableRead) first sends its
      // planner settings: the query's reads and a filtered or sorted page
      // read alike (an "@me" filter makes the page read one).
      if (/^SELECT set_config\(/.test(sql)) return { rows: [] };
      // Nobody here has asked to publish the table.
      if (/FROM proposals/.test(sql)) return { rows: [] };
      // The query's whole-table reads: the count, then the sum grouped by
      // the group column's stored value (`groups`, as the database answers
      // them).
      if (groups) {
        if (/AS value, sum\(/.test(sql))
          return {
            rows: groups.map((g) => ({ ...g, marked: 0, settings_on: true })),
          };
        if (/SELECT count\(\*\) FILTER/.test(sql))
          return {
            rows: [
              {
                n: groups.reduce((n, g) => n + g.n, 0),
                marked: 0,
                settings_on: true,
              },
            ],
          };
      }
      // readPage's one statement: the head, then the page's rows.
      assert.match(sql, /FROM table_rows r/);
      return {
        rows: stored.map((r) => ({
          change_seq: "4",
          marked: 1,
          settings_on: true,
          ...r,
        })),
      };
    },
    comments: {
      // The repository's contract: the tenant's people among ids. Like the
      // directory, it answers more than a name; the service keeps only it.
      async peopleNames(input) {
        lookups.push(input);
        return DIRECTORY.filter(
          (p) => p.tenantId === input.tenantId && input.ids.includes(p.id),
        );
      },
      async searchPeople() {
        assert.fail("reading rows never searches the directory");
      },
    },
  };
  const context = {
    settings: { tenantId: "T" },
    clock: () => NOW,
    store: {
      read: async (fn) => fn(tx),
      transaction: async () => assert.fail("reading rows never writes"),
    },
    load: async () => f.facts,
    authenticate: async (_tx, actor) => ({ actor, now: NOW }),
    decide: (facts, actor, now, action, resource, operation) =>
      requireDecision(
        evaluatePolicy({ facts, actor, now, action, resource, operation }),
      ),
  };
  const tableRows = createTableRowServices({
    context,
    cursorCodec: {
      encode: () => assert.fail("one page holds every row here"),
      decode: () => assert.fail("no cursor is sent here"),
    },
  });
  const actor = (who, credential = "session") => ({
    ...f.actors[who],
    credential,
    sessionId: `${credential}-${who}`,
  });
  return { tableRows, actor, lookups, statements, revision, text };
}

async function serve(t, w) {
  const match = compileRoutes([tableRowRoutes]);
  const dependencies = {
    tableRows: tableRowsAdapter({ tableRows: w.tableRows }),
    identity: {
      async authenticate({ sessionToken }) {
        if (
          !["alice", "bob", "dana", "restricted-owner"].includes(sessionToken)
        )
          throw new IdentityError("authentication-required");
        return w.actor(sessionToken);
      },
      async authenticateUnsafe() {
        throw new IdentityError("csrf-invalid");
      },
    },
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(404, "not-found", "No route.");
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return (who) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path: ROWS,
          method: "GET",
          headers: { cookie: `__Host-atlas_session=${who}` },
          agent: false,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString();
            resolve({
              status: res.statusCode,
              text,
              json: text ? JSON.parse(text) : undefined,
            });
          });
        },
      );
      req.on("error", reject);
      req.end();
    });
}

/** No key named email anywhere in `value`, at any depth. */
function noEmailKey(value) {
  if (Array.isArray(value)) return value.forEach(noEmailKey);
  if (value && typeof value === "object")
    for (const [key, inner] of Object.entries(value)) {
      assert.notEqual(key.toLowerCase(), "email", "no address is answered");
      noEmailKey(inner);
    }
}
const noDirectoryFacts = (text) => {
  for (const p of DIRECTORY) {
    assert.ok(!text.includes(p.email), "no address in the raw answer");
    assert.ok(!text.includes(p.objectId), "no sign-in object id");
  }
};

// The answer's map: Ana and Bruno from the person cells; the unknown id
// and the other tenant's person are absent; Marta (a text cell) and Rui (a
// key the definition does not have) are not received as person cells.
const NAMED = { [pid(1)]: "Ana Lima", [pid(2)]: "Bruno Costa" };

test("a reader of the rows gets people with the person cells' names, no address", async (t) => {
  // rows.change owners: bob reads the table but may not change its rows.
  // Names come with reading, not with the people search's write right.
  const w = world();
  const get = await serve(t, w);
  for (const who of ["bob", "dana"]) {
    const response = await get(who);
    assert.equal(response.status, 200, response.text);
    assert.deepEqual(response.json.people, NAMED);
    assert.deepEqual(Object.keys(response.json), [
      "documentId",
      "changeSeq",
      "marked",
      "hiddenColumns",
      // DG-583: a first page (no `after`) carries unsortableColumns too.
      "unsortableColumns",
      "rows",
      "nextCursor",
      "people",
    ]);
    noEmailKey(response.json);
    noDirectoryFacts(response.text);
    // The cells keep the ids; only `people` names them.
    assert.equal(response.json.rows[0].cells.lead, pid(1));
  }
  // One batched lookup per answer, for the tenant, each person-cell id
  // once: never the text cell's id or the dropped key's.
  assert.equal(w.lookups.length, 2);
  for (const lookup of w.lookups) {
    assert.equal(lookup.tenantId, "T");
    assert.deepEqual(
      [...lookup.ids].sort(),
      [pid(1), pid(2), pid(4), UNKNOWN].sort(),
    );
  }
});

test("a caller who may not read the rows gets the refusal and no names", async (t) => {
  const w = world();
  const get = await serve(t, w);
  // alice reads only the publication; restricted-owner has no grant here.
  for (const who of ["alice", "restricted-owner"]) {
    const response = await get(who);
    assert.equal(response.status, 404, response.text);
    assert.equal(response.json.code, "not-found");
    assert.equal(response.json.people, undefined, "a refusal names no one");
    for (const p of DIRECTORY)
      assert.ok(!response.text.includes(p.displayName), p.displayName);
    noDirectoryFacts(response.text);
  }
  assert.deepEqual(w.lookups, [], "no refused caller reached the lookup");
});

test("a page without a person id answers people {} and looks no one up", async (t) => {
  const w = world({
    stored: [row(1, { name: pid(1) }), row(2, { lead: { v: "x", bad: true } })],
  });
  const get = await serve(t, w);
  const response = await get("bob");
  assert.equal(response.status, 200, response.text);
  assert.deepEqual(response.json.people, {});
  assert.deepEqual(w.lookups, []);
});

// The MCP side: the `table` facade's read over the same service.
function tableTool(w) {
  const reads = {
    async getDocument() {
      return {
        value: {
          id: TABLE,
          kind: "table",
          title: "Suppliers",
          headRevisionId: w.revision,
        },
      };
    },
    async getRevision() {
      return { id: w.revision, yaml: w.text };
    },
  };
  const [tool] = tableTools({ reads, tableRows: w.tableRows });
  return tool;
}

test("MCP table query grouped by a person column answers the people map, no address", async () => {
  // The database's groups: Ana, Bruno, an id no person of the tenant has,
  // the other tenant's person and the empty group.
  const w = world({
    groups: [
      { value: pid(1), total: "300", n: 2 },
      { value: pid(2), total: "50", n: 1 },
      { value: UNKNOWN, total: "10", n: 1 },
      { value: pid(4), total: "5", n: 1 },
      { value: null, total: "1", n: 1 },
    ],
  });
  const tool = tableTool(w);
  const answer = await tool.run({
    actor: w.actor("bob", "api-key"),
    args: { verb: "query", table: TABLE, sum: "amount", groupBy: "lead" },
    requestId: "req-q1",
    state: {},
  });
  assert.equal(answer.verb, "query");
  assert.equal(answer.count, 6);
  assert.deepEqual(
    answer.sum.groups.map((g) => g.value),
    [pid(1), pid(2), UNKNOWN, pid(4), null],
  );
  assert.deepEqual(answer.people, NAMED);
  noEmailKey(answer);
  noDirectoryFacts(JSON.stringify(answer));
  assert.equal(w.lookups.length, 1);
  assert.deepEqual(
    [...w.lookups[0].ids].sort(),
    [pid(1), pid(2), pid(4), UNKNOWN].sort(),
  );
  // Grouped by a column that is no person column, no one is looked up.
  const byName = await tool.run({
    actor: w.actor("bob", "api-key"),
    args: { verb: "query", table: TABLE, sum: "amount", groupBy: "name" },
    requestId: "req-q2",
    state: {},
  });
  assert.deepEqual(byName.people, {});
  assert.equal(w.lookups.length, 1);
  // A caller who may not read the rows is refused before any lookup.
  await assert.rejects(
    tool.run({
      actor: w.actor("alice", "api-key"),
      args: { verb: "query", table: TABLE, sum: "amount", groupBy: "lead" },
      requestId: "req-q3",
      state: {},
    }),
    { code: "not-found" },
  );
  assert.equal(w.lookups.length, 1);
});

test("MCP table read answers the same people map, no address", async () => {
  const w = world();
  const tool = tableTool(w);
  const answer = await tool.run({
    actor: w.actor("bob", "api-key"),
    args: { verb: "read", table: TABLE },
    requestId: "req-1",
    state: {},
  });
  assert.equal(answer.verb, "read");
  assert.deepEqual(answer.people, NAMED);
  noEmailKey(answer);
  noDirectoryFacts(JSON.stringify(answer));
  assert.equal(w.lookups.length, 1);
  // A caller who may not read the rows is refused before any lookup.
  await assert.rejects(
    tool.run({
      actor: w.actor("alice", "api-key"),
      args: { verb: "read", table: TABLE },
      requestId: "req-2",
      state: {},
    }),
    { code: "not-found" },
  );
  assert.equal(w.lookups.length, 1);
});

// ----- DG-585 "is me" -----

/** The statements that read rows (the page, the count, the sum, the groups). */
const rowStatements = (w) =>
  w.statements.filter(({ sql }) => /table_rows/.test(sql));
const bound = (statement) => JSON.stringify(statement.params);

test('is me: "@me" on a person column is the caller\'s person in the page statement, from a filter or a saved view', async () => {
  for (const [op, input] of [
    ["is", { filter: [{ key: "lead", op: "is", value: "@me" }] }],
    ["is-not", { filter: [{ key: "lead", op: "is-not", value: "@me" }] }],
    ["is (view mine)", { view: "mine" }],
  ]) {
    const w = world();
    const page = await w.tableRows.list({
      actor: w.actor(ME),
      documentId: TABLE,
      limit: 100,
      ...input,
    });
    assert.equal(page.rows.length, STORED.length, op);
    const [read] = rowStatements(w);
    assert.ok(read, `${op}: the page is read`);
    assert.ok(read.params.includes(ME), `${op}: ${bound(read)}`);
    assert.ok(!bound(read).includes("@me"), `${op}: never "@me" itself`);
  }
});

test('is me: on a text column "@me" is plain text, also for a caller with no person', async () => {
  for (const who of [ME, "dana"]) {
    const w = world();
    await w.tableRows.list({
      actor: w.actor(who),
      documentId: TABLE,
      limit: 100,
      filter: [{ key: "name", op: "is", value: "@me" }],
    });
    const [read] = rowStatements(w);
    assert.ok(read, who);
    assert.ok(bound(read).includes("@me"), bound(read));
    assert.ok(!read.params.includes(ME), bound(read));
  }
});

test("is me: a caller with no person gets no rows, a count of 0, a sum of 0 and no groups, and no statement reads the rows", async () => {
  const me = [{ key: "lead", op: "is", value: "@me" }];
  const w = world({ groups: [{ value: pid(1), total: "300", n: 2 }] });
  const dana = w.actor("dana");
  const page = await w.tableRows.list({
    actor: dana,
    documentId: TABLE,
    limit: 100,
    filter: me,
  });
  assert.deepEqual(page.rows, []);
  assert.deepEqual(page.people, {});
  assert.equal(page.nextCursor, null);
  // The saved view's "@me" is the same condition.
  const viewed = await w.tableRows.list({
    actor: dana,
    documentId: TABLE,
    limit: 100,
    view: "mine",
  });
  assert.deepEqual(viewed.rows, []);
  const counted = await w.tableRows.query({
    actor: dana,
    documentId: TABLE,
    filter: me,
  });
  assert.equal(counted.count, 0);
  const summed = await w.tableRows.query({
    actor: dana,
    documentId: TABLE,
    view: "mine",
    sum: "amount",
  });
  assert.equal(summed.count, 0);
  assert.deepEqual(summed.sum, {
    column: "amount",
    total: 0,
    n: 0,
    marked: 0,
  });
  const grouped = await w.tableRows.query({
    actor: dana,
    documentId: TABLE,
    filter: me,
    sum: "amount",
    groupBy: "lead",
  });
  assert.deepEqual(grouped.sum, { column: "amount", groups: [] });
  assert.deepEqual(grouped.people, {});
  assert.deepEqual(
    rowStatements(w),
    [],
    "never the rows without the condition",
  );
});

test('is me: the count, sum and groups of a query bind the caller\'s person, never "@me"', async () => {
  const w = world({ groups: [{ value: ME, total: "7", n: 1 }] });
  const answer = await w.tableRows.query({
    actor: w.actor(ME),
    documentId: TABLE,
    view: "mine",
    sum: "amount",
    groupBy: "lead",
  });
  assert.deepEqual(
    answer.sum.groups.map((g) => g.value),
    [ME],
  );
  const reads = rowStatements(w);
  assert.ok(reads.length > 0);
  for (const read of reads) {
    assert.ok(read.params.includes(ME), bound(read));
    assert.ok(!bound(read).includes("@me"), bound(read));
  }
});

test('is me: MCP table read passes "@me" through, and the service binds the key\'s person', async () => {
  const w = world();
  const tool = tableTool(w);
  const answer = await tool.run({
    actor: w.actor(ME, "api-key"),
    args: {
      verb: "read",
      table: TABLE,
      filter: [{ key: "lead", op: "isNot", value: "@me" }],
    },
    requestId: "req-me",
    state: {},
  });
  assert.equal(answer.verb, "read");
  const [read] = rowStatements(w);
  assert.ok(read.params.includes(ME), bound(read));
  assert.ok(!bound(read).includes("@me"), bound(read));
});
