/**
 * DG-591 (unit): downloads over the hosted MCP tools, on the real download
 * services (table-download-world.mjs): verb `download-plan` of the `table`
 * and `workbook` tools, its refusals and its answer limit, and the owner's
 * download switch in `asset_access_get` and `asset_access_set`. Assertions
 * read the raw tools/call answer. No network, no database.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MCP_BUDGETS } from "../../server/managed/mcp/budgets.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  inWorkbook,
  PRIVATE_NAME,
  SECRET,
  supplied,
  tableText,
  world,
} from "./table-download-world.mjs";

const unused = async () => assert.fail("not a service of this tool");

/** The tools over `w`'s download services, called as one of its people. */
function assistant(w, { tableDownloads = w.services } = {}) {
  const grantCalls = [];
  const sharing = { etag: null };
  const pagination = {
    begin: ({ limit }) => ({ position: null, limit: limit ?? 20 }),
    page: ({ result }) => ({ items: result.items, nextCursor: null }),
  };
  const methods = (names) =>
    Object.fromEntries(names.map((name) => [name, unused]));
  const tools = createManagedTools({
    reads: {
      pagination,
      ...methods(["getDocument", "getRevision", "getFolder", "listDocuments"]),
    },
    writes: {
      ...methods([
        "createDocument",
        "createWorkbook",
        "addTables",
        "workbookAroundTable",
        "tableStandAlone",
        "renameDocument",
        "saveRevision",
        "describeTables",
        "saveTableTemplate",
        "ownTableTemplates",
      ]),
      async getAssetGrants({ documentId }) {
        // The switch and the grants are one version; other kinds have none.
        const { etag } = await w.services
          .setting({ actor: w.as("dana"), documentId })
          .catch(() => ({ etag: null }));
        return {
          value: { items: [], nextCursor: null, generalAccess: "parent" },
          etag: sharing.etag ?? etag ?? '"no-own-switch"',
        };
      },
      async setAssetGrants(input) {
        grantCalls.push(input);
        return { value: { items: [], nextCursor: null }, etag: '"next"' };
      },
    },
    history: {},
    deletions: { softDelete: unused },
    personal: { pagination, personal: unused, public: unused },
    moves: {},
    proposals: {
      // Titles are found among what the world holds, by kind.
      searchDocuments: async ({ filters: { query, kinds } }) => ({
        items: Object.entries(w.f.facts.documents)
          .filter(([, d]) => d.title === query && kinds.includes(d.kind))
          .map(([id, d]) => ({ id, title: d.title, kind: d.kind })),
        nextCursor: null,
      }),
    },
    references: {},
    tableRows: methods([
      "list",
      "query",
      "add",
      "change",
      "remove",
      "hiddenColumns",
    ]),
    ...(tableDownloads ? { tableDownloads } : {}),
    appOrigin: "https://atlas.example.test",
  });
  const protocol = createMcpProtocol({ tools });
  let n = 0;
  const call = async (who, name, args) => {
    n += 1;
    const body = {
      jsonrpc: "2.0",
      id: n,
      method: "tools/call",
      params: { name, arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor: w.as(who),
      requestId: randomUUID(),
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
      structured: response.result.structuredContent,
    };
  };
  const good = async (...of) => {
    const answer = await call(...of);
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value;
  };
  const refused = async (...of) => {
    const answer = await call(...of);
    assert.equal(answer.ok, false, JSON.stringify(answer.value));
    return answer.value;
  };
  return { call, good, refused, grantCalls, sharing };
}

const plan = (w, more = {}) => ({
  verb: "download-plan",
  table: w.ids.work,
  audience: "customer",
  ...more,
});
const labels = (table) => table.columns.map(({ label }) => label);

test("table download-plan tells what a customer file holds and what stays out, and makes nothing", async () => {
  const w = supplied({
    options: {
      colours: ["key: days, op: above, value: '1', tone: good, scope: cell"],
    },
  });
  const a = assistant(w);
  const answer = await a.good("bob", "table", plan(w));
  assert.equal(answer.kind, "table");
  assert.equal(answer.format, "xlsx", "Excel by default");
  assert.equal(answer.columns, "all", "every column by default");
  assert.equal(answer.audience, "customer");
  assert.match(answer.asOf, /^\d{4}-\d\d-\d\dT/);
  assert.match(answer.fileName, /^Work .*\.xlsx$/);
  assert.equal(answer.cut, false);
  assert.equal(answer.note, undefined);
  const [table] = answer.tables;
  assert.equal(answer.tables.length, 1);
  assert.deepEqual(labels(table), [
    "Job",
    "Days",
    "Supplier",
    "Supplier city",
    "Price",
    "Lead",
  ]);
  assert.equal(table.columnCount, 6);
  assert.equal(table.rowCount, 2);
  assert.equal(table.privateAnswers, 1);
  assert.deepEqual(table.hidden, []);
  assert.deepEqual(table.namesOnly, ["Supplier"]);
  assert.deepEqual(
    table.omitted.map(({ label, reason }) => [label, reason]),
    [
      ["Cost", "internal"],
      ["Supplier rate", "worked-out"],
      ["Margin", "worked-out"],
      ["Share", "worked-out"],
      ["Total", "worked-out"],
    ],
  );
  assert.ok(table.omitted.slice(1).every(({ from }) => from));
  // No colour rules, no rows, no person's name, no export record.
  assert.equal("colours" in table, false);
  const text = JSON.stringify(answer);
  for (const word of [String(SECRET), PRIVATE_NAME, "J-1", "North"])
    assert.equal(text.includes(word), false, word);
  assert.deepEqual([w.writes, w.audits, w.events], [[], [], []]);
  // The internal file holds the rest; the table by its exact title.
  const inside = await a.good("bob", "table", {
    ...plan(w),
    table: "Work",
    audience: "internal",
    format: "csv",
  });
  assert.equal(inside.tables[0].columnCount, 11);
  assert.match(inside.fileName, /\.csv$/);
});

test("columns and view pick what the plan answers, as the page's plan does", async () => {
  const w = supplied({
    options: {
      views: ["id: few, name: Few, kind: grid, hidden: [days, cost]"],
    },
  });
  const answer = await assistant(w).good(
    "bob",
    "table",
    plan(w, { view: "few", columns: "view", format: "pdf" }),
  );
  const { tables } = await w.plan("bob", "work", {
    audience: "customer",
    format: "pdf",
    columns: "view",
    view: "few",
  });
  assert.deepEqual(labels(answer.tables[0]), labels(tables[0]));
  assert.equal(labels(answer.tables[0]).includes("Days"), false);
  assert.deepEqual(answer.tables[0].hidden, tables[0].hidden);
  assert.ok(answer.tables[0].hidden.includes("Days"));
});

test("workbook download-plan answers every table; a table inside it is planned alone", async () => {
  const w = inWorkbook();
  const a = assistant(w);
  const args = {
    verb: "download-plan",
    workbook: "Buying",
    audience: "customer",
  };
  const answer = await a.good("bob", "workbook", args);
  assert.equal(answer.kind, "workbook");
  assert.match(answer.fileName, /^Buying .*\.xlsx$/);
  assert.deepEqual(
    answer.tables.map(({ title, columnCount }) => [title, columnCount]),
    [
      ["Work", 6],
      ["Suppliers", 2],
    ],
  );
  assert.ok(answer.tables.every((table) => !("colours" in table)));
  const one = await a.good("bob", "table", plan(w));
  assert.equal(one.id, w.ids.work);
  assert.deepEqual(one.tables[0].columnCount, 6);
  // CSV holds one table, a workbook takes no view, the audience is named.
  for (const wrong of [
    { format: "csv" },
    { view: "all" },
    { audience: "everyone" },
    { audience: "me" },
    { audience: undefined },
  ])
    assert.equal(
      (await a.refused("bob", "workbook", { ...args, ...wrong })).code,
      "invalid-request",
      JSON.stringify(wrong),
    );
  // save-template keeps its own two values.
  assert.equal(
    (
      await a.refused("bob", "workbook", {
        verb: "save-template",
        workbook: w.ids.book,
        title: "Buying",
        audience: "customer",
      })
    ).code,
    "invalid-request",
  );
});

test("download-plan refuses as the page's plan does", async () => {
  const w = supplied({
    options: {
      views: [
        "id: dear, name: Dear, kind: grid, filters: [{ key: cost, op: above, value: '1' }]",
      ],
    },
  });
  const a = assistant(w);
  const dear = await a.refused("bob", "table", plan(w, { view: "dear" }));
  assert.equal(dear.code, "view-uses-internal");
  assert.deepEqual(
    [dear.key, dear.table, dear.column],
    ["cost", "Work", "Cost"],
  );
  await a.good("bob", "table", plan(w, { view: "dear", audience: "internal" }));
  for (const wrong of [
    { audience: undefined },
    { audience: "everyone" },
    { format: "docx" },
    { columns: "some" },
    { view: "none" },
  ])
    assert.equal(
      (await a.refused("bob", "table", plan(w, wrong))).code,
      "invalid-request",
      JSON.stringify(wrong),
    );
  const gone = plan(w, { table: randomUUID() });
  assert.equal((await a.refused("bob", "table", gone)).code, "not-found");
  // A workbook is no table, and the other way round.
  const book = inWorkbook();
  const b = assistant(book);
  assert.equal(
    (await b.refused("bob", "table", plan(book, { table: book.ids.book })))
      .code,
    "not-found",
  );
  assert.equal(
    (
      await b.refused("bob", "workbook", {
        verb: "download-plan",
        workbook: book.ids.work,
        audience: "internal",
      })
    ).code,
    "not-found",
  );
  assert.equal(
    (
      await assistant(w, { tableDownloads: null }).refused(
        "bob",
        "table",
        plan(w),
      )
    ).code,
    "service-unavailable",
  );
});

test("a view filtered by a table the person cannot open is refused without naming anything", async () => {
  const w = supplied({
    suppliersFolder: "restricted",
    options: {
      views: [
        "id: far, name: Far, kind: grid, filters: [{ key: srate, op: above, value: '1' }]",
      ],
    },
  });
  const answer = await assistant(w).refused(
    "bob",
    "table",
    plan(w, { view: "far" }),
  );
  assert.equal(answer.code, "hidden-source");
  assert.deepEqual(Object.keys(answer).sort(), [
    "code",
    "error",
    "hint",
    "requestId",
  ]);
  assert.doesNotMatch(
    JSON.stringify(answer),
    /srate|Supplier|Purchase|"far"|Work/,
  );
});

test("a reader of the published table gets the plan of what is published", async () => {
  const w = world(() => ({
    list: {
      title: "List",
      text: tableText("List", [
        "key: name, label: Name, type: text",
        "key: draft, label: Draft only, type: text",
      ]),
      published: tableText("List", ["key: name, label: Name, type: text"]),
    },
  }));
  const answer = await assistant(w).good("alice", "table", {
    verb: "download-plan",
    table: w.ids.list,
    audience: "internal",
  });
  assert.deepEqual(labels(answer.tables[0]), ["Name"]);
});

/** A plan of two tables whose whole structured answer is `bytes` long. */
function planOf(bytes, { omitted = [], letter = "n" } = {}) {
  const table = (title) => ({
    id: randomUUID(),
    title,
    columns: [{ key: "a", label: "" }],
    rowCount: 7,
    omitted,
    hidden: ["Hidden"],
    privateAnswers: 2,
    namesOnly: ["Supplier"],
    colours: [{ column: "a", tone: "red" }],
  });
  const value = {
    kind: "workbook",
    id: randomUUID(),
    title: "Book",
    format: "xlsx",
    audience: "customer",
    columns: "all",
    asOf: "2026-12-31T10:00:00.000Z",
    fileName: "Book.xlsx",
    tables: [table("One"), table("Two")],
  };
  // What the tool answers when nothing is cut, measured here on its own.
  const whole = {
    verb: "download-plan",
    ...value,
    tables: value.tables.map(({ colours: _colours, ...rest }) => ({
      ...rest,
      columnCount: 1,
    })),
    cut: false,
  };
  const left = bytes - Buffer.byteLength(JSON.stringify(whole));
  const size = Buffer.byteLength(letter);
  value.tables[0].columns[0].label =
    letter.repeat(Math.floor(left / size)) + "n".repeat(left % size);
  return value;
}
const LIMIT = 64 * 1024;
const planned = (value) => {
  const w = supplied();
  const a = assistant(w, {
    tableDownloads: { ...w.services, plan: async () => value },
  });
  const args = { verb: "download-plan", audience: "customer" };
  return {
    book: () => a.call("bob", "workbook", { ...args, workbook: w.ids.work }),
    table: () => a.call("bob", "table", { ...args, table: w.ids.work }),
  };
};
const bytesOf = (answer) =>
  Buffer.byteLength(JSON.stringify(answer.structured));

test("a plan exactly at the limit is whole; one byte over loses every table's column names and nothing else", async () => {
  assert.equal(MCP_BUDGETS.downloadPlanBytes, LIMIT);
  const omitted = [{ label: "Cost", reason: "internal" }];
  const at = await planned(planOf(LIMIT, { omitted })).book();
  assert.equal(bytesOf(at), LIMIT);
  assert.equal(at.value.cut, false);
  assert.equal(at.value.note, undefined);
  assert.ok(at.value.tables.every((table) => table.columns.length === 1));

  const over = planned(planOf(LIMIT + 1, { omitted }));
  const cut = await over.book();
  assert.equal(cut.ok, true);
  assert.equal(cut.value.cut, true);
  assert.equal(
    cut.value.note,
    "The column names were left out because the plan is too long; columnCount counts them. Planning one table at a time (table verb download-plan) names them.",
  );
  assert.equal(cut.value.tables.length, 2);
  for (const table of cut.value.tables) {
    assert.equal("columns" in table, false);
    assert.equal(table.columnCount, 1);
    assert.equal(table.rowCount, 7);
    assert.deepEqual(table.omitted, omitted);
    assert.deepEqual(table.hidden, ["Hidden"]);
    assert.equal(table.privateAnswers, 2);
    assert.deepEqual(table.namesOnly, ["Supplier"]);
  }
  // A table's own plan has no smaller one to send the person to.
  const alone = await over.table();
  assert.equal(alone.value.cut, true);
  assert.equal(
    alone.value.note,
    "The column names were left out because the plan is too long; columnCount counts them.",
  );
});

test("the limit counts bytes, not characters", async () => {
  const at = planOf(LIMIT, { letter: "ü" });
  assert.ok(JSON.stringify(at).length < LIMIT * 0.6);
  assert.equal((await planned(at).table()).value.cut, false);
  const over = planOf(LIMIT + 1, { letter: "ü" });
  assert.equal((await planned(over).table()).value.cut, true);
});

test("a plan too long even without the column names is refused, never shortened further", async () => {
  const omitted = Array.from({ length: 900 }, (_, i) => ({
    label: `Column ${i} of the purchasing department`,
    reason: "internal",
  }));
  const long = planned(planOf(LIMIT * 2, { omitted }));
  const book = await long.book();
  assert.equal(book.ok, false);
  assert.equal(book.value.code, "request-too-large");
  assert.equal(
    book.value.error,
    "This download plan is too long to answer here.",
  );
  assert.match(book.value.hint, /one table at a time/);
  const table = await long.table();
  assert.equal(table.value.code, "request-too-large");
  assert.doesNotMatch(table.value.hint, /one table at a time/);
});

test("asset_access_get answers the item's own download switch, and nothing where it has none", async () => {
  const w = supplied({ switches: { work: false } });
  const a = assistant(w);
  const get = (name) => ({ documentId: w.ids[name] });
  const work = await a.good("dana", "asset_access_get", get("work"));
  assert.equal(work.downloadAllowed, false);
  assert.deepEqual(work.grants, []);
  assert.equal(work.generalAccess, "parent");
  const suppliers = await a.good("dana", "asset_access_get", get("suppliers"));
  assert.equal(suppliers.downloadAllowed, true);
  // The sharing changed between the two reads.
  a.sharing.etag = '"another"';
  assert.equal(
    (await a.refused("dana", "asset_access_get", get("work"))).code,
    "conflict",
  );
  // A table inside a workbook follows the workbook's switch.
  const book = inWorkbook({ switches: { book: false } });
  const b = assistant(book);
  const inside = await b.good("dana", "asset_access_get", {
    documentId: book.ids.work,
  });
  assert.equal("downloadAllowed" in inside, false);
  assert.equal(
    (await b.good("dana", "asset_access_get", { documentId: book.ids.book }))
      .downloadAllowed,
    false,
  );
  // A kind without a switch, and a server without the download services.
  const other = world(() => ({ plan: { kind: "diagram", title: "Plan" } }));
  const plain = await assistant(other).good("dana", "asset_access_get", {
    documentId: other.ids.plan,
  });
  assert.deepEqual(plain.grants, []);
  assert.equal("downloadAllowed" in plain, false);
  const none = assistant(w, { tableDownloads: null });
  assert.equal(
    "downloadAllowed" in
      (await none.good("dana", "asset_access_get", get("work"))),
    false,
  );
});

test("asset_access_set changes the switch by the page's own decision: who, tag, audit row", async () => {
  const w = supplied();
  const a = assistant(w);
  const documentId = w.ids.work;
  const { etag } = await a.good("dana", "asset_access_get", { documentId });
  const set = { documentId, etag, downloadAllowed: false };
  const bob = await a.refused("bob", "asset_access_set", set);
  assert.equal(bob.code, "forbidden");
  assert.equal(
    bob.error,
    "Only an owner may change whether this can be downloaded.",
  );
  assert.deepEqual([w.writes, w.audits, w.events], [[], [], []]);

  const done = await a.good("dana", "asset_access_set", set);
  assert.deepEqual(Object.keys(done).sort(), ["downloadAllowed", "etag"]);
  assert.equal(done.downloadAllowed, false);
  assert.notEqual(done.etag, etag);
  assert.equal(w.audits.length, 1);
  assert.equal(w.audits[0].action, "document.download.set");
  assert.deepEqual(w.audits[0].details, {
    downloadAllowed: false,
    before: true,
  });
  assert.equal(w.events[0].type, "document.changed");
  assert.deepEqual(a.grantCalls, [], "the grants stay");

  const stale = { ...set, downloadAllowed: true };
  assert.equal(
    (await a.refused("dana", "asset_access_set", stale)).code,
    "precondition-failed",
  );
  assert.equal(w.audits.length, 1);
  // Off counts for the person's assistant too, at once; not for the owner.
  assert.equal(
    (await a.refused("bob", "table", plan(w))).code,
    "download-not-allowed",
  );
  await a.good("dana", "table", plan(w));

  const book = inWorkbook();
  const inside = await assistant(book).refused("dana", "asset_access_set", {
    documentId: book.ids.work,
    etag,
    downloadAllowed: false,
  });
  assert.equal(inside.code, "conflict");
  assert.match(inside.error, /follow the document it belongs to/);
  assert.deepEqual(book.writes, []);
});

test("asset_access_set takes exactly one of grants and downloadAllowed; grants work as before", async () => {
  const w = supplied();
  const a = assistant(w);
  const base = { documentId: w.ids.work, etag: '"tag"' };
  for (const args of [base, { ...base, grants: [], downloadAllowed: false }]) {
    const answer = await a.refused("dana", "asset_access_set", args);
    assert.equal(answer.code, "invalid-request");
    assert.deepEqual(answer.issues, [
      "Give exactly one of grants or downloadAllowed.",
    ]);
  }
  assert.equal(
    (
      await a.refused("dana", "asset_access_set", {
        ...base,
        downloadAllowed: "no",
      })
    ).code,
    "invalid-request",
  );
  assert.deepEqual([w.writes, w.audits, a.grantCalls], [[], [], []]);
  const done = await a.good("dana", "asset_access_set", {
    ...base,
    grants: [],
  });
  assert.deepEqual(done, { grants: [], etag: '"next"' });
  assert.equal(a.grantCalls.length, 1);
  assert.deepEqual(a.grantCalls[0].input, { grants: [] });
  assert.equal(a.grantCalls[0].ifMatch, '"tag"');
  assert.deepEqual([w.writes, w.audits], [[], []]);
});
