/**
 * DG-588: what the page knows about calculated columns (a number stands right, values of a fixed
 * day carry that day) and the marks publishing puts on a column.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-worked-out.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const worked = await load("src/managed/tables/table-worked-out.ts");
const links = await load("src/managed/tables/table-links.ts");
const marks = await load("src/managed/tables/table-public-marks.tsx");

const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "days", label: "Days", type: "number" },
  {
    key: "rate",
    label: "Rate",
    type: "lookup",
    via: "supplier",
    column: "rate",
  },
  {
    key: "phone",
    label: "Phone",
    type: "lookup",
    via: "supplier",
    column: "phone",
  },
  { key: "cost", label: "Cost", type: "formula", formula: "{days}*{rate}" },
  { key: "twice", label: "Twice", type: "formula", formula: "{cost}*2" },
  { key: "week", label: "Week", type: "formula", formula: "{days}/7" },
  { key: "call", label: "Call", type: "formula", formula: "{phone}" },
];
const EARLY = "2026-12-17T09:00:00.000Z";
const LATE = "2026-12-20T09:00:00.000Z";
const read = (shows) =>
  Object.fromEntries(
    worked
      .withWorkedOut(links.withLinked(COLUMNS, shows, []))
      .map((column) => [column.key, column]),
  );

test("a calculated number is a number; one that repeats a text is not", () => {
  const by = read({
    rate: { type: "number", many: false },
    phone: { type: "text", many: false },
  });
  const numeric = Object.keys(by).filter((key) => worked.isNumeric(by[key]));
  assert.deepEqual(numeric, ["days", "rate", "cost", "twice", "week"]);
});

test("a calculated column carries the oldest day of what it reads, through others too", () => {
  const by = read({
    rate: { type: "number", many: false, asOf: LATE },
    phone: { type: "text", many: false, asOf: EARLY },
  });
  assert.equal(worked.fixedAt(by.cost), LATE);
  assert.equal(worked.fixedAt(by.twice), LATE);
  assert.equal(worked.fixedAt(by.call), EARLY);
  assert.equal(worked.fixedAt(by.week), undefined);
  assert.equal(worked.fixedAt(by.days), undefined);
});

test("a table without calculated columns stays the same list", () => {
  const plain = COLUMNS.slice(0, 2);
  assert.equal(worked.withWorkedOut(plain), plain);
});

test("the lock stands on a column Public does not show, the day on a fixed one", () => {
  const draw = (column) =>
    renderToStaticMarkup(
      h("i", null, [
        h(marks.LeftOutMark, { key: 1, column, slot: "lock" }),
        h(marks.FixedMark, { key: 2, column }),
      ]),
    );
  assert.equal(draw(COLUMNS[0]), "<i></i>");
  assert.match(
    draw({ ...COLUMNS[0], leftOut: true }),
    /aria-label="Not in Public"/,
  );
  assert.match(
    draw({
      ...COLUMNS[2],
      shows: { type: "number", many: false, asOf: EARLY },
    }),
    />17 Dec</,
  );
  assert.equal(marks.fixedDay("no date"), null);
});
