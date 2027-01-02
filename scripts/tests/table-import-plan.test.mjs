// DG-592 slice D1: the plan an Excel or CSV file gets on the server (table-import-plan.mjs), and
// the worker thread it is made in (table-import-worker.mjs), for real.
//
// "Reverts" above each test names what must be taken back for it to fail.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { analyseWorkbook } from "../../src/spec/table-import/index.mjs";
import { translatePlan } from "../../src/spec/table-import/formulas.mjs";
import { openWorkbook } from "../../src/spec/xlsx/read-workbook.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  ALL_TABLES_LIMITS,
  SUGGESTION_RULES,
  VIEW_LIMITS,
  limitsReached,
  planImport,
  safeTranslation,
  suggestConnections,
  viewOf,
} from "../../server/managed/table-import-plan.mjs";
import {
  PLAN_FAILURES,
  startPlanWorker,
} from "../../server/managed/table-import-worker.mjs";
import { TABLE_LIMITS } from "../../src/spec/table-schema.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import { FIXTURE, zip } from "./helpers/budget-2027-fixture.mjs";
import { makeBook } from "./helpers/table-import-book.mjs";

const BUDGET = new Uint8Array(readFileSync(FIXTURE));
const planned = (bytes, more = {}) =>
  planImport({
    bytes,
    kind: "workbook",
    fileName: "book.xlsx",
    tableLimits: TABLE_LIMIT_DEFAULTS,
    ...more,
  });
/** The view, held against the contract's `TableImportPlan`. */
async function viewed(bytes, more) {
  const { view, error } = await planned(bytes, more);
  assert.equal(error, undefined);
  validateManagedModel("TableImportPlan", view);
  return view;
}
const PART = 4096;
/** The file through the real thread, cut in parts. */
function threaded(bytes, { asked = [], ...more } = {}) {
  return startPlanWorker({
    size: bytes.length,
    parts: Math.ceil(bytes.length / PART),
    kind: "workbook",
    fileName: "budget-2027.xlsx",
    tableLimits: TABLE_LIMIT_DEFAULTS,
    readPart: async (number) => {
      asked.push(number);
      return Buffer.from(bytes.subarray((number - 1) * PART, number * PART));
    },
    ...more,
  });
}

// Reverts: `suggestConnections` in planImport; `compare`; the order of the parts in the worker.
test("the budget workbook, through the thread: tables, connections, one suggestion, the comparison", async () => {
  const asked = [];
  const progress = [];
  const { view, error } = await threaded(BUDGET, {
    asked,
    onProgress: (one) => progress.push(one),
  }).done;
  assert.equal(error, undefined);
  validateManagedModel("TableImportPlan", view);
  assert.deepEqual(
    asked,
    Array.from({ length: Math.ceil(BUDGET.length / PART) }, (_, i) => i + 1),
  );
  assert.ok(progress.length >= 1);
  assert.equal(view.sheets.count, 6);
  assert.equal(view.tables.count, 4);
  const title = new Map(view.tables.items.map((one) => [one.key, one.title]));
  assert.deepEqual(
    view.connections.items.map((one) => [one.column, title.get(one.to)]).sort(),
    [
      ["project", "Projects"],
      ["supplier", "Suppliers"],
    ],
  );
  // No formula says so, so it is offered and never made.
  assert.equal(view.suggestions.count, 1);
  const [guess] = view.suggestions.items;
  assert.equal(title.get(guess.to), "Suppliers");
  assert.equal(guess.namesRows, true);
  assert.equal(guess.names, guess.matched);
  assert.ok(
    !view.connections.items.some(
      (one) => one.from === guess.from && one.column === guess.column,
    ),
  );
  const { comparison } = view;
  assert.equal(comparison.calculated.same, 10);
  assert.equal(comparison.calculated.compared, 16);
  assert.equal(comparison.shown.same, 7);
  assert.equal(comparison.shown.compared, 8);
  assert.equal(comparison.agrees, false);
  assert.ok(comparison.causes.count >= 1);
  assert.equal(view.comparisonError, null);
  assert.deepEqual(view.limits, { count: 0, items: [] });
  assert.equal(view.csv, null);
});

// Reverts: the CSV branch of planImport.
test("a CSV file: the same plan with one sheet, one table and nothing compared", async () => {
  const bytes = Buffer.from(
    "Code;Name;Amount\n007;Bolt;1,5\n012;Nut;2,25\n113;Screw;3,75\n",
  );
  const view = await viewed(bytes, { kind: "csv", fileName: "parts.csv" });
  assert.equal(view.file.kind, "csv");
  assert.equal(view.sheets.count, 1);
  assert.equal(view.tables.count, 1);
  const [table] = view.tables.items;
  assert.equal(table.rows, 3);
  assert.deepEqual(
    table.columns.items.map((column) => column.type),
    ["text", "text", "number"],
  );
  assert.equal(view.comparison, null);
  assert.equal(view.comparisonError, null);
  assert.equal(view.csv.separator, ";");
});

// Reverts: each early `{ error }` of planImport.
test("a broken, a password-protected and an exploding file each give one plain sentence", async () => {
  const sentence = async (bytes, more) => {
    const { view, error } = await planned(bytes, more);
    assert.equal(view, undefined);
    assert.match(error, /^[A-Z][^\n]*\.$/);
    return error;
  };
  await sentence(Buffer.from("PK nothing of a workbook"));
  await sentence(BUDGET.slice(0, BUDGET.length / 2));
  // The old container that names an encrypted package inside.
  const encrypted = Buffer.concat([
    Buffer.from("d0cf11e0a1b11ae1", "hex"),
    Buffer.from("EncryptedPackage", "utf16le"),
  ]);
  assert.match(await sentence(encrypted), /protected by a password/);
  // 64 MiB of spaces in 64 KiB: refused by what it unpacks to, before it is unpacked.
  const bomb = zip(
    [
      ["[Content_Types].xml", "<Types/>"],
      ["xl/workbook.xml", " ".repeat(64 * 1024 * 1024)],
    ],
    { deflate: true },
  );
  assert.ok(bomb.length < 100_000);
  const before = process.memoryUsage().rss;
  await sentence(bomb, {
    limits: { maxPartBytes: 1024 * 1024, maxTotalBytes: 4 * 1024 * 1024 },
  });
  assert.ok(process.memoryUsage().rss - before < 32 * 1024 * 1024);
});

const formulas = () =>
  makeBook([
    {
      name: "Orders",
      cells: {
        A1: "Order",
        B1: "Days",
        C1: "Double",
        D1: "Triple",
        ...Object.fromEntries(
          [2, 3, 4, 5].flatMap((row) => [
            [`A${row}`, `O${row}`],
            [`B${row}`, row],
            [`C${row}`, { v: row * 2, f: `B${row}*2` }],
            [`D${row}`, { v: row * 3, f: `B${row}*3` }],
          ]),
        ),
      },
    },
  ]);

// Reverts: the catch in `safeTranslation`; the catch around `compare`.
test("one formula that breaks the translation is listed and the others go on", async () => {
  const plan = await analyseWorkbook(formulas(), { fileName: "book.xlsx" });
  const home = plan.tables[0];
  const bad = home.columns.find((column) => column.label === "Triple");
  const translate = (given) => {
    if (
      given.tables.some((table) =>
        table.columns.some((one) => one.key === bad.key && one.formula),
      )
    )
      throw new TypeError("unforeseen");
    return translatePlan(given);
  };
  const result = safeTranslation(plan, translate);
  const lost = result.entries.filter((one) => one.id.startsWith("unread:"));
  assert.equal(lost.length, 1);
  assert.equal(lost[0].column, bad.key);
  assert.equal(lost[0].ok, false);
  assert.match(lost[0].words, /Triple stays as values/);
  const types = result.tables[0].definition.columns.map((one) => one.type);
  assert.equal(types.filter((type) => type === "formula").length, 1);

  const view = await viewed(formulas(), {
    translate,
    compare() {
      throw new TypeError("unforeseen");
    },
  });
  assert.equal(view.comparison, null);
  assert.match(view.comparisonError, /could not compare/);
  assert.ok(view.formulas.items.some((one) => one.ok === false));
});

/** A plan of `count` formula columns, and a translation that fails with those of `broken`. */
function manyFormulas(count, broken) {
  const columns = Array.from({ length: count }, (_, at) => ({
    key: `c${at}`,
    label: `Column ${at}`,
    column: at,
    formula: { at: "A2", text: "1+1" },
  }));
  const plan = {
    tables: [
      {
        id: "t",
        key: "t",
        sheet: "Data",
        title: "Data",
        columns,
        totals: null,
      },
    ],
    summaries: [],
  };
  const tries = [];
  const translate = (given) => {
    const kept = given.tables[0].columns.filter((one) => one.formula);
    tries.push(kept.length);
    if (kept.some((one) => broken.includes(one.key)))
      throw new TypeError("unforeseen");
    return { entries: [], kept: kept.map((one) => one.key) };
  };
  return { plan, tries, translate };
}

// Reverts: the halves (one try a formula); the clock in `add`.
test("a bad formula among hundreds is found in a few tries, and the search ends in time", () => {
  const one = manyFormulas(600, ["c411"]);
  const found = safeTranslation(one.plan, one.translate);
  assert.deepEqual(
    found.entries.map((entry) => entry.column),
    ["c411"],
  );
  assert.equal(found.kept.length, 599);
  assert.ok(one.tries.length <= 25, String(one.tries.length));
  const two = manyFormulas(600, ["c3", "c598"]);
  assert.deepEqual(
    safeTranslation(two.plan, two.translate).entries.map(
      (entry) => entry.column,
    ),
    ["c3", "c598"],
  );

  // Time for a few tries only: what was not tried keeps its values, in the same words.
  const slow = manyFormulas(600, ["c0"]);
  let now = 0;
  const some = safeTranslation(
    slow.plan,
    (given) => {
      now += 10;
      return slow.translate(given);
    },
    { clock: () => now, searchMs: 50 },
  );
  assert.ok(slow.tries.length <= 7, String(slow.tries.length));
  assert.equal(some.entries.length, 600 - (some.kept?.length ?? 0));
  assert.ok(
    some.entries.every((entry) => entry.reason === some.entries[0].reason),
  );
  assert.match(some.entries[0].words, /could not read this formula/);
});

// Reverts: `rules.together`; `leaveOut` giving the room back.
test("connections are looked for in a bounded number of names; the import goes on", async () => {
  const cells = (heading, prefix, count) =>
    Object.fromEntries([
      ["A1", heading],
      ["B1", "Note"],
      ...Array.from({ length: count }, (_, at) => [
        [`A${at + 2}`, `${prefix}${at}`],
        [`B${at + 2}`, "x"],
      ]).flat(),
    ]);
  const book = makeBook([
    { name: "Many", cells: cells("Code", "code ", 30) },
    { name: "People", cells: cells("Person", "person ", 6) },
    { name: "Tasks", cells: cells("Owner", "person ", 6) },
  ]);
  const { plan, translation } = await planned(book);
  const suggested = async (more) =>
    (
      await suggestConnections(await openWorkbook(book), plan, translation, {
        ...SUGGESTION_RULES,
        ...more,
      })
    ).map((one) => one.sheet);
  assert.deepEqual(await suggested({}), ["People"]);
  // The long column does not fit beside the others; they still do.
  assert.deepEqual(await suggested({ together: 20 }), ["People"]);
  assert.deepEqual(await suggested({ together: 8 }), []);
});

// Reverts: each `entry(...)` of `limitsReached`.
test("what a table here cannot hold is said with its sheet and column", async () => {
  const { plan, translation } = await planned(BUDGET);
  const reached = (more, long = null) =>
    limitsReached(
      plan,
      translation,
      { ...TABLE_LIMIT_DEFAULTS, ...more },
      long,
    );
  assert.deepEqual(reached({}), []);
  const codes = (list) => [...new Set(list.map((one) => one.code))];
  assert.deepEqual(codes(reached({ rowsPerTable: 1 })), ["rows"]);
  const [together, ...others] = reached({ rowsPerWorkspace: 5 });
  assert.deepEqual([together.code, others], ["workspace-rows", []]);
  const rows = plan.tables.reduce((sum, table) => sum + table.rows.count, 0);
  assert.deepEqual([together.count, together.most], [rows, 5]);
  assert.match(together.words, /at most 5\. Leave some out\.$/);
  assert.ok(!("count" in reached({ rowsPerTable: 1 })[0]));
  // The limit of tables is the server's own: one more than it is too many.
  const many = limitsReached(
    plan,
    {
      ...translation,
      tables: Array.from(
        { length: TABLE_LIMITS.tablesPerWorkbook + 1 },
        (_, at) => ({ key: `t${at}`, definition: { columns: [] } }),
      ),
    },
    TABLE_LIMIT_DEFAULTS,
  ).find((one) => one.code === "tables");
  assert.deepEqual(
    [many.count, many.most],
    [TABLE_LIMITS.tablesPerWorkbook + 1, TABLE_LIMITS.tablesPerWorkbook],
  );
  // The kept plan carries both numbers and is still what the contract describes.
  const kept = await viewed(BUDGET, {
    tableLimits: { ...TABLE_LIMIT_DEFAULTS, rowsPerWorkspace: 5 },
  });
  assert.deepEqual(
    kept.limits.items.map((one) => [one.code, one.count, one.most]),
    [["workspace-rows", rows, 5]],
  );
  const [link] = reached({ linkColumnsPerTable: 1 });
  assert.equal(link.code, "links");
  assert.equal(link.sheet, "Orders");
  assert.ok(link.letter);
  const deep = reached({ linkDepth: 0 });
  assert.deepEqual(codes(deep), ["link-depth"]);
  assert.match(
    deep[0].words,
    /^The column .+ of .+ goes through \d+ connection/,
  );
  assert.ok(deep.every((one) => one.sheet && one.column));
  assert.deepEqual(codes(reached({ tablesPerChain: 0 })), ["chain"]);

  const LONG = "x".repeat(400);
  const long = await viewed(
    makeBook([
      {
        name: "Notes",
        cells: { A1: "Name", B1: "Note", A2: "a", B2: LONG, A3: "b", B3: "c" },
      },
    ]),
    {
      tableLimits: {
        ...TABLE_LIMIT_DEFAULTS,
        charactersPerCell: 300,
        bytesPerRow: 350,
      },
    },
  );
  assert.deepEqual(
    long.limits.items.map((one) => [one.code, one.sheet, one.letter]),
    [
      ["long-cell", "Notes", "B"],
      ["long-row", "Notes", null],
    ],
  );
  assert.match(long.limits.items[0].words, /cell B2 on Notes/);
  // The limit is in bytes: an umlaut takes two, an "a" one.
  const row = async (text) =>
    (
      await viewed(
        makeBook([{ name: "Notes", cells: { A1: "Name", A2: text, A3: "b" } }]),
        { tableLimits: { ...TABLE_LIMIT_DEFAULTS, bytesPerRow: 350 } },
      )
    ).limits.items.map((one) => one.code);
  assert.deepEqual(await row("a".repeat(200)), []);
  assert.deepEqual(await row("ä".repeat(200)), ["long-row"]);
});

// Reverts: `bounded`, the loop over `most`, `null` when nothing fits; NUL and lone surrogates.
test("the kept plan is bounded and its lists carry their real number", async () => {
  const cells = {};
  for (let column = 0; column < 20; column += 1)
    for (let row = 1; row <= 3; row += 1)
      cells[`${String.fromCharCode(65 + column)}${row}`] =
        row === 1 ? `Heading ${column}` : `${column}-${row}`;
  const book = makeBook([{ name: "Wide", cells }]);
  const all = await viewed(book);
  assert.equal(all.tables.items[0].columns.count, 20);
  assert.equal(all.tables.items[0].columns.items.length, 20);
  const few = await viewed(book, { view: { ...VIEW_LIMITS, items: 3 } });
  assert.equal(few.tables.items[0].columns.count, 20);
  assert.equal(few.tables.items[0].columns.items.length, 3);
  const bytes = JSON.stringify(all).length - 1000;
  const tight = await viewed(book, { view: { ...VIEW_LIMITS, bytes } });
  assert.ok(JSON.stringify(tight).length <= bytes);
  assert.equal(tight.tables.items[0].columns.count, 20);
  const { error } = await planned(book, {
    view: { ...VIEW_LIMITS, bytes: 10 },
  });
  assert.match(error, /Split it into smaller files\.$/);

  const { plan, translation } = await planned(book);
  const view = viewOf({
    kind: "workbook",
    fileName: `a\u0000b\ud800${"c".repeat(3000)}`,
    plan,
    translation,
    comparison: null,
    suggestions: [],
    limits: [],
    reading: null,
  });
  assert.ok(view.file.name.startsWith("a\ufffdb\ufffdc"));
  assert.equal(view.file.name.length, VIEW_LIMITS.text);
});

/** Twenty sheets with one table of 24 columns each. */
const twentyTables = () =>
  makeBook(
    Array.from({ length: TABLE_LIMITS.tablesPerWorkbook }, (_, at) => {
      const cells = {};
      for (let column = 0; column < 24; column += 1)
        for (let row = 1; row <= 3 + (at % 3); row += 1)
          cells[`${String.fromCharCode(65 + column)}${row}`] =
            row === 1 ? `H${column} ${"h".repeat(150)}` : `${column}-${row}`;
      return { name: `Sheet ${at + 1}`, cells };
    }),
  );
const inShort = ({ key, sheet, range, title, rows }) => ({
  key,
  sheet,
  range,
  title,
  rows,
});

/** A plan of `count` tables; `more` is laid over each of them. */
function manyTables(count, { columns = [], ...more } = {}) {
  const keys = Array.from({ length: count }, (_, at) => `t${at}`);
  return viewOf({
    kind: "workbook",
    fileName: "b.xlsx",
    plan: {
      sheets: [],
      tables: keys.map((key) => ({
        key,
        sheet: "S",
        range: "A1:B2",
        rows: { count: 1, hidden: 0 },
        columns: [],
        colours: [],
        ...more,
      })),
      summaries: [],
      lists: [],
      notes: [],
      comments: [],
      charts: [],
      notBroughtIn: [],
    },
    translation: {
      tables: keys.map((key) => ({
        key,
        definition: { title: more.title ?? key, columns },
      })),
      connections: [],
      entries: [],
      moreEntries: 0,
      problems: [],
      coloursLeft: [],
    },
    comparison: null,
    suggestions: [],
    limits: [],
    reading: null,
  });
}

// Reverts: `allTables` in viewOf, or its place outside the loop over `most`.
test("a very large plan names fewer tables in full, and every one in short", async () => {
  const book = twentyTables();
  const full = await viewed(book);
  assert.equal(full.tables.items.length, 20);
  const bytes = 150_000;
  const view = await viewed(book, { view: { ...VIEW_LIMITS, bytes } });
  assert.ok(Buffer.byteLength(JSON.stringify(view)) <= bytes);
  assert.equal(view.tables.count, 20);
  assert.ok(view.tables.items.length < 20);
  assert.deepEqual(
    view.allTables.items.map((table) => [table.sheet, table.rows]),
    Array.from({ length: 20 }, (_, at) => [`Sheet ${at + 1}`, 2 + (at % 3)]),
  );
  assert.deepEqual(view.allTables, {
    count: 20,
    items: full.tables.items.map(inShort),
  });

  // The same with the size a server really keeps.
  const about = "\u00e4".repeat(VIEW_LIMITS.text);
  const large = manyTables(20, {
    columns: Array.from({ length: 40 }, (_, at) => ({ key: `c${at}`, about })),
  });
  assert.ok(Buffer.byteLength(JSON.stringify(large)) <= VIEW_LIMITS.bytes);
  assert.ok(large.tables.items.length < 20);
  assert.deepEqual(
    large.allTables.items.map((table) => table.key),
    Array.from({ length: 20 }, (_, at) => `t${at}`),
  );
});

// Reverts: `bounded` around `allTables` (its number of items, its characters of a text).
test("allTables holds at most the tables of a workbook, with the real number, and short texts", () => {
  const { allTables } = manyTables(ALL_TABLES_LIMITS.items + 5);
  assert.equal(allTables.count, 25);
  assert.deepEqual(
    allTables.items.map((table) => table.key),
    Array.from({ length: 20 }, (_, at) => `t${at}`),
  );
  const long = manyTables(1, {
    title: "t".repeat(900),
    sheet: "s".repeat(900),
  });
  const [short] = long.allTables.items;
  assert.deepEqual([short.title.length, short.sheet.length], [200, 200]);
  assert.equal(long.tables.items[0].title.length, 900);
});

// Reverts: `allTables` in TableImportPlan of schema/managed-api.v1.json.
test("the contract takes a plan with and without allTables, and refuses a wrong one", async () => {
  const view = await viewed(BUDGET);
  const valid = (plan) => validateManagedModel("TableImportPlan", plan);
  const { allTables, ...older } = view;
  valid(older);
  const [one] = allTables.items;
  const { rows: _rows, ...rowless } = one;
  for (const wrong of [
    null,
    { count: 1 },
    { count: 1, items: [rowless] },
    { count: 1, items: [{ ...one, more: 1 }] },
    { count: 1, items: [{ ...one, title: "t".repeat(201) }] },
    { count: 21, items: Array(21).fill(one) },
  ])
    assert.throws(() => valid({ ...view, allTables: wrong }));
});

/** A thread that does only what the test tells it. */
function puppet() {
  const worker = new EventEmitter();
  worker.posted = [];
  worker.ended = 0;
  worker.postMessage = (message) => worker.posted.push(message);
  worker.terminate = async () => {
    worker.ended += 1;
  };
  return worker;
}

// Reverts: the "error", "exit" and "messageerror" handlers, the time limit, `end` of stop.
test("a thread that crashes, ends, takes too long or is stopped gives one outcome", async (t) => {
  // The time limit alone keeps no process alive, and the thread here is none.
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  const run = (act, more = {}) => {
    const worker = puppet();
    const job = threaded(BUDGET, { workerFactory: () => worker, ...more });
    act?.(worker, job);
    return job.done.then((outcome) => ({ outcome, worker }));
  };
  const broken = { error: PLAN_FAILURES.broken };
  for (const [act, expected] of [
    [(w) => w.emit("error", new Error("x")), broken],
    [(w) => w.emit("exit", 1), broken],
    [(w) => w.emit("messageerror", new Error("x")), broken],
    [
      (w) =>
        w.emit(
          "error",
          Object.assign(new Error("x"), { code: "ERR_WORKER_OUT_OF_MEMORY" }),
        ),
      { error: PLAN_FAILURES.memory },
    ],
    [(_, job) => job.stop(), { stopped: true }],
  ]) {
    const { outcome, worker } = await run(act);
    assert.deepEqual(outcome, expected);
    assert.equal(worker.ended, 1);
  }
  const late = await run(null, { timeoutMs: 5 });
  assert.deepEqual(late.outcome, { error: PLAN_FAILURES.time });
  const lost = new Error("gone");
  const gone = await run((w) => w.emit("message", { need: 1 }), {
    readPart: async () => {
      throw lost;
    },
  });
  assert.deepEqual(gone.outcome, { error: PLAN_FAILURES.broken, lost });
});

// Reverts: `resourceLimits`; `env: {}`; the sentence of a broken file as `file-unreadable`.
test("the real thread: a broken file, too little memory, and stop in the middle", async () => {
  const sentence = await threaded(Buffer.from("no workbook at all")).done;
  assert.equal(sentence.error.code, "file-unreadable");
  const small = await threaded(BUDGET, { memoryMb: 6 }).done;
  assert.deepEqual(small, { error: PLAN_FAILURES.memory });
  const job = threaded(BUDGET, { readPart: () => new Promise(() => {}) });
  setTimeout(job.stop, 20);
  assert.deepEqual(await job.done, { stopped: true });
});
