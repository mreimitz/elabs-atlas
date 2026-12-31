/**
 * DG-593: a chart that reads its rows from a table asset (docs/chart-format.md, "A chart that reads
 * a table"): the source shape, the definition without rows, table rows as chart rows, an inline
 * chart as a table and back, and what a chart does when the rows change under it.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { prepareCells } from "../../server/managed/table-rows.mjs";
import { computeCardValues } from "../../src/spec/chart-card-values.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { linksOfChart } from "../../src/spec/chart-links.mjs";
import {
  CHART_FORMS,
  CHART_LIMITS,
  CHART_ROWS_DIAGNOSTIC_CODES,
  FIGURE_VALUES,
  chartForm,
} from "../../src/spec/chart-schema.mjs";
import { sharesChart } from "../../src/spec/chart-shares.mjs";
import {
  chartSource,
  drawableChart,
  inlineChart,
  loadChart,
  loadChartDefinition,
  normalizeChart,
  readChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";
import {
  CHART_FORM_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";
import {
  chartRowsFromTable,
  resolveChart,
  tableFormOf,
} from "../../src/spec/chart-table-rows.mjs";
import {
  isTreeForm,
  largestDriver,
  openItems,
  treeMismatches,
  treeOfChart,
} from "../../src/spec/chart-tree.mjs";
import {
  chartFigure,
  chartPanels,
  chartSeries,
  computeChartValues,
  coveredXValues,
  distinctNames,
  fillChartText,
  headlineSuggestions,
  panelChartValues,
  windowChart,
} from "../../src/spec/chart-values.mjs";
import { TABLE_LIMITS } from "../../src/spec/table-schema.mjs";
import { validateTable } from "../../src/spec/table-source.mjs";

const REF = "ws/3f0c2a52-6f0e-4b52-9b0d-2f3a7c1e9d10";
const PERSON = "0b9b6f4e-3f0a-4e0e-8b53-1f2f6a0f7c11";

const text = (value) => JSON.stringify(value);
const asRows = (cells) => cells.map((row) => ({ cells: row }));
const codes = (diagnostics) =>
  diagnostics.map((item) => [item.code, item.severity, item.path]);

/** A small chart that reads a table, as a plain value. */
const source = (edit = () => {}) => {
  const value = {
    chart: 1,
    title: "Orders",
    form: "line",
    data: {
      table: {
        ref: REF,
        columns: [
          { key: "month", type: "date", label: "Month" },
          { key: "region", type: "text" },
          { key: "orders", type: "number", unit: "EUR" },
          { key: "twice", type: "number", formula: "{orders} * 2" },
        ],
      },
    },
    encoding: { x: "month", y: "orders", series: "region" },
    parts: [{ id: "chart", kind: "chart" }],
  };
  edit(value);
  return value;
};
const ROWS = [
  ["2026-01", "North", 1],
  ["2026-02", "North", 2],
  ["2026-01", "South", 3],
];

// ── The source ─────────────────────────────────────────────────────────────

test("a chart holds a table or its own columns and rows, never both", () => {
  assert.deepEqual(validateChart(source(), { rows: null }), []);
  for (const key of ["columns", "rows"]) {
    const both = source((v) => (v.data[key] = []));
    assert.deepEqual(codes(validateChart(both, { rows: null })), [
      ["unknown-prop", "error", `data.${key}`],
    ]);
    assert.equal(loadChart(text(both), { rows: ROWS }).chart, null);
  }
});

test("the shape of `data.table` is checked at its own paths", () => {
  const found = (edit) =>
    codes(validateChart(source(edit), { rows: null })).map(
      ([code, , path]) => `${code} ${path}`,
    );
  const table = (edit) => found((v) => edit(v.data.table));
  assert.deepEqual(
    found((v) => (v.data.table = "ws/1")),
    ["wrong-type data.table"],
  );
  assert.deepEqual(
    table((t) => delete t.ref),
    ["missing-prop data.table.ref"],
  );
  assert.deepEqual(
    table((t) => (t.ref = "3f0c")),
    ["bad-id data.table.ref"],
  );
  assert.deepEqual(
    table((t) => (t.view = "1 view")),
    ["bad-id data.table.view"],
  );
  assert.deepEqual(
    table((t) => (t.sort = "month")),
    ["unknown-prop data.table.sort"],
  );
  assert.deepEqual(
    table((t) => delete t.columns),
    ["missing-prop data.table.columns"],
  );
  assert.deepEqual(table((t) => (t.columns[1].key = "month")).slice(0, 1), [
    "duplicate-column data.table.columns[1].key",
  ]);
  assert.deepEqual(
    table((t) => (t.columns[3].formula = "{none} * 2")),
    ["unknown-column data.table.columns[3].formula"],
  );
});

test("the definition is checked alone: no rows is told apart from rows not loaded", () => {
  const definition = loadChartDefinition(text(source()));
  assert.deepEqual(definition.diagnostics, []);
  assert.equal(definition.chart.data.rows, null);
  assert.deepEqual(definition.chart.rowsFrom, { ref: REF, view: null });

  for (const load of [loadChart, readChart]) {
    const refused = load(text(source()));
    assert.equal(refused.chart, null);
    assert.deepEqual(codes(refused.diagnostics), [
      ["rows-not-loaded", "error", "data.table"],
    ]);
  }
  const empty = loadChart(text(source()), { rows: [] });
  assert.deepEqual(empty.diagnostics, []);
  assert.deepEqual(empty.chart.data.rows, []);
  assert.throws(() => inlineChart(definition.chart), TypeError);
  assert.throws(() => drawableChart(definition.chart), TypeError);
});

test("the definition alone refuses what no row could make right", () => {
  const found = (edit) =>
    codes(loadChartDefinition(text(source(edit))).diagnostics);
  assert.deepEqual(
    found((v) => (v.encoding.y = "region")),
    [["bad-column-type", "error", "encoding.y"]],
  );
  // A name the rows may hold is not known yet; a word is never a date.
  assert.deepEqual(
    found((v) => (v.emphasis = { mode: "pick", pick: "Nowhere" })),
    [],
  );
  assert.deepEqual(
    found((v) => (v.window = { from: "spring" })),
    [["unknown-reference", "error", "window.from"]],
  );
  assert.deepEqual(
    found((v) => (v.window = { from: "2026-05", to: "2026-01" })),
    [["out-of-range", "error", "window.to"]],
  );
  // With wide data the series are columns of the definition.
  const wide = (v) => {
    delete v.encoding.series;
    v.emphasis = { mode: "pick", pick: "margin" };
  };
  assert.deepEqual(found(wide), [
    ["unknown-reference", "error", "emphasis.pick"],
  ]);
  assert.deepEqual(
    codes(loadChart(text(source(wide)), { rows: ROWS }).diagnostics),
    [["unknown-reference", "error", "emphasis.pick"]],
  );
});

test("a chart that reads a table is written back without its rows", () => {
  const { chart: definition } = loadChartDefinition(text(source()));
  const { chart: loaded } = loadChart(text(source()), { rows: ROWS });
  const written = serializeChart(loaded);
  assert.equal(written, serializeChart(definition));
  assert.ok(!written.includes("rows"));
  assert.ok(!written.includes("South"));
  assert.deepEqual(chartSource(loaded).data, {
    table: {
      ref: REF,
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "region", label: "region", type: "text" },
        { key: "orders", label: "orders", type: "number", unit: "EUR" },
        {
          key: "twice",
          label: "twice",
          type: "number",
          formula: "{orders} * 2",
        },
      ],
    },
  });
  assert.deepEqual(loadChartDefinition(written).chart, definition);
  const viewed = source((v) => (v.data.table.view = "open"));
  assert.match(
    serializeChart(loadChartDefinition(text(viewed)).chart),
    /view: open/,
  );
});

test("given rows are not used for a chart with its own rows", () => {
  const inline = CHART_STARTERS["chart-only"];
  assert.deepEqual(loadChart(inline, { rows: [] }), loadChart(inline));
  assert.deepEqual(loadChartDefinition(inline), loadChart(inline));
  const { chart } = loadChart(inline);
  assert.equal(inlineChart(chart), chart);
  assert.equal(drawableChart(chart), chart);
  assert.deepEqual(resolveChart(inline, { table: null, rows: [] }), {
    ...loadChart(inline),
    gaps: [],
  });
});

// ── Table rows as chart rows ───────────────────────────────────────────────

const TYPES = [
  "text",
  "number",
  "date",
  "check",
  "choice",
  "person",
  "link",
  "lookup",
  "rollup",
  "formula",
];

/** The one column `value` of a table read as `type` beside a number that always fits. */
function read(from, type, cells, more = {}) {
  const { chart } = loadChartDefinition(
    text({
      chart: 1,
      title: "One column",
      form: "line",
      data: {
        table: {
          ref: REF,
          columns: [
            { key: "value", type },
            { key: "n", type: "number" },
          ],
        },
      },
      encoding: { x: "value", y: "n" },
      parts: [{ id: "chart", kind: "chart" }],
    }),
  );
  const result = chartRowsFromTable({
    chart,
    table: {
      columns: [
        { key: "value", type: from },
        { key: "n", type: "number" },
      ],
      views: [],
    },
    rows: asRows(cells.map((value, n) => ({ value, n }))),
    ...more,
  });
  return {
    ...result,
    values: result.rows?.map(([value]) => value),
    codes: codes(result.diagnostics).map(([code, , path]) => `${code} ${path}`),
  };
}

test("every table column type is read as each chart type or refused", () => {
  const cell = {
    text: "2026-03",
    number: 2026,
    date: "2026-03-01",
    check: true,
    choice: "Open",
    person: PERSON,
    link: [{ id: "1", text: "Berlin" }],
    lookup: ["Berlin", "Rome"],
    rollup: 4.5,
    formula: "2026-03-01",
  };
  const refused = "bad-column-type data.table.columns[0].type";
  const expected = {
    text: [refused, "2026-03", "2026-03"],
    number: [2026, "2026", "2026"],
    date: [refused, "2026-03-01", "2026-03-01"],
    check: [refused, refused, "Yes"],
    choice: [refused, refused, "Open"],
    person: [refused, refused, "Ada"],
    link: [refused, refused, "Berlin"],
    lookup: [refused, refused, "Berlin; Rome"],
    rollup: [4.5, null, "4.5"],
    formula: [refused, "2026-03-01", "2026-03-01"],
  };
  assert.deepEqual(Object.keys(expected), TYPES);
  for (const from of TYPES)
    for (const [index, type] of ["number", "date", "text"].entries()) {
      const result = read(from, type, [cell[from]], {
        people: { [PERSON]: "Ada" },
        linkedColumns: { value: { type: "text", many: true } },
      });
      const want = expected[from][index];
      const place = `${from} as ${type}`;
      if (want === refused) assert.deepEqual(result.codes, [refused], place);
      else if (want === null) {
        // A number that is no year: the row has no date.
        assert.deepEqual(result.rows, [], place);
        assert.deepEqual(
          result.gaps,
          [{ column: "value", reason: "no-date", count: 1 }],
          place,
        );
      } else assert.deepEqual(result.values, [want], place);
    }
});

test("an empty cell stays empty and a cell that does not fit is a counted gap", () => {
  const bad = { v: "x", bad: true };
  const empties = read("number", "number", [1, undefined, null, 0]);
  assert.deepEqual(empties.values, [1, null, null, 0]);
  assert.deepEqual(empties.gaps, []);
  assert.deepEqual(read("text", "text", ["", undefined, "0"]).values, [
    "",
    "",
    "0",
  ]);
  const notUsable = (count) => [
    { column: "value", reason: "not-usable", count },
  ];
  const numbers = read("number", "number", [1, bad, { error: "divide" }]);
  assert.deepEqual(numbers.values, [1, null, null]);
  assert.deepEqual(numbers.gaps, notUsable(2));
  // A linked row without a name, one of several, makes the whole cell a gap.
  const links = read("link", "text", [
    [{ id: "1", text: "Berlin" }, { id: "2" }],
    [{ id: "1", text: "Berlin" }],
  ]);
  assert.deepEqual(links.values, ["", "Berlin"]);
  assert.deepEqual(links.gaps, notUsable(1));
  const people = read("person", "text", [PERSON], { people: {} });
  assert.deepEqual(people.values, [""]);
  assert.deepEqual(people.gaps, notUsable(1));
  const unknown = read("lookup", "text", [[PERSON]]);
  assert.deepEqual(unknown.values, [""], "an ID is never written out");
  const long = "a".repeat(CHART_LIMITS.cell + 1);
  const texts = read("text", "text", [long, long.slice(1)]);
  assert.deepEqual(texts.values, ["", long.slice(1)]);
  assert.deepEqual(texts.gaps, notUsable(1));
});

/**
 * The cells of a table as the server's own code answers them (`answered`), from cells as the store
 * keeps them, and the link columns it names as closed (`access`): when that shape changes, the tests that read it here fail. Only the database is
 * stood in for: `found` are the rows of the linked table, `open` whether it may be opened, `shown`
 * and `leaves` what a publication of the table leaves out, for its readers and for its draft.
 */
async function answeredByServer(stored, { open = true, ...published } = {}) {
  const city = "11111111-1111-4111-8111-111111111111";
  const columns = [
    { key: "value", type: "link", label: "City", table: REF, many: true },
    { key: "owner", type: "person", label: "Owner" },
    { key: "second", type: "person", label: "Second" },
    { key: "who", type: "formula", label: "Who", formula: "{owner}" },
    {
      key: "team",
      type: "formula",
      label: "Team",
      formula: '{owner} & " team"',
    },
    {
      key: "both",
      type: "formula",
      label: "Both",
      formula: '{owner} & " and " & {second}',
    },
    {
      key: "loud",
      type: "formula",
      label: "Loud",
      formula: 'UPPER({owner} & " team")',
    },
  ];
  const found = [
    { id: city, cells: { name: "Berlin" } },
    { id: city.replaceAll("1", "2"), cells: { name: "" } },
  ];
  const graph = createTableGraph({
    tx: {
      query: async (_, [, , ids]) => ({
        rows: found.filter((row) => ids.includes(row.id)),
      }),
    },
    open: async (documentId) =>
      open
        ? {
            documentId,
            storeId: "44444444-4444-4444-8444-444444444444",
            table: {
              title: "Cities",
              columns: [{ key: "name", type: "text", label: "Name" }],
            },
          }
        : null,
    today: 46000,
    limits: { tablesPerChain: 4, rowsPerFormula: 1000 },
    icuReady: async () => true,
  });
  const node = graph.top({
    documentId: "orders",
    storeId: "55555555-5555-4555-8555-555555555555",
    table: { title: "Orders", columns },
    ...published,
  });
  const keys = ["value", "who", "team", "both", "loud"];
  for (const key of keys) await graph.sourceOf(node, key);
  const { closedLinks, leftOut } = await graph.access(node);
  const rows = await graph.answered({ node, keys }, asRows(stored));
  return { rows, closedLinks, leftOut };
}

test("the names of linked rows are read as the server answers them", async () => {
  const [berlin, unnamed, gone] = ["1", "2", "3"].map((digit) =>
    "11111111-1111-4111-8111-111111111111".replaceAll("1", digit),
  );
  const stored = [
    { value: [{ id: berlin, t: "Old name", p: true }] },
    { value: [{ id: gone, t: "Rome" }] },
    { value: [{ t: "Typed" }] },
    { value: [{ id: berlin, t: "Berlin" }, { t: "Typed" }] },
    { value: [{ id: unnamed, t: "Was named" }] },
  ];
  const open = await answeredByServer(stored);
  assert.deepEqual(open.closedLinks, []);
  const cells = open.rows.map((row) => row.value);
  assert.deepEqual(cells.slice(0, 3), [
    [{ id: berlin, text: "Berlin" }],
    [{ id: gone, text: "Rome", deleted: true }],
    [{ text: "Typed" }],
  ]);
  const result = read("link", "text", cells);
  assert.deepEqual(result.values, [
    "Berlin",
    "Rome",
    "Typed",
    "Berlin; Typed",
    "",
  ]);
  assert.deepEqual(result.gaps, [
    { column: "value", reason: "not-usable", count: 1 },
  ]);
  // Into a table that may not be opened the names taken from it are missing without a mark, so what
  // is left is not drawn as if it were all.
  const closed = await answeredByServer(stored, { open: false });
  assert.deepEqual(closed.closedLinks, ["value"]);
  assert.equal(closed.rows[0].value, undefined);
  for (const rows of [closed.rows, []]) {
    const refused = read(
      "link",
      "text",
      rows.map((row) => row.value),
      { closedLinks: closed.closedLinks },
    );
    assert.equal(refused.rows, null);
    assert.deepEqual(codes(refused.diagnostics), [
      ["column-not-readable", "error", "data.table.columns[0].key"],
    ]);
  }
  // Another column of the table that is closed takes nothing from this chart.
  assert.deepEqual(
    read("link", "text", cells, { closedLinks: ["other"] }),
    result,
  );
});

test("a column the publication leaves out is refused, never drawn as empty", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const stored = [{ value: [{ id, t: "Berlin" }] }];
  const out = new Set([REF.slice("ws/".length)]);
  const reader = await answeredByServer(stored, {
    shown: { sources: new Map(), numbers: null, leftOut: out },
  });
  assert.deepEqual(reader.leftOut, ["value"]);
  assert.equal(Object.hasOwn(reader.rows[0], "value"), false);
  // A draft keeps the cells and names the column all the same.
  const draft = await answeredByServer(stored, { leaves: out });
  assert.deepEqual(draft.leftOut, ["value"]);
  assert.deepEqual(draft.rows[0].value, [{ id, text: "Berlin" }]);
  for (const { rows, leftOut } of [reader, draft, { ...reader, rows: [] }]) {
    const refused = read(
      "link",
      "text",
      rows.map((row) => row.value),
      { leftOut },
    );
    assert.equal(refused.rows, null);
    assert.deepEqual(codes(refused.diagnostics), [
      ["column-not-readable", "error", "data.table.columns[0].key"],
    ]);
  }
  assert.deepEqual(
    read("link", "text", [draft.rows[0].value], { leftOut: ["other"] }).values,
    ["Berlin"],
  );
});

test("a link as it is stored is a gap: its name never comes out", () => {
  const secret = { id: "1", t: "Secret", p: true };
  const result = read("link", "text", [
    [secret],
    [{ t: "Secret" }],
    [{ id: "2", text: "Berlin" }, secret],
  ]);
  assert.deepEqual(result.values, ["", "", ""]);
  assert.deepEqual(result.gaps, [
    { column: "value", reason: "not-usable", count: 3 },
  ]);
  assert.ok(!text(result).includes("Secret"));
});

test("values alone never take the chart away: a gap each, and one warning when none fits", () => {
  const at = "data.table.columns[0].type";
  const numbers = { linkedColumns: { value: { type: "number", many: true } } };
  const gaps = (count) => [{ column: "value", reason: "not-usable", count }];
  const one = read("lookup", "number", [[4], [1, 2], [true], []], numbers);
  assert.deepEqual(one.values, [4, null, null, null]);
  assert.deepEqual(one.gaps, gaps(2));
  assert.deepEqual(one.diagnostics, []);

  const none = read("formula", "number", ["n/a", null, "n/a"]);
  assert.deepEqual(none.values, [null, null, null]);
  assert.deepEqual(none.gaps, gaps(2));
  assert.deepEqual(codes(none.diagnostics), [
    ["bad-column-type", "warning", at],
  ]);
  assert.match(none.diagnostics[0].message, /holds no number in any row/);
  assert.deepEqual(read("formula", "number", [null]).diagnostics, []);

  const lists = read("lookup", "number", [[1, 2], [3, 4], []], numbers);
  assert.deepEqual(lists.values, [null, null, null]);
  assert.deepEqual(lists.gaps, gaps(2));
  assert.deepEqual(codes(lists.diagnostics), [
    ["bad-column-type", "warning", at],
  ]);
  assert.match(lists.diagnostics[0].message, /several values in one cell/);
  assert.doesNotMatch(lists.diagnostics[0].message, /no number/);

  // Read as a date the rows are left out, and counted as such.
  for (const from of ["formula", "rollup", "lookup"])
    for (const cell of [true, "n/a", ["n/a"], 4.5]) {
      const dates = read(from, "date", [cell, null]);
      const name = `${from}: ${text(cell)}`;
      assert.deepEqual(dates.rows, [], name);
      assert.deepEqual(
        dates.gaps,
        [{ column: "value", reason: "no-date", count: 2 }],
        name,
      );
      assert.deepEqual(
        codes(dates.diagnostics),
        [["bad-column-type", "warning", at]],
        name,
      );
      assert.match(dates.diagnostics[0].message, /holds no date in any row/);
      assert.deepEqual(read(from, "date", [cell, "2026"]).diagnostics, []);
    }
  // A plain column may hold anything: the rows left out say enough.
  assert.deepEqual(read("text", "date", ["n/a"]).diagnostics, []);
  assert.deepEqual(read("number", "date", [4.5]).diagnostics, []);
});

test("a lookup is refused by the type it shows, whatever its rows hold", () => {
  const as = (linked, type, cells) =>
    read("lookup", type, cells, { linkedColumns: { value: { type: linked } } });
  for (const cells of [[], [["x"]], [[4]]]) {
    const refused = as("text", "number", cells);
    assert.equal(refused.rows, null);
    assert.deepEqual(codes(refused.diagnostics), [
      ["bad-column-type", "error", "data.table.columns[0].type"],
    ]);
  }
  assert.equal(as("person", "date", []).rows, null);
  assert.deepEqual(as("number", "number", [[4]]).values, [4]);
  assert.deepEqual(as("date", "date", [["2026-03-01"]]).values, ["2026-03-01"]);
  // Not described: by its values.
  assert.deepEqual(read("lookup", "number", [[4]]).values, [4]);
});

test("a chart keeps its place when the only row that fits is deleted", () => {
  const value = source((v) => {
    v.emphasis = { mode: "pick", pick: "Nowhere" };
  });
  const table = {
    columns: [
      { key: "month", type: "text" },
      { key: "region", type: "text" },
      { key: "orders", type: "formula" },
    ],
    views: [],
  };
  const rows = asRows([
    { month: "2026-01", region: "North", orders: 5 },
    { month: "2026-02", region: "North", orders: "n/a" },
  ]);
  const emphasis = ["unknown-reference", "warning", "emphasis.pick"];
  const before = resolveChart(text(value), { table, rows });
  assert.deepEqual(codes(before.diagnostics), [emphasis]);
  const after = resolveChart(text(value), { table, rows: rows.slice(1) });
  assert.deepEqual(after.chart.data.rows, [["2026-02", "North", null, 0]]);
  assert.deepEqual(codes(after.diagnostics), [
    ["bad-column-type", "warning", "data.table.columns[2].type"],
    emphasis,
  ]);
  // An error of the rows as a whole comes before the warning, and there is no chart.
  const tops = resolveChart(
    text({
      ...source(),
      form: "tree",
      tree: { parent: "region" },
      data: {
        table: {
          ref: REF,
          columns: [
            { key: "month", type: "text" },
            { key: "region", type: "text" },
            { key: "orders", type: "number" },
          ],
        },
      },
      encoding: { x: "month", y: "orders" },
    }),
    {
      table,
      rows: asRows([
        { month: "One", orders: "n/a" },
        { month: "Two", orders: "n/a" },
      ]),
    },
  );
  assert.equal(tops.chart, null);
  assert.deepEqual(
    tops.diagnostics.map((item) => [item.code, item.severity]),
    [
      ["bad-tree", "error"],
      ["bad-column-type", "warning"],
    ],
  );
});

test("the ID of a person is never written out by a worked-out column", async () => {
  const other = PERSON.replace("0b9b", "ffff");
  const people = { [PERSON]: "Ada" };
  const cells = [PERSON, other, `Owner ${other}`, "Open"];
  for (const from of ["formula", "rollup"]) {
    const result = read(from, "text", cells, { people });
    assert.deepEqual(result.values, ["Ada", "", "", "Open"], from);
    assert.deepEqual(result.gaps, [
      { column: "value", reason: "not-usable", count: 2 },
    ]);
  }
  assert.deepEqual(
    read("formula", "text", [[PERSON, "Open"]], { people }).values,
    ["Ada; Open"],
  );
  // The name of a linked row may be such a formula.
  const links = read(
    "link",
    "text",
    [PERSON, other, `Owner ${other}`].map((name) => [{ id: "1", text: name }]),
    { people },
  );
  assert.deepEqual(links.values, ["Ada", "", ""]);
  assert.deepEqual(links.gaps, [
    { column: "value", reason: "not-usable", count: 2 },
  ]);
  assert.deepEqual(
    read("link", "text", [[{ id: "1", text: `Owner ${PERSON}` }]], { people })
      .values,
    ["Owner Ada"],
  );
  // A text column says what its author typed.
  assert.deepEqual(read("text", "text", [PERSON, other], { people }).values, [
    PERSON,
    other,
  ]);
  // The server answers such a formula with the ID.
  const [row] = (await answeredByServer([{ owner: PERSON }])).rows;
  assert.equal(row.who, PERSON);
  assert.deepEqual(read("formula", "text", [row.who], { people }).values, [
    "Ada",
  ]);
  // And with the ID inside a longer text, one or several, in either case.
  const [pair] = (await answeredByServer([{ owner: PERSON, second: other }]))
    .rows;
  assert.equal(pair.team, `${PERSON} team`);
  assert.equal(pair.both, `${PERSON} and ${other}`);
  assert.equal(pair.loud, `${PERSON.toUpperCase()} TEAM`);
  const texts = [pair.team, pair.both, pair.loud];
  // A name is taken as it is, whatever signs it holds.
  const all = { [PERSON]: "Ada", [other]: "$& Bo" };
  assert.deepEqual(read("formula", "text", texts, { people: all }).values, [
    "Ada team",
    "Ada and $& Bo",
    "Ada TEAM",
  ]);
  const one = read("formula", "text", texts, { people });
  assert.deepEqual(one.values, ["Ada team", "", "Ada TEAM"]);
  assert.deepEqual(one.gaps, [
    { column: "value", reason: "not-usable", count: 1 },
  ]);
  assert.deepEqual(read("text", "text", texts, { people }).values, texts);
});

test("a tree loses the rows without a parent first, then the names given twice", () => {
  const { chart } = loadChartDefinition(
    text({
      chart: 1,
      title: "Tree",
      form: "tree",
      data: {
        table: {
          ref: REF,
          columns: [
            { key: "item", type: "text" },
            { key: "under", type: "text" },
            { key: "n", type: "number" },
          ],
        },
      },
      tree: { parent: "under" },
      encoding: { x: "item", y: "n" },
      parts: [{ id: "chart", kind: "chart" }],
    }),
  );
  const tree = (rows) => {
    const table = {
      columns: chart.data.columns.map(({ key, type }) => ({ key, type })),
      views: [],
    };
    const result = chartRowsFromTable({
      chart,
      table,
      rows: asRows(rows.map(([item, under], n) => ({ item, under, n }))),
    });
    assert.deepEqual(result.diagnostics, []);
    return {
      rows: result.rows.map((row) => row[2]),
      gaps: result.gaps.map((gap) => [gap.column, gap.reason, gap.count]),
    };
  };
  // The first `X` cannot stay, so the second one is `X`, and what is below it stays.
  assert.deepEqual(
    tree([
      ["Top", ""],
      ["X", "Gone"],
      ["X", "Top"],
      ["Below", "X"],
    ]),
    { rows: [0, 2, 3], gaps: [["under", "no-parent", 1]] },
  );
  // Both could stay: the first wins, but nobody can say which of them the row below meant.
  assert.deepEqual(
    tree([
      ["Top", ""],
      ["X", "Top"],
      ["X", "Top"],
      ["Below", "X"],
    ]),
    {
      rows: [0, 1],
      gaps: [
        ["item", "name-twice", 1],
        ["under", "no-parent", 1],
      ],
    },
  );
  // With everything below it, one round after the other, in whatever order the rows stand.
  const deep = [
    ["Top", ""],
    ["X", "Top"],
    ["X", "Top"],
    ["Y", "X"],
    ["Y", "Top"],
    ["Low", "Y"],
    ["Lower", "Low"],
    ["Z", "Top"],
  ];
  const stay = ["Top", "X", "Y", "Z"];
  for (const rows of [
    deep,
    [...deep].reverse(),
    [...deep.slice(4), ...deep.slice(0, 4)],
  ]) {
    const after = tree(rows);
    assert.deepEqual(after.rows.map((at) => rows[at][0]).sort(), stay);
    assert.deepEqual(after.gaps, [
      ["item", "name-twice", 1],
      ["under", "no-parent", 3],
    ]);
  }
  // Without a parent all the way down.
  assert.deepEqual(
    tree([
      ["Low", "Mid"],
      ["Mid", "Gone"],
      ["Top", ""],
      ["", "Top"],
    ]),
    {
      rows: [2],
      gaps: [
        ["item", "no-name", 1],
        ["under", "no-parent", 2],
      ],
    },
  );
});

test("one bad date among good ones leaves out one row and counts it", () => {
  const result = read("text", "date", ["2026-01", "soon", "2026-03", ""]);
  assert.deepEqual(result.rows, [
    ["2026-01", 0],
    ["2026-03", 2],
  ]);
  assert.deepEqual(result.gaps, [
    { column: "value", reason: "no-date", count: 2 },
  ]);
  // No row left is a chart without rows, not a refusal.
  assert.deepEqual(read("text", "date", ["soon"]).rows, []);
});

test("a filled map leaves out a row without a place", () => {
  const { chart } = loadChart(CHART_FORM_STARTERS["filled-map"]);
  const form = tableFormOf(chart, { ref: REF });
  const key = chart.encoding.x;
  const rows = form.rows.map((row, at) =>
    at === 1 ? { ...row, [key]: " " } : row,
  );
  const result = resolveChart(serializeChart(form.chart), {
    table: form.table,
    rows: asRows(rows),
  });
  assert.equal(result.chart.data.rows.length, rows.length - 1);
  assert.deepEqual(result.gaps, [{ column: key, reason: "no-name", count: 1 }]);
});

test("what still refuses: a column, a view, a closed table, too many rows", () => {
  const table = {
    columns: [
      { key: "month", type: "text" },
      { key: "region", type: "lookup" },
    ],
    views: [{ id: "all" }],
  };
  const { chart } = loadChartDefinition(
    text(source((v) => (v.data.table.view = "open"))),
  );
  const missing = chartRowsFromTable({ chart, table, rows: [] });
  assert.equal(missing.rows, null);
  assert.deepEqual(codes(missing.diagnostics), [
    ["unknown-reference", "error", "data.table.view"],
    ["unknown-column", "error", "data.table.columns[2].key"],
  ]);
  const whole = {
    columns: [...table.columns, { key: "orders", type: "number" }],
    views: [{ id: "open" }],
  };
  const row = { month: "2026-01", region: ["North"], orders: 1 };
  const closed = chartRowsFromTable({
    chart,
    table: whole,
    rows: asRows([row, { ...row, region: { error: "hidden-source" } }]),
  });
  assert.deepEqual(codes(closed.diagnostics), [
    ["column-not-readable", "error", "data.table.columns[1].key"],
  ]);
  const many = (n) =>
    chartRowsFromTable({
      chart,
      table: whole,
      rows: asRows(Array(n).fill(row)),
    });
  assert.equal(many(CHART_LIMITS.rows).rows.length, CHART_LIMITS.rows);
  assert.equal(many(CHART_LIMITS.rows + 1).rows, null);
  assert.equal(many(CHART_LIMITS.rows + 1).diagnostics[0].limit, "rows");
  // A computed column of the chart is no column of the table.
  assert.deepEqual(many(1).rows, [["2026-01", "North", 1]]);
  const resolved = resolveChart(serializeChart(chart), {
    table,
    rows: [],
  });
  assert.equal(resolved.chart, null);
});

// ── One chart in two forms ─────────────────────────────────────────────────

/** Every chart text written out whole in a test of this repository, by file. */
function fixtures() {
  const found = [];
  for (const file of readdirSync(new URL(".", import.meta.url)))
    if (file.endsWith(".test.mjs"))
      for (const [, body] of readFileSync(
        new URL(file, import.meta.url),
        "utf8",
      ).matchAll(/`(chart: 1\n[^`]*)`/g))
        if (!body.includes("${")) found.push([file, body]);
  return found;
}

const STARTERS = [
  ...Object.entries(CHART_STARTERS),
  ...Object.entries(CHART_FORM_STARTERS),
  ...Object.entries(CHART_CARD_STARTERS),
];

/** An inline chart moved to a table and read back through what the row store keeps. */
function moved(chart, edit = (rows) => rows) {
  const form = tableFormOf(chart, { ref: REF });
  assert.deepEqual(form.diagnostics, []);
  assert.deepEqual(validateTable(form.table), []);
  const rows = form.rows.map((row) => {
    const stored = prepareCells(form.table.columns, row);
    assert.deepEqual(
      stored,
      { set: row, clear: [], marked: 0 },
      "the store changes no value",
    );
    return JSON.parse(JSON.stringify(stored.set));
  });
  const written = serializeChart(form.chart);
  return {
    form,
    written,
    ...resolveChart(written, {
      table: form.table,
      rows: asRows(edit(rows)),
    }),
  };
}

function assertSame(chart, name) {
  const back = moved(chart);
  assert.deepEqual(back.diagnostics, [], name);
  assert.deepEqual(back.gaps, [], name);
  assert.deepEqual(back.chart.data, chart.data, name);
  assert.deepEqual(inlineChart(back.chart), chart, name);
  assert.deepEqual(drawableChart(back.chart), back.chart, name);
  assert.equal(serializeChart(back.chart), back.written, name);
  assert.equal(serializeChart(inlineChart(back.chart)), serializeChart(chart));
}

test("every chart starter reads the same from a table", () => {
  for (const [name, body] of STARTERS) {
    const { chart } = loadChart(body);
    assert.ok(chart, name);
    assertSame(chart, name);
  }
});

test("every whole chart text of the repository's tests reads the same from a table", () => {
  let compared = 0;
  for (const [file, body] of fixtures()) {
    const { chart } = loadChart(body);
    if (!chart) continue;
    assertSame(chart, `${file}: ${chart.title}`);
    compared += 1;
  }
  assert.ok(compared >= 10, `only ${compared} fixtures were compared`);
});

const inline = (columns, rows, more = {}) => {
  const loaded = loadChart(
    text({
      chart: 1,
      title: "Values",
      form: "line",
      data: { columns, rows },
      encoding: { x: columns[0].key, y: columns.at(-1).key },
      parts: [{ id: "chart", kind: "chart" }],
      ...more,
    }),
  );
  assert.deepEqual(loaded.diagnostics, []);
  return loaded.chart;
};

test("dates keep their precision, texts and numbers their kind", () => {
  const columns = [
    { key: "when", type: "date" },
    { key: "code", type: "text" },
    { key: "n", type: "number" },
  ];
  const chart = inline(columns, [
    [2024, "007", 1e21],
    ["2025-02", "", null],
    ["2026-02-28", "null", 0],
    ["2026-02-28", "1.50", 0.1 + 0.2],
    ["0000-01-01", " x ", -5e-324],
  ]);
  assertSame(chart, "values");
  const { table } = tableFormOf(chart, { ref: REF });
  assert.deepEqual(
    table.columns.map((column) => column.type),
    ["text", "text", "number"],
  );
  const days = inline(columns, [["2024-02-29", "a", 1]]);
  assertSame(days, "days");
  assert.equal(tableFormOf(days, { ref: REF }).table.columns[0].type, "date");
});

test("duplicate and long labels become labels a table takes; the chart keeps its own", () => {
  const long = "L".repeat(CHART_LIMITS.label);
  const chart = inline(
    [
      { key: "a", type: "text", label: "Sales" },
      { key: "b", type: "text", label: "sales" },
      { key: "c", type: "text", label: "Sales 2" },
      { key: "d", type: "text", label: long },
      { key: "e", type: "number", label: long, unit: "u".repeat(41) },
    ],
    [["x", "y", "z", "w", 1]],
  );
  assertSame(chart, "labels");
  const { table } = tableFormOf(chart, { ref: REF });
  const labels = table.columns.map((column) => column.label);
  assert.deepEqual(labels.slice(0, 3), ["Sales", "sales 3", "Sales 2"]);
  assert.equal(labels[4], `${long.slice(2)} 2`);
  assert.ok(labels.every((label) => label.length <= TABLE_LIMITS.label));
  assert.equal(table.columns[4].unit, undefined);
  assert.equal(table.title, "Values");
  assert.deepEqual(table.views, [
    { id: "all", name: "All rows", kind: "grid" },
  ]);
});

test("a formula that depends on the order of the rows gives the same values", () => {
  const chart = inline(
    [
      { key: "m", type: "date" },
      { key: "n", type: "number" },
      { key: "run", type: "number", formula: "RUNNING({n})" },
    ],
    [
      ["2026-03", 5],
      ["2026-01", null],
      ["2026-02", 7],
    ],
  );
  assert.ok(chart.data.rows.some((row) => row[2] !== null));
  assertSame(chart, "running sum");
});

test("the largest chart moves; what a table cannot hold is refused with a reason", () => {
  const columns = [
    { key: "a", type: "text" },
    { key: "n", type: "number" },
  ];
  const rows = Array.from({ length: CHART_LIMITS.rows }, (_, n) => [
    `r${n}`,
    n,
  ]);
  assertSame(inline(columns, rows), "5,000 rows");
  const reasons = (chart) => {
    const form = tableFormOf(chart, { ref: REF });
    assert.equal(form.chart, null);
    assert.equal(form.table, null);
    assert.equal(form.rows, null);
    return codes(form.diagnostics).map(([code, , path]) => `${code} ${path}`);
  };
  const { chart: whole } = loadChart(CHART_STARTERS["chart-only"]);
  const changed = (row) => {
    const chart = inline(columns, [["a", 1]]);
    return { ...chart, data: { ...chart.data, rows: [row] } };
  };
  const at = "table-not-possible data.rows[0]";
  assert.deepEqual(reasons(changed(["a", -0])), [`${at}[1]`]);
  assert.deepEqual(reasons(changed(["a\u0000", 1])), [`${at}[0]`]);
  assert.deepEqual(reasons(changed(["a\ud800", 1])), [`${at}[0]`]);
  const map = loadChart(CHART_FORM_STARTERS["filled-map"]).chart;
  const unnamed = map.data.rows.map((row, n) =>
    n ? row : ["", ...row.slice(1)],
  );
  assert.deepEqual(reasons({ ...map, data: { ...map.data, rows: unnamed } }), [
    `${at}[0]`,
  ]);
  assert.deepEqual(codes(tableFormOf(whole, { ref: "x" }).diagnostics), [
    ["bad-id", "error", "data.table.ref"],
  ]);
  assert.ok(CHART_ROWS_DIAGNOSTIC_CODES.includes("table-not-possible"));
  const linked = tableFormOf(whole, { ref: REF }).chart;
  assert.throws(() => tableFormOf(linked, { ref: REF }), TypeError);
});

// ── The rows change under the chart ────────────────────────────────────────

/** A valid inline chart of every form the catalogue can draw. */
const perForm = () => {
  const found = new Map();
  const other = [
    [
      "tree",
      {
        columns: [
          { key: "item", type: "text" },
          { key: "under", type: "text" },
          { key: "n", type: "number" },
        ],
        rows: [
          ["Company", "", 9],
          ["Sales", "Company", 5],
          ["Service", "Company", 4],
          ["Repairs", "Service", 1],
        ],
      },
      { tree: { parent: "under" }, encoding: { x: "item", y: "n" } },
    ],
    [
      "driver-tree",
      {
        columns: [
          { key: "item", type: "text" },
          { key: "under", type: "text" },
          { key: "op", type: "text" },
          { key: "before", type: "number" },
          { key: "now", type: "number" },
        ],
        rows: [
          ["Profit", "", "", null, null],
          ["Revenue", "Profit", "+", null, null],
          ["Price", "Revenue", "×", 2, 3],
          ["Volume", "Revenue", "×", 5, 5],
          ["Cost", "Profit", "-", 4, 5],
        ],
      },
      {
        tree: { parent: "under", operator: "op" },
        encoding: { x: "item", y: ["before", "now"] },
        emphasis: { mode: "rule", rule: "largest-driver" },
      },
    ],
  ];
  for (const [, body] of STARTERS) {
    const { chart } = loadChart(body);
    if (!found.has(chart.form)) found.set(chart.form, chartSource(chart));
  }
  for (const [form, data, more] of other)
    found.set(form, {
      chart: 1,
      title: form,
      form,
      data,
      parts: [{ id: "chart", kind: "chart" }],
      ...more,
    });
  const links = {
    columns: [
      { key: "from", type: "text" },
      { key: "to", type: "text" },
      { key: "n", type: "number" },
    ],
    rows: [
      ["Mine", "Mill", 5],
      ["Mill", "Shop", 3],
      ["Mill", "Waste", 2],
    ],
  };
  const plain = chartSource(loadChart(CHART_STARTERS["chart-only"]).chart);
  for (const form of CHART_FORMS) {
    if (!form.buildable || found.has(form.id)) continue;
    const link = ["flow", "network"].includes(form.id);
    found.set(form.id, {
      ...plain,
      form: form.id,
      ...(link
        ? {
            data: links,
            encoding: { x: "from", y: "n", series: "to" },
            panels: undefined,
          }
        : {}),
    });
  }
  return found;
};

/**
 * The chart with a name in every place that takes one: the x value and the series of its last row.
 * Answers `{ value, x, series }`.
 */
function named(from) {
  const value = structuredClone(from);
  const { columns, rows } = value.data;
  const at = (key) =>
    columns
      .filter((column) => !column.formula)
      .findIndex((column) => column.key === key);
  const x = rows.at(-1)[at(value.encoding.x)];
  const key = value.encoding.series;
  const series = key ? rows.at(-1)[at(key)] : undefined;
  const one = series === undefined ? {} : { series };
  value.marks = [
    {
      id: "n1",
      kind: "note",
      at: { x, ...one },
      text: "Look",
      textAt: { x, y: 1 },
    },
    { id: "r1", kind: "range", axis: "x", from: x, to: x },
    { id: "l1", kind: "reference-line", value: 1 },
  ];
  value.emphasis = {
    mode: "pick",
    picks: [{ x }, { x, ...one }, ...(series === undefined ? [] : [one])],
  };
  value.parts = [
    { id: "chart", kind: "chart", width: "half" },
    { id: "p2", kind: "chart", width: "half", ...one },
    { id: "f1", kind: "figure", value: "latest", width: "third", ...one },
  ];
  value.sizes = { phone: { order: ["f1", "p2", "chart"], stacked: ["f1"] } };
  value.window = { from: x };
  if (series !== undefined)
    value.panels = { by: key, baseline: series, title: "{panel.name}" };
  value.steps = [
    {
      id: "s1",
      state: {
        marks: ["n1", "l1"],
        emphasis: { mode: "pick", picks: [{ x }] },
        focus: "f1",
        period: { from: x, to: x },
        ...(series === undefined
          ? {}
          : { series: [series], panels: { baseline: series } }),
        ...(isTreeForm(value.form) ? { open: [x] } : {}),
      },
    },
  ];
  return { value, x, series };
}

const eachNumber = (value, visit) => {
  if (typeof value === "number") visit(value);
  else if (value && typeof value === "object")
    for (const item of Object.values(value)) eachNumber(item, visit);
};
const eachText = (value, visit) => {
  if (typeof value === "string") visit(value);
  else if (value && typeof value === "object")
    for (const item of Object.values(value)) eachText(item, visit);
};
/** Nothing worked out is a number that is none, nor says so. */
function assertSound(value, name) {
  eachNumber(value, (number) => assert.ok(!Number.isNaN(number), name));
  eachText(value, (word) =>
    assert.doesNotMatch(word, /\b(?:NaN|undefined|Infinity)\b/, name),
  );
}

/** Every value function of the format on one chart: none throws. */
function assertValues(chart, name) {
  if (chartForm(chart.form).card) {
    assertSound(computeCardValues(chart), name);
    return;
  }
  windowChart(chart);
  sharesChart(chart);
  distinctNames(chart);
  chartSeries(chart);
  coveredXValues(chart);
  const tree = treeOfChart(chart);
  if (isTreeForm(chart.form)) {
    largestDriver(tree);
    treeMismatches(tree);
    openItems(tree, null);
    openItems(tree, chart.steps[0]?.state.open ?? null, ["none"]);
  }
  linksOfChart(chart);
  for (const step of [undefined, ...chart.steps.map((item) => item.id)]) {
    const values = computeChartValues(chart, { step });
    assertSound(values, name);
    fillChartText("{latest.value} {largest.value} {average.last}", values);
    assertSound(headlineSuggestions(chart, { step }), name);
    for (const panel of chartPanels(chart, { step }))
      assertSound(panelChartValues(chart, panel, { step }), name);
    for (const figure of FIGURE_VALUES)
      assertSound(chartFigure(chart, figure, { step }), name);
  }
}

/** The drawable chart names nothing missing: as an inline chart, the strict checks accept it. */
function assertDrawable(chart, name) {
  const drawn = drawableChart(chart);
  if (!chartForm(chart.form).card) {
    const strict = loadChart(serializeChart(inlineChart(drawn)));
    assert.deepEqual(strict.diagnostics, [], name);
    assert.deepEqual(strict.chart, inlineChart(drawn), name);
  }
  assertValues(drawn, name);
  assertValues(chart, name);
  return drawn;
}

test("the catalogue's forms each lose, rename and get back the rows they name", () => {
  const forms = perForm();
  const buildable = CHART_FORMS.filter((form) => form.buildable);
  assert.deepEqual(
    [...forms.keys()].sort(),
    buildable.map((form) => form.id).sort(),
  );
  for (const [form, from] of forms) {
    if (chartForm(form).card) continue;
    const { value, x, series } = named(from);
    const loaded = loadChart(text(value));
    assert.deepEqual(loaded.diagnostics, [], form);
    const first = moved(loaded.chart);
    assert.deepEqual(first.diagnostics, [], form);
    assert.deepEqual(inlineChart(first.chart), loaded.chart, form);
    assert.deepEqual(drawableChart(first.chart), first.chart, form);

    const key = value.encoding.x;
    const by = value.encoding.series;
    const names = (row) =>
      row[key] === x || (by !== undefined && (row[by] ?? "") === series);
    const isDate =
      value.data.columns.find((column) => column.key === key).type === "date";
    const edits = {
      deleted: (rows) => rows.filter((row) => !names(row)),
      renamed: (rows) =>
        rows.map((row) =>
          names(row)
            ? {
                ...row,
                ...(row[key] === x
                  ? { [key]: isDate ? "1999-01" : "Elsewhere" }
                  : {}),
                ...(by && row[by] === series ? { [by]: "Someone" } : {}),
              }
            : row,
        ),
      emptied: () => [],
    };
    for (const [what, edit] of Object.entries(edits)) {
      const name = `${form}, ${what}`;
      const after = moved(loaded.chart, edit);
      assert.ok(after.chart, `${name}: ${text(after.diagnostics)}`);
      assert.ok(after.diagnostics.length > 0, name);
      assert.ok(
        after.diagnostics.every((item) => item.severity === "warning"),
        name,
      );
      assert.equal(serializeChart(after.chart), first.written, name);
      const drawn = assertDrawable(after.chart, name);
      assert.ok(!text(drawn.marks).includes('"n1"'), name);
      assert.ok(!text(drawn.marks).includes('"r1"'), name);
      assert.ok(text(drawn.marks).includes('"l1"'), name);
    }
    assert.deepEqual(moved(loaded.chart), first, `${form}, the rows are back`);
  }
});

test("every card form keeps its chart when rows go, and says what is missing", () => {
  for (const [form, from] of perForm()) {
    if (!chartForm(form).card) continue;
    const { chart } = loadChart(text(from));
    const first = moved(chart);
    for (const [what, edit] of Object.entries({
      "the last row deleted": (rows) => rows.slice(0, -1),
      "one row left": (rows) => rows.slice(0, 1),
      "every row deleted": () => [],
      "every number negative": (rows) =>
        rows.map((row) =>
          Object.fromEntries(
            Object.entries(row).map(([key, cell]) => [
              key,
              typeof cell === "number" ? -Math.abs(cell) - 1 : cell,
            ]),
          ),
        ),
      "ten times the rows": (rows) => Array(10).fill(rows).flat(),
    })) {
      const name = `${form}, ${what}`;
      const after = moved(chart, edit);
      assert.ok(after.chart, `${name}: ${text(after.diagnostics)}`);
      assert.ok(
        after.diagnostics.every((item) => item.severity === "warning"),
        name,
      );
      assert.equal(serializeChart(after.chart), first.written, name);
      assertDrawable(after.chart, name);
    }
    const reads = chart.measures.some((item) => item.series || item.records);
    const empty = moved(chart, () => []);
    if (reads && chart.measures.every((item) => item.value === null))
      assert.ok(empty.diagnostics.length > 0, form);
  }
});

const wide = (more = {}) => ({
  chart: 1,
  title: "Orders",
  form: "line",
  data: {
    columns: [
      { key: "month", type: "date" },
      { key: "region", type: "text" },
      { key: "orders", type: "number" },
    ],
    rows: [
      ["2026-01", "North", 1],
      ["2026-02", "North", 2],
      ["2026-03", "North", 3],
      ["2026-01", "South", 4],
    ],
  },
  encoding: { x: "month", y: "orders", series: "region" },
  parts: [{ id: "chart", kind: "chart" }],
  ...more,
});
const drawnAfter = (value, edit) => {
  const { chart, diagnostics } = loadChart(text(value));
  assert.deepEqual(diagnostics, []);
  return drawableChart(moved(chart, edit).chart);
};
const without = (key, name) => (rows) =>
  rows.filter((row) => row[key] !== name);

test("the fallback of each place that names something missing", () => {
  const noSouth = without("region", "South");
  // Emphasis: what is left of the picks, else off.
  const picks = (list) =>
    drawnAfter(wide({ emphasis: { mode: "pick", picks: list } }), noSouth)
      .emphasis;
  assert.deepEqual(picks([{ series: "South" }, { series: "North" }]), {
    mode: "pick",
    rule: null,
    pick: "North",
  });
  assert.deepEqual(picks([{ series: "South" }]), {
    mode: "off",
    rule: null,
    pick: null,
  });
  // A chart part goes, unless no chart would be left.
  const south = { id: "south", kind: "chart", width: "half", series: "South" };
  const parts = (list) =>
    drawnAfter(wide({ parts: list }), noSouth).parts.map((part) => [
      part.id,
      part.series,
    ]);
  assert.deepEqual(
    parts([{ id: "all", kind: "chart", width: "half" }, south]),
    [["all", undefined]],
  );
  assert.deepEqual(parts([south]), [["south", undefined]]);
  assert.deepEqual(
    parts([{ id: "all", kind: "chart", width: "half", phone: "hide" }, south]),
    [
      ["all", undefined],
      ["south", undefined],
    ],
  );
  // A period on a date axis moves to the nearest value inside; the same rows show.
  const late = { from: "2026-02", to: "2026-03" };
  const noMarch = without("month", "2026-03");
  assert.deepEqual(drawnAfter(wide({ window: late }), noMarch).window, {
    from: "2026-02",
    to: "2026-02",
  });
  const early = (rows) => rows.filter((row) => row.month === "2026-01");
  assert.equal(drawnAfter(wide({ window: late }), early).window, undefined);
  const step = drawnAfter(
    wide({
      steps: [{ id: "s", state: { series: ["South"], period: late } }],
    }),
    (rows) => noSouth(early(rows)),
  ).steps[0].state;
  assert.equal(step.series, null);
  assert.equal(step.period, null);
});

test("a period between names follows the order of the rows", () => {
  const value = wide({
    data: {
      columns: [
        { key: "name", type: "text" },
        { key: "n", type: "number" },
      ],
      rows: [
        ["a", 1],
        ["b", 2],
        ["c", 3],
      ],
    },
    encoding: { x: "name", y: "n" },
    window: { from: "a", to: "c" },
  });
  const { chart } = loadChart(text(value));
  const turned = moved(chart, (rows) => [...rows].reverse());
  assert.deepEqual(codes(turned.diagnostics), [
    ["out-of-range", "warning", "window.to"],
  ]);
  assert.equal(drawableChart(turned.chart).window, undefined);
  assert.deepEqual(drawnAfter(value, without("name", "c")).window, {
    from: "a",
    to: null,
  });
});

test("a table may grow past fifty series; the definition may not", () => {
  const { chart } = loadChart(text(wide()));
  const grown = moved(chart, (rows) => [
    ...rows,
    ...Array.from({ length: CHART_LIMITS.series }, (_, n) => ({
      month: "2026-01",
      region: `R${n}`,
      orders: n,
    })),
  ]);
  assert.deepEqual(codes(grown.diagnostics), [
    ["capacity-exceeded", "warning", "encoding"],
  ]);
  assert.equal(chartSeries(drawableChart(grown.chart)).length, 52);
});

test("a tree leaves out what it cannot place and still refuses a loop and two tops", () => {
  const { chart } = loadChart(text(perForm().get("tree")));
  const names = (after) => after.chart.data.rows.map((row) => row[0]);
  const under = [{ column: "under", reason: "no-parent", count: 1 }];
  const gone = moved(chart, without("item", "Service"));
  assert.deepEqual(names(gone), ["Company", "Sales"]);
  assert.deepEqual(gone.gaps, under);
  const top = moved(chart, without("item", "Company"));
  assert.deepEqual(names(top), []);
  assert.deepEqual(top.gaps, [{ ...under[0], count: 3 }]);
  const odd = moved(chart, (rows) => [
    ...rows,
    { item: "Sales", under: "Company", n: 1 },
    { under: "Company", n: 1 },
  ]);
  assert.deepEqual(odd.gaps, [
    { column: "item", reason: "name-twice", count: 1 },
    { column: "item", reason: "no-name", count: 1 },
  ]);
  const refused = (edit) => {
    const after = moved(chart, edit);
    assert.equal(after.chart, null);
    assert.ok(after.diagnostics.every((item) => item.code === "bad-tree"));
    assert.ok(after.diagnostics.every((item) => item.severity === "error"));
  };
  refused((rows) => [...rows, { item: "Second", n: 1 }]);
  refused((rows) => [
    ...rows,
    { item: "A", under: "B", n: 1 },
    { item: "B", under: "A", n: 1 },
  ]);
});

/** Cells that hold something no chart can use, by what is wrong with them. */
const UNUSABLE = {
  "an error": { error: "divide" },
  "a value that does not fit": { v: "x", bad: true },
  "a linked row without a name": [{ id: "1", text: "" }],
  "a text too long": "a".repeat(CHART_LIMITS.cell + 1),
};

test("an operator nobody can read is refused: it never counts as an empty one", () => {
  const { chart } = loadChart(text(perForm().get("driver-tree")));
  const cost = (op) =>
    moved(chart, (rows) =>
      rows.map((row) => (row.item === "Cost" ? { ...row, op } : row)),
    );
  const profit = (after) => {
    const tree = treeOfChart(after.chart);
    return tree.shown[tree.top];
  };
  assert.deepEqual(profit(cost("-")), [6, 10]);
  // Really empty: as its siblings.
  assert.deepEqual(profit(cost(undefined)), [14, 20]);
  assert.deepEqual(cost(undefined).gaps, []);
  for (const [what, cell] of Object.entries(UNUSABLE)) {
    const after = cost(cell);
    assert.equal(after.chart, null, what);
    assert.deepEqual(
      codes(after.diagnostics),
      [["bad-tree", "error", "data.rows[4]"]],
      what,
    );
    assert.match(after.diagnostics[0].message, /“Cost”/);
  }
  // A row that is left out anyway refuses nothing; the place is counted without it.
  const orphan = { item: "Lost", under: "Gone", op: UNUSABLE["an error"] };
  assert.ok(moved(chart, (rows) => [orphan, ...rows]).chart);
  const both = moved(chart, (rows) => [
    orphan,
    ...rows.slice(0, -1),
    { ...rows.at(-1), op: UNUSABLE["an error"] },
  ]);
  assert.deepEqual(
    codes(both.diagnostics).map(([, , path]) => path),
    ["data.rows[4]"],
  );
});

test("a value nobody can read is never worked out from the items below", () => {
  const { chart } = loadChart(text(perForm().get("driver-tree")));
  const set = (item, cells, from = chart) =>
    moved(from, (rows) =>
      rows.map((row) => (row.item === item ? { ...row, ...cells } : row)),
    );
  const shown = (after, item) => {
    const tree = treeOfChart(after.chart);
    return tree.shown[tree.items.findIndex(({ name }) => name === item)];
  };
  const wrong = {
    "an error": UNUSABLE["an error"],
    "a value that does not fit": UNUSABLE["a value that does not fit"],
  };
  const refused = (after, expected, what) => {
    assert.equal(after.chart, null, what);
    assert.deepEqual(
      after.diagnostics.map(({ code, severity, path, message }) => [
        code,
        severity,
        path,
        ...message.match(/^The value of “(.+?)” .+? column `(.+?)`/).slice(1),
      ]),
      expected.map((item) => ["bad-tree", "error", ...item]),
      what,
    );
  };
  for (const [what, cell] of Object.entries(wrong)) {
    refused(
      set("Revenue", { before: cell }),
      [["data.rows[1]", "Revenue", "before"]],
      what,
    );
    // Every period counts, and each has its own word.
    refused(
      set("Revenue", { before: 10, now: cell }),
      [["data.rows[1]", "Revenue", "now"]],
      what,
    );
    refused(
      set("Profit", { before: cell, now: cell }),
      [
        ["data.rows[0]", "Profit", "before"],
        ["data.rows[0]", "Profit", "now"],
      ],
      what,
    );
    // A leaf keeps its gap: what it makes is empty for that period, never another number.
    const leaf = set("Price", { now: cell });
    assert.deepEqual(leaf.diagnostics, [], what);
    assert.deepEqual(
      leaf.gaps,
      [{ column: "now", reason: "not-usable", count: 1 }],
      what,
    );
    assert.deepEqual(shown(leaf, "Price"), [2, null], what);
    assert.deepEqual(shown(leaf, "Revenue"), [10, null], what);
    assert.deepEqual(shown(leaf, "Profit"), [6, null], what);
    // Items that are left out are not below it: nothing is worked out, so nothing is refused.
    const alone = moved(chart, (rows) =>
      rows.map((row) => {
        if (row.item === "Revenue") return { ...row, now: cell };
        return row.under === "Revenue" ? { ...row, under: "Gone" } : row;
      }),
    );
    assert.deepEqual(
      alone.chart?.data.rows.map((row) => row[0]),
      ["Profit", "Revenue", "Cost"],
      what,
    );
    assert.deepEqual(shown(alone, "Revenue"), [null, null], what);
    // One that stays is enough, and the place is counted without the rows left out.
    refused(
      moved(chart, (rows) => [
        { item: "Lost", under: "Gone", now: cell },
        ...rows.map((row) => {
          if (row.item === "Revenue") return { ...row, now: cell };
          return row.item === "Price" ? { ...row, under: "Gone" } : row;
        }),
      ]),
      [["data.rows[1]", "Revenue", "now"]],
      what,
    );
  }
  // Without an operator column the items still add up to the one above.
  const source = perForm().get("driver-tree");
  delete source.tree.operator;
  refused(
    set("Revenue", { now: wrong["an error"] }, loadChart(text(source)).chart),
    [["data.rows[1]", "Revenue", "now"]],
  );
  // Really empty: worked out from the items, without a word.
  const empty = set("Revenue", { before: undefined, now: undefined });
  assert.deepEqual(shown(empty, "Revenue"), [10, 15]);
  assert.deepEqual([empty.diagnostics, empty.gaps], [[], []]);
  // The plain tree works nothing out, so there it is a gap.
  const plain = loadChart(text(perForm().get("tree"))).chart;
  const [value] = plain.encoding.y;
  const company = set("Company", { [value]: wrong["an error"] }, plain);
  assert.equal(shown(company, "Company")[0], null);
  assert.deepEqual(company.gaps, [
    { column: value, reason: "not-usable", count: 1 },
  ]);
});

/** A row of the driver tree in `perForm`; what is not given is an empty cell. */
const driver = (item, under, op, before, now) => ({
  item,
  under,
  op,
  before,
  now,
});

test("a driver tree with one name twice is refused: no item moves under its namesake", () => {
  const { chart } = loadChart(text(perForm().get("driver-tree")));
  const tree = (second) => [
    driver("Profit"),
    driver("Revenue", "Profit", "+"),
    driver("Cost", "Profit", "-"),
    driver("Rent", "Cost", "+", 1, 1),
    driver("Other", "Revenue", "+"),
    driver(second, "Cost", "+"),
    driver("A", "Other", "+", 10, 10),
    driver("B", second, "+", 3, 3),
  ];
  const named = moved(chart, () => tree("Other 2"));
  const { shown, top } = treeOfChart(named.chart);
  assert.deepEqual(shown[top], [6, 6]);
  assert.deepEqual([named.diagnostics, named.gaps], [[], []]);
  const twice = (rows, path) => {
    const after = moved(chart, () => rows);
    assert.equal(after.chart, null);
    assert.deepEqual(codes(after.diagnostics), [["bad-tree", "error", path]]);
    assert.match(
      after.diagnostics[0].message,
      /“Other” is named twice in the table column `item`/,
    );
  };
  twice(tree("Other"), "data.rows[5]");
  // With nothing below either of them.
  twice(tree("Other").slice(0, 6), "data.rows[5]");
  // Only one of them stays, but `A` may have meant the other: its row was under a deleted item.
  const gone = driver("Other", "Gone", "+");
  twice([...tree("Other 2"), gone], "data.rows[4]");
  twice([gone, ...tree("Other 2")], "data.rows[4]");
  // Nothing names either of them: the one that does not stay costs its namesake nothing.
  const one = moved(chart, () => [
    ...tree("Other 2").filter((row) => row.item !== "A"),
    driver("Other", "Gone", "+", 7, 7),
  ]);
  assert.deepEqual(one.diagnostics, []);
  assert.deepEqual(
    one.chart.data.rows.filter((row) => row[0] === "Other").length,
    1,
  );
  assert.deepEqual(one.gaps, [
    { column: "under", reason: "no-parent", count: 1 },
  ]);
  // None stays: both went with the deleted item, and what is below them too.
  const none = moved(chart, (rows) => [
    ...rows,
    gone,
    gone,
    driver("A", "Other", "+", 10, 10),
  ]);
  assert.deepEqual(none.diagnostics, []);
  assert.deepEqual(none.gaps, [
    { column: "under", reason: "no-parent", count: 3 },
  ]);
});

test("a driver tree never leaves out a value without a date", () => {
  const source = perForm().get("driver-tree");
  source.data.columns.push({ key: "day", type: "date", label: "Day" });
  source.data.rows = source.data.rows.map((row) => [...row, "2026-01-01"]);
  const { chart } = loadChart(text(source));
  const day = "2026-01-01";
  const refused = (after, item) => {
    assert.equal(after.chart, null);
    assert.deepEqual(codes(after.diagnostics), [
      ["bad-tree", "error", "data.table.columns[5]"],
    ]);
    assert.ok(after.diagnostics[0].message.includes(`“${item}”`), item);
    assert.match(after.diagnostics[0].message, /`day` gives no usable date/);
  };
  // `Cost` holds a value; `Revenue` holds none, the items below it do.
  for (const item of ["Cost", "Revenue"])
    refused(
      moved(chart, (rows) =>
        rows.map((row) =>
          row.item === item ? { ...row, day: undefined } : row,
        ),
      ),
      item,
    );
  // Nothing in it and nothing below: left out and counted, with or without a name.
  const empty = moved(chart, (rows) => [
    ...rows,
    {},
    driver("Tax", "Profit", "-"),
    { ...driver("Local", "Tax", "+"), day },
  ]);
  const { shown, top } = treeOfChart(empty.chart);
  assert.deepEqual(shown[top], [6, 10]);
  assert.deepEqual(empty.diagnostics, []);
  assert.deepEqual(empty.gaps, [
    { column: "under", reason: "no-parent", count: 1 },
    { column: "day", reason: "no-date", count: 2 },
  ]);
});

test("a driver tree is refused when a name nobody can read may be the parent an item names", () => {
  const { chart } = loadChart(text(perForm().get("driver-tree")));
  const orphans = [
    [driver("Rent", "Fixed", "+", 4, 4)],
    [driver("Rent", "Fixed", "+"), driver("Flat", "Rent", "+", 4, 4)],
  ];
  const add = (...more) => moved(chart, (rows) => [...rows, ...more]);
  const noName = { column: "item", reason: "no-name", count: 1 };
  const noParent = { column: "under", reason: "no-parent", count: 1 };
  const kept = (after, gaps) => {
    const { shown, top } = treeOfChart(after.chart);
    assert.deepEqual(shown[top], [6, 10]);
    assert.deepEqual(after.diagnostics, []);
    assert.deepEqual(after.gaps, gaps);
  };
  for (const cell of Object.values(UNUSABLE)) {
    for (const orphan of orphans) {
      const after = add(driver(cell, "Profit"), ...orphan);
      assert.equal(after.chart, null);
      assert.deepEqual(codes(after.diagnostics), [
        ["bad-tree", "error", "data.table.columns[0]"],
      ]);
      assert.match(
        after.diagnostics[0].message,
        /^“Rent” belongs under “Fixed”.* 1 name .*`item` cannot be read/,
      );
    }
    // Nothing with a value is left out.
    kept(add(driver(cell)), [noName]);
    kept(add(driver(cell), driver("Rent", "Fixed", "+")), [noName, noParent]);
  }
  // A row whose name is empty is no item yet, whatever else it holds.
  const error = UNUSABLE["an error"];
  for (const row of [
    {},
    driver(undefined, "Profit"),
    driver(" ", "Profit"),
    driver(undefined, error),
    driver(undefined, undefined, "+"),
    driver(undefined, undefined, error),
  ])
    kept(add(row, ...orphans[0]), [noName, noParent]);
});

test("deleting an item beside a started row leaves the driver tree drawn", () => {
  const { chart } = loadChart(text(perForm().get("driver-tree")));
  for (const place of ["Costs", "Rent", "A"]) {
    const rows = [
      driver("Top"),
      driver("A", "Top", "+", 3, 3),
      driver("Costs", "Top", "+"),
      driver("Rent", "Costs", "+", 4, 4),
      driver(undefined, place),
    ];
    const top = (after) => {
      assert.deepEqual(after.diagnostics, [], place);
      const tree = treeOfChart(after.chart);
      return tree.shown[tree.top];
    };
    assert.deepEqual(top(moved(chart, () => rows)), [7, 7], place);
    const after = moved(chart, () => without("item", "Costs")(rows));
    assert.deepEqual(top(after), [3, 3], place);
    assert.deepEqual(after.gaps, [
      { column: "item", reason: "no-name", count: 1 },
      { column: "under", reason: "no-parent", count: 1 },
    ]);
  }
});

test("a period that is worked out hides no value of a row left out", () => {
  const source = perForm().get("driver-tree");
  const day = "2026-01-01";
  source.data.columns.push(
    { key: "day", type: "date", label: "Day" },
    {
      key: "calc",
      type: "number",
      label: "Calc",
      formula: 'IF(ISBLANK({now}), "", {now} / 100)',
    },
    {
      key: "more",
      type: "number",
      label: "More",
      formula: 'IF(ISBLANK({calc}), "", {calc} * 2)',
    },
  );
  source.data.rows = source.data.rows.map((row) => [...row, day]);
  for (const period of ["calc", "more"]) {
    source.encoding.y = [period];
    const { chart } = loadChart(text(source));
    const add = (row) => moved(chart, (rows) => [...rows, row]);
    const error = UNUSABLE["an error"];
    for (const [row, path] of [
      [{ ...driver(undefined, "Profit", "+", undefined, 400), day }, 0],
      [{ ...driver("Tax", error, "+", undefined, 400), day }, 1],
      [driver("Tax", "Profit", "+", undefined, 400), 5],
      // Something nobody can read counts as well.
      [{ ...driver(undefined, "Profit", "+", undefined, error), day }, 0],
    ]) {
      const after = add(row);
      assert.equal(after.chart, null, period);
      assert.deepEqual(codes(after.diagnostics), [
        ["bad-tree", "error", `data.table.columns[${path}]`],
      ]);
    }
    // `before` is used by no period, so what it holds is in no total.
    const unused = add({ ...driver(undefined, "Profit", "+", 400), day });
    assert.deepEqual(unused.diagnostics, [], period);
    assert.deepEqual(unused.gaps, [
      { column: "item", reason: "no-name", count: 1 },
    ]);
  }
});

test("a driver tree never leaves out a value without a name", () => {
  const { chart } = loadChart(text(perForm().get("driver-tree")));
  const add = (...more) => moved(chart, (rows) => [...rows, ...more]);
  const refused = (after, message) => {
    assert.equal(after.chart, null);
    assert.deepEqual(codes(after.diagnostics), [
      ["bad-tree", "error", "data.table.columns[0]"],
    ]);
    assert.match(after.diagnostics[0].message, message);
  };
  const error = UNUSABLE["an error"];
  for (const name of [undefined, " ", ...Object.values(UNUSABLE)])
    refused(add(driver(name, "Profit", "-", undefined, 2)), /^1 row .*`item`/);
  refused(add(driver(undefined, "Profit", "-", error)), /^1 row /);
  refused(
    add(driver(undefined, "Profit", "-", 0), driver(error, "Profit", "-", 1)),
    /^2 rows /,
  );
  // A new row holds nothing yet, and never takes the chart away.
  const fresh = add({}, driver(undefined, "Profit", "+"), driver(error));
  const { shown, top } = treeOfChart(fresh.chart);
  assert.deepEqual(shown[top], [6, 10]);
  assert.deepEqual(fresh.diagnostics, []);
  assert.deepEqual(fresh.gaps, [
    { column: "item", reason: "no-name", count: 3 },
  ]);
});

test("a driver tree never leaves out a value whose place cannot be read", () => {
  const { chart } = loadChart(text(perForm().get("driver-tree")));
  const under = (item, cell) => (rows) =>
    rows.map((row) => (row.item === item ? { ...row, under: cell } : row));
  const refused = (after, item, what) => {
    assert.equal(after.chart, null, what);
    assert.deepEqual(
      codes(after.diagnostics),
      [["bad-tree", "error", "data.table.columns[1]"]],
      what,
    );
    assert.ok(after.diagnostics[0].message.includes(`“${item}”`), what);
    assert.match(after.diagnostics[0].message, /`under`/, what);
  };
  for (const [what, cell] of Object.entries(UNUSABLE)) {
    refused(moved(chart, under("Cost", cell)), "Cost", what);
    // `Revenue` holds nothing itself; the items below it do, also two levels down.
    refused(moved(chart, under("Revenue", cell)), "Revenue", what);
    refused(
      moved(chart, (rows) => [
        ...rows,
        driver("Tax", cell),
        driver("Local", "Tax"),
        driver("City", "Local", "+", 1, 1),
      ]),
      "Tax",
      what,
    );
    // Nothing in it and nothing below: left out and counted.
    const empty = moved(chart, (rows) => [
      ...rows,
      driver("Tax", cell),
      driver("Local", "Tax"),
    ]);
    const { shown, top } = treeOfChart(empty.chart);
    assert.deepEqual(shown[top], [6, 10], what);
    assert.deepEqual(
      empty.gaps,
      [{ column: "under", reason: "no-parent", count: 2 }],
      what,
    );
  }
  // An unusable value is something too.
  refused(
    moved(chart, (rows) => [
      ...rows,
      driver("Tax", UNUSABLE["an error"], "-", UNUSABLE["an error"]),
    ]),
    "Tax",
  );
  // A deleted item takes what is below it along, and the chart survives that.
  const deleted = moved(chart, without("item", "Revenue"));
  assert.deepEqual(
    deleted.chart.data.rows.map((row) => row[0]),
    ["Profit", "Cost"],
  );
  assert.deepEqual(deleted.diagnostics, []);
  assert.deepEqual(deleted.gaps, [
    { column: "under", reason: "no-parent", count: 2 },
  ]);
});

test("a plain tree is refused for none of this", () => {
  const { chart } = loadChart(text(perForm().get("tree")));
  const after = moved(chart, (rows) => [
    ...rows,
    { item: "Sales", under: "Company", n: 1 },
    { item: "Shop", under: "Sales", n: 2 },
    { under: "Company", n: 3 },
    { item: "Lost", under: UNUSABLE["an error"], n: 4 },
    { item: "Below", under: "Lost", n: 5 },
  ]);
  assert.deepEqual(after.diagnostics, []);
  assert.deepEqual(
    after.chart.data.rows.map((row) => row[0]),
    ["Company", "Sales", "Service", "Repairs"],
  );
  assert.deepEqual(after.gaps, [
    { column: "item", reason: "name-twice", count: 1 },
    { column: "item", reason: "no-name", count: 1 },
    { column: "under", reason: "no-parent", count: 3 },
  ]);
});

test("an item whose parent cannot be read is left out, never a second top item", () => {
  const { chart } = loadChart(text(perForm().get("tree")));
  const service = (under) =>
    moved(chart, (rows) =>
      rows.map((row) => (row.item === "Service" ? { ...row, under } : row)),
    );
  for (const [what, cell] of Object.entries(UNUSABLE)) {
    const after = service(cell);
    assert.deepEqual(
      after.chart?.data.rows.map((row) => row[0]),
      ["Company", "Sales"],
      what,
    );
    assert.deepEqual(after.diagnostics, [], what);
    // With what sits below it.
    assert.deepEqual(
      after.gaps,
      [{ column: "under", reason: "no-parent", count: 2 }],
      what,
    );
  }
  // Really empty: a top item, and two of them are refused.
  assert.equal(service(undefined).chart, null);
});

test("an inline chart is refused exactly as before", () => {
  const value = wide({
    emphasis: { mode: "pick", pick: "West" },
    window: { from: "2020" },
  });
  const { chart, diagnostics } = loadChart(text(value));
  assert.equal(chart, null);
  assert.deepEqual(codes(diagnostics), [
    ["unknown-reference", "error", "window.from"],
    ["unknown-reference", "error", "emphasis.pick"],
  ]);
  // Errors come first, and warnings never crowd them out.
  const linked = source((v) => {
    v.emphasis = {
      mode: "pick",
      picks: Array.from({ length: 20 }, (_, n) => ({ series: `R${n}` })),
    };
    v.steps = Array.from({ length: 20 }, (_, n) => ({
      id: `s${n}`,
      state: { series: Array.from({ length: 20 }, (_, m) => `S${m}`) },
    }));
    v.design = { x: "<b>" };
  });
  const many = loadChart(text(linked), { rows: ROWS });
  assert.equal(many.chart, null);
  assert.equal(many.diagnostics.length, 200);
  assert.equal(many.diagnostics[0].code, "unsafe-design");
  assert.equal(many.diagnostics[1].severity, "warning");
  assert.ok(normalizeChart(source(), { rows: ROWS }).data.rows.length === 3);
});
