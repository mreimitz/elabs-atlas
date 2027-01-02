/**
 * DG-583 (unit): formula columns over the hosted MCP `table` facade, over
 * fake adapters: the verb define (a column added or changed, a formula
 * written with labels and stored with keys, saved through
 * writes.saveRevision as diagram_write saves a table, its diagnostics and
 * sample row), the verb query (count, sum and groups by a formula column),
 * read's unsortableColumns and formula filters, describe's formulas without
 * working out a cell, and the refusals hidden-source and too-large-to-sort.
 * Every assertion reads the raw tools/call answer. No network, no DB; the
 * PostgreSQL side runs in scripts/integration/managed-table-formula.test.mjs.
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
import { mcpAdapter } from "../../server/managed/routes/mcp.mjs";
import { tableRowsAdapter } from "../../server/managed/routes/table-rows.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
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
# The money columns are in EUR.
columns:
  - { key: name, label: Name, type: text }
  - { key: amount, label: Amount, type: number, unit: EUR } # net
  - { key: due, label: Due, type: date }
  - { key: rate, label: Rate, type: formula, formula: "{amount} / 100" }
views:
  - { id: all, name: All, kind: grid }
`;
const TABLE = ID(600);
const ROW1 = ID(801);
const ROW2 = ID(802);

// The folders: ID(1) a team folder, ID(2) the Public root (its slot).
const FOLDERS = new Map([
  [ID(1), { id: ID(1), parentId: null }],
  [ID(2), { id: ID(2), parentId: null, slot: "public-root" }],
]);
// A document ID as the content services take it (lowercase), else invalid-input.
const CANONICAL_ID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function world({
  list,
  query,
  hidden,
  inPublic = false,
  yaml = TABLE_YAML,
  answered = {},
} = {}) {
  const author = actorFor(ID(100));
  // Reads the table, may not change it (the content services decide).
  const reader = actorFor(ID(102));
  const calls = [];
  const saved = [];
  let head = { id: ID(610), yaml };
  const readable = (actor) => actor.id === author.id || actor.id === reader.id;
  const notFound = () => new StoreError("not-found");
  // A shared table, in Public (inPublic) or in a team folder.
  const doc = () => ({
    id: TABLE,
    kind: "table",
    title: "Suppliers",
    folderId: inPublic ? ID(2) : ID(1),
    visibility: "shared",
    headRevisionId: head.id,
    deletedAt: null,
  });
  const reads = {
    tenantId: TENANT,
    pagination: {
      begin: ({ limit }) => ({ position: null, limit: limit ?? 20 }),
      page: ({ result }) => ({ items: result.items, nextCursor: null }),
    },
    async getDocument({ actor, documentId }) {
      calls.push(["getDocument", { actor, documentId }]);
      if (!CANONICAL_ID.test(documentId)) throw new StoreError("invalid-input");
      if (!readable(actor) || documentId !== TABLE) throw notFound();
      return {
        value: { ...doc(), canEdit: actor.id === author.id },
        etag: `"e-${head.id}"`,
      };
    },
    async getFolder({ folderId }) {
      const folder = FOLDERS.get(folderId);
      if (!folder) throw notFound();
      return { value: folder };
    },
    async getRevision({ actor, documentId, revisionId }) {
      if (!readable(actor) || documentId !== TABLE) throw notFound();
      if (revisionId !== head.id) throw notFound();
      return { id: head.id, yaml: head.yaml };
    },
    async listDocuments() {
      return { items: [], policyVersion: "1" };
    },
  };
  const proposals = {
    tenantId: TENANT,
    pagination: reads.pagination,
    async searchDocuments({ actor, filters }) {
      if (!readable(actor)) return { items: [] };
      return String(filters.query).toLowerCase() === "suppliers"
        ? { items: [doc()] }
        : { items: [] };
    },
  };
  // The content services' save, deciding as they do: the right first (a
  // reader may not save, a dry run included; a denied document.write is
  // not-found, as diagram_write answers it), then the revision and etag,
  // then the table text: an invalid table definition is refused
  // (invalid-content, prepareSave) before a dry run's rollback.
  const writes = {
    async saveRevision(input) {
      calls.push(["saveRevision", input]);
      if (input.actor.id !== author.id) throw new StoreError("not-found");
      if (input.input.expectedRevisionId !== head.id)
        throw new StoreError("conflict");
      if (input.ifMatch !== `"e-${head.id}"`)
        throw new StoreError("precondition-failed");
      if (loadTable(input.input.yaml).diagnostics.length)
        throw new StoreError("invalid-content");
      if (input.dryRun) return { dryRun: true, valid: true, diagnostics: [] };
      head = { id: ID(611 + saved.length), yaml: input.input.yaml };
      saved.push(input.input.yaml);
      return {
        value: {
          id: head.id,
          yaml: head.yaml,
          documentId: TABLE,
          ...answered,
        },
        etag: `"e-${head.id}"`,
      };
    },
  };
  const tableRows = {
    offers: async ({ documentId }) => ({ documentId, offers: [] }),
    linkedFrom: async ({ documentId }) => ({ documentId, links: [] }),
    linkGaps: async ({ documentId }) => ({ documentId, unmatched: {} }),
    dismissOffer: async (input) => {
      calls.push(["dismissOffer", input]);
      return { documentId: input.documentId };
    },
    rowsRight: async ({ documentId }) => ({ documentId, rowsRight: "none" }),
    hiddenColumns: async (input) => {
      calls.push(["hiddenColumns", input]);
      return {
        documentId: input.documentId,
        hiddenColumns: hidden?.(input) ?? [],
      };
    },
    list: async (input) => {
      calls.push(["list", input]);
      return (
        list?.(input) ?? {
          rows: [{ id: ROW1, version: 1, cells: { name: "Ada", amount: 200 } }],
          nextCursor: null,
          changeSeq: 1,
          marked: 0,
          hiddenColumns: [],
          unsortableColumns: [],
        }
      );
    },
    query: async (input) => {
      calls.push(["query", input]);
      return query?.(input) ?? { count: 0, marked: 0 };
    },
    add: async () => ({ changeSeq: 1, rows: [] }),
    change: async () => ({ changeSeq: 1, rows: [] }),
    remove: async () => ({ changeSeq: 1, rows: [] }),
  };
  const stub = {};
  const tools = createManagedTools({
    reads,
    writes,
    history: stub,
    deletions: stub,
    personal: stub,
    moves: stub,
    proposals,
    references: stub,
    tableRows,
    appOrigin: "https://atlas.example.test",
  });
  const protocol = createMcpProtocol({ tools });
  let n = 0;
  const call = async (args, actor = author) => {
    n += 1;
    const body = {
      jsonrpc: "2.0",
      id: n,
      method: "tools/call",
      params: { name: "table", arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor,
      requestId: `req-define-${n}`,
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
  const of = (name) =>
    calls.filter(([each]) => each === name).map(([, input]) => input);
  return { call, of, saved, author, reader, head: () => head };
}

const GROSS = {
  op: "addColumn",
  column: {
    key: "gross",
    label: "Gross",
    type: "formula",
    formula: "{Amount} * 1.2",
  },
};

test("define dryRun: a formula written with labels is checked, stored with keys, sampled, and nothing is saved", async () => {
  const w = world();
  const answer = await w.call({
    verb: "define",
    table: "Suppliers",
    changes: [GROSS],
    dryRun: true,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.valid, true);
  assert.equal(answer.value.dryRun, true);
  assert.deepEqual(answer.value.changed, ["gross"]);
  assert.deepEqual(answer.value.diagnostics, []);
  assert.deepEqual(answer.value.formulas.gross, {
    formula: "{Amount} * 1.2",
    kind: "number",
  });
  assert.deepEqual(answer.value.sample, {
    rowId: ROW1,
    values: { gross: 240 },
  });
  const [save] = w.of("saveRevision");
  assert.equal(save.dryRun, true);
  assert.equal(save.documentId, TABLE, "a title is resolved to the ID");
  assert.match(save.input.yaml, /formula: "\{amount\} \* 1\.2"/);
  assert.equal(w.saved.length, 0);
});

test("define saves through saveRevision with the head and etag; comments and untouched columns stay", async () => {
  const w = world();
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [GROSS, { op: "setColumn", key: "name", set: { label: "Who" } }],
    summary: "gross",
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.valid, true);
  assert.equal(answer.value.etag, `"e-${ID(611)}"`);
  assert.equal(answer.value.revision.yaml, undefined);
  const [save] = w.of("saveRevision");
  assert.equal(save.input.expectedRevisionId, ID(610));
  assert.equal(save.ifMatch, `"e-${ID(610)}"`);
  assert.equal(save.dryRun, undefined);
  const before = TABLE_YAML.split("\n");
  const after = w.saved[0].split("\n");
  for (const line of before.filter((l) => !l.includes("key: name")))
    assert.ok(after.includes(line), `kept: ${line}`);
  assert.ok(after.includes("  - { key: name, label: Who, type: text }"));
  assert.equal(
    after.indexOf(
      '  - { key: gross, label: Gross, type: formula, formula: "{amount} * 1.2" }',
    ),
    after.indexOf(
      '  - { key: rate, label: Rate, type: formula, formula: "{amount} / 100" }',
    ) + 1,
  );
});

// DG-585 design A. Revert note: take "moveColumn" out of DEFINE_OPS (src/spec/table-define.mjs)
// or "width" out of the tool's column fields (server/managed/mcp/table-tools.mjs) and the call is
// refused, so the ok assertion fails.
test("define moveColumn and setColumn width: one save, the column order and width as asked, the comment kept", async () => {
  const w = world();
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [
      { op: "moveColumn", key: "due", after: null },
      { op: "setColumn", key: "name", set: { width: 320 } },
    ],
    summary: "order and width",
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(w.of("saveRevision").length, 1);
  const after = w.saved[0].split("\n");
  const columns = after.filter((l) => l.startsWith("  - { key: "));
  assert.deepEqual(
    columns.map((l) => l.match(/key: (\w+)/)[1]),
    ["due", "name", "amount", "rate"],
  );
  assert.ok(
    after.includes("  - { key: name, label: Name, type: text, width: 320 }"),
  );
  assert.ok(after.includes("# The money columns are in EUR."));
});

test("a read-only person is refused define, its dryRun too, and nothing is saved", async () => {
  const w = world();
  for (const dryRun of [true, false]) {
    const answer = await w.call(
      { verb: "define", table: TABLE, changes: [GROSS], dryRun },
      w.reader,
    );
    assert.equal(answer.ok, false, `dryRun ${dryRun}`);
    assert.equal(answer.value.code, "not-found", `dryRun ${dryRun}`);
  }
  assert.equal(w.saved.length, 0);
  assert.equal(w.head().id, ID(610));
  assert.equal(w.of("saveRevision").length, 2, "the save path decided both");
});

test("a circle and an order function are refused with their codes; nothing is saved", async () => {
  const w = world();
  const cases = [
    ["{Gross} + 1", "circle"],
    ["RUNNING({Amount})", "order-function"],
    ["PREVIOUS({Amount})", "order-function"],
    ["FIRSTVALUE({Amount})", "order-function"],
  ];
  for (const [formula, code] of cases) {
    const change = { ...GROSS, column: { ...GROSS.column, formula } };
    const saved = await w.call({
      verb: "define",
      table: TABLE,
      changes: [change],
    });
    assert.equal(saved.ok, false, formula);
    assert.equal(saved.value.code, "validation-failed", formula);
    assert.equal(saved.value.valid, false);
    assert.equal(saved.value.diagnostics[0].code, code, formula);
    assert.equal(saved.value.diagnostics[0].column, "gross");
    assert.equal(typeof saved.value.diagnostics[0].from, "number");
    const dry = await w.call({
      verb: "define",
      table: TABLE,
      changes: [change],
      dryRun: true,
    });
    assert.equal(dry.ok, true, `${formula}: ${JSON.stringify(dry.value)}`);
    assert.equal(dry.value.dryRun, true, formula);
    assert.equal(dry.value.valid, false);
    assert.equal(dry.value.diagnostics[0].code, code, formula);
    assert.equal(dry.value.diagnostics[0].column, "gross", formula);
  }
  assert.equal(w.saved.length, 0);
  assert.equal(
    w.of("saveRevision").filter((input) => !input.dryRun).length,
    0,
    "a refused formula never reaches a real save",
  );
  assert.equal(
    w.of("saveRevision").filter((input) => input.dryRun).length,
    cases.length,
    "each dry run went through the save path, which refused the definition",
  );
});

test("a read-only person's dry run of a formula with a problem is not-found, with no diagnostics", async () => {
  const w = world();
  const change = {
    ...GROSS,
    column: { ...GROSS.column, formula: "{Gross} + 1" },
  };
  const answer = await w.call(
    { verb: "define", table: TABLE, changes: [change], dryRun: true },
    w.reader,
  );
  assert.equal(answer.ok, false);
  assert.equal(answer.value.code, "not-found");
  assert.equal(answer.value.diagnostics, undefined);
  assert.equal(answer.value.valid, undefined);
  assert.equal(w.of("saveRevision").length, 1, "the save path decided");
  assert.equal(w.saved.length, 0);
});

test("a misspelled function answers its fix", async () => {
  const w = world();
  const change = {
    ...GROSS,
    column: { ...GROSS.column, formula: "ROUDN({Amount}, 1)" },
  };
  const dry = await w.call({
    verb: "define",
    table: TABLE,
    changes: [change],
    dryRun: true,
  });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.equal(dry.value.valid, false);
  const [diagnostic] = dry.value.diagnostics;
  assert.equal(diagnostic.code, "unknown-function");
  assert.equal(diagnostic.fix.insert, "ROUND");
  assert.equal(diagnostic.shown, "ROUDN({Amount}, 1)");
  assert.equal(diagnostic.formula, "ROUDN({amount}, 1)");
});

test("the sample: a named row, and hidden-source for a formula reading a column the person may not open", async () => {
  const page = {
    rows: [
      { id: ROW1, version: 1, cells: { amount: 200 } },
      { id: ROW2, version: 1, cells: { amount: 50 } },
    ],
    nextCursor: null,
    changeSeq: 1,
    marked: 0,
    hiddenColumns: ["rate"],
    unsortableColumns: [],
  };
  const w = world({ list: () => page });
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [
      GROSS,
      {
        op: "addColumn",
        column: {
          key: "fee",
          label: "Fee",
          type: "formula",
          formula: "{Rate} * 2",
        },
      },
    ],
    dryRun: true,
    sample: ROW2,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.sample.rowId, ROW2);
  assert.equal(answer.value.sample.values.gross, 60);
  assert.equal(answer.value.sample.values.fee.error, "hidden-source");
  assert.equal(
    answer.value.sample.values.fee.message,
    "This comes from a table you cannot open.",
  );
  const sampleRead = w.of("list").at(-1);
  assert.equal(sampleRead.actor.id, w.author.id, "read as the person");
});

// DG-586: the values that need another table's rows come from the row services, worked out from the
// definition not saved yet. Revert note: answer {} from linkedSample and both tests fail.
const LINKED_YAML = TABLE_YAML.replace(
  "views:",
  `  - { key: owner, label: Owner, type: link, table: ws/${ID(700)} }
views:`,
);
const TOTAL = {
  op: "addColumn",
  column: {
    key: "total",
    label: "Total",
    type: "rollup",
    table: `ws/${ID(701)}`,
    link: "sup",
    column: "days",
    agg: "sum",
  },
};
const PHONE = {
  op: "addColumn",
  column: {
    key: "phone",
    label: "Phone",
    type: "lookup",
    via: "owner",
    column: "phone",
  },
};
const answering = (cells) => (input) => ({
  rows: [
    {
      id: ROW1,
      version: 1,
      cells: { name: "Ada", amount: 200, ...(input.definition ? cells : {}) },
    },
  ],
  nextCursor: null,
  changeSeq: 1,
  marked: 0,
  hiddenColumns: [],
  unsortableColumns: [],
});

test("define dryRun: a new rollup, lookup and a formula over them show one row's values from the definition not saved yet", async () => {
  const closed = { error: "hidden-source", message: "Closed" };
  const w = world({
    yaml: LINKED_YAML,
    list: answering({ total: 14, phone: closed, twice: 28 }),
  });
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [
      TOTAL,
      PHONE,
      {
        op: "addColumn",
        column: {
          key: "twice",
          label: "Twice",
          type: "formula",
          formula: "{Total} * 2",
        },
      },
    ],
    dryRun: true,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(answer.value.sample, {
    rowId: ROW1,
    values: { total: 14, phone: closed, twice: 28 },
  });
  const asked = w.of("list").filter((input) => input.definition);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].ids, [ROW1]);
  assert.equal(asked[0].actor, w.author, "worked out as this person");
  assert.match(asked[0].definition, /key: total/);
  assert.equal(w.saved.length, 0);
});

test("define dryRun: a lookup through a link made in the same call says to save first; the rollup beside it has its value", async () => {
  const w = world({ list: answering({ total: 14 }) });
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [
      {
        op: "addColumn",
        column: {
          key: "owner",
          label: "Owner",
          type: "link",
          table: `ws/${ID(700)}`,
        },
      },
      PHONE,
      TOTAL,
    ],
    dryRun: true,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.match(answer.value.sample.values.phone.note, /link is new/);
  assert.equal(answer.value.sample.values.total, 14);
});

test("define refuses a stale revision as conflict and names the current one", async () => {
  const w = world();
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [GROSS],
    expectedRevisionId: ID(609),
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.value.code, "conflict");
  assert.equal(answer.value.currentRevisionId, ID(610));
  assert.equal(w.of("saveRevision").length, 0);
});

test("query: count, sum and groups by a formula column reach the service as the route sends them", async () => {
  const w = world({
    query: (input) => ({
      count: 2,
      marked: 0,
      sum: { column: input.sum, groups: [{ value: 2, total: 4, n: 2 }] },
    }),
  });
  const answer = await w.call({
    verb: "query",
    table: TABLE,
    sum: "rate",
    groupBy: "rate",
    filter: [{ key: "rate", op: "above", value: "1,5" }],
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.count, 2);
  assert.deepEqual(answer.value.sum.groups, [{ value: 2, total: 4, n: 2 }]);
  const [sent] = w.of("query");
  assert.equal(sent.sum, "rate");
  assert.equal(sent.groupBy, "rate");
  // A filter value on a number formula is read as a number.
  assert.deepEqual(sent.filter, [{ key: "rate", op: "gt", value: 1.5 }]);
});

test("hidden-source and too-large-to-sort come through with their codes, the rows API's words and the key", async () => {
  const refusals = [
    ["hidden-source", "This comes from a table you cannot open."],
    ["too-large-to-sort", "Atlas can't sort a table this large by this column"],
  ];
  for (const [code, words] of refusals) {
    const refuse = () => {
      throw new TableRowsError(code, { key: "rate" });
    };
    const w = world({ list: refuse, query: refuse });
    const read = await w.call({
      verb: "read",
      table: TABLE,
      sort: { key: "rate" },
    });
    const query = await w.call({
      verb: "query",
      table: TABLE,
      groupBy: "rate",
    });
    for (const answer of [read, query]) {
      assert.equal(answer.ok, false, code);
      assert.equal(answer.value.code, code);
      assert.match(answer.value.error, new RegExp(`^${words}`));
      assert.equal(answer.value.key, "rate");
    }
  }
});

test("read answers unsortableColumns and leaves no formula column out", async () => {
  const w = world({
    list: () => ({
      rows: [{ id: ROW1, version: 1, cells: { amount: 200, rate: 2 } }],
      nextCursor: null,
      changeSeq: 1,
      marked: 0,
      hiddenColumns: [],
      unsortableColumns: ["rate"],
    }),
  });
  const answer = await w.call({
    verb: "read",
    table: TABLE,
    sort: { key: "rate", desc: true },
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(answer.value.unsortableColumns, ["rate"]);
  assert.equal(answer.value.rows[0].cells.rate, 2);
  assert.deepEqual(answer.value.leftOut, []);
  assert.deepEqual(w.of("list")[0].sort, { key: "rate", dir: "desc" });
});

test("describe shows each formula with labels and works out no formula cell", async () => {
  const w = world({
    hidden: () => ["rate"],
    query: () => ({ count: 3, marked: 0, ranges: {} }),
  });
  const answer = await w.call({ verb: "describe", table: TABLE });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  // The hidden formula column is left out; the visible one shows labels.
  assert.deepEqual(answer.value.hiddenColumns, ["rate"]);
  assert.equal(
    answer.value.columns.find((column) => column.key === "rate"),
    undefined,
  );
  assert.equal("unsortableColumns" in answer.value, false);
  assert.equal(answer.value.revisionId, ID(610));
  assert.equal(answer.value.etag, `"e-${ID(610)}"`);
  // Hidden columns come from the service that reads no row; no page is read.
  const [asked] = w.of("hiddenColumns");
  assert.ok(asked.documentId);
  assert.equal(asked.documentId, w.of("query")[0].documentId);
  assert.deepEqual(w.of("list"), []);
});

test("describe shows a formula with labels and its kind", async () => {
  const w = world({ query: () => ({ count: 3, marked: 0, ranges: {} }) });
  const answer = await w.call({ verb: "describe", table: TABLE });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  const rate = answer.value.columns.find((column) => column.key === "rate");
  assert.equal(rate.formula, "{Amount} / 100");
  assert.equal(rate.kind, "number");
  assert.deepEqual(w.of("list"), []);
});

test("read leaves unsortableColumns out on a later page", async () => {
  const w = world({
    list: () => ({
      rows: [{ id: ROW1, version: 1, cells: { amount: 200, rate: 2 } }],
      nextCursor: null,
      changeSeq: 1,
      marked: 0,
      hiddenColumns: [],
    }),
  });
  const answer = await w.call({ verb: "read", table: TABLE, cursor: "c2" });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal("unsortableColumns" in answer.value, false);
  assert.equal(w.of("list")[0].after, "c2");
});

test("define on a Public table needs editLive: without it the answer is required and nothing is saved", async () => {
  const w = world({ inPublic: true });
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [GROSS],
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.value.code, "conflict");
  assert.equal(answer.value.reason, "public-live-edit-required");
  assert.equal(w.of("saveRevision").length, 0, "refused before the save");
  assert.equal(w.saved.length, 0);
  // With editLive the author's change is saved live.
  const live = await w.call({
    verb: "define",
    table: TABLE,
    changes: [GROSS],
    editLive: true,
  });
  assert.equal(live.ok, true, JSON.stringify(live.value));
  assert.equal(live.value.live, true);
  assert.equal(w.saved.length, 1);
});

test("define on a Public table by a person who is not its author is refused with editLive", async () => {
  const w = world({ inPublic: true });
  const answer = await w.call(
    { verb: "define", table: TABLE, changes: [GROSS], editLive: true },
    w.reader,
  );
  assert.equal(answer.ok, false);
  assert.equal(answer.value.code, "forbidden");
  assert.equal(answer.value.reason, "public-live-edit-refused");
  assert.equal(w.of("saveRevision").length, 0, "refused before the save");
  assert.equal(w.saved.length, 0);
});

test("define on a Public table named by its title: the title is resolved before the Public guard decides", async () => {
  const w = world({ inPublic: true });
  const answer = await w.call({
    verb: "define",
    table: "Suppliers",
    changes: [GROSS],
  });
  assert.equal(answer.ok, false, JSON.stringify(answer.value));
  assert.equal(answer.value.code, "conflict");
  assert.equal(answer.value.reason, "public-live-edit-required");
  assert.equal(w.of("saveRevision").length, 0);
  assert.ok(
    w.of("getDocument").every((input) => input.documentId === TABLE),
    "the guard read the table by its ID",
  );
});

test("define takes a table ID in capitals or with spaces around it", async () => {
  const w = world();
  const answer = await w.call({
    verb: "define",
    table: `  ${TABLE.toUpperCase()} `,
    changes: [GROSS],
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(w.saved.length, 1);
  assert.equal(w.of("saveRevision")[0].documentId, TABLE);
  assert.ok(
    w.of("getDocument").every((input) => input.documentId === TABLE),
    "every read used the ID as the services take it",
  );
});

test("the row services without hiddenColumns fail closed: no table tool, and the MCP and rows adapters refuse them", () => {
  const fn = async () => ({});
  const five = { list: fn, query: fn, add: fn, change: fn, remove: fn };
  const stub = {};
  const offered = (tableRows) =>
    createManagedTools({
      reads: { tenantId: TENANT },
      writes: stub,
      history: stub,
      deletions: stub,
      personal: stub,
      moves: stub,
      proposals: { tenantId: TENANT },
      references: stub,
      tableRows,
    }).some((tool) => tool.name === "table");
  assert.equal(offered(five), false, "describe would name no column hidden");
  assert.equal(offered({ ...five, hiddenColumns: fn }), true);
  // The MCP route's configuration check.
  const pagination = { begin() {}, page() {} };
  const anyAdapter = () =>
    new Proxy(
      { pagination, tenantId: TENANT },
      {
        get: (target, key) =>
          key in target
            ? target[key]
            : typeof key === "string" && key !== "then"
              ? fn
              : undefined,
      },
    );
  const base = {
    authenticateBearer: fn,
    reads: anyAdapter(),
    writes: anyAdapter(),
    history: anyAdapter(),
    deletions: anyAdapter(),
    personal: anyAdapter(),
    proposals: anyAdapter(),
    moves: anyAdapter(),
  };
  assert.throws(
    () => mcpAdapter({ ...base, tableRows: five }),
    /Invalid managed MCP adapter configuration/,
  );
  assert.doesNotThrow(() =>
    mcpAdapter({ ...base, tableRows: { ...five, hiddenColumns: fn } }),
  );
  // The rows adapter the composition puts between the services and /mcp.
  assert.throws(() =>
    tableRowsAdapter({ tableRows: { ...five, findRows: fn, people: fn } }),
  );
  const adapter = tableRowsAdapter({
    tableRows: {
      ...five,
      findRows: fn,
      people: fn,
      offers: fn,
      linkedFrom: fn,
      linkGaps: fn,
      dismissOffer: fn,
      rowsRight: fn,
      hiddenColumns: async (x) => x,
    },
  });
  assert.equal(typeof adapter.hiddenColumns, "function");
});

// DG-585: views and columns through define, and the person's own look on read.
const VIEW_OPS = [
  { op: "addView", view: { id: "late", name: "Late", kind: "grid" } },
  { op: "setView", id: "all", set: { name: "Everything" } },
  { op: "removeColumn", key: "due" },
  { op: "hideColumn", key: "due", id: "all", forEveryone: true },
  { op: "setColumn", key: "name", set: { internal: true } },
  // DG-585 design A: "Save for everyone" of the column order and widths.
  { op: "moveColumn", key: "due", after: null },
  { op: "setColumn", key: "name", set: { width: 320 } },
];

test("a read-only person is refused every view and column operation, dryRun too, and nothing is saved", async () => {
  const w = world();
  for (const change of VIEW_OPS)
    for (const dryRun of [true, false]) {
      const answer = await w.call(
        { verb: "define", table: TABLE, changes: [change], dryRun },
        w.reader,
      );
      assert.equal(answer.ok, false, `${change.op} dryRun ${dryRun}`);
      assert.equal(answer.value.code, "not-found", change.op);
    }
  assert.equal(w.saved.length, 0);
  assert.equal(w.head().id, ID(610));
});

test("a view or column operation on a Public table needs editLive", async () => {
  const w = world({ inPublic: true });
  for (const change of VIEW_OPS) {
    const answer = await w.call({
      verb: "define",
      table: TABLE,
      changes: [change],
    });
    assert.equal(answer.ok, false, change.op);
    assert.equal(answer.value.reason, "public-live-edit-required", change.op);
  }
  assert.equal(w.of("saveRevision").length, 0, "refused before the save");
  assert.equal(w.saved.length, 0);
});

test("define dryRun of removeColumn answers the new definition and what would stop, and saves nothing", async () => {
  const w = world();
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [{ op: "removeColumn", key: "amount" }],
    dryRun: true,
  });
  // The formula column Rate reads Amount: the change is refused as it stands,
  // and the answer says what stops.
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.dryRun, true);
  assert.equal(answer.value.valid, false);
  assert.equal(answer.value.diagnostics[0].code, "unknown-reference");
  assert.equal(answer.value.diagnostics[0].column, "rate");
  assert.deepEqual(answer.value.changed, ["amount"]);
  assert.deepEqual(
    answer.value.stops.map((stop) => `${stop.what}:${stop.id}:${stop.how}`),
    ["column:rate:reads it"],
  );
  assert.deepEqual(
    answer.value.definition.columns.map((column) => column.key),
    ["name", "due", "rate"],
  );
  assert.deepEqual(
    answer.value.definition.views.map((view) => view.id),
    ["all"],
  );
  assert.equal(w.saved.length, 0);
  assert.equal(w.of("saveRevision")[0].dryRun, true);
});

test("define addColumn takes after: the dry run answers the column in its place; an unknown after is refused naming it", async () => {
  const w = world();
  const answer = await w.call({
    verb: "define",
    table: TABLE,
    changes: [
      {
        op: "addColumn",
        column: { key: "note", label: "Note", type: "text" },
        after: "name",
      },
    ],
    dryRun: true,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(
    answer.value.definition.columns.map((column) => column.key).slice(0, 2),
    ["name", "note"],
  );
  const refused = await w.call({
    verb: "define",
    table: TABLE,
    changes: [
      {
        op: "addColumn",
        column: { key: "note", label: "Note", type: "text" },
        after: "nothing",
      },
    ],
    dryRun: true,
  });
  assert.equal(refused.ok, false, JSON.stringify(refused.value));
  assert.match(
    JSON.stringify(refused.value),
    /the table has no column nothing to add after/,
  );
  assert.equal(w.saved.length, 0);
});

test("changing a saved view's look or hiding a column needs forEveryone: true; nothing reaches the save without it", async () => {
  const w = world();
  const cases = [
    { op: "setView", id: "all", set: { sort: { key: "amount" } } },
    { op: "hideColumn", key: "due", id: "all" },
  ];
  for (const change of cases) {
    const answer = await w.call({
      verb: "define",
      table: TABLE,
      changes: [change],
    });
    assert.equal(answer.ok, false, change.op);
    assert.match(JSON.stringify(answer.value), /forEveryone: true/);
  }
  assert.equal(w.of("saveRevision").length, 0);
  const saved = await w.call({
    verb: "define",
    table: TABLE,
    changes: [{ ...cases[1], forEveryone: true }],
  });
  assert.equal(saved.ok, true, JSON.stringify(saved.value));
  assert.deepEqual(saved.value.changedViews, ["all"]);
  assert.match(w.saved[0], /hidden: \[ due \]/);
});

test("read takes the person's own group and hidden columns for the call", async () => {
  const w = world({
    list: () => ({
      rows: [
        {
          id: ROW1,
          version: 1,
          cells: { name: "Ada", amount: 200, due: "2026-01-02" },
        },
      ],
      nextCursor: null,
      changeSeq: 1,
      marked: 0,
      hiddenColumns: [],
      unsortableColumns: [],
    }),
  });
  const answer = await w.call({
    verb: "read",
    table: TABLE,
    group: "due",
    hidden: ["amount", "due"],
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(w.of("list")[0].sort, { key: "due", dir: "asc" });
  assert.deepEqual(answer.value.rows[0].cells, { name: "Ada" });
  const both = await w.call({
    verb: "read",
    table: TABLE,
    group: "due",
    sort: { key: "name" },
  });
  assert.equal(both.ok, false);
  assert.match(JSON.stringify(both.value), /give group or sort, not both/);
  assert.equal(w.of("list").length, 1);
});

// DG-585: renameOption, the choice rename whose rows follow in the save.
const STAGES_YAML = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: stage, label: Stage, type: choice, options: [Open, In progress, Done] }
views:
  - { id: all, name: All, kind: grid }
  - { id: doing, name: Doing, kind: grid, filters: [{ key: stage, op: is, value: In progress }] }
`;
const RENAME = {
  op: "renameOption",
  key: "stage",
  from: "In progress",
  to: "Doing",
};

// Revert note: drop the `renameOptions` spread from the define tool's saveRevision input
// (server/managed/mcp/table-tools.mjs) and the renameOptions assertions fail; drop the dry run's
// `renamed` (renamedRows) and the rows count assertion fails.
test("define renameOption: the dry run names the rename with the rows holding the old word, the save carries renameOptions", async () => {
  const w = world({
    yaml: STAGES_YAML,
    query: (input) =>
      input.filter?.[0]?.value === "In progress"
        ? { count: 3, marked: 0 }
        : { count: 0, marked: 0 },
  });
  const dry = await w.call({
    verb: "define",
    table: TABLE,
    changes: [RENAME],
    dryRun: true,
  });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.deepEqual(dry.value.renamed, [
    { key: "stage", from: "In progress", to: "Doing", rows: 3 },
  ]);
  assert.deepEqual(dry.value.changedViews, ["doing"]);
  const [query] = w.of("query");
  assert.deepEqual(query.filter, [
    { key: "stage", op: "is", value: "In progress" },
  ]);
  const [drySave] = w.of("saveRevision");
  assert.equal(drySave.dryRun, true);
  assert.deepEqual(drySave.input.renameOptions, [
    { key: "stage", from: "In progress", to: "Doing" },
  ]);
  assert.equal(w.saved.length, 0);

  const done = await w.call({
    verb: "define",
    table: TABLE,
    changes: [RENAME],
  });
  assert.equal(done.ok, true, JSON.stringify(done.value));
  const save = w.of("saveRevision")[1];
  assert.equal(save.dryRun, undefined);
  assert.deepEqual(save.input.renameOptions, [
    { key: "stage", from: "In progress", to: "Doing" },
  ]);
  assert.match(w.saved[0], /options: \[ ?Open, Doing, Done ?\]/);
  assert.match(w.saved[0], /value: Doing/);
  assert.deepEqual(done.value.renamed, [
    { key: "stage", from: "In progress", to: "Doing" },
  ]);
});

// Revert note: drop the shared-list refusal from renameRefusal (src/spec/table-define.mjs) and
// this fails: the define renames nothing it can find (no options) and throws a TypeError, or
// saves. Drop "renameOption" from OPERATION_NEEDS (table-tools.mjs) and the missing-`to` case
// reaches the engine instead of naming the field.
test("define renameOption refuses a shared list and a missing field in words; nothing is saved", async () => {
  // A choice column naming a workbook's shared list (docs/table-format.md, Workbook).
  const w = world({
    yaml: STAGES_YAML.replace(
      "views:",
      "  - { key: team, label: Team, type: choice, list: teams }\nviews:",
    ),
  });
  const list = await w.call({
    verb: "define",
    table: TABLE,
    changes: [{ op: "renameOption", key: "team", from: "Red", to: "Blue" }],
    dryRun: true,
  });
  assert.equal(list.ok, false);
  assert.match(JSON.stringify(list.value), /shared list teams/);
  const missing = await w.call({
    verb: "define",
    table: TABLE,
    changes: [{ op: "renameOption", key: "stage", from: "Open" }],
  });
  assert.equal(missing.ok, false);
  assert.match(JSON.stringify(missing.value), /changes\[0\]\.to: required/);
  assert.equal(w.of("saveRevision").length, 0);
  assert.equal(w.saved.length, 0);
});

// DG-586. Revert note: without the `colours` line of describe (table-tools.mjs) the first check
// fails; without setColours in OPERATION_NEEDS the last one reaches the engine and empties the list.
test("define setColours: describe answers the rules in order, one save sets the list, a sixth or unknown rule is refused", async () => {
  const OVERDUE = {
    key: "due",
    op: "before",
    value: "today",
    tone: "attention",
    scope: "row",
  };
  const HIGH = {
    key: "amount",
    op: "above",
    value: "1000",
    tone: "chart-2",
    scope: "cell",
  };
  const w = world({
    yaml: `${TABLE_YAML}colours:\n  - { key: due, op: before, value: today, tone: attention, scope: row }\n`,
  });
  const before = await w.call({ verb: "describe", table: TABLE });
  assert.deepEqual(before.value.colours, [OVERDUE]);

  const define = (colours, dryRun) =>
    w.call({
      verb: "define",
      table: TABLE,
      changes: [{ op: "setColours", ...(colours ? { colours } : {}) }],
      ...(dryRun ? { dryRun } : {}),
    });
  const dry = await define([HIGH, OVERDUE], true);
  assert.equal(dry.value.valid, true, JSON.stringify(dry.value));
  assert.deepEqual(dry.value.definition.colours, [HIGH, OVERDUE]);
  assert.equal(w.saved.length, 0);

  const done = await define([HIGH, OVERDUE]);
  assert.equal(done.ok, true, JSON.stringify(done.value));
  assert.equal(w.saved.length, 1);
  assert.match(w.saved[0], /key: amount.*\n.*key: due/);

  for (const refused of [
    Array(6).fill(OVERDUE),
    [{ ...OVERDUE, tone: "red" }],
    [{ ...OVERDUE, key: "gone" }],
    undefined,
  ])
    assert.equal((await define(refused)).ok, false, JSON.stringify(refused));
  assert.equal(w.saved.length, 1);
});

// DG-588. Fail-without-fix: hand args.changes to the engine as they are and every word is refused.
test("define setRights: owner, named and everyone save who may change the rows; named needs people", async () => {
  const w = world({ yaml: TABLE_YAML });
  const define = (operation) =>
    w.call({
      verb: "define",
      table: TABLE,
      changes: [{ op: "setRights", ...operation }],
    });
  const person = "11111111-1111-4111-8111-111111111111";
  for (const [operation, saved] of [
    [{ rows: "owner" }, /change: owners/],
    [{ rows: "named", people: [person] }, /change: chosen[\s\S]*11111111/],
    [{ rows: "everyone" }, /change: readers/],
  ]) {
    const done = await define(operation);
    assert.equal(done.ok, true, JSON.stringify(done.value));
    assert.match(w.saved.at(-1), saved);
  }
  const count = w.saved.length;
  for (const refused of [
    {},
    { rows: "named" },
    { rows: "owner", people: [person] },
    { rows: "contributors" },
  ])
    assert.equal((await define(refused)).ok, false, JSON.stringify(refused));
  assert.equal(w.saved.length, count);
});

// Revert note: none needed beyond the define path: a reader's rename reaches saveRevision, which
// refuses it as every define (not-found); remove the actor check in the fake and this fails.
test("a reader's renameOption is refused and nothing is saved", async () => {
  const w = world({ yaml: STAGES_YAML });
  const answer = await w.call(
    { verb: "define", table: TABLE, changes: [RENAME] },
    w.reader,
  );
  assert.equal(answer.ok, false);
  assert.equal(answer.value.code, "not-found");
  assert.equal(w.saved.length, 0);
});

// DG-585 follow-up (the person picker for person filters): a condition on a person column names the
// person by the id the people verb and the browser's filter picker use, in a saved view and on read.
const PEOPLE_YAML = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: owner, label: Owner, type: person }
views:
  - { id: all, name: All, kind: grid }
`;
const ADA = ID(700);

test("a view filter on a person column keeps the person id; read sends the same id to the rows", async () => {
  const w = world({ yaml: PEOPLE_YAML });
  const define = await w.call({
    verb: "define",
    table: TABLE,
    changes: [
      {
        op: "addView",
        view: {
          id: "not_ada",
          name: "Not Ada",
          kind: "grid",
          filters: [{ key: "owner", op: "isNot", value: ADA }],
        },
      },
    ],
  });
  assert.equal(define.ok, true, JSON.stringify(define.value));
  assert.equal(w.saved.length, 1);
  const view = loadTable(w.saved[0]).source.views.find(
    (v) => v.id === "not_ada",
  );
  assert.deepEqual(view.filters, [{ key: "owner", op: "isNot", value: ADA }]);
  for (const [op, sent] of [
    ["is", "is"],
    ["isNot", "is-not"],
  ]) {
    const read = await w.call({
      verb: "read",
      table: TABLE,
      filter: [{ key: "owner", op, value: ADA }],
    });
    assert.equal(read.ok, true, JSON.stringify(read.value));
    assert.deepEqual(w.of("list").at(-1).filter, [
      { key: "owner", op: sent, value: ADA },
    ]);
  }
});

test("DG-593: a Person column that becomes text: the dry run works out no formula over it, the save says names were written", async () => {
  const w = world({
    yaml: PEOPLE_YAML,
    answered: { namesWritten: true },
    list: () => ({
      rows: [{ id: ROW1, version: 1, cells: { name: "Ada", owner: ADA } }],
      nextCursor: null,
      changeSeq: 1,
      marked: 0,
      hiddenColumns: [],
      unsortableColumns: [],
    }),
  });
  const formula = (key, text) => ({
    op: "addColumn",
    column: { key, label: key, type: "formula", formula: text },
  });
  const changes = [
    { op: "setColumn", key: "owner", set: { type: "text" } },
    formula("loud", "UPPER({Owner})"),
    formula("twice", "{loud} & {Name}"),
    formula("plain", "UPPER({Name})"),
  ];
  const tried = await w.call({
    verb: "define",
    table: TABLE,
    changes,
    dryRun: true,
  });
  assert.equal(tried.ok, true, JSON.stringify(tried.value));
  const { loud, twice, plain } = tried.value.sample.values;
  assert.match(loud.note, /names are written when it is saved/);
  assert.deepEqual(twice, loud);
  assert.equal(plain, "ADA");
  assert.ok(!JSON.stringify(tried.value).toLowerCase().includes(ADA));
  const saved = await w.call({ verb: "define", table: TABLE, changes });
  assert.equal(saved.ok, true, JSON.stringify(saved.value));
  assert.equal(saved.value.revision.namesWritten, true);
});
