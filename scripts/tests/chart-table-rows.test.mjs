/**
 * DG-593: a chart that reads its rows from a table asset (docs/chart-format.md, "A chart that reads
 * a table"): the source shape, the definition without rows, table rows as chart rows, an inline
 * chart as a table and back, and what a chart does when the rows change under it.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { chartDataCsv, chartDataTable } from "../../src/chart/chart-frame.mjs";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { prepareCells } from "../../server/managed/table-rows.mjs";
import { computeCardValues } from "../../src/spec/chart-card-values.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { linksOfChart } from "../../src/spec/chart-links.mjs";
import {
  CHART_FORMS,
  CHART_LIMITS,
  CHART_PLACEHOLDERS,
  CHART_ROWS_DIAGNOSTIC_CODES,
  EMPHASIS_RULES,
  FIGURE_VALUES,
  PANEL_PLACEHOLDERS,
  SERIES_FIGURE_VALUES,
  TREE_RULES,
  chartForm,
} from "../../src/spec/chart-schema.mjs";
import { sharesChart } from "../../src/spec/chart-shares.mjs";
import {
  chartSource,
  drawableChart,
  inlineChart,
  loadChart,
  loadChartDefinition,
  loadWorkedChart,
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
  MISSING_IS_A_GAP,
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
import {
  CHART_FORMULA_FUNCTIONS,
  readsAcrossRows,
} from "../../src/spec/chart-formula.mjs";
import { evaluateColumn, parse } from "../../src/spec/formula/index.mjs";
import { personOrigins } from "../../src/spec/table-person-origin.mjs";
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
    omittedColumns: [],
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

/** What the definitions of a table say of the column `value`: no person's ID can be in it. */
const PLAIN = { personOrigins: { value: "none" } };

/**
 * The one column `value` of a table read as `type` beside a number that always fits. It is the x of
 * a line; with the form `histogram`, which draws no x, the chart can do without it.
 */
function read(from, type, cells, { form = "line", ...more } = {}) {
  const { chart } = loadChartDefinition(
    text({
      chart: 1,
      title: "One column",
      form,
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
        ...PLAIN,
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
  const links = read(
    "link",
    "text",
    [[{ id: "1", text: "Berlin" }, { id: "2" }], [{ id: "1", text: "Berlin" }]],
    PLAIN,
  );
  assert.deepEqual(links.values, ["", "Berlin"]);
  assert.deepEqual(links.gaps, notUsable(1));
  const people = read("person", "text", [PERSON], { people: {} });
  assert.deepEqual(people.values, [""]);
  assert.deepEqual(people.gaps, notUsable(1));
  const unknown = read("lookup", "text", [[PERSON]], {
    personOrigins: { value: "person" },
  });
  assert.deepEqual(unknown.values, [""], "an ID is never written out");
  const long = "a".repeat(CHART_LIMITS.cell + 1);
  const texts = read("text", "text", [long, long.slice(1)]);
  assert.deepEqual(texts.values, ["", long.slice(1)]);
  assert.deepEqual(texts.gaps, notUsable(1));
});

/**
 * The cells of a table as the server's own code answers them (`answered`), from cells as the store
 * keeps them, the link columns it names as closed (`access`), and what of a person's ID each column
 * can show (`origins`): when that shape changes, the tests that read it here fail. Only the database is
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
  const originOf = personOrigins((ref) =>
    ref === REF
      ? { columns: [{ key: "name", type: "text", label: "Name" }] }
      : { columns },
  );
  const origins = Object.fromEntries(
    keys.map((key) => [key, originOf("orders", key)]),
  );
  return { rows, closedLinks, leftOut, origins };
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
  const named = { personOrigins: { value: open.origins.value } };
  const result = read("link", "text", cells, named);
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
  // Into a table that may not be opened the names taken from it are missing without a mark, so the
  // whole column is left out: what is left is not drawn as if it were all.
  const closed = await answeredByServer(stored, { open: false });
  assert.deepEqual(closed.closedLinks, ["value"]);
  assert.equal(closed.rows[0].value, undefined);
  for (const rows of [closed.rows, []]) {
    const without = read(
      "link",
      "text",
      rows.map((row) => row.value),
      { ...named, form: "histogram", closedLinks: closed.closedLinks },
    );
    assert.deepEqual(
      without.values,
      rows.map(() => ""),
    );
    assert.deepEqual(codes(without.diagnostics), [
      ["column-not-readable", "warning", "data.table.columns[0].key"],
    ]);
    assert.deepEqual(without.gaps, []);
  }
  // Another column of the table that is closed takes nothing from this chart.
  assert.deepEqual(
    read("link", "text", cells, { ...named, closedLinks: ["other"] }),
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
  // A draft keeps the cells and names the column all the same: its author sees the values.
  const draft = await answeredByServer(stored, { leaves: out });
  assert.deepEqual(draft.leftOut, ["value"]);
  assert.deepEqual(draft.rows[0].value, [{ id, text: "Berlin" }]);
  for (const { rows, leftOut } of [reader, { ...reader, rows: [] }]) {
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
    read("link", "text", [draft.rows[0].value], {
      ...PLAIN,
      leftOut: ["other"],
    }).values,
    ["Berlin"],
  );
  const drawn = read("link", "text", [draft.rows[0].value], {
    ...PLAIN,
    leavesForReaders: draft.leftOut,
  });
  assert.deepEqual(drawn.values, ["Berlin"]);
  assert.deepEqual(drawn.gaps, []);
  assert.deepEqual(codes(drawn.diagnostics), [
    ["column-not-readable", "warning", "data.table.columns[0].key"],
  ]);
  assert.equal(
    drawn.diagnostics[0].message,
    "Readers of the published version will not get value.",
  );
  // What is left out for everyone is refused, whatever else is said of the column.
  const both = read("link", "text", [null], {
    leftOut: ["value"],
    leavesForReaders: ["value"],
    hidden: ["value"],
  });
  assert.equal(both.rows, null);
});

/** A chart of region, orders and a computed column, in the table's rows `cells`. */
function regions(cells, more, edit = () => {}) {
  const columns = [
    { key: "month", type: "text" },
    { key: "region", type: "lookup" },
    { key: "orders", type: "formula" },
  ];
  return resolveChart(
    text(
      source((v) => {
        v.data.table.columns[1].label = "Region";
        edit(v);
      }),
    ),
    {
      table: { columns, views: [] },
      rows: asRows(
        cells.map(([region, orders]) => ({ month: "2026-01", region, orders })),
      ),
      personOrigins: { region: "none", orders: "none" },
      ...more,
    },
  );
}

test("a column closed to this person is left out whole: its mark is no value", () => {
  const mark = { error: "hidden-source" };
  const at = "data.table.columns[1].key";
  // By the mark in one cell, by name, and by name where every cell looks empty.
  const cases = {
    mark: [
      [["North"], 1],
      [mark, 2],
      [null, 3],
    ],
    "mark in a list": [
      [["North", mark], 1],
      [["South"], 2],
      [null, 3],
    ],
    hidden: [
      [["North"], 1],
      [["South"], 2],
      [null, 3],
    ],
    empty: [
      [null, 1],
      [null, 2],
      [null, 3],
    ],
  };
  for (const [name, cells] of Object.entries(cases)) {
    const more = name.startsWith("mark") ? {} : { hidden: ["region"] };
    const answer = regions(cells, more);
    // The region tells the lines apart: one sentence, and no chart.
    assert.equal(answer.chart, null, name);
    assert.deepEqual(answer.gaps, [], name);
    assert.deepEqual(
      codes(answer.diagnostics),
      [["column-not-readable", "error", at]],
      name,
    );
    assert.equal(
      answer.diagnostics[0].message,
      "The values of Region are closed to you, so Region is left out of the chart. Without it the chart cannot tell its marks apart.",
    );
    // A chart that only carries the column is drawn without it.
    const beside = regions(cells, more, (v) => delete v.encoding.series);
    assert.deepEqual(
      beside.chart?.data.rows.map((row) => row.slice(1, 3)),
      [
        ["", 1],
        ["", 2],
        ["", 3],
      ],
      name,
    );
    assert.deepEqual(
      codes(beside.diagnostics),
      [["column-not-readable", "warning", at]],
      name,
    );
    assert.equal(
      beside.diagnostics[0].message,
      "The values of Region are closed to you, so Region is left out of the chart.",
    );
    assert.deepEqual(beside.gaps, [], name);
    assert.deepEqual(beside.omittedColumns, ["region"], name);
    for (const word of ["North", "South", "hidden-source"])
      assert.ok(!text([answer, beside]).includes(word), name);
  }
  // The only number column: one sentence, no "none fits" on top of it, and no chart without a value.
  const two = [
    [["North"], mark],
    [["North"], 7],
  ];
  const numbers = regions(two, {}, (v) => v.data.table.columns.pop());
  assert.equal(numbers.chart, null);
  assert.deepEqual(codes(numbers.diagnostics), [
    ["column-not-readable", "error", "data.table.columns[2].key"],
  ]);
  // With a column worked out from it there would be a 0 for each of them.
  const twice = regions(two);
  assert.equal(twice.chart, null);
  assert.deepEqual(codes(twice.diagnostics), [
    ["column-not-readable", "error", "data.table.columns[2].key"],
  ]);
  // A closed column no chart column reads takes nothing away.
  assert.deepEqual(
    regions([[["North"], 1]], { hidden: ["other"] }).diagnostics,
    [],
  );
});

test("a column left out whole is no gap; one whose cells do not fit still counts them", () => {
  const drop = (v) => delete v.encoding.series;
  const cells = [
    [["North"], 1],
    [["South"], 2],
  ];
  const beside = regions(cells, { hidden: ["region"] }, drop);
  assert.ok(beside.chart);
  assert.deepEqual(codes(beside.diagnostics), [
    ["column-not-readable", "warning", "data.table.columns[1].key"],
  ]);
  assert.deepEqual(beside.gaps, []);
  // Not one cell of this column is a number, so nothing of it is drawn; the column stays.
  const misfits = read("formula", "number", ["a", "b"], {
    form: "histogram",
    ...PLAIN,
  });
  assert.deepEqual(misfits.gaps, [
    { column: "value", reason: "not-usable", count: 2 },
  ]);
});

test("a column only readers will not get is not named as left out", () => {
  const kept = regions(
    [
      [["North"], 1],
      [["South"], 2],
    ],
    { leavesForReaders: ["region"] },
  );
  assert.deepEqual(codes(kept.diagnostics), [
    ["column-not-readable", "warning", "data.table.columns[1].key"],
  ]);
  assert.deepEqual(kept.omittedColumns, []);
});

test("a column worked out from people's names is left out, of any type", () => {
  const derived = {
    form: "histogram",
    personOrigins: { value: "derived" },
  };
  const cells = [PERSON, "Ada team", 4, true, "2026-01-01", null];
  for (const [from, type] of [
    ["formula", "text"],
    ["formula", "number"],
    ["rollup", "number"],
    ["lookup", "text"],
  ]) {
    const name = `${from} as ${type}`;
    const result = read(from, type, cells, { ...derived, people: {} });
    const nothing = type === "text" ? "" : null;
    assert.deepEqual(result.values, Array(6).fill(nothing), name);
    // Its warning says it all: no gap, and no second warning that no cell fits.
    assert.deepEqual(result.gaps, []);
    assert.deepEqual(result.omittedColumns, ["value"], name);
    assert.deepEqual(codes(result.diagnostics), [
      ["column-not-readable", "warning", "data.table.columns[0].key"],
    ]);
    assert.equal(
      result.diagnostics[0].message,
      "value is worked out from people's names and is left out of the chart.",
    );
  }
  // The name of a linked row too, and what nobody can tell.
  const links = [[{ id: "1", text: "Ada team" }]];
  assert.deepEqual(read("link", "text", links, derived).values, [""]);
  const odd = {
    form: "histogram",
    personOrigins: { value: "something new" },
  };
  assert.deepEqual(read("formula", "text", ["A"], odd).values, [""]);
  // As a date every row would go, so there is no chart, and the sentence stays one.
  const dates = read("formula", "date", ["2026-01-01"], derived);
  assert.equal(dates.rows, null);
  assert.deepEqual(codes(dates.diagnostics), [
    ["column-not-readable", "error", "data.table.columns[0].key"],
  ]);
  assert.match(dates.diagnostics[0].message, /cannot tell its marks apart\.$/);
  // Nothing in it: as any column of empty dates.
  const empty = read("formula", "date", [null], derived);
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.diagnostics[0].severity, "warning");
});

test("a column from elsewhere whose origin nobody named is left out: an ID never comes out", () => {
  const cells = {
    formula: PERSON,
    rollup: [PERSON],
    lookup: [PERSON],
    link: [{ id: "1", text: PERSON }],
  };
  for (const [from, cell] of Object.entries(cells))
    for (const origins of [{}, { personOrigins: { other: "none" } }]) {
      const aside = read(from, "text", [cell], {
        form: "histogram",
        ...origins,
      });
      assert.deepEqual(aside.values, [""], from);
      assert.deepEqual(aside.codes, [
        "column-not-readable data.table.columns[0].key",
      ]);
      const across = read(from, "text", [cell], origins);
      assert.equal(across.rows, null, from);
      assert.ok(!text([aside, across]).includes(PERSON), from);
      // Named, the same cell is there.
      assert.deepEqual(read(from, "text", [cell], PLAIN).values, [PERSON]);
    }
  // A column that holds its own values needs no origin.
  for (const [from, cell, value] of [
    ["text", "Open", "Open"],
    ["number", 4, "4"],
    ["date", "2026-03-01", "2026-03-01"],
    ["check", true, "Yes"],
    ["choice", "Open", "Open"],
  ]) {
    const plain = read(from, "text", [cell]);
    assert.deepEqual([plain.values, plain.diagnostics], [[value], []], from);
  }
});

/** How the sentence on a column left out whole ends when the chart is refused. */
const UNTOLD = "Without it the chart cannot tell its marks apart.";
const WRONG = "Without it the chart would show a wrong picture.";

/** The forms that show a missing value as a gap or as nothing. A new form is refused until judged. */
const GAPS = [
  "line",
  "calendar",
  "histogram",
  "box",
  "strip",
  "heat-grid",
  "tree",
  "filled-map",
  "key-figure",
  "table-with-small-charts",
];

/**
 * The keys of a chart that name a column, and whether the chart can do without it: `[name, source,
 * column, refused]`; `refused` is `WRONG` where the sentence ends so. `c` is a text and `d` a number beside x, series and y.
 */
const KEY_CASES = () => {
  const cases = [];
  const base = (form, edit = () => {}) => {
    const value = {
      chart: 1,
      title: form,
      form,
      data: {
        columns: [
          { key: "x", type: "text" },
          { key: "s", type: "text" },
          { key: "y", type: "number" },
          { key: "z", type: "number" },
          { key: "c", type: "text" },
          { key: "d", type: "number" },
        ],
        rows: [
          ["A", "P", 1, 2, "one", 3],
          ["B", "Q", 2, 4, "two", 4],
        ],
      },
      encoding: { x: "x", y: "y" },
      parts: [{ id: "chart", kind: "chart" }],
    };
    edit(value);
    return value;
  };
  const add = (name, value, column, refused) =>
    cases.push([name, value, column, refused]);
  const design = (form, value, column, refused) =>
    add(
      `${form} design ${Object.keys(value)}`,
      base(form, (v) => (v.design = value)),
      column,
      refused,
    );
  const fits = (value) => loadChart(text(value)).chart !== null;
  const ready = perForm();
  for (const { id, draws, buildable, card } of CHART_FORMS) {
    if (!buildable || card || isTreeForm(id)) continue;
    const spread = ["histogram", "box", "strip"].includes(draws);
    // A form this small table does not suit brings its own.
    const one = fits(base(id)) ? base(id) : ready.get(id);
    add(`${id} x`, one, one.encoding.x, !spread);
    const values = [one.encoding.y].flat();
    add(
      `${id} y`,
      one,
      values[0],
      // The only value column: without it no form has a value left.
      draws === "scale" ||
        ((values.length === 1 || !GAPS.includes(id)) && WRONG),
    );
    const split = [
      base(id, (v) => (v.encoding.series = "s")),
      ready.get(id),
    ].find((value) => value.encoding.series && fits(value));
    if (split) add(`${id} series`, split, split.encoding.series, true);
  }
  add("a column nothing uses", base("line"), "c", false);
  add(
    "a part with a form that draws x",
    base("histogram", (v) =>
      v.parts.push({ id: "two", kind: "chart", form: "line" }),
    ),
    "x",
    true,
  );
  add(
    "x worked out",
    base("line", (v) => {
      v.data.columns.push({ key: "w", type: "number", formula: "{d} * 2" });
      v.encoding.x = "w";
    }),
    "d",
    true,
  );
  add(
    "panels",
    base("line", (v) => (v.panels = { by: "c" })),
    "c",
    true,
  );
  add(
    "panels of a step",
    base("line", (v) => {
      v.encoding.series = "s";
      v.steps = [{ id: "one", state: { panels: { by: "c" } } }];
    }),
    "c",
    true,
  );
  add(
    "the end of a segment",
    base("scale", (v) => (v.encoding.y = ["y", "z"])),
    "z",
    true,
  );
  design("bars", { colorBy: { key: "c" } }, "c", true);
  design("bars", { groupBy: "c" }, "c", true);
  design("bars", { comparison: { key: "d" } }, "d", false);
  design("two-point-rows", { groupBy: "c" }, "c", true);
  design("waterfall", { groupBy: "c" }, "c", true);
  design("line", { colorBy: { key: "c" } }, "c", false);
  design("scatter", { colorBy: { key: "d" } }, "d", true);
  design("scatter", { shapeBy: { key: "c" } }, "c", true);
  design("scatter", { size: { key: "d" } }, "d", false);
  design("scatter", { labels: { points: { key: "c" } } }, "c", false);
  design("scale", { tone: { key: "c" } }, "c", true);
  design("scale", { stripes: { key: "c" } }, "c", true);
  const tree = (edit) =>
    base("tree", (v) => {
      v.tree = { parent: "s" };
      v.data.rows[0][1] = "";
      v.data.rows[1][1] = "A";
      edit?.(v);
    });
  const unit = (v) => (v.tree.unit = "c");
  add("tree item", tree(), "x", true);
  add("tree parent", tree(), "s", true);
  add("tree value", tree(), "y", false);
  add("tree unit, no other", tree(unit), "c", false);
  add(
    "tree unit beside another",
    tree((v) => {
      unit(v);
      v.data.columns[2].unit = "EUR";
    }),
    "c",
    true,
  );
  return cases;
};

test("a chart is refused without a column that names, groups or places its marks", () => {
  const cases = KEY_CASES();
  assert.ok(cases.length > 60, `${cases.length} cases`);
  for (const [name, value, column, refused] of cases) {
    const { chart, diagnostics } = loadChart(text(value));
    assert.ok(chart, `${name}: ${text(diagnostics)}`);
    const at = value.data.columns.findIndex(({ key }) => key === column);
    for (const more of [
      { hidden: [column] },
      { personOrigins: { [column]: "derived" } },
    ]) {
      const after = moved(chart, (rows) => rows, more);
      const found = after.diagnostics.filter(
        ({ code }) => code === "column-not-readable",
      );
      assert.deepEqual(
        codes(found),
        [
          [
            "column-not-readable",
            refused ? "error" : "warning",
            `data.table.columns[${at}].key`,
          ],
        ],
        name,
      );
      assert.equal(after.chart === null, Boolean(refused), name);
      const { message } = found[0];
      assert.equal(message.endsWith(UNTOLD), refused === true, name);
      assert.equal(message.endsWith(WRONG), refused === WRONG, name);
    }
    // An empty column takes nothing away. (Without any parent a tree has two top items.)
    if (name === "tree parent") continue;
    const empty = moved(
      chart,
      (rows) => rows.map((row) => ({ ...row, [column]: undefined })),
      { personOrigins: { [column]: "derived" } },
    );
    assert.ok(empty.chart, `${name}: ${text(empty.diagnostics)}`);
  }
});

/** A chart with the value columns `a`, `b`, `c` and `d`, and one worked out from `d`. */
const values = (form, y, edit = () => {}) => {
  const value = {
    chart: 1,
    title: form,
    form,
    data: {
      columns: [
        { key: "x", type: "text" },
        { key: "s", type: "text" },
        ...["a", "b", "c", "d"].map((key) => ({ key, type: "number" })),
        { key: "w", type: "number", formula: "{d} * 2" },
      ],
      rows: [
        ["A", "P", 2, 4, 1, 3],
        ["B", "Q", 3, 5, 2, 4],
      ],
    },
    encoding: { x: "x", y },
    parts: [{ id: "chart", kind: "chart" }],
  };
  edit(value);
  return value;
};
/** What a chart says without one column: `[chart, its diagnostics for that column]`. */
const lacking = (value, column, more = { hidden: [column] }, edit) => {
  const { chart, diagnostics } = loadChart(text(value));
  assert.ok(chart, `${value.form}: ${text(diagnostics)}`);
  const after = moved(chart, edit, more);
  return [
    after.chart,
    after.diagnostics.filter(({ code }) => code === "column-not-readable"),
  ];
};
const part = (form) => (value) =>
  value.parts.push({ id: "two", kind: "chart", form });

test("a chart is refused without one of the values its form reads together", () => {
  const dated = (value) => {
    value.data.columns[0].type = "date";
    value.data.rows[0][0] = "2026-01-01";
    value.data.rows[1][0] = "2026-01-02";
  };
  const cases = [
    ["stacked-area", ["a", "b"], "b"],
    ["stacked-bars", ["a", "b"], "a"],
    ["stacked-bars", ["a", "b", "c"], "c"],
    ["stream", ["a", "b"], "b"],
    ["treemap", ["a", "b"], "b"],
    ["rank-over-time", ["a", "b"], "b"],
    ["candlestick", ["a", "b", "c", "d"], "c", dated],
    ["two-point-rows", ["a", "b"], "a"],
    ["two-point-rows", ["a", "b", "c"], "b"],
    // Also beside a part that draws the values side by side.
    ["stacked-bars", ["a", "b"], "b", part("line")],
    // Through a computed column.
    ["stacked-bars", ["a", "w"], "d"],
  ];
  for (const [form, y, column, edit] of cases)
    for (const more of [
      { hidden: [column] },
      { personOrigins: { [column]: "derived" } },
    ]) {
      const name = `${form} ${y} without ${column}`;
      const [chart, found] = lacking(values(form, y, edit), column, more);
      assert.equal(chart, null, name);
      assert.equal(found.length, 1, name);
      assert.equal(found[0].severity, "error", name);
      assert.ok(found[0].message.endsWith(WRONG), name);
    }
  // No chart part draws one of these forms in a chart of another form: the chart's form decides.
  for (const form of new Set(cases.map(([id]) => id)))
    assert.equal(
      loadChart(text(values("line", ["a", "b"], part(form)))).chart,
      null,
      form,
    );
});

/** A chart whose margin is worked out from `rev` and `cost`; `m2` reads it, `idle` is drawn nowhere. */
const margin = (edit = () => {}, form = "line") => {
  const value = {
    chart: 1,
    title: "Margin",
    form,
    data: {
      columns: [
        { key: "x", type: "text" },
        { key: "rev", type: "number" },
        { key: "cost", type: "number" },
        {
          key: "m",
          type: "number",
          formula: "({rev} - {cost}) / {rev} * 100",
        },
        { key: "m2", type: "number", formula: "{m} * 2" },
      ],
      rows: [
        ["A", 120, 90],
        ["B", 100, 50],
      ],
    },
    encoding: { x: "x", y: "rev" },
    parts: [{ id: "chart", kind: "chart" }],
  };
  edit(value);
  return value;
};

test("a chart is refused when a formula it draws reads a column left out whole", () => {
  const drawn = moved(
    loadChart(text(margin((v) => (v.encoding.y = "m")))).chart,
  );
  assert.deepEqual(
    drawn.chart.data.rows.map((row) => row[3]),
    [25, 50],
  );
  const cases = [
    ["y", (v) => (v.encoding.y = "m")],
    ["y through another formula", (v) => (v.encoding.y = "m2")],
    ["one of several y", (v) => (v.encoding.y = ["rev", "m"])],
    [
      "a target",
      (v) => (v.marks = [{ id: "goal", kind: "target", column: "m" }]),
    ],
    [
      "a column of a table",
      (v) => {
        v.parts.push({
          id: "t",
          kind: "chart",
          form: "table-with-small-charts",
        });
        v.table = { columns: [{ kind: "number", key: "m" }] };
      },
    ],
    [
      "the size of points",
      (v) => (v.design = { size: { key: "m" } }),
      "scatter",
    ],
    ["a comparison", (v) => (v.design = { comparison: { key: "m" } }), "bars"],
  ];
  for (const [name, edit, form] of cases)
    for (const more of [
      { hidden: ["cost"] },
      { personOrigins: { cost: "derived" } },
    ]) {
      const [chart, found] = lacking(margin(edit, form), "cost", more);
      assert.equal(chart, null, name);
      assert.equal(found.length, 1, name);
      assert.equal(found[0].severity, "error", name);
      assert.ok(found[0].message.endsWith(WRONG), name);
    }
});

test("a formula the chart draws nowhere costs it too: the download and the table show it", () => {
  const { chart: whole } = loadChart(text(margin()));
  assert.match(chartDataCsv(whole), /A,120,90,25,50/);
  for (const more of [
    { hidden: ["cost"] },
    { personOrigins: { cost: "derived" } },
  ]) {
    const [chart, found] = lacking(margin(), "cost", more);
    assert.equal(chart, null);
    assert.deepEqual(codes(found), [
      ["column-not-readable", "error", "data.table.columns[2].key"],
    ]);
    assert.ok(found[0].message.endsWith(WRONG), found[0].message);
  }
  // Without the formula the closed column is only missing.
  const [drawn] = lacking(
    margin((v) => v.data.columns.splice(3)),
    "cost",
  );
  assert.ok(drawn);
});

/** Four rows with their costs; `drop` the cost of row B. What is drawn of `formula`, by row. */
const costs = (formula, cost, edit, form) => {
  const value = margin((v) => {
    v.data.columns[3].formula = formula;
    v.data.rows = [
      ["A", 120, 90],
      ["B", 100, 50],
      ["C", 80, 40],
      ["D", 60, 30],
    ];
    v.encoding.y = "m";
    edit?.(v);
  }, form);
  const { chart, diagnostics } = loadChart(text(value));
  assert.ok(chart, text(diagnostics));
  const after = moved(chart, (rows) =>
    rows.map((row) => (row.x === "B" ? { ...row, ...cost } : row)),
  );
  return {
    ...after,
    drawn:
      after.chart &&
      Object.fromEntries(
        after.chart.data.rows.map((row) => [
          row[0],
          row[3] === null ? null : Math.round(row[3] * 100) / 100,
        ]),
      ),
  };
};
const MARGIN = "({rev} - {cost}) / {rev} * 100";
const BAD_COST = { cost: { v: "n/a", bad: true } };
const WRONG_CELL =
  "The table column `cost` has a cell that cannot be used. Without it the chart would show a wrong picture.";

test("a row with a cell a formula cannot use is left out and counted, never drawn as 0", () => {
  assert.deepEqual(costs(MARGIN, {}).drawn, { A: 25, B: 50, C: 50, D: 50 });
  const counted = [{ column: "cost", reason: "not-usable", count: 1 }];
  for (const [name, edit] of [
    ["directly", undefined],
    ["through another formula", (v) => (v.encoding.y = "m2")],
  ]) {
    const after = costs(MARGIN, BAD_COST, edit);
    assert.deepEqual(after.drawn, { A: 25, C: 50, D: 50 }, name);
    assert.deepEqual([after.diagnostics, after.gaps], [[], counted], name);
  }
  // Two cells of one row: it goes once.
  const both = costs(MARGIN, { ...BAD_COST, rev: UNUSABLE["an error"] });
  assert.deepEqual(both.drawn, { A: 25, C: 50, D: 50 });
  assert.deepEqual(both.gaps, [
    { column: "rev", reason: "not-usable", count: 1 },
  ]);
  // Also where the formula is drawn nowhere: the download and the table would show its 0.
  const idle = costs(MARGIN, BAD_COST, (v) => (v.encoding.y = "rev"));
  assert.deepEqual(idle.drawn, { A: 25, C: 50, D: 50 });
  assert.deepEqual(idle.gaps, counted);
  // Really empty: 0, as in a chart with its own rows.
  const empty = costs(MARGIN, { cost: undefined });
  assert.deepEqual(empty.drawn, { A: 25, B: 100, C: 50, D: 50 });
  assert.deepEqual(empty.gaps, []);
  const own = margin((v) => {
    v.encoding.y = "m";
    v.data.rows = [["B", 100, null]];
  });
  assert.equal(loadChart(text(own)).chart.data.rows[0][3], 100);
});

test("a chart is refused for such a cell when a formula reads other rows", () => {
  const cases = [
    ["PREVIOUS({cost})", { A: null, B: 90, C: 50, D: 40 }],
    ["RUNNING({cost})", { A: 90, B: 140, C: 180, D: 210 }],
    [
      "{cost} / SUM(ALLROWS({cost})) * 100",
      { A: 42.86, B: 23.81, C: 19.05, D: 14.29 },
    ],
    ["{cost} - FIRSTVALUE({cost})", { A: 0, B: -40, C: -50, D: -60 }],
  ];
  const error = [["bad-cell", "error", "data.table.columns[2].key"]];
  const refused = (after, name) => {
    assert.equal(after.chart, null, name);
    assert.deepEqual(codes(after.diagnostics), error, name);
    assert.equal(after.diagnostics[0].message, WRONG_CELL, name);
  };
  for (const [formula, all] of cases) {
    assert.deepEqual(costs(formula, {}).drawn, all, formula);
    refused(costs(formula, BAD_COST), formula);
    assert.ok(costs(formula, { cost: undefined }).chart, formula);
  }
  // The formula across the rows reads another column, or is read by the one drawn.
  const beside = (v) => {
    v.data.columns[4].formula = "RUNNING({rev})";
    v.encoding.y = ["m", "m2"];
  };
  refused(costs(MARGIN, BAD_COST, beside), "beside");
  const through = (v) => {
    v.data.columns[4].formula = "{m} + 1";
    v.encoding.y = "m2";
  };
  refused(costs("RUNNING({cost})", BAD_COST, through), "through");
  // Also one that is drawn nowhere.
  const idle = costs(MARGIN, BAD_COST, (v) => {
    v.data.columns[4].formula = "RUNNING({rev})";
  });
  refused(idle, "idle");
  // One error for the column, however many cells.
  const { chart } = loadChart(
    text(
      margin((v) => {
        v.data.columns[3].formula = "RUNNING({cost})";
        v.encoding.y = "m";
      }),
    ),
  );
  refused(
    moved(chart, (rows) => rows.map((row) => ({ ...row, ...BAD_COST }))),
    "every cell",
  );
});

test("the functions that read other rows are the ones the formula language says", () => {
  const keys = (node) =>
    node && typeof node === "object"
      ? [
          ...(node.type === "ref" ? [node.key] : []),
          ...Object.values(node).flatMap(keys),
        ]
      : [];
  const across = [];
  for (const { name, example } of CHART_FORMULA_FUNCTIONS) {
    const { ast } = parse(example);
    assert.ok(ast, name);
    const names = [...new Set(keys(ast))];
    // The last row beside another one, and alone: another result means it read the other row.
    const numbers = [3, 5];
    const differs = [
      () => numbers,
      () => [null, 5],
      () => ["Done", "North"],
      (at) => (at === 0 ? ["Done", "Done"] : numbers),
      (at) => (at === 0 ? ["North", "North"] : numbers),
      (at) => (at === 0 ? numbers : ["North", "North"]),
    ].some((sample) => {
      const last = (count) =>
        evaluateColumn(
          ast,
          Object.fromEntries(
            names.map((key, at) => [key, sample(at).slice(-count)]),
          ),
          count,
          { kind: "chart" },
        )[count - 1];
      return text(last(2)) !== text(last(1));
    });
    assert.equal(readsAcrossRows(example), differs, `${name}: ${example}`);
    if (differs) across.push(name);
  }
  for (const name of ["ALLROWS", "RUNNING", "PREVIOUS", "FIRSTVALUE"])
    assert.ok(across.includes(name), name);
  // A formula of the old language counts as what it is shown as.
  assert.ok(readsAcrossRows("revenue / total(revenue) * 100"));
  assert.ok(!readsAcrossRows("revenue * 2"));
});

test("a tree and a cell its formula cannot use: a driver tree is refused, a plain one loses the branch", () => {
  const tree = (form, formula = "IF(ISBLANK({rev}), {rev}, {rev} - {cost})") =>
    margin((v) => {
      v.data.columns[3].formula = formula;
      v.data.columns.push(
        { key: "under", type: "text" },
        { key: "op", type: "text" },
      );
      v.data.rows = [
        ["Top", null, null, "", ""],
        ["Left", 10, 4, "Top", "+"],
        ["Below", 1, 1, "Left", "+"],
        ["Right", 10, 2, "Top", "+"],
      ];
      v.encoding.y = "m";
      v.tree =
        form === "tree"
          ? { parent: "under" }
          : { parent: "under", operator: "op" };
    }, form);
  const set = (value, item, cost) => {
    const { chart, diagnostics } = loadChart(text(value));
    assert.ok(chart, text(diagnostics));
    return moved(chart, (rows) =>
      rows.map((row) => (row.x === item ? { ...row, cost } : row)),
    );
  };
  const driver = tree("driver-tree");
  for (const [item, at] of [
    ["Below", 2],
    ["Right", 3],
  ]) {
    const after = set(driver, item, BAD_COST.cost);
    assert.equal(after.chart, null, item);
    assert.deepEqual(codes(after.diagnostics), [
      ["bad-tree", "error", `data.rows[${at}]`],
    ]);
    assert.ok(
      after.diagnostics[0].message.startsWith(
        `The value of “${item}” cannot be read from the table column \`cost\`.`,
      ),
    );
    assert.ok(set(driver, item, undefined).chart, item);
  }
  const plain = set(tree("tree"), "Left", BAD_COST.cost);
  assert.deepEqual(plain.diagnostics, []);
  assert.deepEqual(
    plain.chart.data.rows.map((row) => row[0]),
    ["Top", "Right"],
  );
  assert.deepEqual(plain.gaps, [
    { column: "cost", reason: "not-usable", count: 1 },
    { column: "under", reason: "no-parent", count: 1 },
  ]);
});

const nulls = (how) => (value) => (value.design = { nulls: how });
/** A table of small charts with one column of `kind: line` over `over`. */
const trend = (over, more) => (value) =>
  (value.table = { columns: [{ kind: "line", values: over, ...more }] });
/** Charts that show a missing value of the named column as a number, or count without it. */
const MISDRAWN = [
  ["stacked-bars", ["a"], "a"],
  ["treemap", ["a"], "a"],
  // One value column, cut up by a series.
  ["stacked-area", ["a"], "a", (value) => (value.encoding.series = "s")],
  ["line", ["a", "b"], "b", nulls("zero")],
  ["area", ["a", "b"], "b", nulls("zero")],
  ["stream", ["a", "b"], "b", nulls("zero")],
  // The box a reader gets by pointing at the place of the missing value says 0.
  ["area", ["a", "b"], "b"],
  ["bars", ["a", "b"], "b"],
  ["grouped-bars", ["a", "b"], "b"],
  ["line", ["a", "b"], "b", part("bars")],
  ["radar", ["a", "b"], "b"],
  ["pie", ["a"], "a"],
  ["pie", ["a", "b"], "b"],
  ["donut", ["a"], "a"],
  ["funnel", ["a"], "a"],
  ["waterfall", ["a"], "a"],
  ["unit-chart", ["a"], "a"],
  [
    "two-point-rows",
    ["a", "b"],
    "b",
    (value) => (value.design = { variant: "dots" }),
  ],
  // Neither of the two ends.
  ["two-point-rows", ["a", "b", "c"], "c"],
  // A small line writes its first and its last value, also of a column that is not on y.
  ["table-with-small-charts", ["a", "b"], "b", trend(["a", "b"])],
  ["table-with-small-charts", ["a"], "c", trend(["a", "b", "c"])],
  [
    "line",
    ["a"],
    "c",
    (value) => (
      part("table-with-small-charts")(value),
      trend(["a", "b", "c"])(value)
    ),
  ],
];

test("a chart is refused without a value its form would show as a number", () => {
  for (const [form, y, column, edit] of MISDRAWN) {
    const name = `${form} ${y} without ${column}`;
    const [chart, found] = lacking(values(form, y, edit), column);
    assert.ok(chart === null, name);
    assert.equal(found.length, 1, name);
    assert.equal(found[0].severity, "error", name);
    assert.ok(found[0].message.endsWith(WRONG), name);
  }
});

test("one cell that cannot be used costs such a chart too, an empty one never does", () => {
  const cell = (column, value) => (rows) =>
    rows.map((row, at) => (at ? { ...row, [column]: value } : row));
  for (const [form, y, column, edit] of MISDRAWN) {
    const name = `${form} ${y}, one cell of ${column}`;
    const { chart } = loadChart(text(values(form, y, edit)));
    const at = chart.data.columns.findIndex(({ key }) => key === column);
    for (const value of Object.values(UNUSABLE)) {
      const after = moved(chart, cell(column, value));
      assert.ok(after.chart === null, name);
      assert.deepEqual(
        after.diagnostics.map((item) => [item.code, item.path, item.message]),
        [
          [
            "bad-cell",
            `data.table.columns[${at}].key`,
            WRONG_CELL.replace("cost", column),
          ],
        ],
        name,
      );
    }
    // An empty cell is the author's own: the chart is the one with that cell empty in its rows.
    const empty = moved(chart, cell(column, undefined));
    const own = values(form, y, edit);
    own.data.rows[1][at] = null;
    assert.deepEqual([empty.diagnostics, empty.gaps], [[], []], name);
    assert.deepEqual(
      empty.chart.data.rows,
      loadChart(text(own)).chart.data.rows,
      name,
    );
  }
  // A row that is left out for another reason takes its cell with it.
  const dated = (value) => {
    value.data.columns[0].type = "date";
    value.data.rows[0][0] = "2026-01-01";
    value.data.rows[1][0] = "2026-01-02";
  };
  const { chart } = loadChart(text(values("stacked-area", ["a", "b"], dated)));
  const gone = moved(chart, (rows) =>
    rows.map((row, at) =>
      at ? { ...row, x: UNUSABLE["an error"], b: UNUSABLE["an error"] } : row,
    ),
  );
  assert.equal(gone.chart.data.rows.length, 1);
  assert.deepEqual(gone.diagnostics, []);
});

test("every form is refused without a value until it is known to leave a gap", () => {
  assert.deepEqual([...MISSING_IS_A_GAP].sort(), [...GAPS].sort());
  const ready = perForm();
  const drawn = [];
  const single = [];
  for (const { id, buildable, card } of CHART_FORMS) {
    if (!buildable) {
      assert.ok(!GAPS.includes(id), id);
      continue;
    }
    // Cards and the driver tree have rules of their own.
    if (card || id === "driver-tree") continue;
    const value = structuredClone(ready.get(id));
    // Only the picture is judged here: nothing said, no rule, no order, and a table of plain numbers.
    for (const key of ["text", "emphasis", "panels", "steps", "table"])
      delete value[key];
    value.parts = [{ id: "chart", kind: "chart" }];
    // Beside its own value columns an open one, put first: two forms draw only the first. So the
    // form has a value left, and what is judged is what it makes of the missing ones. A link names
    // its end in `series`, which allows one value column.
    const y = [value.encoding.y].flat();
    if (["flow", "network"].includes(id)) single.push(id);
    else {
      value.data.columns.push({ key: "open", type: "number" });
      value.data.rows = value.data.rows.map((row) => [...row, 5]);
      value.encoding.y = ["open", ...y];
      delete value.encoding.series;
    }
    const { chart, diagnostics } = loadChart(text(value));
    assert.ok(chart, `${id}: ${text(diagnostics)}`);
    const after = moved(chart, (rows) => rows, { hidden: y });
    if (after.chart) drawn.push(id);
    else
      assert.ok(
        after.diagnostics.some(({ code }) => code === "column-not-readable"),
        id,
      );
  }
  assert.deepEqual(drawn.sort(), [...GAPS].sort());
  assert.ok(single.every((id) => !GAPS.includes(id)));
});

test("a chart with no value left is refused: its scale would be made up", () => {
  const ready = perForm();
  const plain = (id, more = []) => {
    const value = structuredClone(ready.get(id));
    for (const key of ["text", "emphasis", "panels", "steps", "table"])
      delete value[key];
    value.parts = [{ id: "chart", kind: "chart" }];
    const own = [value.encoding.y].flat()[0];
    value.data.columns.push({ key: "more", type: "number" });
    value.data.rows = value.data.rows.map((row) => [...row, 5]);
    value.encoding.y = [own, ...more];
    if (more.length > 0) delete value.encoding.series;
    const { chart, diagnostics } = loadChart(text(value));
    assert.ok(chart, `${id}: ${text(diagnostics)}`);
    const at = chart.data.columns.findIndex(({ key }) => key === own);
    return { chart, own, at, path: `data.table.columns[${at}].key` };
  };
  const all = (key, cell) => (rows) =>
    rows.map((row, at) => ({ ...row, [key]: cell(row[key], at) }));
  const errors = ({ chart, diagnostics }) => {
    assert.ok(chart === null);
    return diagnostics
      .filter(({ severity }) => severity === "error")
      .map(({ code, path, message }) => [code, path, message.endsWith(WRONG)]);
  };
  const bad = UNUSABLE["an error"];
  for (const id of GAPS.filter((form) => form !== "tree")) {
    const { chart, own, at, path } = plain(id);
    for (const more of [
      { hidden: [own] },
      { personOrigins: { [own]: "derived" } },
    ])
      assert.deepEqual(
        errors(moved(chart, (rows) => rows, more)),
        [["column-not-readable", path, true]],
        id,
      );
    assert.deepEqual(
      errors(
        moved(
          chart,
          all(own, () => bad),
        ),
      ),
      [["bad-cell", path, true]],
      id,
    );
    // Empty cells beside one that cannot be used are no values either.
    assert.deepEqual(
      errors(
        moved(
          chart,
          all(own, (_, row) => (row ? undefined : bad)),
        ),
      ),
      [["bad-cell", path, true]],
      id,
    );
    const one = moved(
      chart,
      all(own, (value, row) => (row ? bad : value)),
    );
    assert.ok(one.chart, `${id}: one value left`);
    assert.equal(one.chart.data.rows[1][at], null);
    const empty = moved(
      chart,
      all(own, () => undefined),
    );
    assert.ok(empty.chart, `${id}: really empty`);
    assert.deepEqual([empty.diagnostics, empty.gaps], [[], []], id);
    // No rows at all is not judged here.
    assert.ok(moved(chart, () => [], { hidden: [own] }).chart, id);
  }
  // A plain tree has a rule of its own: items without a value.
  const tree = plain("tree");
  assert.ok(moved(tree.chart, (rows) => rows, { hidden: [tree.own] }).chart);
  // These two draw the first value column alone: a second one is no value of the picture.
  for (const id of ["filled-map", "calendar"]) {
    const { chart, own, path } = plain(id, ["more"]);
    assert.deepEqual(
      errors(moved(chart, (rows) => rows, { hidden: [own] })),
      [["column-not-readable", path, true]],
      id,
    );
    assert.ok(moved(chart, (rows) => rows, { hidden: ["more"] }).chart, id);
  }
  // A part that draws one series has colours of its own, from that series alone.
  for (const id of ["filled-map", "calendar"]) {
    const narrowed = (series, edit) => {
      const value = chartSource(plain(id, ["more"]).chart);
      value.parts.push({ id: "p2", kind: "chart", series });
      edit?.(value);
      const { chart, diagnostics } = loadChart(text(value));
      assert.ok(chart, `${id}: ${text(diagnostics)}`);
      const key = edit ? chart.encoding.y[0] : series;
      const at = chart.data.columns.findIndex((column) => column.key === key);
      return { chart, key, path: `data.table.columns[${at}].key` };
    };
    // One of several value columns.
    const column = narrowed("more");
    for (const more of [
      { hidden: ["more"] },
      { personOrigins: { more: "derived" } },
    ])
      assert.deepEqual(
        errors(moved(column.chart, (rows) => rows, more)),
        [["column-not-readable", column.path, true]],
        id,
      );
    assert.deepEqual(
      errors(
        moved(
          column.chart,
          all("more", () => bad),
        ),
      ),
      [["bad-cell", column.path, true]],
      id,
    );
    for (const cell of [(value, row) => (row ? bad : value), () => undefined])
      assert.ok(moved(column.chart, all("more", cell)).chart, id);
    // The rows of one name in a series column: B has the second row alone.
    const rowsOf = narrowed("B", (value) => {
      value.encoding.y = value.encoding.y[0];
      value.encoding.series = "g";
      value.data.columns.push({ key: "g", type: "text" });
      value.data.rows = value.data.rows.map((row, at) => [
        ...row,
        at === 1 || at === 2 ? "B" : "A",
      ]);
    });
    const ofB = (second, third) =>
      moved(
        rowsOf.chart,
        all(rowsOf.key, (value, row) =>
          row === 1 ? second(value) : row === 2 ? third(value) : value,
        ),
      );
    const same = (value) => value;
    const gone = () => undefined;
    const broken = () => bad;
    for (const third of [broken, gone])
      assert.deepEqual(
        errors(ofB(broken, third)),
        [["bad-cell", rowsOf.path, true]],
        id,
      );
    assert.ok(ofB(broken, same).chart, `${id}: one value of B left`);
    assert.ok(ofB(gone, gone).chart, `${id}: B really empty`);
    // B has no row left, and a cell of A that cannot be used is none of B's.
    assert.ok(
      moved(rowsOf.chart, (rows) => rows.filter((row) => row.g === "A")).chart,
      `${id}: no row of B`,
    );
    const other = moved(
      rowsOf.chart,
      all(rowsOf.key, (value, row) =>
        row === 0 ? bad : row === 1 || row === 2 ? undefined : value,
      ),
    );
    assert.ok(other.chart, `${id}: a cell of A`);
    // Drawn as lines the same part has no colours to make up.
    const line = narrowed("more", (value) => {
      value.parts[1].form = "line";
    });
    assert.ok(
      moved(line.chart, (rows) => rows, { hidden: ["more"] }).chart,
      id,
    );
  }
  // Of a series column a calendar draws the first series alone; a map draws them all.
  const grouped = (id) => {
    const value = chartSource(plain(id, ["more"]).chart);
    value.encoding.y = value.encoding.y[0];
    value.encoding.series = "g";
    value.data.columns.push({ key: "g", type: "text" });
    value.data.rows = value.data.rows
      .slice(0, 3)
      .map((row, at) => [...row, at === 2 ? "B" : "A"]);
    const { chart, diagnostics } = loadChart(text(value));
    assert.ok(chart, `${id}: ${text(diagnostics)}`);
    return chart;
  };
  const days = grouped("calendar");
  const [dayValue] = days.encoding.y;
  const dayAt = days.data.columns.findIndex(({ key }) => key === dayValue);
  const dayPath = `data.table.columns[${dayAt}].key`;
  const badIn = (...at) =>
    all(dayValue, (value, row) => (at.includes(row) ? bad : value));
  assert.deepEqual(errors(moved(days, badIn(0, 1))), [
    ["bad-cell", dayPath, true],
  ]);
  assert.ok(moved(days, badIn(0)).chart, "one value of A left");
  assert.ok(moved(days, badIn(2)).chart, "B is not drawn");
  const regions = grouped("filled-map");
  const ofA = all(regions.encoding.y[0], (value, row) =>
    row < 2 ? bad : value,
  );
  assert.ok(moved(regions, ofA).chart, "the map draws B");
  // The first series is really empty: it is still the first one.
  const emptyA = all(dayValue, (value, row) => (row < 2 ? undefined : bad));
  assert.ok(moved(days, emptyA).chart, "A really empty");
  // Without the day of its first row A comes second: B is drawn and judged.
  const bFirst = (x) => (rows) =>
    badIn(1)([rows[0], rows[2], rows[1]]).map((row, at) =>
      at === 0 ? { ...row, [days.encoding.x]: x ?? row[days.encoding.x] } : row,
    );
  assert.ok(moved(days, bFirst(null)).chart, "A first");
  assert.deepEqual(errors(moved(days, bFirst(bad))), [
    ["bad-cell", dayPath, true],
  ]);
  // One error for each column: one closed, one with nothing usable.
  const two = loadChart(text(values("line", ["a", "b"]))).chart;
  assert.deepEqual(
    errors(
      moved(
        two,
        all("b", () => bad),
        { hidden: ["a"] },
      ),
    ),
    [
      ["column-not-readable", "data.table.columns[2].key", true],
      ["bad-cell", "data.table.columns[3].key", true],
    ],
  );
  // A row that leaves takes its cell with it: the one that stays is really empty.
  const dated = loadChart(
    text(
      values("line", ["a"], (v) => {
        v.data.columns[0].type = "date";
        v.data.rows[0][0] = "2026-01-01";
        v.data.rows[1][0] = "2026-01-02";
      }),
    ),
  ).chart;
  const stays = moved(dated, (rows) =>
    rows.map((row, at) =>
      at ? { ...row, a: undefined } : { ...row, x: bad, a: bad },
    ),
  );
  assert.equal(stays.chart.data.rows.length, 1);
  const left = moved(
    dated,
    (rows) =>
      rows.map((row, at) =>
        at ? { ...row, a: undefined } : { ...row, x: bad },
      ),
    { personOrigins: { a: "derived" } },
  );
  assert.equal(left.chart.data.rows.length, 1);
  // A worked-out column that holds a value keeps the chart.
  const worked = loadChart(text(values("line", ["a", "w"]))).chart;
  assert.ok(moved(worked, (rows) => rows, { hidden: ["a"] }).chart);
});

test("a chart is drawn without a value that stands alone", () => {
  const cases = [
    ["line", ["a", "b"], "b"],
    ["line", ["a", "b"], "b", nulls("gap")],
    ["line", ["a", "b"], "b", nulls("connect")],
    ["heat-grid", ["a", "b"], "b"],
    ["key-figure", ["a", "b"], "b"],
    ["strip", ["a", "b"], "b"],
    ["table-with-small-charts", ["a", "b"], "b"],
    // The table has no small line over it, or loses only the grey line behind it.
    ["table-with-small-charts", ["a", "b"], "c", trend(["a", "b"])],
    [
      "table-with-small-charts",
      ["a", "b"],
      "c",
      trend(["a", "b"], { compare: ["a", "c"] }),
    ],
    // A column the stack does not use.
    ["stacked-bars", ["a", "b"], "c"],
  ];
  for (const [form, y, column, edit] of cases) {
    const name = `${form} ${y} without ${column}`;
    const [chart, found] = lacking(values(form, y, edit), column);
    assert.ok(chart, name);
    assert.deepEqual(
      found.map(({ severity }) => severity),
      ["warning"],
      name,
    );
    assert.ok(!found[0].message.includes("Without it"), name);
  }
});

/** `a`, `b` and `c` are values of two rows each, `c` the largest; `w` is worked out from `d`. */
const several = (form, edit) =>
  values(form, ["a", "b", "c"], (value) => {
    value.data.rows = [
      ["A", "P", 10, 20, 40, 3],
      ["B", "Q", 11, 25, 70, 4],
    ];
    value.marks = [
      { id: "line", kind: "reference-line", value: 30, label: "Goal" },
    ];
    edit?.(value);
  });
const says = (name) => (v) => (v.text = { headline: { text: `{${name}}` } });
const figure = (name, series) => (v) =>
  v.parts.push({
    id: "f",
    kind: "figure",
    value: name,
    ...(series ? { series } : {}),
  });
const ruled = (rule) => (v) => (v.emphasis = { mode: "rule", rule });
/** What is left of `several` without one column: `WRONG`, or the chart. */
const leftBy = (value, column) => {
  const [chart, found] = lacking(value, column);
  assert.equal(found.length, 1, column);
  if (chart) return chart;
  assert.ok(found[0].message.endsWith(WRONG), found[0].message);
  return WRONG;
};

test("a chart is refused without a value column when it says anything worked out from its values", () => {
  for (const [name, edit] of [
    ["the largest part", says("contributor.name")],
    ["its share", says("contributor.share")],
    ["the average", says("average.last")],
    ["the highest", says("highest.name")],
    ["the lowest", says("lowest.value")],
    ["the gain", says("gain.name")],
    ["how many are below", says("below.count")],
    ["a figure", figure("contributor")],
    ["a figure of how many are below", figure("below-count")],
    ["a rule", ruled("highest-last")],
    ["a rule for one point", ruled("largest")],
    [
      "the order of the panels",
      (v) => (v.panels = { order: "highest-last-first" }),
    ],
    [
      "the title of a panel drawn by a column",
      (v) => (v.panels = { by: "s", title: "{highest.name}" }),
    ],
    [
      "a rule of a step",
      (v) =>
        (v.steps = [
          {
            id: "one",
            state: { emphasis: { mode: "rule", rule: "highest-last" } },
          },
        ]),
    ],
    [
      "a text of the sheet",
      (v) => v.parts.push({ id: "t", kind: "text", text: "{average.last}" }),
    ],
    [
      "the description",
      (v) => (v.text = { description: { text: "{gap.text}" } }),
    ],
    // Rounded to the decimals of the values.
    ["the value of the line", says("reference.value")],
    ["the latest of the first", says("latest.value")],
    ["a figure of the first", figure("latest")],
    [
      "panels that name their own value",
      (v) => (v.panels = { title: "{panel.name} {latest.value}" }),
    ],
    [
      "the order of the panels of a step",
      (v) =>
        (v.steps = [
          { id: "one", state: { panels: { order: "lowest-last-first" } } },
        ]),
    ],
    [
      "the title of the panels of a step",
      (v) =>
        (v.steps = [
          { id: "one", state: { panels: { title: "{latest.value}" } } },
        ]),
    ],
  ])
    for (const column of ["a", "b", "c"])
      assert.equal(
        leftBy(several("line", edit), column),
        WRONG,
        `${name} without ${column}`,
      );
  // A single value column: nothing is below the line because nothing is there.
  assert.equal(
    leftBy(
      several("line", (v) => {
        v.encoding.y = "a";
        says("below.count")(v);
      }),
      "a",
    ),
    WRONG,
  );
});

test("a chart that says nothing worked out is drawn without a value column", () => {
  for (const [name, edit, column] of [
    ["nothing said", undefined, "c"],
    ["the number of series", says("series.count"), "c"],
    ["the name of the line", says("reference.label"), "c"],
    ["a pick", (v) => (v.emphasis = { mode: "pick", pick: "a" }), "c"],
    ["the pick", (v) => (v.emphasis = { mode: "pick", pick: "c" }), "c"],
    ["panels in the order of the data", (v) => (v.panels = {}), "c"],
    [
      "panels that name their own",
      (v) => (v.panels = { title: "Region {panel.name}" }),
      "c",
    ],
    [
      "a text that is switched off",
      (v) =>
        (v.text = { headline: { text: "{contributor.name}", show: false } }),
      "c",
    ],
  ])
    assert.notEqual(leftBy(several("line", edit), column), WRONG, name);
});

test("only a figure that names another, open value column stays when one is closed", () => {
  const of = ["latest", "change", "peak", "total", "low"];
  for (const name of FIGURE_VALUES) {
    const one = SERIES_FIGURE_VALUES.includes(name);
    // The closed values have more decimals than the others: the number stays, its zeros may not.
    const value = several("line", (v) => {
      v.data.rows[1][4] = 70.25;
      figure(name, one ? "a" : undefined)(v);
    });
    const before = loadChart(text(value)).chart;
    const after = leftBy(value, "c");
    if (!of.includes(name)) {
      assert.equal(after, WRONG, name);
      continue;
    }
    assert.notEqual(after, WRONG, name);
    const [was, is] = [before, after].map((chart) =>
      chartFigure(chart, name, { series: "a" }),
    );
    assert.ok(Number(is.value) > 0, `${name}: ${is.value}`);
    assert.equal(Number(is.value), Number(was.value), name);
    assert.equal(is.label.replace(/\.00/g, ""), was.label.replace(/\.00/g, ""));
    // Of the closed one, of the first, and beside a second closed one it names.
    assert.equal(leftBy(several("line", figure(name, "c")), "c"), WRONG, name);
    assert.equal(leftBy(several("line", figure(name)), "c"), WRONG, name);
    const [both] = lacking(several("line", figure(name, "a")), "c", {
      hidden: ["a", "c"],
    });
    assert.equal(both, null, name);
  }
  // Why not the distance to the line: without the decimals of the other column it is rounded.
  const gap = (last) => {
    const { chart } = loadChart(
      text(
        several("line", (v) => {
          v.marks[0].value = 30.25;
          v.data.rows[1][4] = last;
        }),
      ),
    );
    return chartFigure(chart, "gap", { series: "a" }).value;
  };
  assert.notEqual(gap(70.25), gap(70));
});

test("every placeholder is refused without a value column, but the plain ones", () => {
  const drawn = (names, edit) =>
    names.filter((name) => leftBy(several("line", edit(name)), "c") !== WRONG);
  const plain = ["series.count", "reference.label"];
  // The names of a driver tree, whose own rule refuses it first, count as worked out here too.
  assert.deepEqual(drawn(CHART_PLACEHOLDERS, says), plain);
  assert.deepEqual(
    drawn(PANEL_PLACEHOLDERS, (name) => (v) => {
      v.panels = { title: `{${name}}` };
    }),
    [...plain, "panel.name"],
  );
});

test("what a chart says is refused whatever its rows hold", () => {
  const rows = (...cells) => cells.map(([x, s, ...rest]) => [x, s, ...rest, 1]);
  const first = (v) => (v.encoding.y = ["c", "a", "b"]);
  const late = rows(
    ["P", "A", null, null, 10],
    ["Q", "A", null, null, 40],
    ["R", "A", 5, 6, 70],
  );
  const early = rows(
    ["P", "A", 5, 6, 10],
    ["Q", "A", null, null, 40],
    ["R", "A", null, null, 70],
  );
  for (const [name, data, edit] of [
    ["a gain, the others only in the last row", late, says("gain.name")],
    ["its value", late, says("gain.value")],
    ["a gain, the others only in the first row", early, says("gain.name")],
    ["a rule, the others only in the last row", late, ruled("largest-change")],
    [
      "a panel title, the others only in the panel's first row",
      [...early, ["S", "B", 1, 2, 3, 1], ["T", "B", 1, 2, 3, 1]],
      (v) => (v.panels = { by: "s", title: "{gain.name}" }),
    ],
    [
      "where the largest is, the others only in the last row",
      rows(
        ["P", "A", null, null, 90],
        ["Q", "A", null, null, 40],
        ["R", "A", 5, 6, 7],
      ),
      says("largest.at"),
    ],
    [
      "where the largest is, the first and the last of one name",
      rows(["P", "A", 1, 1, 1], ["Q", "A", 9, 2, 3], ["P", "A", 1, 1, 70]),
      says("largest.at"),
    ],
    [
      "the latest of the first, which ends earlier",
      rows(["P", "A", 1, 1, 5], ["Q", "A", 2, 2, null]),
      (v) => (first(v), says("latest.at")(v)),
    ],
    [
      "since when the first changed, which starts later",
      rows(["P", "A", 1, 1, null], ["Q", "A", 2, 2, 5], ["R", "A", 2, 2, 9]),
      (v) => (first(v), says("change.from")(v)),
    ],
  ])
    assert.equal(
      leftBy(
        several("line", (v) => {
          v.data.rows = data;
          edit(v);
        }),
        "c",
      ),
      WRONG,
      name,
    );
  // An order of two panels, with one small closed value among many others.
  for (const count of [3, 8, 12, 20]) {
    const open = Array.from({ length: count }, (_, at) => `k${at}`);
    const value = values("line", [...open, "a"], (v) => {
      v.data.columns = [
        { key: "x", type: "text" },
        { key: "s", type: "text" },
        ...[...open, "a"].map((key) => ({ key, type: "number" })),
      ];
      v.data.rows = [
        ["Q1", "P1", ...open.map(() => 100), 1],
        ["Q1", "P2", ...open.map(() => 1), 1_000_000],
      ];
      v.panels = { by: "s", order: "highest-last-first" };
    });
    assert.equal(leftBy(value, "a"), WRONG, `${count} open columns`);
  }
});

test("one cell of several value columns that cannot be used is a counted gap in a line", () => {
  const bad = (rows) =>
    rows.map((row, at) => (at ? { ...row, c: UNUSABLE["an error"] } : row));
  const gaps = [{ column: "c", reason: "not-usable", count: 1 }];
  for (const [form, edit] of [
    ["line", (v) => (v.marks = [])],
    ["line", says("contributor.name")],
    ["line", says("average.last")],
    ["line", ruled("highest-last")],
    ["line", (v) => (v.panels = { order: "highest-last-first" })],
  ]) {
    const { chart } = loadChart(text(several(form, edit)));
    const after = moved(chart, bad);
    assert.ok(after.chart, form);
    assert.equal(after.chart.data.rows[1][4], null);
    assert.deepEqual([after.diagnostics, after.gaps], [[], gaps]);
  }
});

test("without one column, whatever a chart still says it says as before", () => {
  // Every way to read the chart outside its picture, and the column a value of the data stands in.
  const told = (chart) => {
    const { columns } = chart.data;
    const said = new Map();
    const lines = chartDataCsv(chart)
      .split("\r\n")
      .map((line) => line.split(","));
    const table = chartDataTable(chart).rows;
    for (const [at, { key }] of columns.entries()) {
      said.set(`csv ${key}`, text(lines.map((line) => line[at])));
      said.set(`table ${key}`, text(table.map((row) => row[at])));
    }
    const values = computeChartValues(chart);
    for (const item of [chart.text.headline, ...chart.parts])
      if (item?.text) {
        const { text: words, unresolved } = fillChartText(item.text, values);
        said.set(item.text, unresolved.length > 0 ? null : words);
      }
    for (const { kind, value, series } of chart.parts)
      if (kind === "figure") {
        const shown = chartFigure(chart, value, { values, series });
        said.set(
          `figure ${value} ${series}`,
          shown.value === null ? null : text([shown.value, shown.label]),
        );
      }
    if (chart.emphasis.mode === "rule")
      said.set(
        "emphasis",
        values.emphasis.keys.length > 0 ? text(values.emphasis.keys) : null,
      );
    return said;
  };
  const edits = [
    ["plain", undefined],
    ...CHART_PLACEHOLDERS.map((name) => [name, says(name)]),
    ...FIGURE_VALUES.flatMap((name) =>
      (SERIES_FIGURE_VALUES.includes(name)
        ? [undefined, "a", "c"]
        : [undefined]
      ).map((series) => [`figure ${name} ${series}`, figure(name, series)]),
    ),
    ...EMPHASIS_RULES.filter((rule) => !TREE_RULES.includes(rule)).map(
      (rule) => [`rule ${rule}`, ruled(rule)],
    ),
  ];
  const forms = CHART_FORMS.filter(
    ({ id, buildable, card }) => buildable && !card && !isTreeForm(id),
  ).map(({ id }) => id);
  const wide = ["line", "grouped-bars", "stacked-bars", "heat-grid"];
  const count = { drawn: 0, refused: 0 };
  const seen = new Set();
  for (const form of forms)
    for (const [name, edit] of wide.includes(form) ? edits : edits.slice(0, 1))
      for (const lines of [true, false]) {
        const value = several(form, (v) => {
          if (!lines) v.marks = [];
          edit?.(v);
        });
        const { chart: whole } = loadChart(text(value));
        if (!whole) continue;
        seen.add(form);
        const before = told(whole);
        for (const column of ["x", "s", "a", "b", "c", "d"]) {
          const at = `${form}, ${name}, without ${column}`;
          const [chart] = lacking(value, column);
          count[chart ? "drawn" : "refused"] += 1;
          if (!chart) continue;
          for (const [what, said] of told(chart)) {
            if (what === `csv ${column}` || what === `table ${column}`)
              continue;
            if (said !== null)
              assert.equal(said, before.get(what), `${at}: ${what}`);
          }
        }
      }
  assert.ok(seen.size > 15, `${seen.size} forms`);
  for (const form of wide) assert.ok(seen.has(form), form);
  assert.ok(count.drawn > 300 && count.refused > 300, text(count));
});

test("a driver tree without a column only another formula reads is refused with one sentence", () => {
  const tree = (edit) => {
    const value = {
      chart: 1,
      title: "Tree",
      form: "driver-tree",
      data: {
        columns: [
          { key: "item", type: "text" },
          { key: "under", type: "text" },
          { key: "now", type: "number" },
          { key: "cost", type: "number" },
          { key: "m", type: "number", formula: "{now} - {cost}" },
        ],
        rows: [
          ["Top", "", null, null],
          ["Left", "Top", 1, 1],
          ["Right", "Top", 2, 1],
        ],
      },
      encoding: { x: "item", y: "now" },
      tree: { parent: "under" },
      parts: [{ id: "chart", kind: "chart" }],
    };
    edit(value);
    return value;
  };
  for (const [name, edit] of [
    ["a target", (v) => (v.marks = [{ id: "g", kind: "target", column: "m" }])],
    ["design", (v) => (v.design = { comparison: { key: "m" } })],
    ["nothing", () => {}],
  ])
    for (const more of [
      { hidden: ["cost"] },
      { personOrigins: { cost: "derived" } },
    ]) {
      const { chart, diagnostics } = loadChart(text(tree(edit)));
      assert.ok(chart, `${name}: ${text(diagnostics)}`);
      const after = moved(chart, undefined, more);
      assert.equal(after.chart, null, name);
      assert.deepEqual(
        codes(after.diagnostics),
        [["column-not-readable", "error", "data.table.columns[3].key"]],
        name,
      );
      assert.ok(after.diagnostics[0].message.endsWith(WRONG), name);
    }
});

test("what is wrong with thousands of rows is said once for each column and reason", () => {
  const keys = Array.from({ length: 20 }, (_, at) => `c${at}`);
  const tree = (y, operator) => {
    const value = {
      chart: 1,
      title: "Tree",
      form: "driver-tree",
      data: {
        columns: [
          { key: "item", type: "text" },
          { key: "under", type: "text" },
          { key: "op", type: "text" },
          ...keys.map((key) => ({ key, type: "number" })),
          {
            key: "m",
            type: "number",
            formula: keys.map((key) => `{${key}}`).join(" + "),
          },
        ],
        rows: [
          ["Top", "", "", ...keys.map(() => 1)],
          ["A", "Top", "+", ...keys.map(() => 1)],
        ],
      },
      encoding: { x: "item", y },
      tree: { parent: "under", ...(operator ? { operator: "op" } : {}) },
      parts: [{ id: "chart", kind: "chart" }],
    };
    if (y !== "m") value.data.columns.pop();
    const { chart, diagnostics } = loadChart(text(value));
    assert.ok(chart, text(diagnostics));
    return chart;
  };
  const bad = UNUSABLE["an error"];
  const all = (edit) => () =>
    Array.from({ length: CHART_LIMITS.rows }, (_, at) => ({
      item: at ? `I${at}` : "Top",
      ...(at ? { under: "Top" } : {}),
      ...edit(at),
    }));
  const cells = (value) => Object.fromEntries(keys.map((key) => [key, value]));
  const bounded = (after, most, pattern) => {
    assert.equal(after.chart, null);
    assert.equal(after.diagnostics.length, most);
    assert.ok(text(after.diagnostics).length < 500 * most);
    for (const { message } of after.diagnostics) assert.match(message, pattern);
  };
  // Under a formula: one for each column.
  bounded(
    moved(
      tree("m"),
      all(() => cells(bad)),
    ),
    20,
    /^The value of “Top” and 4,999 more rows cannot be read from the table column `c\d+`/,
  );
  // An item with items below it, two items a branch.
  bounded(
    moved(
      tree("c0"),
      all((at) => ({
        under: at > 2500 ? `I${at - 2500}` : at ? "Top" : undefined,
        c0: bad,
      })),
    ),
    1,
    /^The value of “Top” and 2,499 more rows cannot be read from the table column `c0`/,
  );
  // An operator, a parent, a name.
  bounded(
    moved(
      tree("c0", true),
      all((at) => ({ c0: 1, op: at ? bad : undefined })),
    ),
    1,
    /^The operator of “I1” and 4,998 more rows cannot be read/,
  );
  bounded(
    moved(
      tree("c0"),
      all((at) => ({ c0: 1, under: at ? bad : undefined })),
    ),
    1,
    /gives no usable parent for “I1” and 4,998 more rows\./,
  );
  bounded(
    moved(
      tree("c0"),
      all((at) => ({ c0: 1, item: at ? `I${Math.ceil(at / 2)}` : "Top" })),
    ),
    1,
    /^The item “I1” is named twice .* The same is true of 2,498 more names\./,
  );
  // An inline chart a table cannot hold.
  const inline = loadChart(CHART_STARTERS["chart-only"]).chart;
  const row = inline.data.rows[0].map((cell) =>
    typeof cell === "number" ? -0 : cell,
  );
  const { diagnostics } = tableFormOf(
    { ...inline, data: { ...inline.data, rows: Array(5000).fill(row) } },
    { ref: REF },
  );
  assert.ok(diagnostics.length > 0 && diagnostics.length <= row.length);
  assert.ok(
    diagnostics[0].message.endsWith("The same is true of 4,999 more rows."),
  );
});

test("the largest chart is drawn with every value column but one closed, thirty steps and panels", () => {
  const keys = Array.from({ length: 48 }, (_, at) => `c${at}`);
  const large = (title) => ({
    chart: 1,
    title: "Large",
    form: "line",
    data: {
      columns: [
        { key: "x", type: "text" },
        ...keys.map((key) => ({ key, type: "number" })),
      ],
      rows: [["r", ...keys.map(() => 1)]],
    },
    encoding: { x: "x", y: keys },
    text: { headline: { text: "{series.count}" } },
    steps: Array.from({ length: CHART_LIMITS.steps ?? 30 }, (_, at) => ({
      id: `s${at}`,
      state: {
        emphasis: { mode: "pick", pick: keys[at] },
        panels: { title },
      },
    })),
    parts: [{ id: "chart", kind: "chart" }],
  });
  const rows = Array.from({ length: CHART_LIMITS.rows }, (_, at) => ({
    x: `r${at}`,
    ...Object.fromEntries(keys.map((key, n) => [key, at + n])),
  }));
  const without = (title) => {
    const { chart, diagnostics } = loadChart(text(large(title)));
    assert.ok(chart, text(diagnostics));
    return moved(chart, () => rows, { hidden: keys.slice(1) });
  };
  assert.ok(without("{panel.name}").chart);
  // With a value in the titles, each closed column is refused.
  const { chart, diagnostics } = without("{latest.value}");
  // Not `equal`: printing a chart of this size takes a while.
  assert.ok(chart === null);
  assert.equal(diagnostics.length, keys.length - 1);
  for (const { message } of diagnostics) assert.ok(message.endsWith(WRONG));
});

test("a share is refused where the first and the last row give none", () => {
  for (const [name, rows] of [
    [
      "the ends are zero",
      [
        ["A", "P", 0, 0, 0, 1],
        ["B", "P", 50, 30, 120, 1],
        ["C", "P", 0, 0, 0, 1],
      ],
    ],
    [
      "the first is negative",
      [
        ["A", "P", -5, 1, 1, 1],
        ["B", "P", 50, 30, 120, 1],
        ["C", "P", 1, 1, 1, 1],
      ],
    ],
  ])
    for (const [where, edit] of [
      ["text", says("contributor.share")],
      [
        "panel title",
        (v) => (v.panels = { by: "s", title: "{contributor.share}" }),
      ],
    ])
      assert.equal(
        leftBy(
          several("line", (value) => {
            value.data.rows = rows;
            edit(value);
          }),
          "c",
        ),
        WRONG,
        `${name}, ${where}`,
      );
});

/** A line chart of `count` value columns, 5,000 rows and as many panels, without the columns `hidden`. */
const manyPanels = (count, hidden, panels) => {
  const keys = Array.from({ length: count }, (_, at) => `c${at}`);
  const { chart, diagnostics } = loadChart(
    text({
      chart: 1,
      title: "Panels",
      form: "line",
      data: {
        columns: [
          { key: "x", type: "text" },
          { key: "p", type: "text" },
          ...keys.map((key) => ({ key, type: "number" })),
        ],
        rows: [["r", "p", ...keys.map(() => 1)]],
      },
      encoding: { x: "x", y: keys },
      panels: { by: "p", ...panels },
      parts: [{ id: "chart", kind: "chart" }],
    }),
  );
  assert.ok(chart, text(diagnostics));
  const rows = Array.from({ length: CHART_LIMITS.rows }, (_, at) => ({
    x: `r${at}`,
    p: `p${at}`,
    ...Object.fromEntries(keys.map((key, n) => [key, at + n])),
  }));
  return moved(chart, () => rows, { hidden: hidden ?? keys });
};

test("a chart with a panel for each of 5,000 rows and 47 value columns is answered", () => {
  assert.ok(manyPanels(47, ["c0"]).chart);
  const ordered = manyPanels(47, ["c0"], { order: "highest-last-first" });
  // Not `equal`: a failure would print the whole chart, for minutes.
  assert.ok(ordered.chart === null);
  assert.ok(ordered.diagnostics[0].message.endsWith(WRONG));
});

test("5,000 panels with a value in their title are refused without one or all value columns", () => {
  const title = "{panel.name} {latest.at}";
  for (const hidden of [["c9"], undefined]) {
    const { chart, diagnostics } = manyPanels(10, hidden, { title });
    assert.ok(chart === null);
    assert.equal(diagnostics.length, hidden?.length ?? 10);
    for (const item of diagnostics) {
      assert.equal(item.code, "column-not-readable");
      assert.ok(item.message.endsWith(WRONG), item.message);
    }
  }
});

test("a column that names the marks and is a value too is refused once, for the names", () => {
  const stack = values("stacked-bars", ["a", "w"], (value) => {
    value.data.columns.push({ key: "n", type: "number", formula: "{d} + 1" });
    value.encoding.x = "n";
  });
  const [chart, found] = lacking(stack, "d");
  assert.equal(chart, null);
  assert.equal(found.length, 1);
  assert.ok(found[0].message.endsWith(UNTOLD), found[0].message);
});

test("a closed column counts as closed where its cells look empty and carry no mark", () => {
  const bare = (column) => (rows) =>
    rows.map(({ [column]: _gone, ...row }) => row);
  const stack = values("stacked-bars", ["a", "b"]);
  for (const [column, ending] of [
    ["x", UNTOLD],
    ["b", WRONG],
  ]) {
    for (const more of [{ closedLinks: [column] }, { hidden: [column] }]) {
      const [chart, found] = lacking(stack, column, more, bare(column));
      assert.equal(chart, null, column);
      assert.ok(found[0].message.endsWith(ending), column);
      // Only a table without rows has nothing to hide.
      const [, none] = lacking(stack, column, more, () => []);
      assert.deepEqual(
        none.map(({ severity }) => severity),
        ["warning"],
      );
    }
    // Worked out from names and empty for everyone: nothing is missing.
    const derived = { personOrigins: { [column]: "derived" } };
    const [drawn] = lacking(stack, column, derived, bare(column));
    assert.ok(drawn, column);
  }
  // A link column, as the rows API answers it: no mark, no cell.
  const link = read("link", "text", [undefined, undefined], {
    ...PLAIN,
    closedLinks: ["value"],
  });
  assert.equal(link.rows, null);
  assert.ok(link.diagnostics[0].message.endsWith(UNTOLD));
});

test("a card is refused without the names of its rows, and drawn without a value", () => {
  let labels = 0;
  let values = 0;
  for (const [name, body] of Object.entries(CHART_CARD_STARTERS)) {
    const { chart } = loadChart(body);
    const names = new Set(chart.measures.map((item) => item.labels));
    for (const [at, { key, type, formula }] of chart.data.columns.entries()) {
      if (formula || type === "date") continue;
      const after = moved(chart, (rows) => rows, { hidden: [key] });
      const path = `data.table.columns[${at}].key`;
      const found = after.diagnostics.filter((item) => item.path === path);
      const want = names.has(key) ? "error" : "warning";
      assert.deepEqual(
        codes(found),
        [["column-not-readable", want, path]],
        `${name} ${key}`,
      );
      assert.equal(after.chart === null, names.has(key), `${name} ${key}`);
      if (names.has(key)) labels += 1;
      else values += 1;
    }
  }
  assert.ok(labels > 0 && values > 0, `${labels} names, ${values} values`);
});

test("a link as it is stored is a gap: its name never comes out", () => {
  const secret = { id: "1", t: "Secret", p: true };
  const result = read(
    "link",
    "text",
    [[secret], [{ t: "Secret" }], [{ id: "2", text: "Berlin" }, secret]],
    PLAIN,
  );
  assert.deepEqual(result.values, ["", "", ""]);
  assert.deepEqual(result.gaps, [
    { column: "value", reason: "not-usable", count: 3 },
  ]);
  assert.ok(!text(result).includes("Secret"));
});

test("values alone never take the chart away: a gap each, and one warning when none fits", () => {
  const at = "data.table.columns[0].type";
  const numbers = {
    ...PLAIN,
    linkedColumns: { value: { type: "number", many: true } },
  };
  const gaps = (count) => [{ column: "value", reason: "not-usable", count }];
  const one = read("lookup", "number", [[4], [1, 2], [true], []], numbers);
  assert.deepEqual(one.values, [4, null, null, null]);
  assert.deepEqual(one.gaps, gaps(2));
  assert.deepEqual(one.diagnostics, []);

  const none = read("formula", "number", ["n/a", null, "n/a"], PLAIN);
  assert.deepEqual(none.values, [null, null, null]);
  assert.deepEqual(none.gaps, gaps(2));
  assert.deepEqual(codes(none.diagnostics), [
    ["bad-column-type", "warning", at],
  ]);
  assert.match(none.diagnostics[0].message, /holds no number in any row/);
  assert.deepEqual(read("formula", "number", [null], PLAIN).diagnostics, []);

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
      const dates = read(from, "date", [cell, null], PLAIN);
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
      assert.deepEqual(
        read(from, "date", [cell, "2026"], PLAIN).diagnostics,
        [],
      );
    }
  // A plain column may hold anything: the rows left out say enough.
  assert.deepEqual(read("text", "date", ["n/a"]).diagnostics, []);
  assert.deepEqual(read("number", "date", [4.5]).diagnostics, []);
});

test("a lookup is refused by the type it shows, whatever its rows hold", () => {
  const as = (linked, type, cells) =>
    read("lookup", type, cells, {
      ...PLAIN,
      linkedColumns: { value: { type: linked } },
    });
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
  assert.deepEqual(read("lookup", "number", [[4]], PLAIN).values, [4]);
});

test("a chart keeps its place when the only row that fits is deleted and an empty one stays", () => {
  const value = source((v) => {
    v.emphasis = { mode: "pick", pick: "Nowhere" };
    v.data.table.columns.pop();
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
  const before = resolveChart(text(value), {
    table,
    rows,
    personOrigins: { orders: "none" },
  });
  assert.deepEqual(codes(before.diagnostics), [emphasis]);
  const after = (orders) =>
    resolveChart(text(value), {
      table,
      rows: asRows([{ month: "2026-02", region: "North", orders }]),
      personOrigins: { orders: "none" },
    });
  const empty = after(undefined);
  assert.deepEqual(empty.chart.data.rows, [["2026-02", "North", null]]);
  assert.deepEqual(codes(empty.diagnostics), [emphasis]);
  // With no value left but a cell that cannot be used there is no scale to draw it on.
  const none = after("n/a");
  assert.equal(none.chart, null);
  assert.deepEqual(codes(none.diagnostics), [
    ["bad-cell", "error", "data.table.columns[2].key"],
    ["bad-column-type", "warning", "data.table.columns[2].type"],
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
      personOrigins: { orders: "none" },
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

test("a whole ID becomes a name where the column can show a person, and nowhere else", async () => {
  const other = PERSON.replace("0b9b", "ffff");
  const people = { [PERSON]: "Ada" };
  const person = { people, personOrigins: { value: "person" } };
  const cells = [PERSON, other, PERSON.toUpperCase(), `Owner ${other}`, "Open"];
  const gaps = (count) => [{ column: "value", reason: "not-usable", count }];
  for (const from of ["formula", "rollup", "lookup"]) {
    const result = read(from, "text", cells, person);
    // A whole ID without a name is a gap. Other text stays as it is.
    assert.deepEqual(
      result.values,
      ["Ada", "", "Ada", `Owner ${other}`, "Open"],
      from,
    );
    assert.deepEqual(result.gaps, gaps(1));
    assert.deepEqual(result.diagnostics, []);
  }
  assert.deepEqual(read("formula", "text", [[PERSON, "Open"]], person).values, [
    "Ada; Open",
  ]);
  // One of several without a name: the cell would read as a complete list.
  const list = read("rollup", "text", [[PERSON, other]], person);
  assert.deepEqual(list.values, [""]);
  assert.deepEqual(list.gaps, gaps(1));
  // The name of a linked row may be such a formula.
  const links = read(
    "link",
    "text",
    [PERSON, other, "Open"].map((name) => [{ id: "1", text: name }]),
    person,
  );
  assert.deepEqual(links.values, ["Ada", "", "Open"]);
  assert.deepEqual(links.gaps, gaps(1));
  // "none": the value as it is, also when it looks like an ID. A text column need not say it.
  for (const [none, types] of [
    [{ people }, ["text"]],
    [{ people, ...PLAIN }, ["text", "formula", "rollup", "lookup"]],
  ])
    for (const from of types) {
      const result = read(from, "text", cells, none);
      assert.deepEqual(result.values, cells, from);
      assert.deepEqual(result.gaps, []);
    }
  // A person column, and a lookup of persons, never show an ID, whatever was said.
  for (const [from, more] of [
    ["person", {}],
    ["lookup", { ...PLAIN, linkedColumns: { value: { type: "person" } } }],
  ]) {
    const result = read(from, "text", [PERSON, other], { people, ...more });
    assert.deepEqual(result.values, ["Ada", ""], from);
  }
  // The server answers such a formula with the ID, and its definition says what it can show.
  const { rows, origins } = await answeredByServer([
    { owner: PERSON, second: other },
  ]);
  const [row] = rows;
  assert.equal(row.who, PERSON);
  assert.equal(row.team, `${PERSON} team`);
  assert.equal(row.both, `${PERSON} and ${other}`);
  assert.equal(row.loud, `${PERSON.toUpperCase()} TEAM`);
  assert.deepEqual(origins, {
    value: "none",
    who: "person",
    team: "derived",
    both: "derived",
    loud: "derived",
  });
  const shown = (key) =>
    read("formula", "text", [row[key]], {
      form: "histogram",
      people,
      personOrigins: { value: origins[key] },
    });
  assert.deepEqual(shown("who").values, ["Ada"]);
  for (const key of ["team", "both", "loud"]) {
    assert.deepEqual(shown(key).values, [""], key);
    assert.ok(!text(shown(key)).toLowerCase().includes(PERSON), key);
  }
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

test("what still refuses: a column, a view, a column left out for everyone, too many rows", () => {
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
    personOrigins: { region: "none" },
  });
  assert.equal(closed.rows, null);
  assert.deepEqual(codes(closed.diagnostics), [
    ["column-not-readable", "error", "data.table.columns[1].key"],
  ]);
  const removed = chartRowsFromTable({
    chart,
    table: whole,
    rows: asRows([row]),
    leftOut: ["region"],
  });
  assert.deepEqual(codes(removed.diagnostics), [
    ["column-not-readable", "error", "data.table.columns[1].key"],
  ]);
  assert.equal(removed.rows, null);
  const many = (n) =>
    chartRowsFromTable({
      chart,
      table: whole,
      rows: asRows(Array(n).fill(row)),
      personOrigins: { region: "none" },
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
function moved(chart, edit = (rows) => rows, more = {}) {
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
      ...more,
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

// ── Rows left out, and what became of the chart ───────────────────────────

/** A chart with formulas that read other rows, over a table whose second row has no usable month. */
const acrossRows = (rows, edit = () => {}) => {
  const columns = [
    { key: "month", type: "date" },
    { key: "n", type: "number" },
  ];
  const value = {
    chart: 1,
    title: "Across the rows",
    form: "line",
    data: {
      table: {
        ref: REF,
        columns: [
          ...columns,
          { key: "run", type: "number", formula: "RUNNING({n})" },
          { key: "before", type: "number", formula: "PREVIOUS({n})" },
          {
            key: "share",
            type: "number",
            formula: "{n} / SUM(ALLROWS({n})) * 100",
          },
          { key: "since", type: "number", formula: "{n} - FIRSTVALUE({n})" },
        ],
      },
    },
    encoding: { x: "month", y: "run" },
    parts: [{ id: "chart", kind: "chart" }],
  };
  edit(value);
  const from = {
    table: {
      columns: [
        { key: "month", type: "text" },
        { key: "n", type: "number" },
      ],
      views: [],
    },
    rows: asRows(rows),
  };
  return { ...resolveChart(text(value), from), source: text(value), from };
};

/** What a card shows of one column, month by month. */
const cardMeasure = (key) => ({
  id: key,
  label: key,
  series: key,
  labels: "month",
  noun: "months",
  normal: { low: 0, high: 50 },
});

test("formulas are worked out over every row, and then the rows without a place go", () => {
  const rows = [
    { month: "later", n: 10 },
    { month: "2026-02", n: 20 },
    { n: 30 },
    { month: "2026-04", n: 40 },
  ];
  const after = acrossRows(rows);
  // Run, before, share and since as the whole table gives them: the two rows gone still count.
  const drawn = [
    ["2026-02", 20, 30, 10, 20, 10],
    ["2026-04", 40, 100, 30, 40, 30],
  ];
  assert.deepEqual(after.chart.data.rows, drawn);
  assert.equal(after.state, "ready");
  assert.deepEqual(after.gaps, [
    { column: "month", reason: "no-date", count: 2 },
  ]);
  const made = chartRowsFromTable({
    ...after.from,
    chart: loadChartDefinition(after.source).chart,
  });
  assert.deepEqual(
    made.rows,
    drawn.map((row) => row.slice(0, 2)),
  );
  assert.deepEqual(made.worked, drawn);
  // A row that was deleted is gone from the totals too.
  assert.deepEqual(acrossRows(rows.slice(1)).chart.data.rows, [
    ["2026-02", 20, 20, null, 22.2222222222222, 0],
    ["2026-04", 40, 90, 30, 44.4444444444444, 20],
  ]);
  // The cards read the same rows.
  const card = acrossRows(rows, (v) => {
    Object.assign(v, {
      form: "trend-reference",
      measures: [cardMeasure("run")],
      parts: [{ id: "run-card", kind: "card", measure: "run" }],
    });
    delete v.encoding;
  });
  assert.deepEqual(card.chart?.data.rows, drawn, text(card.diagnostics));
});

test("worked-out values come from the reader of the table alone, never from a source or an option", () => {
  const { source: linked } = acrossRows([]);
  const rows = [["2026-02", 20]];
  const worked = [["2026-02", 20, 999, 999, 999, 999]];
  const value = JSON.parse(linked);
  const run = (chart) => chart.data.rows[0][2];
  assert.equal(run(loadWorkedChart(linked, { rows, worked }).chart), 999);
  for (const options of [
    { rows, worked },
    { rows, WORKED: worked },
  ])
    assert.equal(run(loadChart(linked, options).chart), 20);
  assert.throws(() => loadWorkedChart(linked, { rows, worked: [] }), TypeError);
  // In the text it is an unknown key, and a chart with its own rows works its own out.
  value.data.table.worked = worked;
  assert.deepEqual(codes(loadChart(text(value), { rows }).diagnostics), [
    ["unknown-prop", "error", "data.table.worked"],
  ]);
  const { columns } = value.data.table;
  const own = text({ ...value, data: { columns, rows } });
  assert.equal(run(loadWorkedChart(own, { rows, worked }).chart), 20);
});

test("neither a deleted parent nor a new row without a date takes the chart away", () => {
  const started = acrossRows([{ month: "2026-01", n: 1 }, { n: 5 }]);
  assert.deepEqual(started.chart.data.rows, [
    ["2026-01", 1, 1, null, 16.6666666666667, 0],
  ]);
  const tree = (rows) =>
    resolveChart(
      text({
        chart: 1,
        title: "Areas",
        form: "tree",
        data: {
          table: {
            ref: REF,
            columns: [
              { key: "item", type: "text" },
              { key: "under", type: "text" },
              { key: "n", type: "number" },
              { key: "run", type: "number", formula: "RUNNING({n})" },
            ],
          },
        },
        encoding: { x: "item", y: "run" },
        tree: { parent: "under" },
        parts: [{ id: "chart", kind: "chart" }],
      }),
      {
        table: {
          columns: [
            { key: "item", type: "text" },
            { key: "under", type: "text" },
            { key: "n", type: "number" },
          ],
          views: [],
        },
        rows: asRows(rows),
      },
    );
  const areas = [
    { item: "Top", n: 1 },
    { item: "Left", under: "Top", n: 2 },
    { item: "Below", under: "Left", n: 4 },
    { item: "Right", under: "Top", n: 8 },
  ];
  const whole = tree(areas);
  assert.deepEqual(
    whole.chart?.data.rows.map((row) => row[3]),
    [1, 3, 7, 15],
    text(whole.diagnostics),
  );
  // Left is deleted: its 2 is gone, Below has no place and still counts.
  const after = tree(areas.filter((row) => row.item !== "Left"));
  assert.deepEqual(after.chart.data.rows, [
    ["Top", "", 1, 1],
    ["Right", "Top", 8, 13],
  ]);
  assert.deepEqual(after.gaps, [
    { column: "under", reason: "no-parent", count: 1 },
  ]);
});

test("the state tells a chart whose data went bad from one that does not fit its table", () => {
  const good = { month: "2026-01", n: 1 };
  const odd = { v: "n/a", bad: true };
  const state = (rows, edit, more = {}) => {
    const { source: linked, from } = acrossRows(rows, edit);
    const after = resolveChart(linked, { ...from, ...more });
    return [after.state, after.chart !== null];
  };
  assert.deepEqual(state([good]), ["ready", true]);
  // The table holds no row, or none that has a place.
  assert.deepEqual(state([]), ["empty", true]);
  assert.deepEqual(state([{ n: 1 }, { month: "soon", n: 2 }]), ["empty", true]);
  // The last good row was deleted: nothing is left to take a scale from.
  const plain = (v) => {
    v.data.table.columns = v.data.table.columns.slice(0, 2);
    v.encoding.y = "n";
  };
  const without = { month: "2026-02", n: odd };
  assert.deepEqual(state([good, without], plain), ["ready", true]);
  assert.deepEqual(state([without], plain), ["data", false]);
  assert.deepEqual(state([good, without]), ["data", false]);
  // Too many rows are the table's state too; more columns to come do not help.
  const many = Array(CHART_LIMITS.rows + 1).fill(good);
  assert.deepEqual(state(many, plain), ["data", false]);
  assert.deepEqual(state([good], undefined, { hidden: ["n"] }), [
    "closed",
    false,
  ]);
  for (const [name, edit, more] of [
    ["a view", (v) => (v.data.table.view = "gone")],
    ["a column", (v) => (v.data.table.columns[1].key = "other")],
    ["left out for everyone", undefined, { leftOut: ["n"] }],
    ["worked out from names", undefined, { personOrigins: { n: "derived" } }],
  ]) {
    if (name === "a column") {
      const broken = acrossRows([good], (v) => {
        plain(v);
        edit(v);
        v.encoding.y = "other";
      });
      assert.deepEqual([broken.state, broken.chart], ["chart", null], name);
    } else assert.deepEqual(state([good], edit, more), ["chart", false], name);
  }
  // The chart does not fit: that counts before what the cells hold.
  assert.deepEqual(
    state([good, without], undefined, {
      personOrigins: { month: "derived" },
    }),
    ["chart", false],
  );
});

test("every form without a row is empty, never refused", () => {
  for (const [form, body] of Object.entries({
    ...CHART_FORM_STARTERS,
    ...CHART_CARD_STARTERS,
  })) {
    const { chart } = loadChart(body);
    const after = moved(chart, () => []);
    assert.equal(after.state, "empty", form);
    assert.ok(after.chart, form);
  }
});

test("a card whose last row is left out says that it shows the one before", () => {
  const card = (rows) => {
    const after = acrossRows(rows, (v) => {
      Object.assign(v, {
        form: "trend-reference",
        measures: [cardMeasure("n")],
        parts: [{ id: "n-card", kind: "card", measure: "n" }],
      });
      v.data.table.columns = v.data.table.columns.slice(0, 2);
      delete v.encoding;
    });
    return [
      after.chart && computeCardValues(after.chart).cards[0].value,
      after.diagnostics.map((item) => `${item.code} ${item.path}`),
    ];
  };
  const rows = [
    { month: "2026-01", n: 1 },
    { month: "2026-02", n: 2 },
  ];
  const told = ["bad-cell data.table.columns[0].key"];
  assert.deepEqual(card(rows), [2, []]);
  assert.deepEqual(card([...rows, { n: 3 }]), [2, told]);
  assert.deepEqual(card([...rows, { n: 3 }, {}]), [2, told]);
  // A row in the middle, and a new row that holds nothing, change no latest value.
  assert.deepEqual(card([rows[0], { n: 3 }, rows[1]]), [2, []]);
  assert.deepEqual(card([...rows, {}]), [2, []]);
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

test("a driver tree without one of its columns is refused with one sentence, never summed up", () => {
  const { chart } = loadChart(text(perForm().get("driver-tree")));
  const all = [
    driver("Profit"),
    driver("Revenue", "Profit", "+", 10, 10),
    driver("Cost", "Profit", "-", 4, 5),
  ];
  const keys = ["item", "under", "op", "before", "now"];
  const ways = {
    "are closed to you": (key) => ({ hidden: [key] }),
    "is worked out from people's names": (key) => ({
      personOrigins: { [key]: "derived" },
    }),
  };
  for (const [words, more] of Object.entries(ways))
    for (const [at, key] of keys.entries()) {
      const after = moved(chart, () => all, more(key));
      assert.equal(after.chart, null, key);
      assert.deepEqual(
        codes(after.diagnostics),
        [["bad-tree", "error", `data.table.columns[${at}].key`]],
        `${key} ${words}`,
      );
      const [{ message }] = after.diagnostics;
      assert.ok(message.includes(words), message);
      assert.match(message, /a driver tree would show a wrong total\.$/);
    }
  // A column with nothing in it costs no total: the tree stays, with the warning.
  const empty = all.map((row) => ({ ...row, before: undefined }));
  const kept = moved(chart, () => empty, {
    personOrigins: { before: "derived" },
  });
  assert.ok(kept.chart);
  assert.deepEqual(codes(kept.diagnostics), [
    ["column-not-readable", "warning", "data.table.columns[3].key"],
  ]);
  // A tree that works nothing out is never refused for it.
  const plain = perForm().get("driver-tree");
  plain.form = "tree";
  delete plain.emphasis;
  delete plain.tree.operator;
  plain.encoding.y = "now";
  const { chart: names } = loadChart(text(plain));
  assert.ok(names);
  const tree = moved(names, () => all, { hidden: ["now"] });
  assert.equal(tree.chart.data.rows.length, 3);
  assert.deepEqual(codes(tree.diagnostics), [
    ["column-not-readable", "warning", "data.table.columns[4].key"],
  ]);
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
