// DG-592 slice D2: the workbook of an Excel or CSV file. First the reader that hands over the
// tables and their rows as a person chose them (table-import-commit.mjs), some of it through the
// real thread; then the service that writes them, over the real services, authentication and
// policy (helpers/table-import-world.mjs; the SQL is proven by
// scripts/integration/managed-table-imports.test.mjs).
//
// "Reverts" above each test names the code without which it fails.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "yaml";
import {
  CHOICES_MAX,
  choicesRefused,
  readChoices,
  readTables,
} from "../../server/managed/table-import-commit.mjs";
import { planImport } from "../../server/managed/table-import-plan.mjs";
import {
  CLEAN_UP,
  INTERRUPTED,
  PLANNING_TIMES,
  TABLE_IMPORT_MESSAGES,
} from "../../server/managed/table-import-services.mjs";
import { startPlanWorker } from "../../server/managed/table-import-worker.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import { createWorkbookServices } from "../../server/managed/workbook-services.mjs";
import { makeBook } from "./helpers/table-import-book.mjs";
import { importWorld } from "./helpers/table-import-world.mjs";

const HARD = "Alpha\u00a0";
const TURKISH = "\u0130zmir";
const GREEK = "\u039f\u0394\u039f\u03a3";
/** Projects with the four awkward names, and orders that name them. */
const BOOK = makeBook([
  {
    name: "Projects",
    cells: {
      ...{ A1: "Project", B1: "Budget" },
      ...{ A2: HARD, B2: 10 },
      ...{ A3: TURKISH, B3: 20 },
      ...{ A4: GREEK, B4: 30 },
      ...{ A5: "Beta", B5: 40 },
      ...{ A6: "beta", B6: 50 },
    },
  },
  {
    name: "Orders",
    cells: {
      ...{ A1: "Order", B1: "Project", C1: "Amount", D1: "Double" },
      ...{ A2: "O1", B2: HARD, C2: 1, D2: { f: "C2*2", v: 2 } },
      ...{ A3: "O2", B3: TURKISH, C3: 2, D3: { f: "C3*2", v: 4 } },
      ...{ A4: "O3", B4: GREEK, C4: 3, D4: { f: "C4*2", v: 6 } },
      ...{ A5: "O4", B5: "Beta", C5: "n/a" },
      D5: { f: "C5*2", v: "#VALUE!", t: "e" },
      ...{ A6: "O5", B6: "Nobody", C6: 5, D6: { f: "C6*2", v: 10 } },
    },
  },
]);
const LINKED = { suggestions: [{ from: "b", column: "project", to: "a" }] };
const chosen = (more = {}) => readChoices({ name: "Budget", ...more });

/** What the reader hands over, its pages read back. */
async function handed(choices, more = {}) {
  const got = { tables: [], pages: [] };
  const outcome = await readTables({
    bytes: BOOK,
    kind: "workbook",
    fileName: "b.xlsx",
    choices: chosen(choices),
    tableLimits: TABLE_LIMIT_DEFAULTS,
    made: async ({ tables }) => {
      got.tables = tables.map(({ key, yaml }) => ({
        key,
        ...parse(yaml),
      }));
      return Object.fromEntries(tables.map(({ key }) => [key, `store-${key}`]));
    },
    page: async ({ rows, links, ...page }) => {
      got.pages.push({
        ...page,
        rows: JSON.parse(rows),
        links: JSON.parse(links),
      });
    },
    ...more,
  });
  const rowsOf = (key) =>
    got.pages
      .filter((page) => page.storeId === `store-${key}`)
      .flatMap((page) => page.rows);
  return { ...got, outcome, rowsOf };
}

// Reverts: `closed`, `listed` and the sorting in readChoices.
test("choices are read closed, and the same choices in another order are the same", () => {
  for (const wrong of [
    null,
    {},
    { name: " " },
    { name: "a\nb" },
    { name: "x".repeat(CHOICES_MAX.name + 1) },
    { name: "a", more: 1 },
    { name: "a", leftOut: ["NOT A KEY"] },
    { name: "a", leftOut: Array(CHOICES_MAX.leftOut + 1).fill("a") },
    { name: "a", suggestions: [{ from: "a", column: "b" }] },
    {
      name: "a",
      suggestions: [
        { from: "a", column: "b", to: "c" },
        { from: "a", column: "b", to: "d" },
      ],
    },
    { name: "a", dates: [{ column: -1, order: "day-first" }] },
    { name: "a", dates: [{ column: 1, order: "year-first" }] },
    { name: "a", savedValues: [{ table: "a", column: "b", x: 1 }] },
  ])
    assert.equal(readChoices(wrong), null, JSON.stringify(wrong)?.slice(0, 80));
  const one = (table) => ({ table, column: "x" });
  assert.deepEqual(
    readChoices({
      name: " A ",
      leftOut: ["b", "a", "b"],
      savedValues: [one("b"), one("a")],
    }),
    readChoices({
      name: "A",
      leftOut: ["a", "b"],
      savedValues: [one("a"), one("b"), one("a")],
    }),
  );
});

// Reverts: each check of choicesRefused.
test("choices that do not go with the plan are refused before anything is written", async () => {
  const { view } = await planImport({
    bytes: BOOK,
    kind: "workbook",
    fileName: "b.xlsx",
    tableLimits: TABLE_LIMIT_DEFAULTS,
  });
  const said = (more) => choicesRefused(view, chosen(more));
  assert.equal(said({}), null);
  assert.equal(said({ savedValues: [{ table: "b", column: "double" }] }), null);
  assert.equal(said({ leftOut: ["a"] }), null);
  assert.match(said({ leftOut: ["a", "b"] }), /Every table is left out/);
  for (const more of [
    { leftOut: ["zz"] },
    LINKED, // not offered: two projects differ only in case
    { dates: [{ column: 0, order: "day-first" }] },
    { savedValues: [{ table: "b", column: "nothing" }] },
    { leftOut: ["b"], savedValues: [{ table: "b", column: "double" }] },
  ])
    assert.match(said(more), /do not go with this plan/, JSON.stringify(more));
  const full = structuredClone(view);
  full.limits = {
    count: 1,
    items: [
      { code: "workspace-rows", table: null, most: 5, words: "Too many rows." },
    ],
  };
  assert.equal(choicesRefused(full, chosen()), "Too many rows.");
  assert.equal(choicesRefused(full, chosen({ leftOut: ["b"] })), null);
  // A table the shortened list no longer names, known from `allTables`.
  const cut = structuredClone(view);
  cut.tables.items.pop();
  assert.ok(cut.allTables.items.some((table) => table.key === "b"));
  assert.equal(choicesRefused(cut, chosen({ leftOut: ["b"] })), null);
  for (const [code, most] of [
    ["workspace-rows", 5],
    ["tables", 1],
  ]) {
    cut.limits = {
      count: 1,
      items: [{ code, table: null, most, words: "Too many." }],
    };
    assert.equal(choicesRefused(cut, chosen({ leftOut: ["b"] })), null, code);
  }
  // The orders are named by this column, and the projects point to them by it.
  const named = structuredClone(view);
  const link = { from: "b", column: "order", to: "a" };
  named.suggestions = { count: 1, items: [link] };
  assert.equal(choicesRefused(named, chosen({ suggestions: [link] })), null);
  named.connections = {
    count: 1,
    items: [{ from: "a", column: "project", to: "b" }],
  };
  assert.match(
    choicesRefused(named, chosen({ suggestions: [link] })),
    /cannot be a connection itself/,
  );
});

// Reverts: `TWICE` in collectNames; `ownKey` and `askedKey` (one plain trim and lower for
// both); `t: text` of a link that was found (the text of the file).
test("the four awkward names: linked as the comparison says, shown as the file shows them", async () => {
  const { rowsOf, outcome } = await handed(LINKED);
  const ids = new Map(rowsOf("a").map((row) => [row.cells.project, row.id]));
  assert.deepEqual([...ids.keys()], [HARD, TURKISH, GREEK, "Beta", "beta"]);
  assert.deepEqual(
    rowsOf("b").map((row) => row.cells.project),
    [
      // Atlas finds no row by a name that ends in a no-break space; the plan says so too.
      [{ t: HARD }],
      [{ id: ids.get(TURKISH), t: TURKISH }],
      [{ id: ids.get(GREEK), t: GREEK }],
      [{ t: "Beta" }],
      [{ t: "Nobody" }],
    ],
  );
  assert.deepEqual(outcome, {
    counts: { tables: 2, rows: 10, kept: 1, missing: 2, twice: 1 },
  });
});

// Reverts: the `bad` branch of readTables; `written` in layout.
test("a value that does not fit is kept and counted, and no calculated column is written", async () => {
  const { tables, rowsOf, pages } = await handed(LINKED);
  assert.deepEqual(rowsOf("b")[3].cells.amount, { v: "n/a", bad: true });
  assert.ok(rowsOf("b").every((row) => !("double" in row.cells)));
  const double = tables[1].columns.find((one) => one.key === "double");
  assert.equal(double.type, "formula");
  // The links of a page are those of its rows.
  const links = pages.flatMap((page) => page.links);
  assert.deepEqual(
    links.map((one) => [one.c, one.t]),
    [
      ["project", "store-a"],
      ["project", "store-a"],
    ],
  );
  const own = new Set(rowsOf("b").map((row) => row.id));
  assert.ok(links.every((one) => own.has(one.r)));
});

// Reverts: `formula: null` of the saved columns in chosenTables.
test("saved values in place of a formula: the column holds what Excel saved", async () => {
  const { tables, rowsOf } = await handed({
    savedValues: [{ table: "b", column: "double" }],
  });
  const double = tables[1].columns.find((one) => one.key === "double");
  assert.equal(double.type, "number");
  assert.deepEqual(
    rowsOf("b").map((row) => row.cells.double),
    [2, 4, 6, { v: "#VALUE!", bad: true }, 10],
  );
});

// Reverts: `leave` and the `out` filter of `definitions` in chosenTables, both: each is enough.
test("a table left out is neither made nor read", async () => {
  const { tables, pages, outcome } = await handed({ leftOut: ["a"] });
  assert.deepEqual(
    tables.map((one) => one.key),
    ["b"],
  );
  assert.ok(pages.every((page) => page.storeId === "store-b"));
  assert.equal(outcome.counts.rows, 5);
  const none = await handed({ leftOut: ["a", "b"] });
  assert.match(none.outcome.error, /Every table is left out/);
  assert.equal(none.pages.length, 0);
});

// Reverts: `dateOrders` given to analyseCsv and openCsv.
test("a CSV file: the day and month the person chose, and no choice for a column that does not ask", async () => {
  const csv = (order, column = 1) =>
    handed(
      { dates: order ? [{ column, order }] : [] },
      {
        bytes: new TextEncoder().encode(
          "name;when\nA;03/04/2027\nB;05/06/2027\n",
        ),
        kind: "csv",
        fileName: "d.csv",
      },
    );
  const when = async (order) => {
    const { tables, rowsOf } = await csv(order);
    const { type } = tables[0].columns.find((one) => one.key === "when");
    assert.equal(type, order ? "date" : "text");
    return rowsOf("a").map((row) => row.cells.when);
  };
  assert.deepEqual(await when("month-first"), ["2027-03-04", "2027-05-06"]);
  assert.deepEqual(await when("day-first"), ["2027-04-03", "2027-06-05"]);
  assert.deepEqual(await when(null), ["03/04/2027", "05/06/2027"]);
  const other = await csv("day-first", 0);
  assert.ok(other.outcome.error);
  assert.deepEqual([other.tables, other.pages], [[], []]);
});

// Reverts: `pageSize.rows`, `pageSize.bytes` in `add`; `await send()` of the last page.
test("pages end at their rows or their bytes, in the file's order", async () => {
  const counts = async (pageSize) =>
    (await handed({ leftOut: ["a"] }, { pageSize })).pages.map(
      (page) => page.count,
    );
  assert.deepEqual(await counts({ rows: 2, bytes: 1e6 }), [2, 2, 1]);
  assert.deepEqual(await counts({ rows: 100, bytes: 1 }), [1, 1, 1, 1, 1]);
});

// Reverts: the size check in readTables; `limitsReached` before `made`.
test("a row or a table over the limits ends the work with a sentence, never a value", async () => {
  const wide = await handed(LINKED, {
    tableLimits: { ...TABLE_LIMIT_DEFAULTS, bytesPerRow: 20 },
  });
  assert.match(wide.outcome.error, /holds more text than one row/);
  const long = await handed(
    {},
    { tableLimits: { ...TABLE_LIMIT_DEFAULTS, rowsPerTable: 3 } },
  );
  assert.ok(long.outcome.error);
  assert.deepEqual(long.tables, []);
  for (const { outcome } of [wide, long])
    assert.ok(!/Alpha|Nobody/.test(outcome.error), outcome.error);
});

// Reverts: `plan(...)` in prepareImported (the texts as the reader gave them); `rows: "none"`
// there; `title` of its workbook.
test("the reader's own texts become a workbook: connected by the new tables' ids, without a row", async () => {
  let texts;
  await handed(LINKED, {
    async made({ tables }) {
      texts = tables;
      return { a: "store-a", b: "store-b" };
    },
  });
  assert.match(texts[1].yaml, /table: ws\/a\b/);
  const calls = [];
  const services = createWorkbookServices({
    c: { settings: { tenantId: randomUUID() } },
    config: {
      applyTableDefinition: async (_tx, { documentId }) =>
        void calls.push(["applied", documentId]),
      seedTableRows: async () => void calls.push(["rows"]),
    },
    authorized: async (_tx, _actor, _state, action, on) =>
      void calls.push([action, on.id]),
    requireKindsPlaceable: async () => {},
    mayBePublic: () => false,
    prove: async (_tx, _actor, _state, d) => ({ d }),
  });
  const ready = services.prepareImported({
    title: "Budget 2027",
    // Example rows in a text would be written as rows; those of an import wait already.
    tables: texts.map(({ key, yaml }) => ({
      key,
      yaml: `${yaml}examples:\n  - budget: 1\n`,
    })),
  });
  assert.deepEqual(
    ready.tables.map(({ key, title }) => [key, title]),
    [
      ["a", "Projects"],
      ["b", "Orders"],
    ],
  );
  assert.deepEqual(calls, []);
  const made = [];
  const actor = { id: randomUUID() };
  const folderId = randomUUID();
  const id = await ready.make(
    {
      documents: {
        async createWithRevision(given) {
          made.push({ id: randomUUID(), ...given });
          return made.at(-1);
        },
      },
    },
    { actor, state: {}, folderId, requestId: "r" },
  );
  const [book, ...tables] = made;
  assert.equal(id, book.id);
  assert.deepEqual(
    [book.kind, book.title, book.folderId, book.ownerId],
    ["workbook", "Budget 2027", folderId, actor.id],
  );
  const text = Buffer.from(book.revision.sourceBytes).toString();
  assert.equal(parse(text).title, "Budget 2027");
  assert.deepEqual(
    tables.map((one) => [one.id, one.kind, one.parentDocumentId]),
    ready.tables.map((one) => [one.id, "table", book.id]),
  );
  const orders = parse(Buffer.from(tables[1].revision.sourceBytes).toString());
  assert.equal(
    orders.columns.find((one) => one.key === "project").table,
    `ws/${ready.tables[0].id}`,
  );
  assert.deepEqual(calls, [
    ["document.create", folderId],
    ...ready.tables.map((one) => ["applied", one.id]),
  ]);
  // A text that is no table is refused at once.
  assert.throws(() =>
    services.prepareImported({
      title: "Budget",
      tables: [{ key: "a", yaml: "table: 1\n" }],
    }),
  );
});

// Every statement that writes a link between rows, or an offer a person closed, and why none
// of them can name a store that waits in an import: `drop_import_rows` deletes neither those
// of other stores nor the offers. A new one is added here with its own reason.
// Reverts: a statement without an entry (one more INSERT of either table).
const POINTING = {
  "server/managed/table-rows.mjs": {
    table_links: [
      4,
      "cells and column changes: the store of a document the definition names; a copy: the targets of its source, a table; an import's own page: `ts.import_id`, its own stores",
    ],
  },
  "server/managed/table-publishing.mjs": {
    table_links: [
      2,
      "a copy for Public: the targets of its source, a table; the origins of a copy's cells: rows reached through the links of a document's own rows (`rowsBehind`)",
    ],
  },
  "server/managed/table-offers.mjs": {
    table_offer_dismissals: [1, "`storeOf` of a table the person may read"],
  },
  "scripts/restore-table-rows.mjs": {
    table_links: [1, "targets in the dump's own stores, which hold no import"],
  },
};
test("whatever writes a link or a closed offer is known, so nothing else points to a waiting store", async () => {
  const found = {};
  for (const folder of [
    "server/managed",
    "server/managed/repositories",
    "scripts",
  ]) {
    const at = new URL(`../../${folder}/`, import.meta.url);
    for (const name of await readdir(at)) {
      if (!name.endsWith(".mjs") || name.endsWith("-bench.mjs")) continue;
      const text = await readFile(new URL(name, at), "utf8");
      for (const [, table] of text.matchAll(
        /INSERT\s+INTO\s+(?:public\.)?(table_links|table_offer_dismissals)\b/gi,
      )) {
        const file = (found[`${folder}/${name}`] ??= {});
        file[table] = (file[table] ?? 0) + 1;
      }
    }
  }
  const known = Object.fromEntries(
    Object.entries(POINTING).map(([file, tables]) => [
      file,
      Object.fromEntries(
        Object.entries(tables).map(([table, [count]]) => [table, count]),
      ),
    ]),
  );
  assert.deepEqual(found, known);
  // The one a person's words reach asks for a document, never for a store.
  const services = await readFile(
    new URL("../../server/managed/table-row-services.mjs", import.meta.url),
    "utf8",
  );
  assert.match(
    services,
    /await dismissOffer\(tx, \{[^}]*targetStoreId: \(await storeOf\(tx, other\.d\)\)\?\.id/,
  );
});

const threaded = (onAsk, more = {}) =>
  startPlanWorker({
    size: BOOK.length,
    parts: 1,
    kind: "workbook",
    fileName: "b.xlsx",
    tableLimits: TABLE_LIMIT_DEFAULTS,
    readPart: async () => Buffer.from(BOOK),
    choices: chosen(),
    pageSize: { rows: 2, bytes: 1e6 },
    onAsk,
    ...more,
  });

// Reverts: the answer the thread waits for before it reads on (table-import-worker.mjs).
test("through the thread: one page at a time, each after the one before was answered", async () => {
  const asked = [];
  let open = 0;
  const { counts } = await threaded(async ({ made, page }) => {
    open += 1;
    assert.equal(open, 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    open -= 1;
    asked.push(made ? "made" : page.count);
    return made
      ? Object.fromEntries(made.tables.map(({ key }) => [key, key]))
      : undefined;
  }).done;
  assert.equal(counts.rows, 10);
  assert.deepEqual(asked, ["made", 2, 2, 1, 2, 2, 1]);
});

// Reverts: `lost` in table-import-worker.mjs.
test("through the thread: a page that cannot be written ends it, and its failure comes back", async () => {
  const failure = new Error("no room");
  let pages = 0;
  const outcome = await threaded(async ({ made }) => {
    if (made) return { a: "a", b: "b" };
    pages += 1;
    throw failure;
  }).done;
  assert.equal(outcome.lost, failure);
  assert.equal(pages, 1);
});

/* ------------------------------ the service ------------------------------ */

const PLAN = {
  version: 1,
  csv: null,
  ...Object.fromEntries(
    ["suggestions", "connections", "limits"].map((one) => [
      one,
      { count: 0, items: [] },
    ]),
  ),
  tables: {
    count: 2,
    items: ["a", "b"].map((key) => ({
      key,
      title: key,
      rows: 2,
      columns: {
        count: 1,
        items: [{ key: "name", label: "Name", type: "text", letter: "A" }],
      },
    })),
  },
};
const BYTES = Buffer.from("name\nSecret\n");
const at = (w, one, name = "bob") => ({
  actor: w.person(name),
  folderId: one.folderId,
  importId: one.importId,
});
async function ready(w, name = "bob") {
  const one = await w.imports.start({
    actor: w.person(name),
    folderId: w.ids.team,
    fileName: "Secret plans.csv",
    bytes: BYTES.length,
    idempotencyKey: randomUUID(),
  });
  await w.imports.part({ ...at(w, one, name), number: 1, bytes: BYTES });
  await w.imports.finish(at(w, one, name));
  w.workers.at(-1).end({ view: PLAN });
  await w.imports.idle();
  return one;
}
const ask = (w, one, more = {}) => ({
  ...at(w, one),
  choices: { name: "Budget 2027" },
  idempotencyKey: randomUUID(),
  ...more,
});
const TABLES = [
  { key: "a", yaml: "a" },
  { key: "b", yaml: "b" },
];
const COUNTS = { tables: 2, rows: 3, kept: 1, missing: 1, twice: 0 };
/** An import whose workbook is begun, its stores made and a page written. */
async function writing(w, name = "bob") {
  const one = await ready(w, name);
  const said = await w.imports.commit(ask(w, one, { actor: w.person(name) }));
  const worker = w.workers.at(-1);
  const stores = await worker.options.onAsk({ made: { tables: TABLES } });
  const page = (key, count, links = []) =>
    worker.options.onAsk({
      page: {
        storeId: stores[key],
        count,
        rows: JSON.stringify(
          Array.from({ length: count }, () => ({
            id: randomUUID(),
            cells: { name: "Secret" },
          })),
        ),
        links: JSON.stringify(links),
      },
    });
  await page("a", 2);
  return { one, said, worker, stores, page };
}
/** The commit's end: `{ counts }`, and the import as its person reads it. */
async function ended(w, { one, worker }, outcome = { counts: COUNTS }) {
  worker.end(outcome);
  await w.imports.idle();
  return w.imports.read(at(w, one));
}
/** Nothing came of it: no workbook, and no waiting store after the clean-up. */
function nothingLeft(w) {
  assert.equal(w.db.workbooks.length, 0);
  assert.equal(w.db.stores.size, 0);
}

// Reverts: `held` in `made` and `page`; `complete`; the clearing in `done`; `sweep` in build.
test("a workbook is made whole at the end; then the file, its plan and its name are gone", async () => {
  const w = importWorld();
  const work = await writing(w);
  assert.equal(work.said.state, "committing");
  const during = await w.imports.read(at(w, work.one));
  assert.equal(during.progress.rowsWritten, 2);
  assert.equal(during.result, null);
  assert.equal(w.db.workbooks.length, 0);
  assert.ok([...w.db.stores.values()].every((one) => one.documentId === null));
  await work.page("b", 1);
  const done = await ended(w, work);
  assert.equal(done.state, "done");
  const [workbook] = w.db.workbooks;
  assert.deepEqual(done.result, {
    documentId: workbook.id,
    tables: 2,
    rows: 3,
    notFitting: 1,
    unlinked: { missing: 1, twice: 0 },
  });
  assert.equal(workbook.title, "Budget 2027");
  assert.equal(workbook.ownerId, w.person("bob").id);
  const stores = [...w.db.stores.values()];
  assert.ok(stores.every((one) => one.documentId && one.importId === null));
  assert.equal(new Set(stores.map((one) => one.documentId)).size, 2);
  const row = w.db.imports.get(work.one.importId);
  assert.equal(row.plan, null);
  assert.equal(row.fileName, null);
  assert.equal(w.db.parts.get(row.id).size, 0);
  assert.ok(!JSON.stringify([row, w.events]).includes("Secret"));
});

// Reverts: the `commitKey` answer and the fingerprint comparison in commit.
test("the same request again answers the same workbook; other choices under its key are refused", async () => {
  const w = importWorld();
  const one = await ready(w);
  const question = ask(w, one);
  await w.imports.commit(question);
  const workers = w.workers.length;
  assert.equal((await w.imports.commit(question)).state, "committing");
  assert.equal(w.workers.length, workers);
  await assert.rejects(
    w.imports.commit({ ...question, choices: { name: "Other" } }),
    { code: "idempotency-conflict" },
  );
  await assert.rejects(w.imports.commit(ask(w, one)), (failure) => {
    assert.equal(failure.upload.message, TABLE_IMPORT_MESSAGES.begun);
    return true;
  });
  const worker = w.workers.at(-1);
  await worker.options.onAsk({ made: { tables: TABLES } });
  const done = await ended(w, { one, worker });
  const again = await w.imports.commit(question);
  assert.deepEqual(again.result, done.result);
  assert.equal(w.db.workbooks.length, 1);
});

// Reverts: `createdBy` in `own`.
test("nobody else begins, reads or stops it", async () => {
  const w = importWorld();
  w.role("carol", "contributor");
  const one = await ready(w);
  const other = { actor: w.person("carol") };
  for (const run of [
    () => w.imports.commit(ask(w, one, other)),
    () => w.imports.read({ ...at(w, one), ...other }),
    () => w.imports.stop({ ...at(w, one), ...other }),
  ])
    await assert.rejects(run, { code: "not-found" });
  assert.equal(w.db.imports.get(one.importId).state, "ready");
});

// Reverts: `held` in `page`; in `complete`, together with the check of what `done` answers.
test("stop: no page after it is written, and no workbook is made, even against the last step", async () => {
  for (const late of ["page", "last"]) {
    const w = importWorld();
    const work = await writing(w);
    // In another process, so that here the thread goes on.
    const other = w.services();
    await other.stop(at(w, work.one));
    await other.idle();
    assert.equal(work.worker.stopped, false);
    if (late === "page") {
      await assert.rejects(work.page("a", 1));
      work.worker.stop();
    } else {
      // The thread had just finished: its outcome is the whole file.
      work.worker.end({ counts: COUNTS });
    }
    await w.imports.idle();
    nothingLeft(w);
  }
});

// Reverts: the folder's decision in `held` (`own`).
test("the right to the folder is asked again at each page and at the last step", async () => {
  const page = importWorld();
  const first = await writing(page);
  page.role("bob", null);
  await assert.rejects(first.page("a", 1));
  const w = importWorld();
  const work = await writing(w);
  w.role("bob", null);
  work.worker.end({ counts: COUNTS });
  await w.imports.idle();
  const row = w.db.imports.get(work.one.importId);
  assert.equal(row.state, "failed");
  assert.deepEqual(row.error, {
    code: "import-failed",
    message: TABLE_IMPORT_MESSAGES.noFolder,
  });
  nothingLeft(w);
});

// Reverts: the workspace sum in handOverStores.
test("rows that came from elsewhere meanwhile: over the workspace's limit there is no workbook", async () => {
  const w = importWorld({ tableLimits: { rowsPerWorkspace: 10 } });
  const work = await writing(w);
  w.db.otherRows = 9;
  const said = await ended(w, work);
  assert.equal(said.state, "failed");
  assert.equal(said.error.code, "file-too-complex");
  assert.match(said.error.message, /more than 10 rows together/);
  nothingLeft(w);
});

// Reverts: `erasedSince` in complete; CLOCK_MARGIN_MS in its `at`.
test("an erasure after the file was sent ends it, one just before too, as the clocks may differ; one well before does not", async () => {
  for (const [moved, state] of [
    [-3_600_000, "done"],
    [-60_000, "done"],
    // In truth it may be after the sending: this server's clock is almost a minute ahead.
    [-59_999, "failed"],
    [-1, "failed"],
    [1, "failed"],
  ]) {
    const w = importWorld();
    const work = await writing(w);
    const { createdAt } = w.db.imports.get(work.one.importId);
    w.db.erasures.push(w.iso(Date.parse(createdAt) + moved));
    const said = await ended(w, work);
    assert.equal(said.state, state);
    if (state === "failed") {
      assert.equal(said.error.message, TABLE_IMPORT_MESSAGES.erased);
      nothingLeft(w);
    }
  }
});

// Reverts: the loop in `step`.
test("a page the database asks for again is written once; a fourth time ends the import", async () => {
  const w = importWorld();
  const work = await writing(w);
  w.db.failures.push("40001", "40P01");
  await work.page("b", 1);
  assert.equal(w.db.stores.get(work.stores.b).rows.length, 1);
  assert.equal(w.db.imports.get(work.one.importId).rowsWritten, 3);
  w.db.failures.push("40001", "40001", "40001");
  await assert.rejects(work.page("b", 1));
  assert.equal(w.db.stores.get(work.stores.b).rows.length, 1);
});

// Reverts: `committing` in `lost` of `read`; the deletion of waiting stores in the clean-up.
test("its process is gone: after the lease it is interrupted, and the clean-up takes its rows", async () => {
  const w = importWorld();
  const work = await writing(w);
  // Nothing renews it: the timers of a dead process do not run.
  w.ticks.clear();
  w.clock.now += PLANNING_TIMES.leaseMs + 1;
  const other = w.services();
  const said = await other.read(at(w, work.one));
  assert.equal(said.state, "failed");
  assert.deepEqual(said.error, INTERRUPTED);
  await other.idle();
  nothingLeft(w);
  await assert.rejects(work.page("a", 1));
  nothingLeft(w);
});

// Reverts: `rows` given to removeGone; the order rows, then parts, then the import.
test("the clean-up takes waiting rows in batches, and never a store that was handed over", async () => {
  const w = importWorld();
  const done = await writing(w);
  await ended(w, done);
  const kept = [...w.db.stores.keys()];
  const work = await writing(w);
  const many = CLEAN_UP.rows + 10;
  await work.page("a", many);
  await ended(w, work, { error: { code: "import-failed", message: "No." } });
  assert.deepEqual([...w.db.stores.keys()], kept);
  const steps = w.db.steps.filter((one) => one.id === work.one.importId);
  assert.equal(
    steps.reduce((sum, one) => sum + one.rows, 0),
    many + 2,
  );
  assert.ok(steps.length >= 2);
  assert.ok(steps.every((one) => one.rows <= CLEAN_UP.rows));
});

// Reverts: `runningPerPerson` in commit.
test("one import at a time works for a person", async () => {
  const w = importWorld({ limits: { runningPerPerson: 1 } });
  const first = await ready(w);
  const second = await ready(w);
  await w.imports.commit(ask(w, first));
  await assert.rejects(w.imports.commit(ask(w, second)), (failure) => {
    assert.equal(failure.upload.status, 429);
    assert.equal(failure.upload.details.import.importId, first.importId);
    return true;
  });
  assert.equal(w.db.imports.get(second.importId).state, "ready");
});
