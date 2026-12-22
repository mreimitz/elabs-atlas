/** DG-587 (unit): what a new table can start from (src/spec/table-templates.mjs). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadTable } from "../../src/spec/table-source.mjs";
import {
  BLANK_TABLE,
  TABLE_TEMPLATES,
  exampleValues,
  isTypedColumn,
  readTables,
  tableFromGrid,
} from "../../src/spec/table-templates.mjs";
import {
  listsNamed,
  pointedAt,
  tablePointedAt,
  tablesTogether,
} from "../../src/spec/table-workbook.mjs";

const ID = "11111111-1111-4111-8111-111111111111";
/** The table as it is stored: ids for keys, no example rows. */
const problems = (yaml, keys) =>
  loadTable(pointedAt(yaml, new Map(keys.map((key) => [key, ID])))).diagnostics;

test("every template loads, whichever of its tables are left out", () => {
  for (const template of [BLANK_TABLE, ...TABLE_TEMPLATES]) {
    const keys = template.tables.map(({ key }) => key);
    for (let mask = 1; mask < 1 << keys.length; mask++) {
      const kept = template.tables.filter((_, at) => mask & (1 << at));
      const made = tablesTogether(kept).tables;
      for (const table of made)
        assert.deepEqual(
          problems(table.yaml, keys),
          [],
          `${template.id}/${table.key} of ${kept.map((t) => t.key)}`,
        );
    }
  }
});

test("example rows fit: known columns, real options, names that are a row", () => {
  for (const template of TABLE_TEMPLATES) {
    const tables = readTables(template.tables);
    const names = new Map(
      tables.map(({ key, source }) => [
        key,
        source.examples.map((row) => row[source.columns[0].key]),
      ]),
    );
    for (const { key, source } of tables) {
      assert.ok(source.examples.length > 0);
      const columns = new Map(source.columns.map((c) => [c.key, c]));
      for (const row of source.examples)
        for (const [name, value] of Object.entries(row)) {
          const column = columns.get(name);
          const at = `${template.id}/${key}.${name}: ${value}`;
          assert.ok(column && isTypedColumn(column), at);
          if (column.type === "choice")
            assert.ok(column.options.includes(value), at);
          if (column.type === "number")
            assert.equal(typeof value, "number", at);
          if (column.type === "date")
            assert.match(String(value), /^\d{4}-\d{2}-\d{2}$/, at);
          if (column.type === "person") assert.equal(value, "@me", at);
          if (column.type === "link")
            assert.ok(names.get(tablePointedAt(column)).includes(value), at);
        }
      for (const { list } of listsNamed(source))
        assert.ok(template.lists[list], `${template.id}: ${list}`);
    }
  }
});

test("the picture's looked-up and worked-out values come from the example rows", () => {
  const orders = TABLE_TEMPLATES.find(({ id }) => id === "orders");
  const values = exampleValues(readTables(orders.tables));
  assert.equal(values.get("orders")[0].rate, 1450);
  assert.equal(values.get("orders")[0].price, 7250);
  assert.deepEqual(
    values.get("suppliers").map(({ open, days }) => [open, days]),
    [
      [1, 15],
      [2, 14],
      [1, 3],
      [0, 2],
    ],
  );
  assert.equal(values.get("projects")[0].spent, 7250 + 8 * 1280);
  assert.equal(values.get("projects")[0].left, 25000 - 7250 - 10240);
});

test("copied rows become a table: types, names, and nothing lost", () => {
  const { yaml, rows, error } = tableFromGrid([
    ["Suppliers", "Rate", "Since", "Trade", "", "rate"],
    ["Alder", "1'450", "03.11.2026", "Software", "a", "x"],
    ["Fernbrook", "1280", "2026-11-17", "Software", "b", "y"],
    ["Cobalt", "1390.5", "24.11.2026", "Software", "c", "z"],
    ["", "", "", "", "", ""],
    ["Elm", "980", "1.12.2026", "Training", "d", "u"],
    ["Fir", "ask", "8.12.2026", "Training", "e", "v"],
  ]);
  assert.equal(error, null);
  const { source, diagnostics } = loadTable(yaml);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    source.columns.map(({ label, type }) => [label, type]),
    [
      ["Suppliers", "text"],
      ["Rate", "number"],
      ["Since", "date"],
      ["Trade", "choice"],
      ["Column 5", "text"],
      ["rate 2", "text"],
    ],
  );
  assert.equal(source.one, "supplier");
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0], {
    name: "Alder",
    c2: 1450,
    c3: "2026-11-03",
    c4: "Software",
    c5: "a",
    c6: "x",
  });
  assert.equal(rows[4].c2, "ask");
  assert.equal(source.views[0].name, "All suppliers");
  for (const [head, one] of [
    ["Name", "row"],
    ["Server", "server"],
  ]) {
    const { source: made } = loadTable(tableFromGrid([[head], ["a"]]).yaml);
    assert.deepEqual([made.one, made.views[0].name], [one, "All rows"]);
  }
});

test("nothing to make a table of is said in words", () => {
  assert.match(tableFromGrid([[""]]).error, /no rows/);
  assert.match(tableFromGrid([Array(201).fill("a")]).error, /at most 200/);
});
