/**
 * DG-584 (unit): the hosted MCP table slice over fake adapters: the `table`
 * facade (server/managed/mcp/table-tools.mjs: describe, read, write), the
 * `rows` argument of document_copy (public-edit.mjs), find kind table with
 * its row parts (document-tools.mjs) and the row anchor of comment_create
 * (comment-tools.mjs), and DG-594's verbs history and restore over a fake
 * history service. Every assertion reads the raw tools/call answer. No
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
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { answerPins } from "../../server/managed/mcp-retry-binding.mjs";
import { cellValue } from "../../server/managed/mcp/table-tools.mjs";
import { readFileSync } from "node:fs";
import { TABLE_GUIDE } from "../../server/managed/mcp/table-guide.mjs";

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

function tableWorld({
  rows: rowOverrides = {},
  history: historyOverrides = {},
  live: liveOverrides,
  yaml = TABLE_YAML,
  // What `reader` may read of TABLE, `{ title, yaml }`: a newer version is not published.
  published = null,
} = {}) {
  const author = actorFor(ID(100));
  const stranger = actorFor(ID(101));
  // DG-594: reads the table, may not change its rows.
  const reader = actorFor(ID(102));
  const docs = new Map([
    [TABLE, { kind: "table", title: "Suppliers", yaml }],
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
  const onlyPublished = (actor, id) =>
    published !== null && actor?.id === reader.id && id === TABLE;
  const readable = (actor, id) =>
    !onlyPublished(actor, id) &&
    (actor?.id === author.id || actor?.id === reader.id) &&
    docs.has(id) &&
    !revoked.has(id);
  const calls = [];
  const record = (name) => (input) => {
    calls.push([name, input]);
    return rowOverrides[name]
      ? rowOverrides[name](input)
      : { changeSeq: 1, rows: [] };
  };
  const tableRows = {
    offers: async (input) => ({
      documentId: input.documentId,
      offers: rowOverrides.offers?.(input) ?? [],
    }),
    linkedFrom: async (input) => ({
      documentId: input.documentId,
      links: rowOverrides.linkedFrom?.(input) ?? [],
    }),
    linkGaps: async (input) => ({
      documentId: input.documentId,
      unmatched: rowOverrides.linkGaps?.(input) ?? {},
    }),
    rowsRight: async (input) => {
      calls.push(["rowsRight", input]);
      return {
        documentId: input.documentId,
        rowsRight: rowOverrides.rowsRight ?? "none",
      };
    },
    // DG-583: describe's hidden columns, from the service that reads no row.
    hiddenColumns: async (input) => {
      calls.push(["hiddenColumns", input]);
      return {
        documentId: input.documentId,
        hiddenColumns: (await rowOverrides.list?.(input))?.hiddenColumns ?? [],
        ...(rowOverrides.linkedColumns
          ? { linkedColumns: rowOverrides.linkedColumns }
          : {}),
        // DG-588: the person's own request, answered only when it is asked for.
        ...(rowOverrides.waitingRequest && input.waiting === true
          ? { waitingRequest: rowOverrides.waitingRequest }
          : {}),
      };
    },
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
    // DG-615 S5: switched off unless a test switches it on.
    erase: async (input) => record("erase")(input),
    erasureOn: () => rowOverrides.erasureOn?.() === true,
    // DG-615 milestone 3: the person's own answers.
    myAnswers: async (input) => record("myAnswers")(input),
    eraseMyAnswers: async (input) => record("eraseMyAnswers")(input),
    findRows: async (input) => {
      calls.push(["findRows", input]);
      return rowOverrides.findRows?.(input) ?? { rows: [], truncated: false };
    },
  };
  // DG-594: the history services, deciding as the routes' services do: a
  // reader reads a row's changes and is refused a restore (forbidden).
  const tableHistory = {
    changes: async (input) => {
      calls.push(["changes", input]);
      if (historyOverrides.changes) return historyOverrides.changes(input);
      return {
        documentId: input.documentId,
        rowId: input.rowId,
        hiddenColumns: [],
        changes: [],
        nextBefore: null,
      };
    },
    // DG-585: the deleted rows, read as a history is.
    deletedRows: async (input) => {
      calls.push(["deletedRows", input]);
      if (historyOverrides.deletedRows)
        return historyOverrides.deletedRows(input);
      return { documentId: input.documentId, rows: [], nextBefore: null };
    },
    restore: async (input) => {
      calls.push(["restore", input]);
      if (input.actor?.id !== author.id) throw new StoreError("forbidden");
      if (historyOverrides.restore) return historyOverrides.restore(input);
      return {
        documentId: input.documentId,
        scope: input.scope,
        toSeq: 1,
        basedOn: 3,
        changeSeq: input.dryRun ? null : 4,
        rows: [],
        ...(input.dryRun ? { dryRun: true } : {}),
      };
    },
    // The undelete of rows by id, deciding as the delete: a reader is
    // refused (forbidden).
    undelete: async (input) => {
      calls.push(["undelete", input]);
      if (input.actor?.id !== author.id) throw new StoreError("forbidden");
      if (historyOverrides.undelete) return historyOverrides.undelete(input);
      return {
        documentId: input.documentId,
        changeSeq: input.dryRun ? null : 9,
        rows: input.ids.map((rowId, i) => ({
          rowId,
          version: 1,
          position: `a${i}`,
        })),
        ...(input.dryRun ? { dryRun: true } : {}),
      };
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
      if (onlyPublished(actor, documentId)) {
        const { headRevisionId: _head, ...document } = doc(documentId);
        return {
          document: { ...document, title: published.title },
          publication: { id: ID(650), revisionId: "r-published" },
          snapshot: { root: { yaml: published.yaml } },
        };
      }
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
    writes: published
      ? { saveRevision: async (input) => calls.push(["saveRevision", input]) }
      : stub,
    history: stub,
    deletions: stub,
    personal: stub,
    moves: stub,
    proposals,
    references: stub,
    copies: copyAdapter,
    comments,
    tableRows,
    tableHistory,
    // DG-589: the live table services, only when a test gives them.
    ...(liveOverrides ? { tableLive: liveOverrides } : {}),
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
  return {
    call,
    calls,
    rowCalls,
    copies,
    threads,
    author,
    stranger,
    reader,
    revoke,
    tools,
  };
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

test("who may read only the publication gets it, and nothing of the newer version", async () => {
  const published = {
    title: "Suppliers 2026",
    yaml: TABLE_YAML.replace("title: Suppliers", "title: Suppliers 2026")
      .replace("label: Name", "label: Company")
      .replace("key: due", "key: until"),
  };
  const w = tableWorld({ published });
  const ask = (args, actor = w.reader) =>
    w.call("table", { table: TABLE, ...args }, actor);
  const described = await ask({ verb: "describe" });
  assert.equal(described.ok, true, JSON.stringify(described.value));
  assert.equal(described.value.table.title, "Suppliers 2026");
  assert.deepEqual(
    described.value.columns.map(({ key, label }) => [key, label]),
    [
      ["name", "Company"],
      ["amount", "Amount"],
      ["until", "Due"],
      ["paid", "Paid"],
      ["status", "Status"],
    ],
  );
  assert.equal(described.value.revisionId, "r-published");
  assert.equal(described.value.etag, null);
  const answers = [described];
  for (const args of [
    { verb: "read", sort: { key: "until" } },
    { verb: "query", groupBy: "until" },
    { verb: "history", rowId: ROW },
    { verb: "deleted" },
  ]) {
    const answer = await ask(args);
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    assert.equal(answer.value.table.title, "Suppliers 2026", args.verb);
    answers.push(answer);
  }
  // A column only the newer version has is unknown, as on the page.
  const unknown = await ask({ verb: "read", sort: { key: "due" } });
  assert.equal(unknown.value.code, "unknown-column");
  for (const { value } of [...answers, unknown])
    assert.ok(
      !JSON.stringify(value).includes(`r-${TABLE}`),
      JSON.stringify(value),
    );
  // The rows' service decides a write; the definition is not theirs to save.
  const write = await ask({
    verb: "write",
    operations: [{ op: "add", cells: { until: "2027-01-20" } }],
  });
  assert.equal(write.ok, true, JSON.stringify(write.value));
  const refused = await ask({
    verb: "define",
    changes: [{ op: "removeColumn", key: "paid" }],
    dryRun: true,
  });
  assert.equal(refused.value.code, "not-found");
  assert.deepEqual(w.rowCalls("saveRevision"), []);
  // An unreadable table answers as before, and its author reads the newest.
  const hidden = await ask({ verb: "describe" }, w.stranger);
  const other = await ask({ verb: "describe", table: CHART });
  assert.deepEqual(hidden.value, {
    ...other.value,
    requestId: hidden.value.requestId,
  });
  assert.equal(hidden.value.code, "not-found");
  const own = await ask({ verb: "describe" }, w.author);
  assert.equal(own.value.table.title, "Suppliers");
  assert.equal(own.value.revisionId, `r-${TABLE}`);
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

test("DG-588 needs-confirmation names what Public would show; only confirm: true goes on", async () => {
  const shows = [
    {
      documentId: TABLE,
      title: "Suppliers",
      columns: ["Name", "Phone"],
      rows: [{ id: ROW, text: "East" }],
      count: 1,
    },
  ];
  const sent = [];
  const w = tableWorld({
    rows: {
      add: (input) => {
        sent.push(input);
        if (input.confirm !== true)
          throw new TableRowsError("needs-confirmation", { shows });
        return { rows: [], links: [], marked: 0, changeSeq: 4 };
      },
    },
  });
  const args = {
    verb: "write",
    table: TABLE,
    operations: [{ op: "add", cells: { name: "Bea" } }],
  };
  const asked = await w.call("table", args);
  assert.equal(asked.ok, false);
  assert.equal(asked.value.code, "needs-confirmation");
  assert.deepEqual(asked.value.shows, shows);
  assert.match(asked.value.hint, /only after their yes/);
  const done = await w.call("table", { ...args, confirm: true });
  assert.equal(done.ok, true, JSON.stringify(done.value));
  assert.equal(sent.length, 2);
  assert.equal(typeof sent[1].requestId, "string");
  assert.ok(sent[1].requestId.length > 0);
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

test("write add takes position as the decimal string read answers, and a plain number", async () => {
  // DG-585 parity (7): the schema said number while the row store takes a
  // decimal string, so a read's position was refused and a number reached
  // the store as a number, which it refused as invalid-request.
  const add = async (position) => {
    const w = tableWorld();
    const answer = await w.call("table", {
      verb: "write",
      table: TABLE,
      operations: [{ op: "add", cells: { name: "Bea" }, position }],
    });
    return { answer, sent: w.rowCalls("add") };
  };
  for (const [given, stored] of [
    ["1.5", "1.5"],
    ["-2", "-2"],
    ["12345678901234567890.25", "12345678901234567890.25"],
    [3, "3"],
    [2.75, "2.75"],
    [-1, "-1"],
  ]) {
    const { answer, sent } = await add(given);
    assert.equal(answer.ok, true, `${given}: ${JSON.stringify(answer.value)}`);
    assert.equal(sent.length, 1, String(given));
    assert.deepEqual(sent[0].rows, [
      { cells: { name: "Bea" }, position: stored },
    ]);
  }
  for (const given of ["1e3", "abc", "1.", ".5", "1".repeat(65), 1e21, 1e-7]) {
    const { answer, sent } = await add(given);
    assert.equal(answer.ok, false, String(given));
    assert.equal(answer.value.code, "invalid-request", String(given));
    assert.match(JSON.stringify(answer.value), /position/, String(given));
    assert.deepEqual(sent, [], String(given));
  }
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

// DG-585 (row move). Revert note: fails without the `after` handling in
// writeRows (server/managed/mcp/table-tools.mjs): set without cells was
// refused and `after` never reached the service.
test("set with after reaches the row service as a move, with or without cells", async () => {
  const OTHER = ID(801);
  for (const [operation, expected] of [
    [
      { op: "set", rowId: ROW, expectedVersion: 2, after: OTHER },
      { rowId: ROW, version: 2, after: OTHER },
    ],
    [
      { op: "set", rowId: ROW, expectedVersion: 2, after: null },
      { rowId: ROW, version: 2, after: null },
    ],
    [
      {
        op: "set",
        rowId: ROW,
        expectedVersion: 2,
        cells: { name: "Cy" },
        after: OTHER,
      },
      { rowId: ROW, version: 2, cells: { name: "Cy" }, after: OTHER },
    ],
  ]) {
    const w = tableWorld();
    const answer = await w.call("table", {
      verb: "write",
      table: TABLE,
      operations: [operation],
    });
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    assert.equal(w.rowCalls("change").length, 1);
    assert.deepEqual(w.rowCalls("change")[0].rows, [expected]);
  }
});

// DG-585 (row move). Revert note: fails without the set checks in writeRows
// (table-tools.mjs): "set needs cells, after or both" and "cannot go after
// itself" are the new words; add with after was let through.
test("set with neither cells nor after, after itself, or add with after is refused in words before any call", async () => {
  for (const [operation, words] of [
    [
      { op: "set", rowId: ROW, expectedVersion: 2 },
      /set needs cells, after or both/,
    ],
    [
      { op: "set", rowId: ROW, expectedVersion: 2, after: ROW },
      /cannot go after itself/,
    ],
    [
      { op: "add", cells: { name: "Bea" }, after: ROW },
      /add takes cells and position only/,
    ],
    [
      { op: "set", rowId: ROW, expectedVersion: 2, position: 3 },
      /set moves a row with after/,
    ],
  ]) {
    const w = tableWorld();
    const answer = await w.call("table", {
      verb: "write",
      table: TABLE,
      operations: [operation],
    });
    assert.equal(
      answer.value.code,
      "invalid-request",
      JSON.stringify(operation),
    );
    assert.match(JSON.stringify(answer.value), words);
    for (const name of ["add", "change", "remove"])
      assert.deepEqual(w.rowCalls(name), [], name);
  }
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

// Expected red when describe passes the service's entries on as they are.
test("describe's linkedFrom says the table, key and label, never its published table", async () => {
  const table = { id: ID(650), title: "Calls" };
  const w = tableWorld({
    rows: {
      linkedFrom: () => [
        {
          table,
          publishedTableId: ID(651),
          key: "sup",
          label: "Supplier",
          columns: [],
        },
      ],
    },
  });
  const answer = await w.call("table", { verb: "describe", table: TABLE });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(answer.value.linkedFrom, [
    { table, key: "sup", label: "Supplier" },
  ]);
});

test("DG-586 describe names what links hold, the table they point to, and the names not found there", async () => {
  const linkedYaml = TABLE_YAML.replace(
    "views:",
    `  - { key: firm, label: Firm, type: link, table: ws/${TWIN}, many: true }
  - { key: phone, label: Phone, type: lookup, via: firm, column: name }
views:`,
  );
  const gap = { count: 3, names: [{ name: "Brightlne", count: 3 }] };
  const w = tableWorld({
    yaml: linkedYaml,
    rows: {
      linkedColumns: {
        firm: { type: "link", many: true, table: { id: TWIN, title: "Twins" } },
        phone: { type: "text", many: true },
      },
      linkGaps: () => ({ firm: gap }),
    },
  });
  const answer = await w.call("table", { verb: "describe", table: TABLE });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  const byKey = Object.fromEntries(
    answer.value.columns.map((column) => [column.key, column]),
  );
  assert.deepEqual(byKey.firm.linksTo, { id: TWIN, title: "Twins" });
  assert.equal(byKey.phone.holds, "text");
  assert.equal(byKey.phone.many, true);
  assert.equal("holds" in byKey.name, false);
  assert.deepEqual(answer.value.weaknesses, [
    { kind: "unmatched", column: "firm", ...gap },
  ]);
});

test("DG-586 query passes conditions on results and answers the groups", async () => {
  const groups = [{ value: "Open", count: 4 }];
  const w = tableWorld({
    rows: { query: () => ({ count: 5, marked: 0, groups }) },
  });
  const having = [{ of: "count", op: "isNot", value: 1 }];
  const ask = (args) =>
    w.call("table", { verb: "query", table: TABLE, ...args });
  const answer = await ask({ groupBy: "status", having });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(answer.value.groups, groups);
  assert.deepEqual(w.rowCalls("query")[0].having, [
    { of: "count", op: "is-not", value: 1 },
  ]);
  for (const args of [
    { having },
    { groupBy: "status", having: [{ of: "total", op: "gt", value: 1 }] },
  ])
    assert.equal((await ask(args)).ok, false);
  assert.equal(w.rowCalls("query").length, 1);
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

// DG-585 (gap G1): read takes ids, the rows API's `GET /rows?ids=`, alone.
// Revert note: without the `ids` property on read (table-tools.mjs) the schema refuses `ids` as an
// unknown argument, so the first call is invalid-request and no list call carries ids; without the
// stand-alone check, ids with sort reaches the row store and the refusal assertions fail.
test("read with ids passes just those rows to the row store, alone; a combination or too many are refused before any call", async () => {
  const OTHER = ID(801);
  const w = tableWorld({
    rows: {
      list: () => ({
        rows: [{ id: ROW, version: 3, cells: { name: "Bea" } }],
        nextCursor: null,
        changeSeq: 9,
        marked: 0,
        hiddenColumns: [],
      }),
    },
  });
  const answer = await w.call("table", {
    verb: "read",
    table: TABLE,
    ids: [ROW, OTHER],
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  const [input] = w.rowCalls("list");
  assert.deepEqual(input.ids, [ROW, OTHER]);
  // Alone: no page size, view, filter, sort or cursor goes with it.
  for (const key of ["limit", "view", "filter", "sort", "after"])
    assert.equal(input[key], undefined, key);
  assert.deepEqual(
    answer.value.rows.map((row) => [row.id, row.version]),
    [[ROW, 3]],
  );
  assert.equal(answer.value.nextCursor, null);
  for (const extra of [
    { view: "all" },
    { filter: [{ key: "name", op: "is", value: "Bea" }] },
    { sort: { key: "name" } },
    { group: "name" },
    { cursor: "c-1" },
    { limit: 5 },
  ]) {
    const refused = await w.call("table", {
      verb: "read",
      table: TABLE,
      ids: [ROW],
      ...extra,
    });
    assert.equal(refused.value.code, "invalid-request", JSON.stringify(extra));
  }
  for (const ids of [
    [],
    Array.from({ length: 101 }, (_, i) => ID(1000 + i)),
    [ROW, ROW],
    ["not-a-row"],
  ]) {
    const refused = await w.call("table", { verb: "read", table: TABLE, ids });
    assert.equal(refused.value.code, "invalid-request", JSON.stringify(ids));
  }
  assert.equal(w.rowCalls("list").length, 1);
});

// DG-594: history and restore. The services decide (table-history.mjs); the
// tool passes the key's person through and answers their refusals with the
// history routes' codes. PostgreSQL parity, with real keys and rights:
// scripts/integration/managed-mcp-table-history.test.mjs.

test("history passes the key's person and the row through and answers the page", async () => {
  const change = {
    seq: 2,
    at: "2027-01-20T09:00:00.000Z",
    actor: ID(100),
    via: "mcp",
    kind: "change",
    before: { amount: 1 },
    after: { amount: 2 },
  };
  const w = tableWorld({
    history: {
      changes: (input) => ({
        documentId: input.documentId,
        rowId: input.rowId,
        hiddenColumns: [],
        changes: [change],
        nextBefore: 2,
      }),
    },
  });
  // The author by title, the reader by ID (the fake search finds only the author's).
  for (const [who, table] of [
    [w.author, "Suppliers"],
    [w.reader, TABLE],
  ]) {
    const answer = await w.call(
      "table",
      { verb: "history", table, rowId: ROW, before: 9, limit: 1 },
      who,
    );
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    assert.equal(answer.value.verb, "history");
    assert.equal(answer.value.table.id, TABLE);
    assert.equal(answer.value.rowId, ROW);
    assert.deepEqual(answer.value.changes, [change]);
    assert.equal(answer.value.nextBefore, 2);
    assert.deepEqual(answer.value.leftOut, [
      "older changes: follow nextBefore",
    ]);
  }
  const asked = w.rowCalls("changes");
  assert.equal(asked.length, 2);
  assert.equal(asked[0].actor, w.author, "the key's person, unchanged");
  assert.equal(asked[1].actor, w.reader);
  assert.deepEqual(
    { ...asked[0], actor: undefined },
    { actor: undefined, documentId: TABLE, rowId: ROW, before: 9, limit: 1 },
  );
});

// DG-589: what changed since a read, and who is in the table. Proof: drop
// `after` or `limit` from the page call, or the people's names, and the
// first test fails; answer changes-expired through tableToolError and the
// second fails.
test("changes passes the key's person and the change number through and names people and who is here", async () => {
  const asked = [];
  const cyril = { id: ID(130), displayName: "Cyril Frei" };
  const change = {
    seq: 42,
    rowId: ROW,
    op: "set",
    keys: ["name"],
    author: cyril.id,
    via: "browser",
    at: "2027-01-20T09:00:00.000Z",
    version: 3,
    values: { name: "North" },
  };
  const w = tableWorld({
    live: {
      page: async (input) => {
        asked.push(input);
        return {
          documentId: TABLE,
          revisionId: "r",
          changes: [change],
          people: [cyril],
          changeSeq: 42,
          more: true,
          erased: 0,
          here: [{ ...cyril, markerColor: "#123456", seenAt: change.at }],
        };
      },
    },
  });
  const answer = await w.call(
    "table",
    { verb: "changes", table: TABLE, after: 41, limit: 1 },
    w.reader,
  );
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(asked, [
    { actor: w.reader, documentId: TABLE, after: 41, limit: 1 },
  ]);
  const { changes, people, changeSeq, more, here, leftOut } = answer.value;
  assert.deepEqual(changes, [change]);
  assert.deepEqual(people, [{ id: cyril.id, name: "Cyril Frei" }]);
  assert.deepEqual(here, [{ id: cyril.id, name: "Cyril Frei" }]);
  assert.deepEqual([changeSeq, more, leftOut.length], [42, true, 1]);
  // Without `after` nothing is asked: it is required.
  const bare = await w.call("table", { verb: "changes", table: TABLE });
  assert.equal(bare.value.code, "invalid-request");
  assert.equal(asked.length, 1);
});

// DG-589: an erasure takes changes away without a change number, so the count
// of rows ever erased is how a reader learns to read again, as the changes
// page answers it. Proof: drop `erased` from the verb's answer or from its
// output schema and this fails.
test("changes answers erased as the service counts it, 0 included, and its output schema requires it", async () => {
  for (const erased of [0, 3]) {
    const w = tableWorld({
      live: {
        page: async () => ({
          documentId: TABLE,
          revisionId: "r",
          changes: [],
          people: [],
          changeSeq: 42,
          more: false,
          erased,
          here: [],
        }),
      },
    });
    const answer = await w.call("table", {
      verb: "changes",
      table: TABLE,
      after: 42,
    });
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    assert.equal(answer.value.erased, erased);
    const { outputSchema } = w.tools.find((tool) => tool.name === "table");
    const output = compileInput(outputSchema).validate;
    assert.equal(output(answer.value), true, JSON.stringify(output.errors));
    const without = { ...answer.value };
    delete without.erased;
    assert.equal(output(without), false);
  }
});

test("changes too old is changes-expired and says to read the table again", async () => {
  const w = tableWorld({
    live: {
      page: async () => {
        throw new TableRowsError("changes-expired");
      },
    },
  });
  const answer = await w.call("table", {
    verb: "changes",
    table: TABLE,
    after: 1,
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.value.code, "changes-expired");
  assert.ok(answer.value.hint.includes("Read the table again"));
});

test("describe answers who is here and which rows the person may change, or names both left out", async () => {
  const w = tableWorld({
    live: {
      page: async () => assert.fail("describe asks no page"),
      about: async ({ actor }) => ({
        here: [
          {
            id: ID(130),
            displayName: "Cyril Frei",
            markerColor: null,
            seenAt: "",
          },
        ],
        rowsRight: actor.id === w.author.id ? "own" : "none",
      }),
    },
  });
  const mine = await w.call("table", { verb: "describe", table: TABLE });
  assert.deepEqual(mine.value.here, [{ id: ID(130), name: "Cyril Frei" }]);
  assert.equal(mine.value.rowsRight, "own");
  const theirs = await w.call(
    "table",
    { verb: "describe", table: TABLE },
    w.reader,
  );
  assert.equal(theirs.value.rowsRight, "none");
  const without = await tableWorld().call("table", {
    verb: "describe",
    table: TABLE,
  });
  assert.equal("rowsRight" in without.value, false);
  assert.ok(without.value.leftOut.includes("here and rowsRight: not answered"));
});

// DG-593: a table in Public whose draft has a new name and one column more. The live
// services decide as table-live-services.mjs does: on the newest version only, so
// they know no table for who reads only the published one.
const inPublic = ({ about, right } = {}) => {
  const asked = [];
  const w = tableWorld({
    yaml: TABLE_YAML.replace(
      "views:",
      "  - { key: margin, label: Margin, type: number }\nviews:",
    ),
    published: {
      title: "Vendors",
      yaml: TABLE_YAML.replace("title: Suppliers", "title: Vendors").replace(
        "label: Name",
        "label: Company",
      ),
    },
    rows: {
      query: () => ({ count: 2, marked: 1 }),
      linkedFrom: () => [
        { table: { id: TWIN, title: "Twins" }, key: "sup", label: "Vendor" },
      ],
      waitingRequest: ID(660),
      rowsRight: right,
    },
    live: {
      page: async () => assert.fail("describe asks no page"),
      about: async (input) => {
        asked.push(input.actor.id);
        if (about) return about(input);
        if (input.actor.id !== w.author.id) throw new StoreError("not-found");
        return { here: [], rowsRight: "all" };
      },
    },
  });
  return {
    ...w,
    asked,
    describe: (actor) =>
      w.call("table", { verb: "describe", table: TABLE }, actor),
  };
};

test("describe of a table in Public is whole for who may read only the publication", async () => {
  const w = inPublic();
  const { ok, value } = await w.describe(w.reader);
  assert.equal(ok, true, JSON.stringify(value));
  const { asOf, requestId: _request, ...told } = value;
  assert.equal(typeof asOf, "string");
  const { viewUrl, ...table } = told.table;
  assert.ok(viewUrl === undefined || viewUrl.includes(TABLE), viewUrl);
  assert.deepEqual(
    { ...told, table },
    {
      verb: "describe",
      table: { id: TABLE, title: "Vendors" },
      columns: [
        { key: "name", label: "Company", type: "text" },
        { key: "amount", label: "Amount", type: "number", unit: "EUR" },
        { key: "due", label: "Due", type: "date" },
        { key: "paid", label: "Paid", type: "check" },
        {
          key: "status",
          label: "Status",
          type: "choice",
          options: ["Open", "Paid"],
        },
      ],
      rows: { change: "contributors", own: false },
      views: [{ id: "all", name: "All", kind: "grid" }],
      colours: [],
      count: 2,
      marked: 1,
      weaknesses: [
        {
          kind: "marked",
          count: 1,
          note: "Values that do not fit their column, kept as typed.",
        },
        { kind: "after-today", column: "due", count: 2 },
      ],
      offers: [],
      linkedFrom: [
        { table: { id: TWIN, title: "Twins" }, key: "sup", label: "Vendor" },
      ],
      here: [],
      rowsRight: "none",
      hiddenColumns: [],
      revisionId: "r-published",
      etag: null,
      leftOut: ["range (smallest, largest): not answered"],
    },
  );
  const said = JSON.stringify(value);
  for (const ofDraft of [
    "Suppliers",
    "margin",
    "Margin",
    `r-${TABLE}`,
    ID(660),
  ])
    assert.ok(!said.includes(ofDraft), `${ofDraft}: ${said}`);
  assert.deepEqual(w.asked, [w.reader.id]);
  // Its author reads the draft as before, with the request that waits.
  const { value: own } = await w.describe(w.author);
  assert.deepEqual(
    [own.table.title, own.revisionId, own.rowsRight, own.waitingRequest],
    ["Suppliers", `r-${TABLE}`, "all", ID(660)],
  );
  assert.ok(own.columns.some(({ key }) => key === "margin"));
});

// Expected red with `rowsRight: "none"` for every reader in `describe`.
test("describe of a table in Public says which rows its reader may change, as the row services decide", async () => {
  for (const right of ["all", "own", "none"]) {
    const w = inPublic({ right });
    const { ok, value } = await w.describe(w.reader);
    assert.equal(ok, true, JSON.stringify(value));
    assert.deepEqual([value.here, value.rowsRight], [[], right]);
    const [asked, ...more] = w.rowCalls("rowsRight");
    assert.deepEqual(
      [asked.documentId, asked.actor.id, more],
      [TABLE, w.reader.id, []],
    );
  }
});

test("describe of a table in Public stays not-found for a stranger", async () => {
  const w = inPublic();
  const { ok, value } = await w.describe(w.stranger);
  assert.equal(ok, false, JSON.stringify(value));
  assert.equal(value.code, "not-found");
  assert.deepEqual(w.asked, []);
  assert.deepEqual(w.rowCalls("hiddenColumns"), []);
});

test("describe of a table in Public passes every other refusal of the live services on", async () => {
  for (const code of ["forbidden", "service-unavailable"]) {
    const w = inPublic({
      about: () => {
        throw new StoreError(code);
      },
    });
    const { ok, value } = await w.describe(w.reader);
    assert.equal(ok, false, JSON.stringify(value));
    assert.equal(value.code, code);
    assert.deepEqual(w.asked, [w.reader.id]);
  }
  // Something else that only bears the code is no such refusal.
  const w = inPublic({
    about: () => {
      throw Object.assign(new Error("no table"), { code: "not-found" });
    },
  });
  const { ok, value } = await w.describe(w.reader);
  assert.equal(ok, false, JSON.stringify(value));
  assert.deepEqual(w.rowCalls("rowsRight"), []);
});

test("describe is not-found when the draft it was reading is gone for the person meanwhile", async () => {
  const w = inPublic({
    about: () => {
      throw new StoreError("not-found");
    },
  });
  const { ok, value } = await w.describe(w.author);
  assert.equal(ok, false, JSON.stringify(value));
  assert.equal(value.code, "not-found");
  assert.deepEqual(w.asked, [w.author.id]);
});

// DG-585: the verb deleted lists a table's deleted rows through the history
// services' deletedRows, as the key's person, paged as history is.
test("deleted passes the key's person and the page through and answers the deleted rows", async () => {
  const gone = {
    rowId: ROW,
    seq: 7,
    at: "2027-01-20T09:00:00.000Z",
    actor: ID(100),
    via: "browser",
    cells: { amount: 3 },
  };
  const w = tableWorld({
    history: {
      deletedRows: (input) => ({
        documentId: input.documentId,
        rows: [gone],
        nextBefore: 7,
      }),
    },
  });
  for (const [who, table] of [
    [w.author, "Suppliers"],
    [w.reader, TABLE],
  ]) {
    const answer = await w.call(
      "table",
      { verb: "deleted", table, before: 9, limit: 1 },
      who,
    );
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    assert.equal(answer.value.verb, "deleted");
    assert.equal(answer.value.table.id, TABLE);
    assert.deepEqual(answer.value.rows, [gone]);
    assert.equal(answer.value.nextBefore, 7);
    assert.deepEqual(answer.value.leftOut, [
      "older deleted rows: follow nextBefore",
    ]);
    assert.equal(typeof answer.value.asOf, "string");
  }
  const asked = w.rowCalls("deletedRows");
  assert.equal(asked.length, 2);
  assert.equal(asked[0].actor, w.author, "the key's person, unchanged");
  assert.equal(asked[1].actor, w.reader);
  assert.deepEqual(
    { ...asked[0], actor: undefined },
    { actor: undefined, documentId: TABLE, before: 9, limit: 1 },
  );
  // Not for a stranger: not-found, and no service call.
  const hidden = await w.call(
    "table",
    { verb: "deleted", table: TABLE },
    w.stranger,
  );
  assert.equal(hidden.ok, false);
  assert.equal(hidden.value.code, "not-found");
  assert.equal(w.rowCalls("deletedRows").length, 2);
  // A rowId is not the verb's argument.
  const wrong = await w.call("table", {
    verb: "deleted",
    table: TABLE,
    rowId: ROW,
  });
  assert.equal(wrong.ok, false);
  assert.equal(w.rowCalls("deletedRows").length, 2);
});

test("history and restore of a table the person may not read are not-found and reach no history service", async () => {
  const w = tableWorld();
  const history = await w.call(
    "table",
    { verb: "history", table: TABLE, rowId: ROW },
    w.stranger,
  );
  assert.equal(history.ok, false);
  assert.equal(history.value.code, "not-found");
  const restore = await w.call(
    "table",
    { verb: "restore", table: TABLE, scope: "row", rowId: ROW, seq: 1 },
    w.stranger,
  );
  assert.equal(restore.value.code, "not-found");
  const chart = await w.call("table", {
    verb: "restore",
    table: CHART,
    scope: "table",
    seq: 1,
  });
  assert.equal(chart.value.code, "not-found");
  assert.deepEqual(w.rowCalls("changes"), []);
  assert.deepEqual(w.rowCalls("restore"), []);
});

test("restore with dryRun passes dryRun to the service and answers its list, nothing written", async () => {
  const list = [
    { rowId: ROW, action: "change", cells: { amount: { now: 2, then: 1 } } },
  ];
  const w = tableWorld({
    history: {
      restore: (input) => ({
        documentId: input.documentId,
        scope: input.scope,
        toSeq: 1,
        basedOn: 3,
        changeSeq: input.dryRun ? null : 4,
        rows: list,
        ...(input.dryRun ? { dryRun: true } : {}),
      }),
    },
  });
  const answer = await w.call("table", {
    verb: "restore",
    table: TABLE,
    scope: "cell",
    rowId: ROW,
    key: "amount",
    seq: 1,
    dryRun: true,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.dryRun, true);
  assert.equal(answer.value.changeSeq, null);
  assert.equal(answer.value.basedOn, 3);
  assert.deepEqual(answer.value.rows, list);
  const [asked] = w.rowCalls("restore");
  assert.equal(asked.actor, w.author);
  assert.deepEqual(
    { ...asked, actor: undefined },
    {
      actor: undefined,
      documentId: TABLE,
      scope: "cell",
      rowId: ROW,
      key: "amount",
      seq: 1,
      dryRun: true,
    },
  );
  // No row write besides the restore's own (dry) call.
  assert.deepEqual(
    w.calls
      .map(([name]) => name)
      .filter((name) => ["add", "change", "remove"].includes(name)),
    [],
  );
  // Without dryRun the service is told so, with basedOn and a moment.
  const real = await w.call("table", {
    verb: "restore",
    table: TABLE,
    scope: "table",
    at: "2027-01-20T09:00:00Z",
    basedOn: 3,
  });
  assert.equal(real.ok, true, JSON.stringify(real.value));
  assert.equal(real.value.dryRun, undefined);
  assert.equal(real.value.changeSeq, 4);
  const second = w.rowCalls("restore")[1];
  assert.equal(second.dryRun, false);
  assert.equal(second.at, "2027-01-20T09:00:00Z");
  assert.equal(second.basedOn, 3);
});

test("a reader's restore is forbidden, dryRun too, as the restore route answers it", async () => {
  const w = tableWorld();
  for (const dryRun of [true, false]) {
    const answer = await w.call(
      "table",
      { verb: "restore", table: TABLE, scope: "table", seq: 1, dryRun },
      w.reader,
    );
    assert.equal(answer.ok, false);
    assert.equal(answer.value.code, "forbidden", JSON.stringify(answer.value));
  }
  // The person reached the service: it decided, not the tool.
  assert.deepEqual(
    w.rowCalls("restore").map((input) => input.actor),
    [w.reader, w.reader],
  );
});

test("the guide and the served skill tell the assistant to send the dryRun's basedOn back, never its changeSeq", () => {
  // A dryRun answers changeSeq null and the token in basedOn
  // (table-history.mjs); advice to send changeSeq would send null.
  const skill = readFileSync(
    new URL("../../mcp/skills/atlas/references/tables.md", import.meta.url),
    "utf8",
  );
  for (const [name, text] of [
    ["guide", TABLE_GUIDE.rules.join("\n")],
    ["skill", skill],
  ]) {
    const flat = text.replace(/\s+/g, " ");
    assert.doesNotMatch(
      flat,
      /basedOn`? (set to )?(that|the|its) `?changeSeq/,
      name,
    );
    assert.match(flat, /send that `?basedOn`? back/, name);
  }
});

test("restore refusals answer the history routes' codes", async () => {
  const cases = [
    [new TableRowsError("not-own-row"), "forbidden"],
    [new StoreError("forbidden"), "forbidden"],
    [new TableRowsError("restore-too-old"), "conflict"],
    [new TableRowsError("row-absent-then"), "conflict"],
    [new TableRowsError("unknown-column", { key: "gone" }), "unknown-column"],
    [new TableRowsError("cell-changed", { rows: [] }), "cell-changed"],
    [
      new TableRowsError("capacity-exceeded", {
        limit: "rowsPerRestore",
        max: 5000,
      }),
      "limit-reached",
    ],
  ];
  for (const [error, code] of cases) {
    const w = tableWorld({
      history: {
        restore: () => {
          throw error;
        },
      },
    });
    const answer = await w.call("table", {
      verb: "restore",
      table: TABLE,
      scope: "row",
      rowId: ROW,
      seq: 1,
    });
    assert.equal(answer.ok, false);
    assert.equal(
      answer.value.code,
      code,
      `${error.code}: ${answer.value.code}`,
    );
    if (code === "limit-reached") {
      assert.equal(answer.value.limit, "rowsPerRestore");
      assert.equal(answer.value.max, 5000);
      assert.match(answer.value.hint, /restore single rows or cells/);
    }
    if (code === "cell-changed")
      assert.match(answer.value.hint, /dryRun again/);
    if (code === "unknown-column") assert.equal(answer.value.key, "gone");
  }
});

test("restore arguments are checked before any call, each reason named", async () => {
  const w = tableWorld();
  for (const [args, reason] of [
    [{ scope: "cell", rowId: ROW, seq: 1 }, /key: required for scope cell/],
    [{ scope: "row", seq: 1 }, /rowId: required for scope row/],
    [{ scope: "table", rowId: ROW, seq: 1 }, /rowId: only scope cell or row/],
    [{ scope: "table" }, /seq or at: give exactly one/],
    [
      { scope: "table", seq: 1, at: "2027-01-20T09:00:00Z" },
      /seq or at: give exactly one/,
    ],
    [
      { scope: "row", rowId: ROW, at: "2027-01-20T09:00:00Z" },
      /at: only scope table takes it/,
    ],
  ]) {
    const answer = await w.call("table", {
      verb: "restore",
      table: TABLE,
      ...args,
    });
    assert.equal(answer.value.code, "invalid-request", JSON.stringify(args));
    assert.match(JSON.stringify(answer.value), reason);
  }
  // A history page is at most 100 changes.
  const page = await w.call("table", {
    verb: "history",
    table: TABLE,
    rowId: ROW,
    limit: 101,
  });
  assert.equal(page.value.code, "invalid-request");
  assert.deepEqual(w.rowCalls("restore"), []);
  assert.deepEqual(w.rowCalls("changes"), []);
});

test("without the history services, history, deleted and restore are service-unavailable", async () => {
  const w = tableWorld({
    history: {
      changes: () => {
        throw new Error("never");
      },
    },
  });
  // A protocol built without tableHistory answers 503 for both verbs.
  const tools = createManagedTools({
    reads: {
      tenantId: TENANT,
      async getDocument({ documentId }) {
        return {
          value: {
            id: documentId,
            kind: "table",
            title: "Suppliers",
            folderId: ID(1),
            headRevisionId: "r",
          },
        };
      },
      async getRevision() {
        return { id: "r", yaml: TABLE_YAML };
      },
    },
    tableRows: {
      list() {},
      query() {},
      add() {},
      change() {},
      remove() {},
      hiddenColumns() {},
    },
  });
  const protocol = createMcpProtocol({ tools });
  for (const args of [
    { verb: "history", table: TABLE, rowId: ROW },
    { verb: "deleted", table: TABLE },
    { verb: "restore", table: TABLE, scope: "table", seq: 1, dryRun: true },
  ]) {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "table", arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor: w.author,
      requestId: "req-no-history",
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    const value = JSON.parse(response.result.content[0].text);
    assert.equal(value.code, "service-unavailable", JSON.stringify(value));
  }
});

// DG-615 S5: the verb erase. PostgreSQL parity, with real keys, rights and the
// switch: scripts/integration/managed-mcp-table-history.test.mjs.
test("erase answers erasure-off while switched off, before it reads the table", async () => {
  const w = tableWorld();
  for (const dryRun of [true, false]) {
    const before = w.calls.length;
    const answer = await w.call("table", {
      verb: "erase",
      table: TABLE,
      rows: [{ rowId: ROW }],
      dryRun,
    });
    assert.equal(answer.ok, false);
    assert.equal(
      answer.value.code,
      "erasure-off",
      JSON.stringify(answer.value),
    );
    assert.equal(w.calls.length, before, "nothing was read or called");
  }
  assert.deepEqual(w.rowCalls("erase"), []);
});

test("erase, switched on, passes the person, the table and the rows to the service and answers its counts", async () => {
  const counts = { rows: 1, changes: 2, links: 0, threads: 1, pictures: 0 };
  const w = tableWorld({
    rows: {
      erasureOn: () => true,
      erase: (input) => ({
        documentId: input.documentId,
        erased: 1,
        ...(input.dryRun ? { counts, dryRun: true } : {}),
      }),
    },
  });
  const dry = await w.call("table", {
    verb: "erase",
    table: TABLE,
    rows: [{ rowId: ROW }],
    dryRun: true,
  });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.equal(dry.value.verb, "erase");
  assert.equal(dry.value.table.id, TABLE);
  assert.equal(dry.value.erased, 1);
  assert.deepEqual(dry.value.counts, counts);
  assert.equal(dry.value.dryRun, true);
  const [input] = w.rowCalls("erase");
  assert.equal(input.actor, w.author);
  assert.equal(input.documentId, TABLE);
  assert.deepEqual(input.rows, [{ rowId: ROW }]);
  assert.equal(input.dryRun, true);
  assert.equal(typeof input.requestId, "string");

  const duplicate = await w.call("table", {
    verb: "erase",
    table: TABLE,
    rows: [{ rowId: ROW }, { rowId: ROW }],
  });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.value.code, "invalid-request");
  assert.equal(w.rowCalls("erase").length, 1);
});

// DG-615 milestone 3: the verbs my-answers and erase-my-answers over the row
// services' myAnswers and eraseMyAnswers. PostgreSQL parity (only your own
// answers, not-own-answer for anyone else's): the routes' DB suite,
// scripts/integration/managed-table-answers.test.mjs.
const ANSWER = { tableId: TABLE, rowId: ROW };

test("my-answers passes the key's person, the cursor and the page size to myAnswers and answers its page", async () => {
  const page = {
    erasure: "off",
    deletedKeptDays: 120,
    tables: [
      {
        tableId: TABLE,
        title: "Suppliers",
        columns: [{ key: "name", label: "Name" }],
        answers: [
          {
            rowId: ROW,
            answeredAt: "2026-12-20T10:00:00.000Z",
            private: false,
            cells: { name: "Ada" },
          },
        ],
      },
    ],
    nextCursor: "next",
  };
  const w = tableWorld({ rows: { myAnswers: () => page } });
  const first = await w.call("table", { verb: "my-answers" });
  assert.equal(first.ok, true, JSON.stringify(first.value));
  assert.equal(first.value.verb, "my-answers");
  assert.equal(first.value.erasure, "off");
  assert.equal(first.value.deletedKeptDays, 120);
  assert.deepEqual(first.value.tables, page.tables);
  assert.equal(first.value.nextCursor, "next");
  const second = await w.call("table", {
    verb: "my-answers",
    cursor: "next",
    limit: 50,
  });
  assert.equal(second.ok, true, JSON.stringify(second.value));
  const [one, two] = w.rowCalls("myAnswers");
  assert.equal(one.actor, w.author);
  assert.equal(one.limit, 100);
  assert.equal(one.cursor, undefined);
  assert.equal(two.cursor, "next");
  assert.equal(two.limit, 50);
  // Only the person's own answers: the services read no other person.
  for (const input of [one, two])
    assert.deepEqual(
      Object.keys(input).sort(),
      ["actor", "limit"]
        .concat(input.cursor === undefined ? [] : ["cursor"])
        .sort(),
    );
});

test("erase-my-answers answers erasure-off while switched off, before any call", async () => {
  const w = tableWorld();
  for (const args of [{ answers: [ANSWER] }, { all: true, dryRun: true }]) {
    const before = w.calls.length;
    const answer = await w.call("table", { verb: "erase-my-answers", ...args });
    assert.equal(answer.ok, false);
    assert.equal(
      answer.value.code,
      "erasure-off",
      JSON.stringify(answer.value),
    );
    assert.equal(w.calls.length, before, "nothing was read or called");
  }
  assert.deepEqual(w.rowCalls("eraseMyAnswers"), []);
});

test("erase-my-answers, switched on, passes the person and the answers to eraseMyAnswers and answers its counts", async () => {
  const counts = {
    answers: 1,
    tables: 1,
    changes: 2,
    links: 0,
    threads: 0,
    pictures: 0,
  };
  const w = tableWorld({
    rows: {
      erasureOn: () => true,
      eraseMyAnswers: (input) =>
        input.dryRun
          ? { counts, dryRun: true, remaining: input.all ? 7 : 0 }
          : { erased: 1, remaining: input.all ? 3 : 0 },
    },
  });
  const dry = await w.call("table", {
    verb: "erase-my-answers",
    answers: [{ tableId: TABLE.toUpperCase(), rowId: ROW }],
    dryRun: true,
  });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.deepEqual(dry.value.counts, counts);
  assert.equal(dry.value.dryRun, true);
  assert.equal(dry.value.erased, undefined);
  assert.equal(dry.value.remaining, 0);
  // Review F3: a dry run of all counts details for the first 2000 and names
  // the rest.
  const dryAll = await w.call("table", {
    verb: "erase-my-answers",
    all: true,
    dryRun: true,
  });
  assert.equal(dryAll.ok, true, JSON.stringify(dryAll.value));
  assert.equal(dryAll.value.remaining, 7);
  const all = await w.call("table", { verb: "erase-my-answers", all: true });
  assert.equal(all.ok, true, JSON.stringify(all.value));
  assert.equal(all.value.erased, 1);
  assert.equal(all.value.remaining, 3);
  const [named, , every] = w.rowCalls("eraseMyAnswers");
  assert.equal(named.actor, w.author);
  assert.deepEqual(named.answers, [ANSWER]);
  assert.equal(named.dryRun, true);
  assert.equal(named.all, undefined);
  assert.equal(typeof named.requestId, "string");
  assert.equal(every.actor, w.author);
  assert.equal(every.all, true);
  assert.equal(every.answers, undefined);
  assert.equal(every.dryRun, undefined);
});

test("erase-my-answers refuses answers with all, neither, or one answer twice, before any call", async () => {
  const w = tableWorld({ rows: { erasureOn: () => true } });
  for (const args of [
    { all: true, answers: [ANSWER] },
    {},
    { answers: [ANSWER, { tableId: TABLE.toUpperCase(), rowId: ROW }] },
    { answers: [] },
  ]) {
    const answer = await w.call("table", { verb: "erase-my-answers", ...args });
    assert.equal(answer.ok, false, JSON.stringify(args));
    assert.equal(answer.value.code, "invalid-request", JSON.stringify(args));
  }
  assert.deepEqual(w.rowCalls("eraseMyAnswers"), []);
});

test("erase-my-answers answers the service's not-own-answer unchanged: someone else's row erases nothing", async () => {
  const w = tableWorld({
    rows: {
      erasureOn: () => true,
      eraseMyAnswers: () => {
        throw new TableRowsError("not-own-answer");
      },
    },
  });
  const answer = await w.call("table", {
    verb: "erase-my-answers",
    answers: [ANSWER],
  });
  assert.equal(answer.ok, false);
  assert.equal(
    answer.value.code,
    "not-own-answer",
    JSON.stringify(answer.value),
  );
  assert.equal(w.rowCalls("eraseMyAnswers").length, 1);
});

// The undelete of rows by id over MCP: table verb write, op undelete.
// Revert notes: without "undelete" in WRITE_OPS every call below is
// invalid-request on the op enum; without its branch in the write verb the
// rows reach tableRows.remove (the delete) and the first test fails on the
// undelete call count; without tableWriteToolError not-deleted answers
// internal-error and the second test fails on its code; without the
// errorExtra case its rows and hint are missing.
test("write op undelete passes the ids to the history service and answers the same ids", async () => {
  const w = tableWorld();
  const other = ID(801);
  const answer = await w.call("table", {
    verb: "write",
    table: TABLE,
    operations: [
      { op: "undelete", rowId: ROW },
      { op: "undelete", rowId: other },
    ],
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.op, "undelete");
  assert.equal(answer.value.changeSeq, 9);
  assert.deepEqual(
    answer.value.rows.map((row) => row.rowId),
    [ROW, other],
  );
  const [input] = w.rowCalls("undelete");
  assert.equal(w.rowCalls("undelete").length, 1);
  assert.equal(input.documentId, TABLE);
  assert.deepEqual(input.ids, [ROW, other]);
  assert.equal(input.dryRun, undefined);
  for (const name of ["add", "change", "remove"])
    assert.deepEqual(w.rowCalls(name), [], name);
  // A dry run passes dryRun and answers no change number.
  const dry = tableWorld();
  const checked = await dry.call("table", {
    verb: "write",
    table: TABLE,
    operations: [{ op: "undelete", rowId: ROW }],
    dryRun: true,
  });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  assert.equal(checked.value.dryRun, true);
  assert.equal(checked.value.changeSeq, undefined);
  assert.equal(dry.rowCalls("undelete")[0].dryRun, true);
});

test("write op undelete takes rowId only and a reader is forbidden", async () => {
  const w = tableWorld();
  for (const operation of [
    { op: "undelete" },
    { op: "undelete", rowId: ROW, expectedVersion: 1 },
    { op: "undelete", rowId: ROW, cells: { name: "Bea" } },
    { op: "undelete", rowId: ROW, position: 1 },
  ]) {
    const answer = await w.call("table", {
      verb: "write",
      table: TABLE,
      operations: [operation],
    });
    assert.equal(
      answer.value.code,
      "invalid-request",
      JSON.stringify(operation),
    );
  }
  assert.deepEqual(w.rowCalls("undelete"), []);
  const refused = await w.call(
    "table",
    {
      verb: "write",
      table: TABLE,
      operations: [{ op: "undelete", rowId: ROW }],
      dryRun: true,
    },
    w.reader,
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.value.code, "forbidden");
});

test("write op undelete refusals: not-deleted with each row's reason, the restore limits, not-own-row", async () => {
  const cases = [
    [
      new TableRowsError("not-deleted", {
        rows: [
          { rowId: ROW, reason: "live" },
          { rowId: ID(801), reason: "expired" },
        ],
      }),
      "not-deleted",
    ],
    [
      new TableRowsError("capacity-exceeded", {
        limit: "bytesPerRestore",
        max: 100,
      }),
      "limit-reached",
    ],
    [new TableRowsError("not-own-row", { rows: 1 }), "forbidden"],
  ];
  for (const [error, code] of cases) {
    const w = tableWorld({
      history: {
        undelete: () => {
          throw error;
        },
      },
    });
    const answer = await w.call("table", {
      verb: "write",
      table: TABLE,
      operations: [{ op: "undelete", rowId: ROW }],
    });
    assert.equal(answer.ok, false);
    assert.equal(
      answer.value.code,
      code,
      `${error.code}: ${answer.value.code}`,
    );
    if (code === "not-deleted") {
      assert.deepEqual(answer.value.rows, [
        { rowId: ROW, reason: "live" },
        { rowId: ID(801), reason: "expired" },
      ]);
      assert.match(answer.value.hint, /Leave them out/);
    }
    if (code === "limit-reached") {
      assert.equal(answer.value.limit, "bytesPerRestore");
      assert.equal(answer.value.max, 100);
      assert.match(answer.value.hint, /undelete fewer rows/);
    }
    // Nothing reached the delete or add services.
    for (const name of ["add", "change", "remove"])
      assert.deepEqual(w.rowCalls(name), [], name);
  }
});
