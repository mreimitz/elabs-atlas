/**
 * DG-585 (totals): the line at the bottom of the grid, without a browser: the loaded rows' sum and
 * average, the server's answer as the footer shows it, which columns the server is asked to sum,
 * the pause, cancel and cap of those requests, the footer's words and totals, and the grid column a
 * total becomes. The grid itself is checked in the browser walk.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-totals.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/managed/tables/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const totals = await load("table-totals.ts");
const footer = await load("table-footer.tsx");

const COLUMNS = [
  { key: "name", label: "Name", type: "text" },
  { key: "amount", label: "Amount", type: "number", total: "sum" },
  {
    key: "rate",
    label: "Rate",
    type: "formula",
    formula: "{amount} / 100",
    total: "average",
  },
  {
    key: "code",
    label: "Code",
    type: "formula",
    formula: "{name}",
    total: "sum",
  },
  { key: "spent", label: "Spent", type: "rollup", total: "sum" },
  { key: "days", label: "Days", type: "number" },
];

test("loadedTotal sums numbers, leaves empty cells out and counts the rest as skipped", () => {
  assert.deepEqual(
    totals.loadedTotal([1, 2.5, null, undefined, "", "x", { v: "7" }], "sum"),
    { value: 3.5, n: 2, skipped: 2 },
  );
  assert.deepEqual(totals.loadedTotal([2, 4, null], "average"), {
    value: 3,
    n: 2,
    skipped: 0,
  });
  assert.deepEqual(totals.loadedTotal([null, "x"], "average"), {
    value: null,
    n: 0,
    skipped: 1,
  });
  assert.deepEqual(totals.loadedTotal([], "sum"), {
    value: 0,
    n: 0,
    skipped: 0,
  });
  assert.equal(totals.loadedTotal([Number.NaN, 1], "sum").skipped, 1);
});

test("serverTotal shows the server's sum, or its average over the counted values", () => {
  const sum = { total: 30, n: 4, marked: 2 };
  assert.deepEqual(totals.serverTotal(sum, "sum"), {
    value: 30,
    n: 4,
    skipped: 2,
  });
  assert.deepEqual(totals.serverTotal(sum, "average"), {
    value: 7.5,
    n: 4,
    skipped: 2,
  });
  assert.equal(
    totals.serverTotal({ total: 0, n: 0, marked: 0 }, "average").value,
    null,
  );
});

test("totalledColumns keeps the shown columns with a total; serverSummable asks only for numbers", () => {
  const totalled = totals.totalledColumns(COLUMNS, ["spent"]);
  assert.deepEqual(
    totalled.map((c) => c.key),
    ["amount", "rate", "code"],
  );
  assert.deepEqual(
    totals.serverSummable(COLUMNS, totals.totalledColumns(COLUMNS)),
    ["amount", "rate"],
  );
  assert.deepEqual(totals.totalledColumns(COLUMNS.slice(0, 1)), []);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("scheduleColumnTotals waits, asks one column at a time, and leaves a failed column out", async () => {
  const asked = [];
  let result;
  totals.scheduleColumnTotals({
    keys: ["amount", "rate", "broken"],
    delayMs: 20,
    load: async (key) => {
      asked.push(key);
      if (key === "broken") throw new Error("invalid-sum");
      return { total: key.length, n: 1, marked: 0 };
    },
    onResult: (sums) => {
      result = sums;
    },
  });
  await tick();
  assert.deepEqual(asked, [], "nothing is asked before the pause ends");
  await wait(40);
  assert.deepEqual(asked, ["amount", "rate", "broken"]);
  assert.deepEqual([...result.keys()], ["amount", "rate"]);
  assert.deepEqual(result.get("amount"), { total: 6, n: 1, marked: 0 });
});

test("scheduleColumnTotals cancelled before the pause asks nothing; cancelled while asking aborts and drops the answer", async () => {
  let asked = 0;
  let answered = false;
  const cancelEarly = totals.scheduleColumnTotals({
    keys: ["amount"],
    delayMs: 20,
    load: async () => {
      asked += 1;
      return { total: 1, n: 1, marked: 0 };
    },
    onResult: () => {
      answered = true;
    },
  });
  cancelEarly();
  await wait(40);
  assert.equal(asked, 0);
  assert.equal(answered, false);

  let release;
  let signalSeen;
  const cancelLate = totals.scheduleColumnTotals({
    keys: ["amount", "rate"],
    delayMs: 0,
    load: (key, signal) => {
      signalSeen = signal;
      asked += 1;
      return new Promise((resolve) => {
        release = () => resolve({ total: 1, n: 1, marked: 0 });
      });
    },
    onResult: () => {
      answered = true;
    },
  });
  await wait(10);
  assert.equal(asked, 1);
  cancelLate();
  assert.equal(signalSeen.aborted, true);
  release();
  await wait(10);
  assert.equal(asked, 1, "the next column is not asked after cancel");
  assert.equal(answered, false);
});

test("scheduleColumnTotals asks for at most eight columns; none asks nothing", async () => {
  const asked = [];
  let result;
  const keys = Array.from({ length: 11 }, (_, i) => `c${i}`);
  totals.scheduleColumnTotals({
    keys,
    delayMs: 0,
    load: async (key) => {
      asked.push(key);
      return { total: 1, n: 1, marked: 0 };
    },
    onResult: (sums) => {
      result = sums;
    },
  });
  await wait(20);
  assert.equal(totals.MAX_TOTALLED_COLUMNS, 8);
  assert.deepEqual(asked, keys.slice(0, 8));
  assert.equal(result.size, 8);
  let called = false;
  const cancel = totals.scheduleColumnTotals({
    keys: [],
    load: async () => {
      called = true;
      return { total: 0, n: 0, marked: 0 };
    },
    onResult: () => {
      called = true;
    },
  });
  cancel();
  await wait(totals.TOTALS_DELAY_MS + 20);
  assert.equal(called, false);
});

test("totalsNote says which rows the totals are over when that is not every row, and how many cells they leave out", () => {
  const totalled = totals.totalledColumns(COLUMNS);
  const base = {
    rowCount: 1200,
    loaded: 200,
    hasMore: false,
    totalled,
    summed: new Set(),
    skipped: 0,
  };
  assert.equal(totals.totalsNote({ ...base, totalled: [] }), null);
  // Every row and every cell counted is what a total is taken to mean: nothing to say.
  assert.equal(totals.totalsNote(base), null);
  assert.equal(totals.totalsNote({ ...base, rowCount: null }), null);
  assert.equal(
    totals.totalsNote({ ...base, rowCount: null, skipped: 2 }),
    "Totals over all rows, 2 cells not counted",
  );
  assert.equal(
    totals.totalsNote({ ...base, rowCount: 1, skipped: 1 }),
    "Totals over all 1 row, 1 cell not counted",
  );
  assert.equal(
    totals.totalsNote({ ...base, hasMore: true }),
    "Totals over the 200 loaded rows",
  );
  assert.equal(
    totals.totalsNote({
      ...base,
      hasMore: true,
      summed: new Set(["amount", "rate"]),
      skipped: 3,
    }),
    "Totals over all 1,200 rows; Code, Spent over the 200 loaded rows, 3 cells not counted",
  );
  assert.equal(
    totals.totalsNote({
      ...base,
      hasMore: true,
      summed: new Set(["amount", "rate", "code", "spent"]),
    }),
    null,
  );
  assert.equal(
    totals.totalsNote({ ...base, hasMore: true, found: true, loaded: 1 }),
    "Totals over the 1 row found",
  );
  assert.equal(
    totals.totalsNote({ ...base, found: true, loaded: 12, skipped: 2 }),
    "Totals over the 12 rows found, 2 cells not counted",
  );
});

const row = (cells) => ({ original: { id: "r", cells } });

test("withTotal gives the grid column its groups' total; a group row shows none while more rows wait", () => {
  const def = { id: "amount", header: "Amount", meta: { align: "end" } };
  const amount = COLUMNS[1];
  assert.equal(totals.withTotal(def, COLUMNS[0], false), def);
  const other = { id: "name" };
  assert.equal(totals.withTotal(other, amount, false), other);

  const loaded = totals.withTotal(def, amount, false);
  assert.deepEqual(loaded.meta, { align: "end", aggregate: "sum" });
  const rows = [row({ amount: 2 }), row({ amount: 3 }), row({ amount: "x" })];
  assert.equal(loaded.aggregationFn.aggregate({ rows }), 5);
  assert.equal(
    loaded.aggregationFn.aggregate({ rows, groupingRow: rows[0] }),
    5,
  );

  const partial = totals.withTotal(def, amount, true);
  assert.equal(
    partial.aggregationFn.aggregate({ rows, groupingRow: rows[0] }),
    undefined,
  );

  const average = totals.withTotal({ id: "rate" }, COLUMNS[2], false);
  assert.equal(average.meta.aggregate, "mean");
  assert.equal(
    average.aggregationFn.aggregate({
      rows: [row({ rate: 1 }), row({ rate: 2 }), row({ rate: null })],
    }),
    1.5,
  );
});

test("footerTotals: each totalled column by its name, in order; no value, no total", () => {
  const values = {
    amount: { value: 1234.567, n: 3, skipped: 0 },
    rate: { value: 2.4, n: 3, skipped: 0 },
    code: { value: null, n: 0, skipped: 0 },
  };
  assert.deepEqual(
    totals.footerTotals(
      totals.totalledColumns(COLUMNS),
      (column) => values[column.key],
    ),
    [
      { key: "amount", label: "Amount", kind: "sum", value: "1,234.57" },
      { key: "rate", label: "Rate", kind: "average", value: "2.4" },
    ],
  );
  // A sum over no values is 0, which is a total.
  assert.equal(
    totals.footerTotals([COLUMNS[1]], () => ({ value: 0, n: 0, skipped: 0 }))[0]
      .value,
    "0",
  );
});

test("the footer names a sum by its column and says when a total is an average", () => {
  const markup = renderToStaticMarkup(
    createElement(footer.TableFooter, {
      loaded: 3,
      total: 3,
      totals: [
        { key: "amount", label: "Amount", kind: "sum", value: "6" },
        { key: "rate", label: "Rate", kind: "average", value: "2.4" },
      ],
    }),
  );
  const { document } = new JSDOM(markup).window;
  const text = (key) =>
    document.querySelector(`[data-slot="table-totals"] [data-total="${key}"]`)
      ?.textContent;
  assert.equal(text("amount"), "Amount 6");
  assert.equal(text("rate"), "Rate average 2.4");
  assert.equal(document.querySelector('[data-slot="table-totals-note"]'), null);
});

test("showsTotals: totals show under the grid only, never on a board or a phone's list", () => {
  assert.equal(totals.showsTotals({ narrow: false, grid: true }), true);
  assert.equal(totals.showsTotals({ narrow: false, grid: false }), false);
  assert.equal(totals.showsTotals({ narrow: true, grid: true }), false);
});
