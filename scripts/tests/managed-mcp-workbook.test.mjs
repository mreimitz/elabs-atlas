/**
 * DG-587 (unit): the hosted MCP `workbook` facade over fake adapters: every
 * verb's call of its service, the starts of create and add-table, dry runs,
 * rows that stop halfway, retry keys, names resolved to IDs, the refusals
 * told before any write and the Public guard. Assertions read the raw
 * tools/call answer. No network, no DB; the services themselves run against
 * PostgreSQL in scripts/integration/managed-workbooks.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  TABLE_TEMPLATES,
  tableTemplate,
} from "../../src/spec/table-templates.mjs";
import {
  listsOf,
  newTemplateText,
  newWorkbookText,
} from "../../src/spec/table-workbook.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ROOT, PUBLIC, TEMPLATES] = [ID(1), ID(2), ID(3)];
const [BOOK, CLIENTS, ORDERS, ALONE, DOC] = [10, 11, 12, 13, 14].map(ID);
const [OWN, SHARED, STRAY] = [ID(20), ID(21), ID(22)];
const KEY = "9b2f6f0e-3c1d-4c59-8f3e-0a5f7b1c2d3e";

const BOOK_YAML = newWorkbookText({
  title: "Orders",
  about: "Every order.",
  lists: { status: { options: ["Open", "Done"] } },
});
const ONE_TEMPLATE = newTemplateText({
  title: "Mine",
  about: "My own.",
  lists: {},
  tables: tableTemplate("orders").tables,
});

function world({
  templateRefused = null,
  inPublic = false,
  addRows,
  publicArea = true,
} = {}) {
  const now = Date.now();
  const actor = {
    id: ID(100),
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
  };
  const calls = [];
  const took = (name, answer) => async (input) => {
    calls.push([name, input]);
    return typeof answer === "function" ? answer(input) : answer;
  };
  const folderId = inPublic ? PUBLIC : ROOT;
  const docs = new Map(
    [
      [BOOK, "workbook", "Orders", null],
      [CLIENTS, "table", "Clients", BOOK],
      [ORDERS, "table", "Order lines", BOOK],
      [ALONE, "table", "Risks", null],
      [DOC, "doc", "Report", null],
    ].map(([id, kind, title, parentDocumentId]) => [
      id,
      {
        id,
        kind,
        title,
        parentDocumentId,
        folderId,
        visibility: inPublic ? "shared" : "private",
        canEdit: true,
        headRevisionId: ID(500 + Number(id.slice(-3))),
        deletedAt: null,
      },
    ]),
  );
  const pagination = {
    begin: ({ limit }) => ({ position: null, limit: limit ?? 20 }),
    page: ({ result }) => ({ items: result.items, nextCursor: null }),
  };
  const folders = new Map([
    [ROOT, { id: ROOT, parentId: null }],
    [PUBLIC, { id: PUBLIC, parentId: null, slot: "public-root" }],
    [TEMPLATES, { id: TEMPLATES, parentId: PUBLIC, slot: "public-templates" }],
  ]);
  const reads = {
    tenantId: TENANT,
    pagination,
    async getDocument({ documentId }) {
      const value = docs.get(documentId);
      if (!value) throw new StoreError("not-found");
      return { value, etag: `"e-${documentId}"` };
    },
    async getFolder({ folderId: id }) {
      const value = folders.get(id);
      if (!value) throw new StoreError("not-found");
      return { value };
    },
    async getRevision({ documentId, revisionId }) {
      assert.equal(revisionId, docs.get(documentId).headRevisionId);
      return { id: revisionId, yaml: BOOK_YAML };
    },
    listDocuments: async () => ({ items: [], policyVersion: "1" }),
  };
  const published = new Map([
    [SHARED, { title: "Shared", folderId: TEMPLATES }],
    [STRAY, { title: "Stray", folderId: PUBLIC }],
  ]);
  const proposals = {
    tenantId: TENANT,
    pagination,
    searchDocuments: async ({ filters }) => ({
      items: [...docs.values()].filter(
        ({ title, kind }) =>
          filters.kinds.includes(kind) &&
          title.toLowerCase().includes(filters.query.toLowerCase()),
      ),
    }),
    listLibrary: took("listLibrary", {
      items: [{ id: SHARED, kind: "workbook", title: "Shared" }],
      nextPosition: null,
      exhausted: true,
    }),
    async getPublishedDocument({ documentId }) {
      const found = published.get(documentId);
      if (!found) throw new StoreError("not-found");
      return {
        document: { id: documentId, kind: "workbook", ...found },
        snapshot: {
          root: { yaml: ONE_TEMPLATE.replace("My own.", "For all.") },
        },
      };
    },
  };
  const overview = [
    {
      id: CLIENTS,
      title: "Clients",
      rows: 2,
      columns: [{ key: "name", label: "Name", type: "text" }],
      links: [],
    },
    {
      id: ORDERS,
      title: "Order lines",
      rows: 3,
      columns: [{ key: "client", label: "Client", type: "link" }],
      links: [
        {
          key: "client",
          table: { id: CLIENTS, title: "Clients" },
          unmatched: 1,
        },
      ],
    },
  ];
  const planned = (tables) =>
    tables.map(({ key, yaml }) => ({
      id: key,
      title: loadTable(yaml).source?.title ?? key,
      rows: 0,
      columns: [],
      links: [],
    }));
  const NEW = ID(30);
  const made = (input, extra) => ({
    value: {
      id: NEW,
      title: input.input.title,
      kind: "table",
      folderId: input.input.folderId,
      headRevisionId: ID(530),
      ...extra,
    },
    etag: '"new"',
  });
  const grown = (parent) => (input) =>
    input.dryRun
      ? { dryRun: true, value: { tables: planned(input.input.tables) } }
      : {
          value: {
            ...parent,
            tables: input.input.tables.map(({ key }, at) => ({
              key,
              id: ID(40 + at),
              title: key,
            })),
          },
          etag: '"grown"',
        };
  const writes = {
    createDocument: took("createDocument", (input) =>
      input.dryRun
        ? { dryRun: true, valid: true, diagnostics: [] }
        : made(input),
    ),
    createWorkbook: took("createWorkbook", (input) =>
      input.dryRun
        ? { dryRun: true, value: { tables: planned(input.input.tables) } }
        : {
            value: {
              document: { ...made(input).value, id: BOOK, kind: "workbook" },
              tables: [],
            },
            etag: '"book"',
          },
    ),
    addTables: took("addTables", grown({ documentId: BOOK })),
    workbookAroundTable: took(
      "workbookAroundTable",
      grown({
        document: { id: BOOK, title: "Risks and more", kind: "workbook" },
      }),
    ),
    tableStandAlone: took("tableStandAlone", ({ documentId }) => ({
      value: { ...docs.get(documentId), parentDocumentId: null },
      etag: '"alone"',
    })),
    renameDocument: took("renameDocument", ({ documentId, input }) => ({
      value: { ...docs.get(documentId), title: input.title },
      etag: '"renamed"',
    })),
    saveRevision: took("saveRevision", ({ dryRun, input }) =>
      dryRun
        ? { dryRun: true, valid: true, diagnostics: [] }
        : { value: { id: ID(777), yaml: input.yaml }, etag: '"saved"' },
    ),
    describeTables: took("describeTables", ({ documentId }) => ({
      documentId,
      tables: overview,
    })),
    saveTableTemplate: took("saveTableTemplate", ({ input }) => {
      if (templateRefused) throw new StoreError(templateRefused);
      return {
        value: {
          id: OWN,
          title: input.title,
          kind: "workbook",
          folderId: ROOT,
          headRevisionId: ID(520),
        },
        etag: '"template"',
      };
    }),
    ownTableTemplates: took("ownTableTemplates", {
      templates: [{ documentId: OWN, title: "Mine", yaml: ONE_TEMPLATE }],
    }),
  };
  const personal = {
    tenantId: TENANT,
    pagination,
    personal: async () => ({
      root: { value: folders.get(ROOT), etag: '"r"' },
      items: [],
    }),
    async public() {
      if (!publicArea) throw new StoreError("not-found");
      return {
        root: { value: folders.get(PUBLIC), etag: '"p"' },
        items: [folders.get(TEMPLATES)],
      };
    },
  };
  const tableRows = {
    list: async () => ({ rows: [] }),
    query: async () => ({ count: 0 }),
    add: took("add", (input) =>
      addRows ? addRows(input) : { changeSeq: 1, rows: [] },
    ),
    change: async () => ({}),
    remove: async () => ({}),
  };
  const tools = createManagedTools({
    reads,
    writes,
    history: {},
    deletions: { softDelete: took("softDelete", { etag: '"gone"' }) },
    personal,
    moves: {},
    proposals,
    references: {},
    tableRows,
    appOrigin: "https://atlas.example.test",
  });
  const protocol = createMcpProtocol({ tools });
  let n = 0;
  const call = async (args) => {
    n += 1;
    const body = {
      jsonrpc: "2.0",
      id: n,
      method: "tools/call",
      params: { name: "workbook", arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor,
      requestId: `req-workbook-${n}`,
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    const value = JSON.parse(response.result.content[0].text);
    return { ok: response.result.isError !== true, value };
  };
  const good = async (args) => {
    const answer = await call(args);
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value;
  };
  const refused = async (args, pattern) => {
    const before = calls.length;
    const answer = await call(args);
    assert.equal(answer.ok, false, JSON.stringify(answer.value));
    assert.match(JSON.stringify(answer.value), pattern);
    const writesMade = calls
      .slice(before)
      .filter(([name]) => !/^(describe|own|list)/.test(name));
    assert.deepEqual(writesMade, [], "nothing was written");
    return answer.value;
  };
  const of = (name) =>
    calls.filter(([each]) => each === name).map(([, input]) => input);
  return { good, call, refused, of, actor };
}

test("describe answers the tables, purpose, lists and connections in one call, by title", async () => {
  const w = world();
  const answer = await w.good({ verb: "describe", workbook: "orders" });
  assert.equal(answer.workbook.id, BOOK);
  assert.equal(answer.purpose, "Every order.");
  assert.deepEqual(Object.keys(answer.lists), ["status"]);
  assert.deepEqual(
    answer.tables.map(({ title }) => title),
    ["Clients", "Order lines"],
  );
  assert.equal(answer.connections.length, 1);
  assert.match(answer.connections[0], /Order lines.*Clients/);
  assert.equal(w.of("describeTables").length, 1);
  const doc = await w.good({ verb: "describe", workbook: DOC });
  assert.equal(doc.purpose, undefined, "a document has no purpose");
  await w.refused({ verb: "describe", workbook: CLIENTS }, /not-found/);
});

test("templates lists the built-in, own and public ones; a missing Public area is no failure", async () => {
  const { templates, incomplete } = await world().good({ verb: "templates" });
  assert.equal(incomplete, undefined);
  assert.deepEqual(
    templates.map(({ id, from }) => [id, from]),
    [
      ...TABLE_TEMPLATES.map(({ id }) => [id, "atlas"]),
      [OWN, "mine"],
      [SHARED, "public"],
    ],
  );
  const orders = templates.find(({ id }) => id === "orders");
  assert.equal(orders.tables.length, 3);
  assert.ok(orders.connections.length > 0);
  const closed = await world({ publicArea: false }).good({ verb: "templates" });
  assert.equal(closed.incomplete, undefined);
  assert.equal(closed.templates.at(-1).id, OWN);
});

test("create from a template of several tables makes a workbook; a dry run says so and names the map", async () => {
  const w = world();
  const args = { verb: "create", title: "Orders 2027", template: "orders" };
  const dry = await w.good({ ...args, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.tables.length, 3);
  assert.equal(dry.document, undefined);
  assert.equal(w.of("createWorkbook")[0].dryRun, true);

  const made = await w.good({ ...args, rows: "examples", idempotencyKey: KEY });
  assert.equal(made.document.id, BOOK);
  const sent = w.of("createWorkbook")[1];
  assert.equal(sent.input.folderId, ROOT, "the Personal top by default");
  assert.equal(sent.input.rows, "examples");
  assert.equal(sent.idempotencyKey, KEY);
  assert.equal(sent.revisionKind, "mcp");
  assert.match(sent.input.yaml, /title: Orders 2027/);
  assert.equal(w.of("createDocument").length, 0);
});

test("create leaves tables out by key or title, and refuses an unknown one or all of them", async () => {
  const w = world();
  const { tables } = tableTemplate("orders");
  const args = { verb: "create", title: "Few", template: "orders" };
  await w.good({ ...args, leaveOut: [tables[0].title.toUpperCase()] });
  assert.deepEqual(
    w
      .of("createWorkbook")[0]
      .input.tables.map(({ key }) => key)
      .sort(),
    [tables[1].key, tables[2].key].sort(),
  );
  await w.good({ ...args, leaveOut: [tables[1].key, tables[2].key] });
  const [one] = w.of("createDocument");
  assert.equal(one.input.kind, "table", "one table left stands alone");
  assert.equal(one.input.title, "Few");
  assert.deepEqual(loadTable(one.input.yaml).diagnostics, []);
  await w.refused({ ...args, leaveOut: ["nothing"] }, /has no table nothing/);
  await w.refused(
    { ...args, leaveOut: tables.map(({ key }) => key) },
    /at least one table/,
  );
});

test("create takes a person's own and a public template, never another publication", async () => {
  const w = world();
  for (const template of [OWN, SHARED])
    await w.good({ verb: "create", title: "Again", template });
  assert.equal(w.of("createWorkbook").length, 2);
  await w.refused(
    { verb: "create", title: "Again", template: STRAY },
    /not-found/,
  );
  await w.refused(
    { verb: "create", title: "Again", template: "nope" },
    /no such template/,
  );
});

test("create from CSV types the columns and adds the rows in calls of 500 with steady keys", async () => {
  const csv = `Name;Amount\n${Array.from({ length: 1200 }, (_, i) => `N${i};${i},5`).join("\n")}`;
  const keys = [];
  for (let run = 0; run < 2; run++) {
    const w = world();
    const made = await w.good({
      verb: "create",
      title: "Costs",
      csv,
      idempotencyKey: KEY,
    });
    assert.deepEqual(made.rows, { added: 1200, left: 0 });
    const adds = w.of("add");
    assert.deepEqual(
      adds.map(({ rows }) => rows.length),
      [500, 500, 200],
    );
    const cells = Object.values(adds[0].rows[3].cells);
    assert.deepEqual(cells, ["N3", 3.5]);
    keys.push(adds.map(({ idempotencyKey }) => idempotencyKey));
  }
  assert.deepEqual(keys[0], keys[1], "a retry sends the same keys");
  assert.equal(new Set(keys[0]).size, 3);
});

test("create from paste: a dry run counts the rows and writes none; a refused part is told, the table stays", async () => {
  const paste = "Name\tDue\nAda\t2026-01-02\nBob\t2026-01-03";
  const w = world();
  const dry = await w.good({ verb: "create", title: "P", paste, dryRun: true });
  assert.equal(dry.tables[0].rows, 2);
  assert.equal(w.of("add").length, 0);
  assert.equal(w.of("createDocument")[0].dryRun, true);

  const failing = world({
    addRows: () => {
      throw new StoreError("forbidden");
    },
  });
  const made = await failing.good({ verb: "create", title: "P", paste });
  assert.equal(made.rows.added, 0);
  assert.equal(made.rows.left, 2);
  assert.ok(made.rows.refused.length > 5);
  assert.equal(made.document.id, ID(30));
});

test("create takes exactly one start, and template arguments only with a template", async () => {
  const w = world();
  const args = { verb: "create", title: "T" };
  await w.refused(args, /exactly one/);
  await w.refused({ ...args, blank: true, csv: "a\n1" }, /exactly one/);
  await w.refused({ ...args, blank: true, rows: "examples" }, /only with/);
  await w.good({ ...args, blank: true });
  assert.equal(w.of("createDocument").length, 1);
});

test("an example row of the caller's names the caller", async () => {
  const w = world();
  await w.good({
    verb: "create",
    title: "To do",
    template: "tasks",
    rows: "examples",
  });
  const values = w
    .of("add")
    .flatMap(({ rows }) => rows)
    .flatMap(({ cells }) => Object.values(cells));
  assert.ok(values.includes(w.actor.id));
  assert.ok(!values.includes("@me"));
});

test("add-table grows a workbook, wraps a table that stands alone, and goes beside a sibling", async () => {
  const w = world();
  const args = { verb: "add-table", title: "Suppliers", blank: true };
  const added = await w.good({ ...args, workbook: "Orders" });
  assert.equal(added.added.length, 1);
  assert.match(w.of("addTables")[0].input.tables[0].yaml, /title: Suppliers/);
  await w.good({ ...args, workbook: CLIENTS });
  assert.equal(w.of("addTables")[1].documentId, BOOK, "the table's workbook");

  await w.good({ ...args, workbook: ALONE, workbookTitle: "Risk book" });
  const [around] = w.of("workbookAroundTable");
  assert.equal(around.documentId, ALONE);
  assert.equal(around.input.title, "Risk book");
  assert.equal(around.ifMatch, `"e-${ALONE}"`);

  const dry = await w.good({
    verb: "add-table",
    workbook: DOC,
    title: "Pasted",
    paste: "Name\nAda\nBob",
    dryRun: true,
  });
  assert.equal(dry.added[0].rows, 2);
  assert.equal(w.of("add").length, 0);
  await w.good({
    verb: "add-table",
    workbook: DOC,
    title: "Pasted",
    paste: "Name\nAda\nBob",
  });
  assert.equal(w.of("add")[0].documentId, ID(40));

  await w.refused(
    { verb: "add-table", workbook: BOOK, blank: true },
    /name the new table/,
  );
  await w.refused(
    { ...args, workbook: BOOK, workbookTitle: "X" },
    /workbookTitle/,
  );
  await w.refused(
    { verb: "add-table", workbook: BOOK, template: "orders", title: "X" },
    /names one table/,
  );
});

test("rename-table, detach-table and remove-table call their services with the current etag", async () => {
  const w = world();
  const renamed = await w.good({
    verb: "rename-table",
    table: "Clients",
    title: "Customers",
  });
  assert.equal(renamed.table.title, "Customers");
  assert.equal(w.of("renameDocument")[0].ifMatch, `"e-${CLIENTS}"`);
  await w.good({ verb: "detach-table", table: CLIENTS });
  assert.deepEqual(w.of("tableStandAlone")[0].input, {});
  const removed = await w.good({ verb: "remove-table", table: ORDERS });
  assert.equal(removed.deleted, true);
  assert.equal(w.of("softDelete")[0].ifMatch, `"e-${ORDERS}"`);
  await w.refused({ verb: "remove-table", table: ALONE }, /stands alone/);
  await w.refused({ verb: "remove-table", table: BOOK }, /not-found/);
});

test("set and set-list save the workbook's text; a rename goes along, an unknown list is refused", async () => {
  const w = world();
  const set = await w.good({ verb: "set", workbook: BOOK, purpose: "New." });
  assert.equal(set.purpose, "New.");
  assert.equal(set.revision.yaml, undefined);
  const dry = await w.good({
    verb: "set",
    workbook: BOOK,
    purpose: null,
    dryRun: true,
  });
  assert.equal(dry.purpose, null);
  assert.equal(dry.revision, undefined);
  await w.good({
    verb: "set-list",
    workbook: BOOK,
    list: "status",
    options: ["Open", "Closed"],
    rename: [{ from: "Done", to: "Closed" }],
  });
  const saved = w.of("saveRevision");
  assert.equal(saved[1].dryRun, true);
  assert.deepEqual(saved[2].input.renameOptions, [
    { key: "status", from: "Done", to: "Closed" },
  ]);
  assert.match(
    JSON.stringify(listsOf(saved[2].input.yaml).status),
    /Open.*Closed/,
  );
  assert.equal(saved[2].ifMatch, `"e-${BOOK}"`);
  await w.refused(
    { verb: "set-list", workbook: BOOK, list: "size", options: ["S"] },
    /no shared list.*status/,
  );
});

test("save-template keeps a copy; for everyone it names the proposal, and needs Public's Templates first", async () => {
  const w = world();
  const mine = await w.good({
    verb: "save-template",
    workbook: BOOK,
    title: "Order book",
  });
  assert.equal(mine.next, undefined);
  assert.equal(w.of("saveTableTemplate")[0].input.rows, "none");
  const all = await w.good({
    verb: "save-template",
    workbook: BOOK,
    title: "Order book",
    rows: "examples",
    audience: "everyone",
  });
  assert.equal(all.next.tool, "proposal_submit");
  assert.deepEqual(all.next.arguments, {
    targetFolderId: TEMPLATES,
    submittedDocumentId: OWN,
    submittedRevisionId: ID(520),
    expectedPublicationId: null,
  });
  await world({ publicArea: false }).refused(
    {
      verb: "save-template",
      workbook: BOOK,
      title: "Order book",
      audience: "everyone",
    },
    /not-found/,
  );
});

test("DG-591: save-template with example rows says why the rows stay, and offers a template without them", async () => {
  const w = world({ templateRefused: "rows-copy-not-allowed" });
  const answer = await w.call({
    verb: "save-template",
    workbook: BOOK,
    title: "Order book",
    rows: "examples",
  });
  assert.equal(answer.ok, false);
  assert.match(JSON.stringify(answer.value), /rows-copy-not-allowed/);
  assert.match(JSON.stringify(answer.value), /save-template rows empty/);
});

test("in Public every change of a workbook, named by title too, is refused without editLive", async () => {
  const w = world({ inPublic: true });
  for (const args of [
    { verb: "add-table", workbook: "Orders", title: "S", blank: true },
    { verb: "rename-table", table: "Clients", title: "S" },
    { verb: "detach-table", table: "Clients" },
    { verb: "remove-table", table: "Clients" },
    { verb: "set", workbook: "Orders", purpose: "S" },
    { verb: "set-list", workbook: "Orders", list: "status", options: ["S"] },
  ])
    await w.refused(args, /editLive/);
});
