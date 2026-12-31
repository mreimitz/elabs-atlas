/**
 * DG-554: the published chart schema (schema/chart.v1.json) is the schema module as built, and
 * it accepts every starter the chart format ships, the key-figure card starters (DG-562)
 * included.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import chartSchema from "../../src/spec/chart-json-schema.mjs";
import { loadChart, parseChart } from "../../src/spec/chart-source.mjs";
import {
  CHART_CARD_STARTERS,
  CHART_FORM_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";

test("schema/chart.v1.json is the schema module, as built", () => {
  const file = JSON.parse(
    readFileSync(
      new URL("../../schema/chart.v1.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(file, JSON.parse(JSON.stringify(chartSchema)));
});

test("the schema accepts every chart starter, and refuses a chart without data or with an unknown key", () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const check = ajv.compile(chartSchema);
  const names = Object.keys(CHART_STARTERS);
  assert.ok(names.includes("chart-only"));
  for (const name of names) {
    const text = CHART_STARTERS[name];
    assert.deepEqual(loadChart(text).diagnostics, [], name);
    const { value } = parseChart(text);
    assert.equal(
      check(value),
      true,
      `${name}: ${JSON.stringify(check.errors)}`,
    );
  }
  const { value } = parseChart(CHART_STARTERS["chart-only"]);
  const { data: _data, ...withoutData } = value;
  assert.equal(check(withoutData), false);
  assert.equal(check({ ...value, unknownKey: 1 }), false);
});

test("the schema accepts every key-figure card starter, and keeps the two shapes apart", () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const check = ajv.compile(chartSchema);
  const names = Object.keys(CHART_CARD_STARTERS);
  assert.equal(names.length, 24);
  for (const name of names) {
    const text = CHART_CARD_STARTERS[name];
    assert.deepEqual(loadChart(text).diagnostics, [], name);
    const { value } = parseChart(text);
    assert.equal(
      check(value),
      true,
      `${name}: ${JSON.stringify(check.errors)}`,
    );
  }
  const { value: card } = parseChart(CHART_CARD_STARTERS.pace);
  const { measures: _measures, ...withoutMeasures } = card;
  assert.equal(check(withoutMeasures), false, "a card chart needs measures");
  assert.equal(
    check({ ...card, encoding: { x: "week", y: "orders" } }),
    false,
    "a card chart has no encoding",
  );
  const { value: drawn } = parseChart(CHART_STARTERS["chart-only"]);
  assert.equal(
    check({ ...drawn, form: "pace" }),
    false,
    "a drawn chart cannot name a card form",
  );
});

test("DG-564: the schema accepts every form's own starter, the table's included, and a table column needs its kind", () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const check = ajv.compile(chartSchema);
  assert.ok(
    Object.keys(CHART_FORM_STARTERS).includes("table-with-small-charts"),
  );
  for (const [name, text] of Object.entries(CHART_FORM_STARTERS)) {
    assert.deepEqual(loadChart(text).diagnostics, [], name);
    const { value } = parseChart(text);
    assert.equal(
      check(value),
      true,
      `${name}: ${JSON.stringify(check.errors)}`,
    );
  }
  const { value: table } = parseChart(
    CHART_FORM_STARTERS["table-with-small-charts"],
  );
  const columns = table.table.columns.map(({ kind: _kind, ...rest }) => rest);
  assert.equal(check({ ...table, table: { columns } }), false, "no kind");
  assert.equal(
    check({ ...table, table: { columns: [{ kind: "sparkle", key: "x" }] } }),
    false,
    "an unknown kind",
  );
});

test("DG-593: the schema takes a table in place of columns and rows, never both", () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const check = ajv.compile(chartSchema);
  const { value } = parseChart(CHART_STARTERS["chart-only"]);
  const { columns, rows } = value.data;
  const ref = "ws/3f0c2a52-6f0e-4b52-9b0d-2f3a7c1e9d10";
  const withData = (data) => check({ ...value, data });
  assert.equal(withData({ table: { ref, columns } }), true);
  assert.equal(withData({ table: { ref, view: "open", columns } }), true);
  for (const [name, data] of Object.entries({
    "a table and columns": { table: { ref, columns }, columns },
    "a table and rows": { table: { ref, columns }, rows },
    "a table and both": { table: { ref, columns }, columns, rows },
    "columns without rows": { columns },
    "no data": {},
    "a table without its columns": { table: { ref } },
    "a table without a reference": { table: { columns } },
    "a reference that names no table": { table: { ref: "orders", columns } },
    "an unknown key": { table: { ref, columns, sort: "month" } },
  }))
    assert.equal(withData(data), false, name);
});
