/**
 * DG-584 (unit): the hosted MCP table slice over fake adapters: the `table`
 * facade (server/managed/mcp/table-tools.mjs: describe, read, write), the
 * `rows` argument of document_copy (public-edit.mjs), find kind table with
 * its row parts (document-tools.mjs) and the row anchor of comment_create
 * (comment-tools.mjs). Every assertion reads the raw tools/call answer. No
 * network, no DB; the PostgreSQL parity runs in
 * scripts/integration/managed-table-rows-api.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { TableRowsError } from "../../server/managed/table-rows.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { answerPins } from "../../server/managed/mcp-retry-binding.mjs";
import { cellValue } from "../../server/managed/mcp/table-tools.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORIGIN = "https://atlas.example.test";
const actorFor = (id, now = Date.now()) => ({
  id,
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
});

const TABLE_YAML = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: amount, label: Amount, type: number, unit: EUR }
  - { key: due, label: Due, type: date }
  - { key: paid, label: Paid, type: check }
  - { key: status, label: Status, type: choice, options: [Open, Paid] }
views:
  - { id: all, name: All, kind: grid }
`;
const CHART_YAML = "chart: 1\ntitle: Not a table\n";

const TABLE = ID(600);
const TWIN = ID(601);
const CHART = ID(602);
const COPY = ID(700);
const ROW = ID(800);

function tableWorld({ rows: rowOverrides = {} } = {}) {
  const author = actorFor(ID(100));
  const stranger = actorFor(ID(101));
  const docs = new Map([
    [TABLE, { kind: "table", title: "Suppliers", yaml: TABLE_YAML }],
    [TWIN, { kind: "table", title: "Twins", yaml: TABLE_YAML }],
    [ID(603), { kind: "table", title: "Twins", yaml: TABLE_YAML }],
    [CHART, { kind: "chart", title: "Chart", yaml: CHART_YAML }],
  ]);
  const doc = (id) => ({
    id,
    kind: docs.get(id).kind,
    title: docs.get(id).title,
    folderId: ID(1),
    headRevisionId: `r-${id}`,
  });
  const notFound = () => new StoreError("not-found");
  // Documents whose read access was taken away after a call (a replay test).
  const revoked = new Set();
  const readable = (actor, id) =>
    actor?.id === author.id && docs.has(id) && !revoked.has(id);
  const calls = [];
  const record = (name) => (input) => {
    calls.push([name, input]);
    return rowOverrides[name]
      ? rowOverrides[name](input)
      : { changeSeq: 1, rows: [] };
  };
  const tableRows = {
    list: async (input) => {
      calls.push(["list", input]);
      return (
        rowOverrides.list?.(input) ?? {
          rows: [],
          nextCursor: null,
          changeSeq: 1,
          marked: 0,
          hiddenColumns: [],
        }
      );
    },
    query: async (input) => {
      calls.push(["query", input]);
      return rowOverrides.query?.(input) ?? { count: 0, marked: 0 };
    },
    add: async (input) => record("add")(input),
    change: async (input) => record("change")(input),
    remove: async (input) => record("remove")(input),
    findRows: async (input) => {
      calls.push(["findRows", input]);
      return rowOverrides.findRows?.(input) ?? { rows: [], truncated: false };
    },
  };
  const pagination = {
    begin: ({ limit }) => ({ position: null, limit: limit ?? 20 }),
    page: ({ result }) => ({ items: result.items, nextCursor: null }),
  };
  const reads = {
    tenantId: TENANT,
    pagination,
    async getDocument({ actor, documentId }) {
      if (!readable(actor, documentId)) throw notFound();
      return { value: doc(documentId), etag: '"e"' };
    },
    async getRevision({ actor, documentId }) {
      if (!readable(actor, documentId)) throw notFound();
      return { id: `r-${documentId}`, yaml: docs.get(documentId).yaml };
    },
    async listDocuments() {
      return { items: [], policyVersion: "1" };
    },
  };
  const proposals = {
    tenantId: TENANT,
    pagination,
    async searchDocuments({ actor, filters }) {
      calls.push(["searchDocuments", filters]);
      if (actor.id !== author.id) return { items: [] };
      const words = String(filters.query).toLowerCase();
      return {
        items: [...docs.keys()]
          .map(doc)
          .filter(
            (item) =>
              (filters.kinds ?? []).includes(item.kind) &&
              item.title.toLowerCase().includes(words),
          ),
      };
    },
    async getPublishedDocument({ actor, documentId }) {
      if (!readable(actor, documentId)) throw notFound();
      return { document: doc(documentId), publication: { id: ID(650) } };
    },
  };
  const copies = [];
  const copyAdapter = {
    async createCopy(input) {
      copies.push(input.input);
      docs.set(COPY, { kind: "table", title: "Copy", yaml: TABLE_YAML });
      return { value: { id: COPY } };
    },
  };
  const threads = [];
  const comments = {
    async createThread(input) {
      threads.push(input);
      return { thread: { id: ID(820), anchor: input.anchor } };
    },
  };
  const keys = new Map();
  const retries = {
    async find({ actor, key, request }) {
      const row = keys.get(`${actor.id} ${key}`);
      if (!row) return null;
      if (row.request !== JSON.stringify(request))
        throw new StoreError("conflict");
      return row.binding;
    },
    async record({ actor, key, request, tool, verb, value }) {
      const binding = { version: 1, tool, verb, answer: answerPins(value) };
      keys.set(`${actor.id} ${key}`, {
        request: JSON.stringify(request),
        binding,
      });
      return binding;
    },
    // A replay reads its documents again as the person (retry-keys.mjs).
    async readDocument({ actor, documentId }) {
      calls.push(["readDocument", documentId]);
      if (!readable(actor, documentId)) throw notFound();
    },
    async readFolder() {},
  };
  const stub = {};
  const tools = createManagedTools({
    reads,
    writes: stub,
    history: stub,
    deletions: stub,
    personal: stub,
    moves: stub,
    proposals,
    references: stub,
    copies: copyAdapter,
    comments,
    tableRows,
    appOrigin: ORIGIN,
    whiteboards: { resolve: async () => Promise.reject(notFound()) },
  });
  const protocol = createMcpProtocol({ tools, retries });
  let n = 0;
  const call = async (name, args, actor = author) => {
    n += 1;
    const body = {
      jsonrpc: "2.0",
      id: n,
      method: "tools/call",
      params: { name, arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor,
      requestId: `req-table-${n}`,
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  const rowCalls = (name) =>
    calls.filter(([each]) => each === name).map(([, input]) => input);
  const revoke = (id) => revoked.add(id);
  return { call, calls, rowCalls, copies, threads, author, stranger, revoke };
}

test("a document of another kind is not-found and reaches no row service", async () => {
  const w = tableWorld();
  for (const verb of ["describe", "read"]) {
    const answer = await w.call("table", { verb, table: CHART });
    assert.equal(answer.ok, false, verb);
    assert.equal(answer.value.code, "not-found", verb);
  }
  const write = await w.call("table", {
    verb: "write",
    table: CHART,
    operations: [{ op: "add", cells: { name: "Bea" } }],
  });
  assert.equal(write.value.code, "not-found");
  assert.deepEqual(
    w.calls.filter(([name]) => name !== "searchDocuments"),
    [],
  );
});

test("a table the person may not read is not-found", async () => {
  const w = tableWorld();
  const answer = await w.call(
    "table",
    { verb: "describe", table: TABLE },
    w.stranger,
  );
  assert.equal(answer.value.code, "not-found");
});

test("the service's forbidden passes through unchanged", async () => {
  for (const refusal of [
    () => new StoreError("forbidden"),
    () => new TableRowsError("not-own-row"),
  ]) {
    const w = tableWorld({
      rows: {
        add: () => {
          throw refusal();
        },
      },
    });
    const answer = await w.call("table", {
      verb: "write",
      table: TABLE,
      operations: [{ op: "add", cells: { name: "Bea" } }],
    });
    assert.equal(answer.ok, false);
    assert.equal(answer.value.code, "forbidden");
  }
});

test("document_copy: a table needs rows, another kind refuses it, a non-reader stays not-found", async () => {
  const w = tableWorld();
  const missing = await w.call("document_copy", { documentId: TABLE });
  assert.equal(missing.ok, false);
  assert.equal(missing.value.code, "invalid-request");
  assert.match(JSON.stringify(missing.value), /rows: required for a table/);
  const stray = await w.call("document_copy", {
    documentId: CHART,
    rows: "with",
  });
  assert.equal(stray.value.code, "invalid-request");
  assert.match(JSON.stringify(stray.value), /only a table's copy takes it/);
  assert.deepEqual(w.copies, [], "nothing copied on a refusal");
  // The read comes first: a person who may not read it learns nothing.
  for (const rows of [undefined, "with"]) {
    const hidden = await w.call(
      "document_copy",
      { documentId: TABLE, ...(rows ? { rows } : {}) },
      w.stranger,
    );
    assert.equal(hidden.value.code, "not-found");
  }
  const copied = await w.call("document_copy", {
    documentId: TABLE,
    rows: "empty",
  });
  assert.equal(copied.ok, true, JSON.stringify(copied.value));
  assert.equal(w.copies.length, 1);
  assert.equal(w.copies[0].rows, "empty");
});

test("cell-changed carries the current rows and saves nothing", async () => {
  const current = [{ id: ROW, version: 3, cells: { name: "Cy" } }];
  const w = tableWorld({
    rows: {
      change: () => {
        throw new TableRowsError("cell-changed", { rows: current });
      },
    },
  });
  const answer = await w.call("table", {
    verb: "write",
    table: TABLE,
    operations: [
      {
        op: "set",
        rowId: ROW,
        expectedVersion: 2,
        cells: { name: "Bea" },
      },
    ],
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.value.code, "cell-changed");
  assert.deepEqual(answer.value.rows, current);
});

test("a table limit answers limit-reached with its limit and max, never the endpoint's capacity-exceeded", async () => {
  const w = tableWorld({
    rows: {
      add: () => {
        throw new TableRowsError("capacity-exceeded", {
          limit: "rows",
          max: 100000,
        });
      },
    },
  });
  const answer = await w.call("table", {
    verb: "write",
    table: TABLE,
    operations: [{ op: "add", cells: { name: "Bea" } }],
  });
  assert.equal(answer.value.code, "limit-reached");
  assert.equal(answer.value.limit, "rows");
  assert.equal(answer.value.max, 100000);
});

test("unknown-column names the key, from the definition or the service", async () => {
  const w = tableWorld();
  const local = await w.call("table", {
    verb: "write",
    table: TABLE,
    operations: [{ op: "add", cells: { colour: "red" } }],
  });
  assert.equal(local.value.code, "unknown-column");
  assert.equal(local.value.key, "colour");
  assert.deepEqual(w.rowCalls("add"), []);
  const served = tableWorld({
    rows: {
      list: () => {
        throw new TableRowsError("unknown-column", { key: "gone" });
      },
    },
  });
  const read = await served.call("table", { verb: "read", table: TABLE });
  assert.equal(read.value.code, "unknown-column");
  assert.equal(read.value.key, "gone");
});

test("mixed ops in one write are refused before any service call", async () => {
  const w = tableWorld();
  const answer = await w.call("table", {
    verb: "write",
    table: TABLE,
    operations: [
      { op: "add", cells: { name: "Bea" } },
      { op: "delete", rowId: ROW },
    ],
  });
  assert.equal(answer.value.code, "invalid-request");
  assert.match(JSON.stringify(answer.value), /one op per call/);
  for (const name of ["add", "change", "remove"])
    assert.deepEqual(w.rowCalls(name), [], name);
});

test("written and filter values are read as the column takes them", async () => {
  const column = (type, more = {}) => ({ key: "k", type, ...more });
  assert.equal(cellValue(column("number"), "4"), 4);
  assert.equal(cellValue(column("number"), "1 234,5"), 1234.5);
  assert.equal(cellValue(column("number"), "about 12"), "about 12");
  assert.equal(cellValue(column("date"), "20.1.2027"), "2027-01-20");
  assert.equal(cellValue(column("date"), "31.2.2027"), "31.2.2027");
  assert.equal(cellValue(column("check"), "Yes"), true);
  assert.equal(
    cellValue(column("choice", { options: ["Open", "Paid"] }), "paid"),
    "Paid",
  );
  assert.equal(cellValue(column("text"), 7), "7");
  const w = tableWorld();
  const answer = await w.call("table", {
    verb: "write",
    table: TABLE,
    operations: [
      {
        op: "add",
        cells: { amount: "4", due: "20.1.2027", paid: "yes", status: "paid" },
      },
    ],
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(w.rowCalls("add")[0].rows, [
    { cells: { amount: 4, due: "2027-01-20", paid: true, status: "Paid" } },
  ]);
  await w.call("table", {
    verb: "read",
    table: TABLE,
    filter: [{ key: "due", op: "before", value: "20.1.2027" }],
  });
  assert.deepEqual(w.rowCalls("list")[0].filter, [
    { key: "due", op: "lt", value: "2027-01-20" },
  ]);
});

test("two readable tables of one title are refused, both named", async () => {
  const w = tableWorld();
  const answer = await w.call("table", { verb: "describe", table: "Twins" });
  assert.equal(answer.value.code, "invalid-request");
  const text = JSON.stringify(answer.value);
  assert.match(text, new RegExp(TWIN));
  assert.match(text, new RegExp(ID(603)));
  assert.deepEqual(w.rowCalls("query"), []);
  const one = await w.call("table", { verb: "describe", table: "suppliers" });
  assert.equal(one.ok, true, JSON.stringify(one.value));
  assert.equal(one.value.table.id, TABLE);
});

test("describe asks for the ranges once and puts each on its column", async () => {
  const w = tableWorld({
    rows: {
      query: (input) =>
        input.ranges
          ? {
              count: 3,
              marked: 0,
              ranges: {
                amount: { min: 4, max: 90 },
                due: { min: "2026-01-01", max: "2026-03-01" },
              },
            }
          : { count: 0, marked: 0, sum: { marked: 0 } },
    },
  });
  const answer = await w.call("table", { verb: "describe", table: TABLE });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  const withRanges = w.rowCalls("query").filter((input) => input.ranges);
  assert.equal(withRanges.length, 1);
  assert.equal(withRanges[0].sum, undefined);
  assert.equal(withRanges[0].groupBy, undefined);
  const byKey = Object.fromEntries(
    answer.value.columns.map((column) => [column.key, column]),
  );
  assert.deepEqual(byKey.amount.range, { min: 4, max: 90 });
  assert.deepEqual(byKey.due.range, { min: "2026-01-01", max: "2026-03-01" });
  assert.equal(byKey.name.range, undefined);
  assert.equal(answer.value.count, 3);
  assert.ok(!answer.value.leftOut.some((text) => /range/.test(text)));
});

test("find kind table returns found rows as row parts with the table's link", async () => {
  const w = tableWorld({
    rows: {
      findRows: () => ({
        rows: [
          {
            documentId: TABLE,
            title: "Suppliers",
            rowId: ROW,
            snippet: "Bea, 90 EUR",
          },
        ],
        truncated: true,
      }),
    },
  });
  const answer = await w.call("find", {
    verb: "search",
    query: "Bea",
    kind: "table",
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(
    w.rowCalls("findRows").map(({ text, limit }) => ({ text, limit })),
    [{ text: "Bea", limit: 10 }],
  );
  assert.deepEqual(answer.value.rows, [
    {
      type: "row",
      id: ROW,
      documentId: TABLE,
      title: "Suppliers",
      snippet: "Bea, 90 EUR",
      link: `${ORIGIN}/#m/doc/${TABLE}`,
    },
  ]);
  assert.equal(answer.value.rowsTruncated, true);
  const capped = await w.call("find", {
    verb: "search",
    query: "Bea",
    kind: "table",
    limit: 50,
  });
  assert.equal(capped.ok, true);
  assert.equal(w.rowCalls("findRows")[1].limit, 20);
});

test("find does not ask for rows below two characters or for other kinds", async () => {
  const w = tableWorld();
  const short = await w.call("find", {
    verb: "search",
    query: "B",
    kind: "table",
  });
  assert.equal(short.ok, true, JSON.stringify(short.value));
  assert.equal(short.value.rows, undefined);
  await w.call("find", { verb: "search", query: "Bea", kind: "chart" });
  await w.call("find", { verb: "search", query: "Bea" });
  assert.deepEqual(w.rowCalls("findRows"), []);
});

test("comment_create passes a row anchor through unchanged", async () => {
  const w = tableWorld();
  const anchor = { kind: "row", rowId: ROW };
  const answer = await w.call("comment_create", {
    assetId: TABLE,
    anchor,
    body: "Is this supplier still active?",
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(w.threads.length, 1);
  assert.deepEqual(w.threads[0].anchor, anchor);
  assert.equal(w.threads[0].documentId, TABLE);
});

test("a keyed write's replay reads the table again: revoked access is not-found", async () => {
  const w = tableWorld({
    rows: {
      add: () => ({
        changeSeq: 2,
        rows: [{ id: ROW, version: 1, cells: { name: "Bea" } }],
      }),
    },
  });
  const args = {
    verb: "write",
    table: "Suppliers",
    operations: [{ op: "add", cells: { name: "Bea" } }],
    idempotencyKey: ID(830),
  };
  const first = await w.call("table", args);
  assert.equal(first.ok, true, JSON.stringify(first.value));
  assert.equal(first.value.table.id, TABLE);
  const again = await w.call("table", args);
  assert.equal(again.ok, true, JSON.stringify(again.value));
  assert.equal(again.value.replayed, true);
  assert.equal(again.value.rows[0].id, ROW);
  assert.ok(
    w.calls.some(([name, id]) => name === "readDocument" && id === TABLE),
    "the replay read the table as the person",
  );
  w.revoke(TABLE);
  const revoked = await w.call("table", args);
  assert.equal(revoked.ok, false, JSON.stringify(revoked.value));
  assert.equal(revoked.value.code, "not-found");
  assert.equal(revoked.value.replayed, undefined);
  assert.equal(w.rowCalls("add").length, 1, "written once");
});

test("write passes dryRun: true to the service and answers it", async () => {
  for (const [op, service, operation] of [
    ["add", "add", { op: "add", cells: { name: "Bea" } }],
    [
      "set",
      "change",
      { op: "set", rowId: ROW, expectedVersion: 2, cells: { name: "Cy" } },
    ],
    ["delete", "remove", { op: "delete", rowId: ROW }],
  ]) {
    const w = tableWorld();
    const answer = await w.call("table", {
      verb: "write",
      table: TABLE,
      operations: [operation],
      dryRun: true,
    });
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    assert.equal(answer.value.op, op);
    assert.equal(answer.value.dryRun, true, op);
    assert.equal(w.rowCalls(service).length, 1, op);
    assert.equal(w.rowCalls(service)[0].dryRun, true, op);
    const real = tableWorld();
    const saved = await real.call("table", {
      verb: "write",
      table: TABLE,
      operations: [operation],
    });
    assert.equal(saved.value.dryRun, undefined, op);
    assert.equal(real.rowCalls(service)[0].dryRun, undefined, op);
  }
});

test("find keeps the documents when the row search fails, rows marked incomplete", async () => {
  const w = tableWorld({
    rows: {
      findRows: () => {
        throw new StoreError("unavailable");
      },
    },
  });
  const answer = await w.call("find", {
    verb: "search",
    query: "Suppliers",
    kind: "table",
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(w.rowCalls("findRows").length, 1);
  assert.ok(
    answer.value.items.some((item) => item.id === TABLE),
    JSON.stringify(answer.value.items),
  );
  assert.deepEqual(answer.value.rows, []);
  assert.equal(answer.value.rowsTruncated, true);
  assert.equal(answer.value.code, undefined);
  assert.doesNotMatch(JSON.stringify(answer.value), /unavailable/);
});

test("find counts the row query's length in code points", async () => {
  const w = tableWorld();
  // One code point, two UTF-16 units: below the two-character minimum.
  const one = await w.call("find", {
    verb: "search",
    query: "\u{1F600}",
    kind: "table",
  });
  assert.equal(one.ok, true, JSON.stringify(one.value));
  assert.deepEqual(w.rowCalls("findRows"), []);
  await w.call("find", {
    verb: "search",
    query: "\u{1F600}\u{1F600}",
    kind: "table",
  });
  assert.equal(w.rowCalls("findRows").length, 1);
});

test("describe names a column's marked values and its dates after today", async () => {
  const w = tableWorld({
    rows: {
      query: (input) => {
        if (input.ranges) return { count: 5, marked: 3, ranges: {} };
        if (input.sum === "amount")
          return { count: 5, marked: 2, sum: { marked: 2 } };
        if (input.filter) return { count: 4, marked: 0 };
        return { count: 0, marked: 0 };
      },
    },
  });
  const answer = await w.call("table", { verb: "describe", table: TABLE });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  const today = answer.value.asOf.slice(0, 10);
  const dated = w.rowCalls("query").filter((input) => input.filter);
  assert.deepEqual(
    dated.map((input) => input.filter),
    [[{ key: "due", op: "gt", value: today }]],
  );
  assert.deepEqual(
    w
      .rowCalls("query")
      .filter((input) => input.sum)
      .map((input) => input.sum),
    ["amount"],
  );
  assert.deepEqual(
    answer.value.weaknesses.map(({ kind, column, count }) => ({
      kind,
      column,
      count,
    })),
    [
      { kind: "marked", column: undefined, count: 3 },
      { kind: "marked", column: "amount", count: 2 },
      { kind: "after-today", column: "due", count: 4 },
    ],
  );
});

test("read passes view, sort and cursor to the row store as dir and after", async () => {
  const w = tableWorld({
    rows: {
      list: () => ({
        rows: [{ id: ROW, version: 1, cells: { name: "Bea" } }],
        nextCursor: "c-2",
        changeSeq: 7,
        marked: 0,
        hiddenColumns: [],
      }),
    },
  });
  const answer = await w.call("table", {
    verb: "read",
    table: TABLE,
    view: "all",
    sort: { key: "due", desc: true },
    cursor: "c-1",
    limit: 5,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  const [input] = w.rowCalls("list");
  assert.equal(input.documentId, TABLE);
  assert.equal(input.view, "all");
  assert.deepEqual(input.sort, { key: "due", dir: "desc" });
  assert.equal(input.after, "c-1");
  assert.equal(input.limit, 5);
  assert.equal(answer.value.nextCursor, "c-2");
  assert.equal(answer.value.changeSeq, 7);
  assert.ok(answer.value.leftOut.includes("more rows: follow nextCursor"));
  await w.call("table", { verb: "read", table: TABLE, sort: { key: "name" } });
  const second = w.rowCalls("list")[1];
  assert.deepEqual(second.sort, { key: "name", dir: "asc" });
  assert.equal(second.after, undefined);
  assert.equal(second.view, undefined);
  const unknown = await w.call("table", {
    verb: "read",
    table: TABLE,
    sort: { key: "colour" },
  });
  assert.equal(unknown.value.code, "unknown-column");
  assert.equal(w.rowCalls("list").length, 2);
});
