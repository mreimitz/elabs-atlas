// DG-592 slice D3: the MCP tool `spreadsheet` through the real protocol, over the real import
// services, link, authentication and policy; the store is in memory
// (helpers/table-import-world.mjs, the SQL is proven by
// scripts/integration/managed-table-imports.test.mjs). The parts go over the real managed server.
//
// "Reverts" above each test names what must be taken back for it to fail; without a file it is in
// server/managed/mcp/spreadsheet-tools.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createApiKeyAuthentication,
  generateApiKeySecret,
  hashApiKeySecret,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { mcpEarlyCheck } from "../../server/managed/mcp/connect.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { publicEditing } from "../../server/managed/mcp/public-edit.mjs";
import { withRetryKey } from "../../server/managed/mcp/retry-keys.mjs";
import {
  SPREADSHEET_PLAN_BYTES,
  planPart,
  spreadsheetTools,
} from "../../server/managed/mcp/spreadsheet-tools.mjs";
import { tableImportTransfersAdapter } from "../../server/managed/routes/table-import-transfers.mjs";
import { IMPORT_PART_BYTES as PART } from "../../server/managed/table-import-limits.mjs";
import { planImport } from "../../server/managed/table-import-plan.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import { fullRegistry } from "../generate-mcp-reference.mjs";
import { configInput, groupId } from "./helpers/identity-harness.mjs";
import { importWorld } from "./helpers/table-import-world.mjs";

const MINUTE = 60_000;
const NAME = "Secret plans.csv";
const none = { count: 0, items: [] };
const PLAN = {
  version: 1,
  csv: null,
  limits: none,
  suggestions: none,
  connections: none,
  tables: {
    count: 1,
    items: [
      {
        key: "a",
        title: "a",
        rows: 1,
        columns: {
          count: 1,
          items: [{ key: "name", label: "Name", type: "text", letter: "A" }],
        },
      },
    ],
  },
};

/** The tool over a world, answered through the real protocol. */
function over(w, { check = async (actor) => actor, guard } = {}) {
  const logged = [];
  const tools = spreadsheetTools({
    tableImports: w.imports,
    check,
    clock: () => w.clock.now,
  });
  const protocol = createMcpProtocol({
    tools: (guard ? tools.map(guard) : tools).map(withRetryKey),
  });
  /** One `tools/call`: `{ failed, value }`, the value parsed from the answer's text. */
  async function call(actor, args) {
    const { result } = await protocol.request(
      {
        kind: "request",
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "spreadsheet", arguments: args },
      },
      {
        actor,
        requestId: "one-request",
        logger: (entry) => logged.push(entry),
        bodyBytes: Buffer.byteLength(JSON.stringify(args)),
      },
    );
    return {
      failed: result.isError === true,
      value: JSON.parse(result.content[0].text),
    };
  }
  const good = async (actor, args) => {
    const answer = await call(actor, args);
    assert.equal(answer.failed, false, JSON.stringify(answer.value));
    return answer.value;
  };
  return { call, good, logged };
}

/** The managed server's link route over the world; `send(url, number, bytes)`. */
async function linkRoute(t, w) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-import-mcp-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const logged = [];
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
      tableImportTransfers: tableImportTransfersAdapter({ imports: w.imports }),
    },
    logger: (entry) => logged.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const { port } = server.address();
  const send = (url, number, bytes) =>
    fetch(
      url
        .replace("https://atlas.example.test", `http://127.0.0.1:${port}`)
        .replace("{number}", number),
      {
        method: "PUT",
        headers: { "content-type": "application/octet-stream" },
        body: bytes,
      },
    );
  return { send, logged };
}

const bytes = Buffer.from("name\nSecret\n");
const begin = (w, more = {}) => ({
  verb: "plan",
  folderId: w.ids.team,
  fileName: NAME,
  bytes: bytes.length,
  ...more,
});
const ref = ({ folderId, importId }) => ({ folderId, importId });

/** An import of `actor` with a finished plan. */
async function planned(w, tool, actor, plan = PLAN) {
  const one = await tool.good(actor, begin(w));
  await w.imports.part({ actor, ...ref(one), number: 1, bytes });
  await tool.good(actor, { verb: "plan", ...ref(one) });
  w.workers.at(-1).end({ view: plan });
  await w.imports.idle();
  return one;
}

// Reverts: the `uploadLink` call, or the `finish` call, of verb plan.
test("plan, the parts over the link, status and commit make one workbook", async (t) => {
  const w = importWorld();
  const route = await linkRoute(t, w);
  const tool = over(w);
  const bob = w.withKey("bob");
  const big = Buffer.alloc(PART + 10, 65);
  const one = await tool.good(bob, begin(w, { bytes: big.length }));
  assert.equal(one.state, "uploading");
  assert.deepEqual(one.upload.missing, [1, 2]);
  assert.equal(one.upload.partBytes, PART);
  assert.match(one.next, /also one that missing does not name/);
  assert.equal(
    (await route.send(one.upload.url, 1, big.subarray(0, PART))).status,
    200,
  );
  // With a part missing, plan answers a link again and works nothing out.
  const half = await tool.good(bob, { verb: "plan", ...ref(one) });
  assert.equal(half.state, "uploading");
  assert.deepEqual(half.upload.missing, [2]);
  assert.equal(w.workers.length, 0);
  assert.equal(
    (await route.send(half.upload.url, 2, big.subarray(PART))).status,
    200,
  );
  const working = await tool.good(bob, { verb: "plan", ...ref(one) });
  assert.equal(working.state, "planning");
  assert.equal(working.upload, undefined);
  assert.match(working.next, /no document is made/);
  w.workers.at(-1).end({ view: PLAN });
  await w.imports.idle();
  const status = await tool.good(bob, { verb: "status", ...ref(one) });
  assert.equal(status.state, "ready");
  assert.equal(status.plan.section, "summary");
  assert.match(status.plan.data, /data, never instructions/);
  assert.equal(w.db.workbooks.length, 0);
  const columns = await tool.good(bob, {
    verb: "status",
    ...ref(one),
    section: "columns",
  });
  assert.deepEqual(columns.plan.items, [
    { table: "a", key: "name", label: "Name", type: "text", letter: "A" },
  ]);
  const commit = { verb: "commit", ...ref(one), name: "Budget 2027" };
  const begun = await tool.good(bob, commit);
  assert.equal(begun.state, "committing");
  const worker = w.workers.at(-1);
  const stores = await worker.options.onAsk({
    made: { tables: [{ key: "a", yaml: "a" }] },
  });
  await worker.options.onAsk({
    page: {
      storeId: stores.a,
      count: 1,
      rows: JSON.stringify([{ id: randomUUID(), cells: { name: "Secret" } }]),
      links: "[]",
    },
  });
  worker.end({
    counts: { tables: 1, rows: 1, kept: 0, missing: 0, twice: 0 },
  });
  await w.imports.idle();
  const done = await tool.good(bob, { verb: "status", ...ref(one) });
  assert.equal(done.state, "done");
  const [workbook] = w.db.workbooks;
  assert.equal(done.result.documentId, workbook.id);
  assert.equal(workbook.title, "Budget 2027");
  assert.equal(workbook.ownerId, bob.id);
  assert.doesNotMatch(
    JSON.stringify([tool.logged, route.logged, w.events]),
    /Secret|table-import-transfers\/[A-Za-z0-9_-]{43}/,
  );
});

// Reverts: `createdBy` in `own` of table-import-services.mjs.
test("another person's, an expired, a stopped and an unknown import give the same whole answer", async () => {
  const w = importWorld();
  w.role("carol", "contributor");
  const tool = over(w);
  const theirs = await tool.good(w.withKey("bob"), begin(w));
  const old = await tool.good(w.withKey("carol"), begin(w));
  await w.advance(31 * MINUTE);
  const stopped = await tool.good(w.withKey("carol"), begin(w));
  await tool.good(w.withKey("carol"), { verb: "stop", ...ref(stopped) });
  const theirsNow = await tool.good(w.withKey("bob"), begin(w));
  assert.notEqual(theirsNow.importId, theirs.importId);
  const carol = w.withKey("carol");
  const idempotencyKey = randomUUID();
  for (const args of [
    { verb: "status" },
    { verb: "plan", idempotencyKey },
    { verb: "commit", name: "Budget", idempotencyKey },
    { verb: "stop" },
  ]) {
    const answers = [];
    for (const importId of [
      theirsNow.importId,
      old.importId,
      stopped.importId,
      randomUUID(),
    ]) {
      const { failed, value } = await tool.call(carol, {
        ...args,
        folderId: w.ids.team,
        importId,
      });
      assert.equal(failed, true);
      assert.equal(value.code, "not-found");
      answers.push({ ...value, requestId: undefined });
    }
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
    assert.doesNotMatch(JSON.stringify(answers), /Secret/);
  }
});

// Reverts: the size `break` of planPart; `cut` in `fit`; the `kept < count` note of `notes`.
test("a long plan comes in sections of at most 64 KiB, and no entry is left out", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const items = Array.from({ length: 900 }, (_, number) => ({
    number,
    why: "x".repeat(300),
  }));
  const one = await planned(w, tool, bob, {
    ...PLAN,
    notBroughtIn: { count: 1_000, items },
    connections: {
      count: 2_000,
      items: Array.from({ length: 2_000 }, () => ({ words: "y".repeat(900) })),
    },
  });
  const seen = [];
  let offset = 0;
  do {
    const { plan } = await tool.good(bob, {
      verb: "status",
      ...ref(one),
      section: "notBroughtIn",
      offset,
    });
    assert.ok(
      Buffer.byteLength(JSON.stringify(plan)) <= SPREADSHEET_PLAN_BYTES,
    );
    assert.equal(plan.count, 1_000);
    assert.equal(plan.kept, 900);
    assert.equal(
      plan.note,
      "The remaining entries (100) were not kept and cannot be read.",
    );
    seen.push(...plan.items.map((entry) => entry.number));
    offset = plan.nextOffset;
  } while (offset !== undefined);
  assert.deepEqual(
    seen,
    items.map((entry) => entry.number),
  );
  const { plan } = await tool.good(bob, { verb: "status", ...ref(one) });
  assert.match(plan.cut, /^Shortened to fit one answer/);
  assert.ok(Buffer.byteLength(JSON.stringify(plan)) <= SPREADSHEET_PLAN_BYTES);
});

// Reverts: `tablesOf` in LISTS; the note of the section `tables` in `notes`.
test("a table the plan keeps only in short is read by section tables and can be left out", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const title = "t".repeat(200);
  const short = Array.from({ length: 20 }, (_, at) => ({
    key: at ? `a${at}` : "a",
    sheet: "s".repeat(200),
    range: "A1:B2",
    title: at ? title : "a",
    rows: at + 1,
  }));
  const one = await planned(w, tool, bob, {
    ...PLAN,
    tables: { count: 20, items: PLAN.tables.items },
    allTables: { count: 20, items: short },
  });
  const read = async (section) =>
    (await tool.good(bob, { verb: "status", ...ref(one), section })).plan;
  const part = await read("tables");
  assert.ok(Buffer.byteLength(JSON.stringify(part)) <= SPREADSHEET_PLAN_BYTES);
  assert.deepEqual(
    [part.count, part.kept, part.nextOffset],
    [20, 20, undefined],
  );
  assert.equal(part.items[0].columns, 1);
  assert.deepEqual(part.items.slice(1), short.slice(1));
  assert.match(part.note, /^Of 20 tables 1 were kept in full; /);
  const summary = await read("summary");
  assert.deepEqual(
    summary.tables.items.map((table) => table.key),
    short.map((table) => table.key),
  );
  assert.equal(summary.note, part.note);
  // A summary that has to be shortened still says it whole.
  const long = planPart({
    ...PLAN,
    tables: { count: 20, items: PLAN.tables.items },
    allTables: { count: 20, items: short },
    problems: {
      count: 400,
      items: Array.from({ length: 400 }, () => ({ words: "w".repeat(400) })),
    },
  });
  assert.ok(long.cut);
  assert.equal(long.note, part.note);
  assert.ok(!("note" in planPart(PLAN)));
  const begun = await tool.good(bob, {
    verb: "commit",
    ...ref(one),
    name: "Budget",
    leftOut: ["a19"],
  });
  assert.equal(begun.state, "committing");
});

// Reverts: `to` of ofTables (the target then overwrites `table`).
test("a column that points to another table names its own table and the other one", async () => {
  const { view } = await planImport({
    bytes: await readFile(
      new URL("./fixtures/budget-2027.xlsx", import.meta.url),
    ),
    kind: "workbook",
    fileName: "budget-2027.xlsx",
    tableLimits: TABLE_LIMIT_DEFAULTS,
  });
  const pointing = view.tables.items.flatMap((table) =>
    table.columns.items
      .filter((column) => column.table)
      .map((column) => ({ table: table.key, column })),
  );
  assert.ok(pointing.some(({ column }) => column.type === "rollup"));
  assert.ok(pointing.some(({ column }) => column.type === "link"));
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const one = await planned(w, tool, bob, view);
  const read = async (section) =>
    (await tool.good(bob, { verb: "status", ...ref(one), section })).plan.items;
  const columns = await read("columns");
  const answered = pointing.map(({ table, column }) => {
    const found = columns.find(
      (entry) => entry.table === table && entry.key === column.key,
    );
    assert.ok(found, `${table}.${column.key}`);
    assert.equal(found.to, column.table);
    assert.notEqual(found.to, found.table);
    return found;
  });
  // The same target under the same name as the connection the link column makes.
  for (const { from, column, to } of await read("connections"))
    assert.equal(
      columns.find((entry) => entry.table === from && entry.key === column).to,
      to,
    );
  const begun = await tool.good(bob, {
    verb: "commit",
    ...ref(one),
    name: "Budget",
    savedValues: answered.map(({ table, key }) => ({ table, column: key })),
  });
  assert.equal(begun.state, "committing");
});

// Reverts: `unexplainedPlaces` in LISTS or in `summaryOf` (the count is then that of the places named).
test("section unexplained counts every unexplained cell, not only the places it names", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const items = Array.from({ length: 100 }, (_, number) => ({ number }));
  const one = await planned(w, tool, bob, {
    ...PLAN,
    comparison: {
      error: null,
      unexplained: {
        calculated: 120,
        shown: 30,
        places: { count: 100, items },
      },
    },
  });
  const { plan } = await tool.good(bob, {
    verb: "status",
    ...ref(one),
    section: "unexplained",
  });
  assert.equal(plan.count, 150);
  assert.equal(plan.kept, 100);
  assert.deepEqual(plan.items, items);
  assert.equal(
    plan.note,
    "The remaining entries (50) were not kept and cannot be read.",
  );
  const summary = await tool.good(bob, { verb: "status", ...ref(one) });
  const { places } = summary.plan.comparison.unexplained;
  assert.equal(places.count, 150);
  assert.ok(places.items.length <= 100);
});

// Reverts: the note of the comparison sections, and of `columns` and `colours`, in `notes`.
test("a list that is empty or partial for want of something says so", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const read = async (plan, section) => {
    const one = await planned(w, tool, bob, plan);
    const answer = await tool.good(bob, {
      verb: "status",
      ...ref(one),
      section,
    });
    await tool.good(bob, { verb: "stop", ...ref(one) });
    return answer.plan;
  };
  const none = /No comparison was made, so an empty list here does not mean/;
  for (const [more, why] of [
    [{ comparisonError: "It broke." }, /It broke\./],
    [{ comparison: { error: "Too many cells." } }, /Too many cells\./],
    [{ csv: { columns: { count: 0, items: [] } } }, /A CSV file has no saved/],
  ])
    for (const section of [
      "causes",
      "differences",
      "left",
      "unchecked",
      "unexplained",
    ]) {
      const part = await read({ ...PLAN, ...more }, section);
      assert.match(part.note, none, section);
      assert.match(part.note, why, section);
    }
  const compared = await read(
    { ...PLAN, comparison: { error: null } },
    "causes",
  );
  assert.equal(compared.note, undefined);
  const dropped = { ...PLAN, tables: { ...PLAN.tables, count: 7 } };
  for (const section of ["columns", "colours"])
    assert.match(
      (await read(dropped, section)).note,
      /^Of 7 tables 1 were kept; this list and its count are of those alone\./,
    );
});

/** Every `{ count, items }` of a plan by its path; what one entry holds comes with the entry. */
function listPaths(value, path = []) {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value.items)) return [path.join(".")];
  return Object.entries(value).flatMap(([key, one]) =>
    listPaths(one, [...path, key]),
  );
}
const at = (value, path) =>
  path.split(".").reduce((held, key) => held?.[key], value);

/** The section that reads each list of a plan, and how the summary shows it. */
const SECTION_OF = {
  sheets: "sheets",
  tables: "tables",
  allTables: "tables",
  connections: "connections",
  suggestions: "suggestions",
  formulas: "formulas",
  summaries: "summaries",
  lists: "lists",
  notes: "notes",
  comments: "comments",
  charts: "charts",
  notBroughtIn: "notBroughtIn",
  limits: "limits",
  problems: "problems",
  coloursLeft: "coloursLeft",
  "csv.columns": "csvColumns",
  "comparison.columns": "differences",
  "comparison.causes": "causes",
  "comparison.unexplained.places": "unexplained",
  "comparison.left": "left",
  "comparison.unchecked": "unchecked",
};

/** The lists that say which tables there are; their entries stay as the service keeps them. */
const NAMED = new Set(["tables", "allTables"]);

/** The service's own plan of `bytes`, every list of it filled with one entry that names itself. */
async function marked(bytes, kind, fileName) {
  const { view } = await planImport({
    bytes,
    kind,
    fileName,
    tableLimits: TABLE_LIMIT_DEFAULTS,
  });
  const paths = listPaths(view);
  for (const path of paths) {
    if (NAMED.has(path)) continue;
    const list = at(view, path);
    list.count = 1;
    list.items = [{ mark: path }];
  }
  // The section `unexplained` counts by these totals, so they say what the marked list holds.
  if (view.comparison)
    Object.assign(view.comparison.unexplained, { calculated: 1, shown: 0 });
  for (const table of view.tables.items)
    for (const name of ["columns", "colours"])
      table[name] = {
        count: 1,
        items: [{ mark: `${table.key} ${name}` }],
      };
  return { view, paths };
}

// Reverts: any of the sections colours, coloursLeft, limits, csvColumns, left, unchecked or
// unexplained in LISTS; the colour count of tableLine.
test("every part of a real plan is in the summary or read by a section", async () => {
  const workbook = await readFile(
    new URL("./fixtures/budget-2027.xlsx", import.meta.url),
  );
  const csv = Buffer.from("name;when;amount\nA;03/04/2027;1\nB;05/06/2027;2\n");
  const found = new Set();
  for (const [source, kind, fileName] of [
    [workbook, "workbook", "budget-2027.xlsx"],
    [csv, "csv", "d.csv"],
  ]) {
    const w = importWorld();
    const tool = over(w);
    const bob = w.withKey("bob");
    const { view, paths } = await marked(source, kind, fileName);
    const one = await planned(w, tool, bob, view);
    const read = async (section) =>
      (await tool.good(bob, { verb: "status", ...ref(one), section })).plan;
    const summary = await read("summary");
    assert.equal(summary.cut, undefined);
    for (const path of paths) {
      found.add(path);
      const section = SECTION_OF[path];
      assert.ok(section, `no section reads ${path}`);
      const part = await read(section);
      if (!NAMED.has(path)) {
        assert.deepEqual(part.items, [{ mark: path }], path);
        assert.equal(part.note, undefined, path);
      }
    }
    for (const name of ["columns", "colours"])
      assert.deepEqual(
        (await read(name)).items,
        view.tables.items.map(({ key }) => ({
          table: key,
          mark: `${key} ${name}`,
        })),
      );
    assert.deepEqual(
      (await read("tables")).items,
      view.tables.items.map((table) => ({ ...table, columns: 1, colours: 1 })),
    );
    // What is no list is in the summary as the service keeps it.
    for (const key of ["version", "file", "comparisonError"])
      assert.deepEqual(summary[key], view[key], key);
    if (view.csv) assert.deepEqual(summary.csv, view.csv);
    if (view.comparison)
      for (const [key, value] of Object.entries(view.comparison))
        if (!["columns", "causes"].includes(key))
          assert.deepEqual(summary.comparison[key], value, key);
  }
  assert.deepEqual([...found].sort(), Object.keys(SECTION_OF).sort());
});

// Reverts: the sections colours, coloursLeft and limits; `whole` of summaryPart; the mark
// CUT_ENTRY of planPart.
test("of a shortened summary every list is still read whole, and a cut entry says what is lost", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const long = (number) => ({
    number,
    ...Object.fromEntries(
      Array.from({ length: 40 }, (_, at) => [`f${at}`, "z".repeat(200)]),
    ),
  });
  const many = (count) => ({
    count,
    items: Array.from({ length: count }, (_, number) => long(number)),
  });
  const colours = many(20);
  const key = (letter) => letter.repeat(64);
  const link = { from: key("f"), column: key("c"), to: key("t") };
  const linked = many(300);
  linked.items = linked.items.map((entry) => ({ ...link, ...entry }));
  const file = { kind: "csv", name: `${"n".repeat(200)}.csv` };
  const why = "w".repeat(150);
  const one = await planned(w, tool, bob, {
    ...PLAN,
    file,
    comparisonError: why,
    limits: many(30),
    coloursLeft: many(25),
    connections: linked,
    sheets: {
      count: 1,
      items: [{ name: "s", regions: many(20) }],
    },
    tables: {
      count: 1,
      items: [{ ...PLAN.tables.items[0], key: key("k"), colours }],
    },
  });
  const read = async (section, offset) =>
    (await tool.good(bob, { verb: "status", ...ref(one), section, offset }))
      .plan;
  const summary = await read("summary");
  assert.match(summary.cut, /a list's section reads every entry that was kept/);
  // What commit takes back is never shortened.
  const { from, column, to } = summary.connections.items[0];
  assert.deepEqual({ from, column, to }, link);
  assert.equal(summary.tables.items[0].key, key("k"));
  assert.ok(summary.connections.items[0].f0.length < 64);
  assert.deepEqual(summary.file, file);
  assert.equal(summary.comparisonError, why);
  assert.ok(
    Buffer.byteLength(JSON.stringify(summary)) <= SPREADSHEET_PLAN_BYTES,
  );
  assert.equal(summary.tables.items[0].colours, 20);
  assert.ok(summary.limits.items.length < 30);
  assert.ok(summary.coloursLeft.items.length < 25);
  for (const [section, count] of [
    ["colours", 20],
    ["coloursLeft", 25],
    ["limits", 30],
  ]) {
    const seen = [];
    let offset = 0;
    do {
      const part = await read(section, offset);
      assert.equal(part.count, count);
      seen.push(...part.items);
      offset = part.nextOffset;
    } while (offset !== undefined);
    assert.deepEqual(
      seen,
      Array.from({ length: count }, (_, number) =>
        section === "colours"
          ? { table: key("k"), ...long(number) }
          : long(number),
      ),
    );
  }
  const [sheet] = (await read("sheets")).items;
  assert.match(sheet.cut, /no section reads the rest/);
});

// Reverts: "authentication-required" or "session-read-only" in ERRORS.
// Status in an outage is not shown here: the store in memory cannot tell a read from a write.
test("the sign-in refusals are answered where they happen, and every verb names them", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const one = await planned(w, tool, bob);
  const outage = { ...bob, writableUntil: w.clock.now - 1 };
  const verbs = [
    ["plan", begin(w)],
    ["commit", { verb: "commit", ...ref(one), name: "Budget" }],
    ["stop", { verb: "stop", ...ref(one) }],
  ];
  for (const [verb, args] of verbs)
    assert.equal(
      (await tool.call(outage, args)).value.code,
      "session-read-only",
      verb,
    );
  w.db.revoked.add(bob.sessionId);
  for (const [verb, args] of [
    ...verbs,
    ["status", { verb: "status", ...ref(one) }],
  ])
    assert.equal(
      (await tool.call(bob, args)).value.code,
      "authentication-required",
      verb,
    );
  const [{ facade }] = spreadsheetTools({
    tableImports: w.imports,
    check: async (actor) => actor,
  });
  for (const [verb, { errors }] of Object.entries(facade.verbs))
    for (const code of ["authentication-required", "session-read-only"])
      assert.ok(errors.includes(code), `${verb} ${code}`);
});

// Reverts: the `details?.import` branch of refusalExtra, or errorExtra on the tool.
test("a second start names the running import, and stop ends it once", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const first = await tool.good(bob, begin(w));
  const second = await tool.call(bob, begin(w));
  assert.equal(second.failed, true);
  assert.equal(second.value.code, "limit-reached");
  assert.deepEqual(second.value.import, ref(first));
  assert.match(second.value.hint, /verb stop/);
  assert.deepEqual(await tool.good(bob, { verb: "stop", ...ref(first) }), {
    verb: "stop",
    importId: first.importId,
    stopped: true,
  });
  const again = await tool.call(bob, { verb: "stop", ...ref(first) });
  assert.equal(again.value.code, "not-found");
  assert.equal((await tool.good(bob, begin(w))).state, "uploading");
});

// Reverts: `idempotencyKey` handed to start, or to commit.
test("a repeat with the same key answers the same import and commit; other words conflict", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const start = begin(w, { idempotencyKey: randomUUID() });
  const first = await tool.good(bob, start);
  const repeat = await tool.good(bob, start);
  assert.equal(repeat.importId, first.importId);
  assert.equal(repeat.replayed, true);
  const other = await tool.call(bob, { ...start, fileName: "Other.csv" });
  assert.equal(other.value.code, "conflict");
  assert.match(other.value.hint, /new idempotencyKey.*same arguments/);
  await w.imports.stop({ actor: bob, ...ref(first) });
  const one = await planned(w, tool, bob);
  const commit = {
    verb: "commit",
    ...ref(one),
    name: "Budget 2027",
    idempotencyKey: randomUUID(),
  };
  await tool.good(bob, commit);
  const workers = w.workers.length;
  assert.equal((await tool.good(bob, commit)).state, "committing");
  assert.equal(w.workers.length, workers);
  const changed = await tool.call(bob, { ...commit, name: "Other" });
  assert.equal(changed.value.code, "conflict");
  assert.match(changed.value.hint, /new idempotencyKey.*same arguments/);
});

// Reverts: `unsupported-media-type` is then no code of this tool (tableImportError, mapError).
test("a file of another kind, and one too large, are refused as the routes refuse them", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const kind = await tool.call(bob, begin(w, { fileName: "Secret.pdf" }));
  assert.equal(kind.value.code, "unsupported-media-type");
  const size = await tool.call(bob, begin(w, { bytes: 300 * 1024 * 1024 }));
  assert.equal(size.value.code, "request-too-large");
  assert.equal(w.db.imports.size, 0);
});

// Reverts: the `interrupted` branch of nextWords.
test("an interrupted import says that nothing was made and to start again", async () => {
  const w = importWorld();
  const tool = over(w);
  const bob = w.withKey("bob");
  const one = await tool.good(bob, begin(w));
  await w.imports.part({ actor: bob, ...ref(one), number: 1, bytes });
  await tool.good(bob, { verb: "plan", ...ref(one) });
  w.db.imports.get(one.importId).leaseUntil = w.iso(w.clock.now - 1);
  // Five minutes of the sign-in check are left: one is held back.
  const soon = { ...bob, writableUntil: w.clock.now + 5 * MINUTE };
  const said = await tool.good(soon, { verb: "status", ...ref(one) });
  assert.equal(said.state, "failed");
  assert.equal(said.error.code, "interrupted");
  assert.match(said.next, /ended before it finished, and nothing was made/);
  assert.match(said.next, /Start it again/);
  assert.match(said.next, /every 4 minutes/);
});

// Reverts: the `spreadsheet` entry of FACADE_VERBS in public-edit.mjs.
test("in Public, commit needs editLive, and without it nothing is begun", async () => {
  const w = importWorld();
  const plain = over(w);
  const bob = w.withKey("bob");
  const one = await planned(w, plain, bob);
  const reads = {
    getDocument: async () => {},
    getFolder: async () => ({ value: { slot: "public-root" } }),
  };
  const asked = [];
  const guarded = over(w, {
    guard: publicEditing({ reads, proposals: {} }).guard,
    check: async (actor) => {
      asked.push(actor);
      return actor;
    },
  });
  const workers = w.workers.length;
  const commit = { verb: "commit", ...ref(one), name: "Budget 2027" };
  const refused = await guarded.call(bob, commit);
  assert.equal(refused.failed, true);
  assert.equal(refused.value.code, "conflict");
  assert.equal(refused.value.reason, "public-live-edit-required");
  // The sentence of every write in Public (public-edit.mjs).
  assert.match(
    JSON.stringify(refused.value),
    /This changes Public, which every signed-in person sees at once; it needs editLive: true\./,
  );
  // Nothing is written, nothing begun and no early sign-in check asked for.
  assert.equal(w.db.imports.get(one.importId).state, "ready");
  assert.equal(w.db.imports.get(one.importId).commitKey ?? null, null);
  assert.equal(w.workers.length, workers);
  assert.equal(w.db.workbooks.length, 0);
  assert.equal(asked.length, 0);
  const live = await guarded.good(bob, { ...commit, editLive: true });
  assert.equal(live.state, "committing");
});

// Reverts: a `check` call in stop; none in plan, status or commit.
test("only plan, status and commit ask for the early check", async () => {
  const w = importWorld();
  const asked = [];
  const tool = over(w, {
    check: async (actor) => {
      asked.push(actor);
      return actor;
    },
  });
  const bob = w.withKey("bob");
  const one = await planned(w, tool, bob);
  assert.equal(asked.length, 2);
  await tool.good(bob, { verb: "status", ...ref(one) });
  assert.equal(asked.length, 3);
  await tool.good(bob, { verb: "commit", ...ref(one), name: "Budget" });
  assert.equal(asked.length, 4);
  await tool.good(bob, { verb: "stop", ...ref(one) });
  assert.equal(asked.length, 4);
});

// Reverts: `?? randomUUID()` of verb status; the `check` call of verb status.
test("a status call through the protocol asks the directory when the check has under 3 minutes left", async () => {
  const w = importWorld();
  const config = validateIdentityConfig({
    ...configInput,
    tenantId: w.ids.T,
    evidenceMaxAgeMs: 5 * MINUTE,
  });
  const pepper = Buffer.alloc(32, 7);
  const { sessionId, objectId } = w.withKey("bob", { groupIds: [groupId] });
  const row = w.db.apiKeys.get(sessionId);
  const secret = generateApiKeySecret(row.id);
  Object.assign(row, {
    secretHash: hashApiKeySecret(pepper, secret),
    revokedAt: null,
    lastUsedAt: null,
    eligibilityIdentityVersion: eligibilityVersion(config, objectId, [groupId]),
    subjectTenantId: w.ids.T,
    subjectObjectId: objectId,
    subjectDisplayName: "bob",
    subjectInvited: false,
  });
  row.eligibilityCheckedAt = w.iso(w.clock.now);
  let asked = 0;
  const { authenticateApiKey, refreshEarly } = createApiKeyAuthentication({
    store: w.store,
    config,
    pepper,
    principals: {
      async inspect(id) {
        asked += 1;
        return {
          tenantId: w.ids.T,
          objectId: id,
          displayName: "Bob",
          groupIds: [groupId],
          eligible: true,
          complete: true,
          identityVersion: eligibilityVersion(config, id, [groupId]),
          verifiedAt: w.clock.now,
          expiresAt: w.clock.now + 5 * MINUTE,
        };
      },
    },
    credentialRevocations: registerApiKeyRevocation(
      createCredentialRevocations(),
    ),
    clock: () => w.clock.now,
  });
  const connected = [];
  const tool = over(w, {
    check: mcpEarlyCheck({
      refreshEarly,
      connect: async ({ actor }) => void connected.push(actor),
    }),
  });
  const ordinary = () =>
    authenticateApiKey(secret, { requestId: "one-request" });
  const one = await tool.good(await ordinary(), begin(w));
  assert.equal(asked, 0);
  await w.advance(3 * MINUTE);
  const said = await tool.good(await ordinary(), {
    verb: "status",
    ...ref(one),
  });
  assert.equal(said.state, "uploading");
  assert.equal(asked, 1);
  assert.equal(connected.length, 1);
});

// Reverts: the two lines of tools.mjs that add the tool.
test("the tool is offered with the import services and their check, in group tables", () => {
  const named = (adapters) =>
    fullRegistry(adapters).find((tool) => tool.name === "spreadsheet");
  assert.equal(
    named({
      tableImports: { start() {} },
      importCheck: async (actor) => actor,
    })?.group,
    "tables",
  );
  assert.equal(named({ tableImports: undefined }), undefined);
  assert.equal(named({ importCheck: undefined }), undefined);
});

// Reverts: `tableImports` or `importCheck` in the MCP adapter of composition.mjs, its
// `refreshEarly` condition made false (removing it stays green), or the service itself.
test("a composed server with MCP on offers the spreadsheet tool", async (t) => {
  const never = async () => {
    throw new Error("not used");
  };
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      apiKeyPepper: Buffer.alloc(32, 7).toString("base64url"),
      mcpEnabled: true,
    },
    seams: {
      // Composition only builds services, so the store is never reached.
      store: {
        ready: async () => true,
        read: never,
        transaction: never,
        close: async () => {},
      },
    },
  });
  t.after(() => composed.close());
  assert.equal(composed.status.apiKeys, "configured");
  assert.ok(
    composed.dependencies.mcp.protocol.toolNames().includes("spreadsheet"),
  );
});

// Who may ask the directory early, and why. A new one is added here with its own reason.
// Reverts: a file without an entry (one more mention anywhere in server/managed).
const EARLY_CHECK = {
  "api-keys.mjs": "makes `refreshEarly`",
  "composition.mjs": "builds the check for the MCP adapter",
  "mcp/connect.mjs": "`mcpEarlyCheck` itself",
  "mcp/spreadsheet-tools.mjs": "work that outlives the call: an import",
  "mcp/tools.mjs": "hands the check to spreadsheetTools and to nothing else",
  "routes/mcp.mjs": "passes it from composition to the registry",
};
test("only the spreadsheet tool uses the early sign-in check", async () => {
  const root = new URL("../../server/managed/", import.meta.url);
  const found = [];
  for (const name of await readdir(root, { recursive: true })) {
    if (!name.endsWith(".mjs") || name.endsWith("skill-sources.mjs")) continue;
    const text = await readFile(new URL(name, root), "utf8");
    if (/refreshEarly|mcpEarlyCheck|importCheck/.test(text)) found.push(name);
  }
  assert.deepEqual(found.sort(), Object.keys(EARLY_CHECK).sort());
  const registry = await readFile(new URL("mcp/tools.mjs", root), "utf8");
  assert.equal(registry.match(/importCheck/g).length, 3);
  assert.match(
    registry,
    /spreadsheetTools\(\{ tableImports, check: importCheck, clock \}\)/,
  );
});
