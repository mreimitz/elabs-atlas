/**
 * DG-554: the chart source format (src/spec/chart-source.mjs) and its catalogue
 * (src/spec/chart-schema.mjs). Every diagnostic code has one failing fixture that yields that
 * code at a stated path, every limit has a fixture one over it, a chart written back and read
 * again is the same chart, and the three starters are valid.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  CHART_DIAGNOSTIC_CODES,
  CARD_DRAWS,
  TABLE_DRAWS,
  TREE_DRAWS,
  HIERARCHY_DRAWS,
  FLOW_DRAWS,
  NETWORK_DRAWS,
  CHART_FORMS,
  CHART_LIMITS,
  CHART_QUESTIONS,
  chartForm,
  formsForQuestion,
  placeholdersIn,
} from "../../src/spec/chart-schema.mjs";
import {
  loadChart,
  normalizeChart,
  parseChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";
import {
  CHART_STARTERS,
  CHART_STARTER_LABELS,
} from "../../src/spec/chart-starters.mjs";
import { BLOCK_CHART_TYPES } from "../../server/managed/document-references.mjs";

/** A small valid chart as a plain value; a fixture changes one thing in it. */
const base = () => ({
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
      ["2026-01", "South", 3],
      ["2026-02", "South", 1],
    ],
  },
  encoding: { x: "month", y: "orders", series: "region" },
  marks: [{ id: "target", kind: "reference-line", value: 2 }],
  parts: [{ id: "chart", kind: "chart" }],
});

const BASE_TEXT = `chart: 1
title: Orders
form: line
data:
  columns:
    - { key: month, type: date }
    - { key: orders, type: number }
  rows:
    - [2026-01, 1]
    - [2026-02, 2]
encoding: { x: month, y: orders }
parts:
  - { id: chart, kind: chart }
`;

const change = (edit) => {
  const value = base();
  edit(value);
  return value;
};

test("the base fixtures are valid", () => {
  assert.deepEqual(validateChart(base()), []);
  assert.deepEqual(loadChart(BASE_TEXT).diagnostics, []);
});

// ── Every validation rule ──────────────────────────────────────────────────

/** [code, path, source text] for the codes the YAML read reports. */
const TEXT_FIXTURES = [
  ["yaml-syntax", "", "chart: 1\ntitle: [unclosed\n"],
  ["yaml-duplicate-key", "", `${BASE_TEXT}title: Again\n`],
  [
    "yaml-unsupported",
    "",
    BASE_TEXT.replace("title: Orders", "title: &t Orders"),
  ],
];

/** [code, path, value] for the codes the validation reports. */
const VALUE_FIXTURES = [
  ["not-a-chart", "", { title: "No version" }],
  ["unsupported-version", "chart", change((v) => (v.chart = 2))],
  ["unknown-prop", "colour", change((v) => (v.colour = "red"))],
  ["missing-prop", "title", change((v) => delete v.title)],
  ["wrong-type", "encoding", change((v) => (v.encoding = "month"))],
  ["not-in-enum", "marks[0].shade", change((v) => (v.marks[0].shade = "left"))],
  [
    "out-of-range",
    "marks[1].to",
    change((v) => v.marks.push({ id: "band", kind: "range", from: 3, to: 1 })),
  ],
  ["bad-id", "parts[0].id", change((v) => (v.parts[0].id = "1 chart"))],
  ["duplicate-id", "parts[0].id", change((v) => (v.parts[0].id = "target"))],
  ["unknown-form", "form", change((v) => (v.form = "spiral"))],
  ["form-not-buildable", "form", change((v) => (v.form = "slope"))],
  [
    "duplicate-column",
    "data.columns[1].key",
    change((v) => (v.data.columns[1].key = "month")),
  ],
  ["bad-row", "data.rows[1]", change((v) => v.data.rows[1].pop())],
  [
    "rows-not-loaded",
    "data.table",
    change((v) => {
      const { columns } = v.data;
      const ref = "ws/3f0c2a52-6f0e-4b52-9b0d-2f3a7c1e9d10";
      v.data = { table: { ref, columns } };
    }),
  ],
  ["bad-cell", "data.rows[2][2]", change((v) => (v.data.rows[2][2] = "many"))],
  [
    "bad-formula",
    "data.columns[3].formula",
    change((v) =>
      v.data.columns.push({
        key: "twice",
        type: "number",
        formula: "orders *",
      }),
    ),
  ],
  ["unknown-column", "encoding.x", change((v) => (v.encoding.x = "week"))],
  [
    "unknown-column-kind",
    "table.columns[0].kind",
    change((v) => {
      delete v.encoding.series;
      v.table = { columns: [{ kind: "sparkle", key: "orders" }] };
    }),
  ],
  ["bad-column-type", "encoding.y", change((v) => (v.encoding.y = "region"))],
  [
    "bad-encoding",
    "encoding.y",
    change((v) => {
      v.data.columns.push({ key: "returns", type: "number" });
      for (const row of v.data.rows) row.push(0);
      v.encoding.y = ["orders", "returns"];
    }),
  ],
  [
    "bad-tree",
    "data.rows[1]",
    change((v) => {
      // DG-565: an item that names itself as its parent.
      v.form = "driver-tree";
      v.data.columns.push({ key: "parent", type: "text" });
      v.data.rows = [
        ["2026-01", "North", 1, ""],
        ["2026-02", "South", 2, "South"],
      ];
      v.encoding = { x: "region", y: "orders" };
      v.marks = [];
      v.tree = { parent: "parent" };
    }),
  ],
  [
    "bad-parts",
    "parts",
    change(
      (v) => (v.parts = [{ id: "words", kind: "text", text: "Only words" }]),
    ),
  ],
  [
    "unknown-reference",
    "emphasis.pick",
    change((v) => (v.emphasis = { mode: "pick", pick: "West" })),
  ],
  [
    "rule-needs-reference",
    "emphasis.rule",
    change((v) => {
      v.marks = [];
      v.emphasis = { mode: "rule", rule: "furthest-below-reference" };
    }),
  ],
  [
    "rule-needs-tree",
    "emphasis.rule",
    change((v) => (v.emphasis = { mode: "rule", rule: "largest-driver" })),
  ],
  [
    "unknown-placeholder",
    "text.headline.text",
    change((v) => (v.text = { headline: { text: "{below.total} regions" } })),
  ],
  [
    "unsafe-design",
    "design.tooltip.formatter",
    change((v) => (v.design = { tooltip: { formatter: "<b>{value}</b>" } })),
  ],
  [
    "capacity-exceeded",
    "parts",
    change((v) => {
      for (let n = 0; n < CHART_LIMITS.parts; n += 1)
        v.parts.push({ id: `text-${n}`, kind: "text", text: "More" });
    }),
  ],
];

test("every diagnostic code has exactly one failing fixture", () => {
  const codes = [...TEXT_FIXTURES, ...VALUE_FIXTURES].map(([code]) => code);
  assert.deepEqual([...codes].sort(), [...CHART_DIAGNOSTIC_CODES].sort());
});

for (const [code, path, text] of TEXT_FIXTURES)
  test(`${code}: the unreadable source is refused`, () => {
    const result = loadChart(text);
    assert.equal(result.chart, null);
    assert.deepEqual(
      result.diagnostics.map((item) => [item.code, item.path]),
      [[code, path]],
    );
    assert.equal(parseChart(text).value, null);
  });

for (const [code, path, value] of VALUE_FIXTURES)
  test(`${code}: the fixture yields exactly this diagnostic at ${path || "(root)"}`, () => {
    const diagnostics = validateChart(value);
    assert.deepEqual(
      diagnostics.map((item) => [item.code, item.path]),
      [[code, path]],
    );
    const [item] = diagnostics;
    assert.equal(item.severity, "error");
    assert.ok(item.message.length > 10, "a plain message");
    assert.ok(!/undefined|\[object/.test(item.message), item.message);
  });

test("more rules: each refused with its code and path", () => {
  const cases = [
    ["missing-prop", "emphasis.rule", (v) => (v.emphasis = { mode: "rule" })],
    ["missing-prop", "emphasis.pick", (v) => (v.emphasis = { mode: "pick" })],
    ["missing-prop", "parts", (v) => delete v.parts],
    ["bad-parts", "parts", (v) => (v.parts = [])],
    ["bad-parts", "parts", (v) => (v.parts[0].phone = "hide")],
    ["unknown-prop", "parts[0].tablet", (v) => (v.parts[0].tablet = "hide")],
    [
      "not-in-enum",
      "parts[0].width",
      (v) =>
        v.parts.unshift({
          id: "wide",
          kind: "figure",
          value: "below-count",
          width: "full",
        }),
    ],
    ["bad-cell", "data.rows[0][0]", (v) => (v.data.rows[0][0] = "2026-13")],
    ["bad-cell", "data.rows[0][0]", (v) => (v.data.rows[0][0] = "2026-02-30")],
    ["bad-cell", "data.rows[0][1]", (v) => (v.data.rows[0][1] = 7)],
    ["bad-cell", "data.rows[0][2]", (v) => (v.data.rows[0][2] = Infinity)],
    ["bad-id", "data.columns[0].key", (v) => (v.data.columns[0].key = "a b")],
    [
      "bad-column-type",
      "data.columns[1].unit",
      (v) => (v.data.columns[1].unit = "%"),
    ],
    ["bad-column-type", "panels.by", (v) => (v.panels = { by: "orders" })],
    ["unknown-column", "panels.by", (v) => (v.panels = { by: "team" })],
    [
      "wrong-type",
      "panels.sharedScale",
      (v) => (v.panels = { by: "region", sharedScale: "yes" }),
    ],
    ["out-of-range", "panels.columns", (v) => (v.panels = { columns: 0 })],
    ["out-of-range", "panels.columns", (v) => (v.panels = { columns: 1.5 })],
    ["wrong-type", "panels.columns", (v) => (v.panels = { columns: "two" })],
    [
      "unknown-reference",
      "panels.baseline",
      (v) => (v.panels = { baseline: "West" }),
    ],
    [
      "unknown-placeholder",
      "panels.title",
      (v) => (v.panels = { title: "{panel.region}" }),
    ],
    [
      "capacity-exceeded",
      "panels.title",
      (v) => (v.panels = { title: "x".repeat(CHART_LIMITS.label + 1) }),
    ],
    [
      "unknown-placeholder",
      "text.headline.text",
      // The panel's name is a value of one panel only.
      (v) => (v.text = { headline: { text: "{panel.name}" } }),
    ],
    [
      "bad-encoding",
      "panels.baseline",
      (v) => {
        v.data.columns.push({ key: "team", type: "text" });
        for (const row of v.data.rows) row.push("A");
        v.panels = { by: "team", baseline: "North" };
      },
    ],
    [
      "bad-encoding",
      "encoding.series",
      (v) => {
        v.data.columns[0].type = "text";
        v.encoding.series = "month";
      },
    ],
    ["wrong-type", "marks[0].value", (v) => (v.marks[0].value = "90")],
    ["out-of-range", "marks[0].value", (v) => (v.marks[0].value = NaN)],
    [
      "unknown-reference",
      "marks[1].from",
      (v) =>
        v.marks.push({
          id: "period",
          kind: "range",
          from: "2025-12",
          to: "2026-02",
        }),
    ],
    [
      "unknown-reference",
      "marks[1].at.x",
      (v) =>
        v.marks.push({
          id: "n",
          kind: "note",
          at: { x: "2027-01" },
          text: "Late",
        }),
    ],
    [
      "unknown-reference",
      "marks[1].at.series",
      (v) =>
        v.marks.push({
          id: "n",
          kind: "note",
          at: { x: "2026-01", series: "West" },
          text: "Late",
        }),
    ],
    [
      "unknown-reference",
      "steps[0].state.marks[0]",
      (v) => (v.steps = [{ id: "one", state: { marks: ["goal"] } }]),
    ],
    [
      "duplicate-id",
      "steps[0].id",
      (v) => (v.steps = [{ id: "chart", title: "One" }]),
    ],
    [
      "not-in-enum",
      "steps[0].state.emphasis.mode",
      (v) => (v.steps = [{ id: "one", state: { emphasis: { mode: "loud" } } }]),
    ],
    [
      "wrong-type",
      "steps[0].state.panels",
      (v) => (v.steps = [{ id: "one", state: { panels: "on" } }]),
    ],
    [
      "unknown-placeholder",
      "parts[1].text",
      (v) => v.parts.push({ id: "t", kind: "text", text: "{lowest.region}" }),
    ],
    [
      "not-in-enum",
      "parts[1].value",
      (v) => v.parts.push({ id: "f", kind: "figure", value: "median" }),
    ],
    [
      "wrong-type",
      "text.headline.show",
      (v) => (v.text = { headline: { text: "A", show: "no" } }),
    ],
    [
      "unknown-prop",
      "text.footer",
      (v) => (v.text = { footer: { text: "A" } }),
    ],
  ];
  for (const [code, path, edit] of cases)
    assert.deepEqual(
      validateChart(change(edit)).map((item) => [item.code, item.path]),
      [[code, path]],
      `${code} at ${path}`,
    );
});

test("a diagnostic of a loaded source names its line", () => {
  const text = BASE_TEXT.replace("form: line", "form: spiral");
  const { chart, diagnostics } = loadChart(text);
  assert.equal(chart, null);
  assert.deepEqual(
    diagnostics.map((item) => [item.code, item.path, item.line]),
    [["unknown-form", "form", 3]],
  );
});

test("junk input is refused without a throw", () => {
  for (const input of [undefined, null, 7, {}, [], "", "- a\n- b\n", "chart"])
    assert.doesNotThrow(() => {
      const result = loadChart(input);
      assert.equal(result.chart, null);
      assert.ok(result.diagnostics.length > 0);
    });
  for (const value of [
    null,
    7,
    "x",
    [],
    { chart: 1 },
    {
      chart: 1,
      data: 3,
      encoding: [],
      parts: {},
      marks: "x",
      steps: 4,
      text: [],
      panels: 1,
      emphasis: [],
      design: "x",
    },
  ])
    assert.doesNotThrow(() => assert.ok(validateChart(value).length > 0));
});

// ── Limits ─────────────────────────────────────────────────────────────────

test("one over each limit is refused with the diagnostic naming the limit", () => {
  const long = (n) => "x".repeat(n + 1);
  const nest = (depth) => {
    let value = { leaf: 1 };
    for (let n = 1; n < depth; n += 1) value = { inner: value };
    return value;
  };
  const cases = {
    rows: [
      "data.rows",
      (v) => {
        v.data.rows = Array.from({ length: CHART_LIMITS.rows + 1 }, () => [
          "2026-01",
          "North",
          1,
        ]);
      },
    ],
    columns: [
      "data.columns",
      (v) => {
        for (let n = 0; n <= CHART_LIMITS.columns; n += 1)
          v.data.columns.push({ key: `extra_${n}`, type: "number" });
      },
    ],
    computed: [
      "data.columns",
      (v) => {
        for (let n = 0; n <= CHART_LIMITS.computed; n += 1)
          v.data.columns.push({
            key: `twice_${n}`,
            type: "number",
            formula: 'IF(ISBLANK({orders}), "", {orders} * 2)',
          });
      },
    ],
    formula: [
      "data.columns[3].formula",
      (v) =>
        v.data.columns.push({
          key: "twice",
          type: "number",
          formula: `orders${" + 1".repeat(CHART_LIMITS.formula / 4)}`,
        }),
    ],
    cell: [
      "data.rows[0][1]",
      (v) => (v.data.rows[0][1] = long(CHART_LIMITS.cell)),
    ],
    series: [
      "encoding",
      (v) => {
        v.data.rows = Array.from(
          { length: CHART_LIMITS.series + 1 },
          (_, n) => ["2026-01", `Region ${n}`, n],
        );
      },
    ],
    marks: [
      "marks",
      (v) => {
        for (let n = 0; n < CHART_LIMITS.marks; n += 1)
          v.marks.push({ id: `line-${n}`, kind: "reference-line", value: n });
      },
    ],
    picks: [
      "emphasis.picks",
      (v) =>
        (v.emphasis = {
          mode: "pick",
          picks: Array.from({ length: CHART_LIMITS.picks + 1 }, () => ({
            series: "North",
          })),
        }),
    ],
    parts: [
      "parts",
      (v) => {
        for (let n = 0; n < CHART_LIMITS.parts; n += 1)
          v.parts.push({ id: `text-${n}`, kind: "text", text: "More" });
      },
    ],
    partRows: [
      "parts",
      (v) => {
        for (let n = 0; n < CHART_LIMITS.partRows; n += 1)
          v.parts.push({ id: `text-${n}`, kind: "text", text: "More" });
      },
    ],
    steps: [
      "steps",
      (v) => {
        v.steps = Array.from({ length: CHART_LIMITS.steps + 1 }, (_, n) => ({
          id: `step-${n}`,
        }));
      },
    ],
    tableColumns: [
      "table.columns",
      (v) => {
        delete v.encoding.series;
        v.form = "table-with-small-charts";
        v.table = {
          columns: Array.from(
            { length: CHART_LIMITS.tableColumns + 1 },
            () => ({
              kind: "number",
              key: "orders",
            }),
          ),
        };
      },
    ],
    lineValues: [
      "table.columns[0].values",
      (v) => {
        const keys = Array.from(
          { length: CHART_LIMITS.lineValues + 1 },
          (_, n) => `m${n}`,
        );
        for (const key of keys) v.data.columns.push({ key, type: "number" });
        for (const row of v.data.rows) row.push(...keys.map(() => 1));
        delete v.encoding.series;
        v.form = "table-with-small-charts";
        v.table = { columns: [{ kind: "line", values: keys }] };
      },
    ],
    label: ["title", (v) => (v.title = long(CHART_LIMITS.label))],
    text: [
      "text.source.text",
      (v) => (v.text = { source: { text: long(CHART_LIMITS.text) } }),
    ],
    narration: [
      "steps[0].narration",
      (v) =>
        (v.steps = [{ id: "one", narration: long(CHART_LIMITS.narration) }]),
    ],
    design: [
      "design",
      (v) =>
        (v.design = { palette: Array.from({ length: 20 }, () => long(800)) }),
    ],
    designDepth: [
      "design.inner.inner.inner.inner.inner.inner.inner.inner",
      (v) => (v.design = nest(CHART_LIMITS.designDepth + 1)),
    ],
  };
  assert.deepEqual(
    [...Object.keys(cases), "bytes"].sort(),
    Object.keys(CHART_LIMITS).sort(),
    "every limit has a fixture",
  );
  for (const [limit, [path, edit]] of Object.entries(cases))
    assert.deepEqual(
      validateChart(change(edit)).map((item) => [
        item.code,
        item.path,
        item.limit,
      ]),
      [["capacity-exceeded", path, limit]],
      limit,
    );
  // At the limit, not over it: accepted.
  assert.deepEqual(
    validateChart(change((v) => (v.title = "x".repeat(CHART_LIMITS.label)))),
    [],
  );
  assert.deepEqual(
    validateChart(change((v) => (v.design = nest(CHART_LIMITS.designDepth)))),
    [],
  );
});

test("DG-563: an emphasis by pick sets apart series, x values or single points", () => {
  const picked = (picks) =>
    change((v) => (v.emphasis = { mode: "pick", picks }));
  assert.deepEqual(
    validateChart(
      picked([
        { series: "North" },
        { x: "2026-02" },
        { series: "South", x: "2026-01" },
      ]),
    ),
    [],
  );
  const refused = (value) =>
    validateChart(value).map((item) => [item.code, item.path]);
  assert.deepEqual(refused(picked([])), [["missing-prop", "emphasis.picks"]]);
  assert.deepEqual(refused(picked([{}])), [
    ["missing-prop", "emphasis.picks[0]"],
  ]);
  assert.deepEqual(refused(picked([{ series: "East" }])), [
    ["unknown-reference", "emphasis.picks[0].series"],
  ]);
  assert.deepEqual(refused(picked([{ x: "2027-01" }])), [
    ["unknown-reference", "emphasis.picks[0].x"],
  ]);
  assert.deepEqual(refused(picked([{ series: "North", y: 2 }])), [
    ["unknown-prop", "emphasis.picks[0].y"],
  ]);
  assert.deepEqual(
    refused(
      change(
        (v) =>
          (v.emphasis = {
            mode: "pick",
            pick: "North",
            picks: [{ x: "2026-01" }],
          }),
      ),
    ),
    [["unknown-prop", "emphasis.picks"]],
    "pick and picks together are refused",
  );
  // Rules of single points need no reference line.
  for (const rule of ["largest", "smallest", "latest"])
    assert.deepEqual(
      validateChart(change((v) => (v.emphasis = { mode: "rule", rule }))),
      [],
      rule,
    );

  // Normal form: each pick once, x values as the data holds them, one whole series is `pick`.
  const normal = (picks) => normalizeChart(picked(picks)).emphasis;
  assert.deepEqual(normal([{ series: "North" }, { series: "North" }]), {
    mode: "pick",
    rule: null,
    pick: "North",
  });
  assert.deepEqual(
    normal([{ x: "2026-02" }, { series: "South", x: "2026-01" }]),
    {
      mode: "pick",
      rule: null,
      pick: null,
      picks: [
        { series: null, x: "2026-02" },
        { series: "South", x: "2026-01" },
      ],
    },
  );
  assert.equal(
    "picks" in
      normalizeChart(
        change((v) => (v.emphasis = { mode: "pick", pick: "North" })),
      ).emphasis,
    false,
    "a chart without picks keeps its normal form",
  );

  // Written back and read again: the same chart.
  const text = BASE_TEXT.replace(
    "parts:",
    "emphasis: { mode: pick, picks: [{ x: 2026-02 }] }\nparts:",
  );
  const first = loadChart(text);
  assert.deepEqual(first.diagnostics, []);
  assert.deepEqual(first.chart.emphasis.picks, [
    { series: null, x: "2026-02" },
  ]);
  const written = serializeChart(first.chart);
  assert.match(written, /picks:/);
  assert.deepEqual(loadChart(written).chart, first.chart, written);
  const steps = loadChart(
    `${text}steps:\n  - { id: one, state: { emphasis: { mode: pick, picks: [{ x: 2026-01 }] } } }\n`,
  );
  assert.deepEqual(steps.diagnostics, []);
  assert.deepEqual(steps.chart.steps[0].state.emphasis.picks, [
    { series: null, x: "2026-01" },
  ]);
  assert.deepEqual(loadChart(serializeChart(steps.chart)).chart, steps.chart);
});

test("DG-563: panels split by series without `by`, with a column count and a baseline", () => {
  const value = {
    ...base(),
    panels: { columns: 2, baseline: "South" },
  };
  assert.deepEqual(validateChart(value), []);
  const chart = normalizeChart(value);
  assert.deepEqual(chart.panels, {
    by: null,
    order: "data",
    sharedScale: true,
    columns: 2,
    baseline: "South",
    title: null,
  });
  // Written back, the settings left at nothing stay out.
  const written = serializeChart(chart);
  assert.match(written, /panels:/);
  assert.doesNotMatch(written, /by: null|columns: null|baseline: null/);
  assert.deepEqual(loadChart(written).chart, chart);
  // A baseline also stands with panels by the series column itself.
  assert.deepEqual(
    validateChart({
      ...base(),
      panels: { by: "region", baseline: "South" },
    }),
    [],
  );
  // An empty mapping is one panel per series.
  assert.equal(normalizeChart({ ...base(), panels: {} }).panels.by, null);
});

test("DG-563: a panel title holds value placeholders and the panel's name", () => {
  const value = {
    ...base(),
    panels: { title: "{panel.name}: {latest.value} ({change.text})" },
  };
  assert.deepEqual(validateChart(value), []);
  const chart = normalizeChart(value);
  assert.equal(chart.panels.title, value.panels.title);
  assert.deepEqual(loadChart(serializeChart(chart)).chart, chart);
});

test("a source over the byte limit is not parsed", () => {
  const text = `${BASE_TEXT}# ${"x".repeat(CHART_LIMITS.bytes)}\n`;
  const result = loadChart(text);
  assert.equal(result.chart, null);
  assert.deepEqual(
    result.diagnostics.map((item) => [item.code, item.path, item.limit]),
    [["capacity-exceeded", "", "bytes"]],
  );
  assert.match(result.diagnostics[0].message, /1,000,000 bytes/);
  assert.equal(
    loadChart(BASE_TEXT, { maxBytes: 10 }).diagnostics[0].limit,
    "bytes",
  );
});

// ── Design is data ─────────────────────────────────────────────────────────

test("design passes plain data through and refuses markup, script text and prototype keys", () => {
  const design = {
    grid: { top: 24, containLabel: true },
    color: ["series-1", "series-2"],
    legend: { show: false, note: "a < b and b > c" },
    extra: null,
  };
  const value = change((v) => (v.design = design));
  assert.deepEqual(validateChart(value), []);
  assert.deepEqual(normalizeChart(value).design, design);
  assert.notEqual(normalizeChart(value).design, design, "a copy");
  for (const [path, unsafe] of [
    ["design.a", { a: "<script>alert(1)</script>" }],
    ["design.a", { a: "function (value) { return value }" }],
    ["design.a", { a: "(value) => value" }],
    ["design.a", { a: "javascript:alert(1)" }],
    ["design.a[1]", { a: ["ok", "</style>"] }],
    ["design.constructor", { constructor: { x: 1 } }],
    ["design.a.prototype", { a: { prototype: 1 } }],
  ])
    assert.deepEqual(
      validateChart(change((v) => (v.design = unsafe))).map((item) => [
        item.code,
        item.path,
      ]),
      [["unsafe-design", path]],
      JSON.stringify(unsafe),
    );
  const proto = loadChart(
    `${BASE_TEXT}design: { __proto__: { polluted: true } }\n`,
  );
  assert.deepEqual(
    proto.diagnostics.map((item) => [item.code, item.path]),
    [["unsafe-design", "design.__proto__"]],
  );
  assert.equal({}.polluted, undefined);
});

// ── Normalize and round trip ───────────────────────────────────────────────

test("normalize fills every default", () => {
  const { chart } = loadChart(BASE_TEXT);
  assert.deepEqual(chart, {
    chart: 1,
    title: "Orders",
    form: "line",
    data: {
      columns: [
        { key: "month", label: "month", type: "date", unit: null },
        { key: "orders", label: "orders", type: "number", unit: null },
      ],
      rows: [
        ["2026-01", 1],
        ["2026-02", 2],
      ],
    },
    encoding: { x: "month", y: ["orders"], series: null },
    panels: null,
    marks: [],
    emphasis: { mode: "off", rule: null, pick: null },
    text: {
      headline: { text: "", show: true },
      subheader: { text: "", show: true },
      note: { text: "", show: true },
      source: { text: "", show: true },
      byline: { text: "", show: true },
      download: { show: false },
      logo: { show: false },
      description: { text: "" },
    },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    steps: [],
    design: null,
  });
});

test("a bare year in a date column is read as that year", () => {
  const text = BASE_TEXT.replace("[2026-01, 1]", "[2025, 1]").replace(
    "[2026-02, 2]",
    "[2026, 2]",
  );
  const { chart, diagnostics } = loadChart(
    `${text}marks:\n  - { id: since, kind: range, axis: x, from: 2025, to: 2026 }\n`,
  );
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(chart.data.rows, [
    ["2025", 1],
    ["2026", 2],
  ]);
  assert.deepEqual(chart.marks[0], {
    id: "since",
    kind: "range",
    axis: "x",
    from: "2025",
    to: "2026",
    label: "",
  });
});

const FULL_TEXT = `chart: 1
title: "Orders: north and south"
form: columns
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: region, label: Region, type: text }
    - { key: orders, label: Orders, type: number, unit: k }
  rows:
    - [2026-01, North, 1.5]
    - [2026-02, North, 2]
    - [2026-03, North, null]
    - [2026-01, "South, coast", 3]
    - [2026-02, "South, coast", 1]
encoding: { x: month, y: [orders], series: region }
panels: { by: region, order: highest-last-first, sharedScale: false }
marks:
  - { id: target, kind: reference-line, value: 2, label: Target, shade: above }
  - { id: band, kind: range, from: 1, to: 2 }
  - { id: winter, kind: range, from: 2026-01, to: 2026-02, label: Winter }
  - { id: dip, kind: note, at: { x: 2026-02, series: "South, coast" }, text: A dip }
  - { id: start, kind: note, at: { x: 2026-01 }, text: The year starts }
emphasis: { mode: pick, pick: North }
text:
  headline: { text: "{below.count} below {reference.label}" }
  subheader: { text: Plain, show: false }
parts:
  - { id: lowest, kind: figure, value: lowest-last, width: half, phone: hide }
  - { id: chart, kind: chart, width: two-thirds }
  - { id: words, kind: text, text: "{gain.name} gained most {not a placeholder}", width: third }
steps:
  - { id: first, title: First, narration: Look here., state: { marks: [], panels: off } }
  - { id: second, state: { emphasis: { mode: rule, rule: largest-change }, panels: { by: region } } }
  - { id: third }
design: { grid: { top: 12 }, color: [a, b] }
`;

test("a chart written back and read again is the same chart", () => {
  for (const text of [BASE_TEXT, FULL_TEXT, ...Object.values(CHART_STARTERS)]) {
    const first = loadChart(text);
    assert.deepEqual(first.diagnostics, []);
    const written = serializeChart(first.chart);
    const second = loadChart(written);
    assert.deepEqual(second.diagnostics, [], written);
    assert.deepEqual(second.chart, first.chart);
    assert.equal(serializeChart(second.chart), written, "writing is stable");
  }
});

test("the written text keeps one row per line and leaves silent defaults out", () => {
  const written = serializeChart(loadChart(FULL_TEXT).chart);
  assert.match(
    written,
    /^chart: 1\ntitle: "Orders: north and south"\nform: columns\n/,
  );
  assert.match(written, /\n {4}- \[2026-01, "South, coast", 3\]\n/);
  assert.match(written, /\n {4}- \[2026-03, North, null\]\n/);
  assert.doesNotMatch(written, /label: ""/);
  assert.doesNotMatch(written, /: null\n/);
  const full = loadChart(FULL_TEXT).chart;
  assert.equal(full.marks[1].axis, "y");
  assert.equal(full.marks[2].axis, "x");
  assert.deepEqual(full.steps[0].state, {
    marks: [],
    emphasis: null,
    panels: "off",
    focus: null,
    series: null,
    period: null,
    open: null,
  });
  assert.deepEqual(full.steps[1].state.panels, {
    by: "region",
    order: "data",
    sharedScale: true,
    columns: null,
    baseline: null,
    title: null,
  });
  assert.deepEqual(full.steps[2], {
    id: "third",
    title: "",
    narration: "",
    state: {
      marks: null,
      emphasis: null,
      panels: null,
      focus: null,
      series: null,
      period: null,
      open: null,
    },
  });
});

// ── Catalogue and starters ─────────────────────────────────────────────────

test("the form catalogue: ten questions, unique forms, buildable ones drawn by a block chart type, as cards or as the table", () => {
  assert.equal(CHART_QUESTIONS.length, 10);
  const ids = CHART_FORMS.map((form) => form.id);
  assert.equal(new Set(ids).size, ids.length);
  const questions = new Set(CHART_QUESTIONS.map((question) => question.id));
  for (const form of CHART_FORMS) {
    assert.ok(form.questions.length > 0, form.id);
    for (const question of form.questions)
      assert.ok(questions.has(question), form.id);
    assert.equal(form.buildable, form.draws !== null, form.id);
    if (form.card) assert.equal(form.draws, CARD_DRAWS, form.id);
    else if (form.draws === TABLE_DRAWS)
      assert.equal(form.id, "table-with-small-charts");
    else if (form.draws === TREE_DRAWS) assert.equal(form.id, "driver-tree");
    // DG-565 part D: the plain tree, the flow and the network, drawn by Atlas's own views.
    else if (form.draws === HIERARCHY_DRAWS) assert.equal(form.id, "tree");
    else if (form.draws === FLOW_DRAWS) assert.equal(form.id, "flow");
    else if (form.draws === NETWORK_DRAWS) assert.equal(form.id, "network");
    else if (form.buildable)
      assert.ok(BLOCK_CHART_TYPES.includes(form.draws), form.id);
    assert.ok(!BLOCK_CHART_TYPES.includes(CARD_DRAWS));
    assert.ok(!BLOCK_CHART_TYPES.includes(TABLE_DRAWS));
    assert.equal(chartForm(form.id), form);
  }
  for (const question of CHART_QUESTIONS)
    assert.ok(formsForQuestion(question.id).length >= 2, question.label);
  assert.equal(chartForm("line").buildable, true);
  assert.equal(chartForm("slope").buildable, false);
  assert.equal(chartForm("network").buildable, true);
  // DG-565: the driver tree draws the library's tree with Atlas cards.
  assert.equal(chartForm("driver-tree").draws, TREE_DRAWS);
  assert.equal(chartForm("nope"), null);
  assert.deepEqual(
    formsForQuestion("pattern").map((form) => form.id),
    ["calendar", "heat-grid", "cohort-grid"],
  );
});

test("only a dotted lower-case name in braces is a placeholder", () => {
  assert.deepEqual(
    placeholdersIn("{below.count} of {n} {Not.this} {a.b}{a.b}"),
    ["below.count", "a.b", "a.b"],
  );
  assert.deepEqual(placeholdersIn(7), []);
});

test("the starters are valid line charts on the same sample", () => {
  assert.deepEqual(Object.keys(CHART_STARTERS), [
    "chart-only",
    "figures-above",
    "figures-and-note",
    "two-charts",
    "small-charts",
  ]);
  assert.deepEqual(
    Object.keys(CHART_STARTER_LABELS),
    Object.keys(CHART_STARTERS),
  );
  const parts = {};
  for (const [id, text] of Object.entries(CHART_STARTERS)) {
    const { chart, diagnostics } = loadChart(text);
    assert.deepEqual(diagnostics, [], id);
    assert.equal(chart.form, "line");
    assert.equal(chart.data.rows.length, 72);
    assert.equal(chart.steps.length, 3);
    parts[id] = chart.parts.map((part) => part.kind);
  }
  assert.deepEqual(parts, {
    "chart-only": ["chart"],
    "figures-above": ["figure", "figure", "figure", "figure", "chart"],
    "figures-and-note": [
      "figure",
      "figure",
      "figure",
      "figure",
      "chart",
      "text",
    ],
    "two-charts": ["figure", "figure", "figure", "figure", "chart", "chart"],
    "small-charts": ["chart", "chart", "chart", "chart"],
  });
});

/** DG-563: sales by region against a goal per row, with a target mark on `goal`. */
const GOALS = (mark = "{ id: goal, kind: target, column: goal }") => `chart: 1
title: Sales against goal
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: region, label: Region, type: text }
    - { key: sales, label: Sales, type: number }
    - { key: goal, label: Goal, type: number }
  rows:
    - [2026-01, North, 10, 12]
    - [2026-02, North, 11, 12]
encoding: { x: month, y: sales, series: region }
marks:
  - ${mark}
parts:
  - { id: chart, kind: chart, width: full }
`;

test("a target reads a number column the encoding does not draw, and is written back as read", () => {
  const { chart, diagnostics } = loadChart(GOALS());
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(chart.marks, [
    { id: "goal", kind: "target", column: "goal", label: "" },
  ]);
  const written = serializeChart(chart);
  assert.match(written, /kind: target\n {4}column: goal\n/);
  assert.deepEqual(loadChart(written).chart.marks, chart.marks);
  const codes = (mark) =>
    loadChart(GOALS(mark)).diagnostics.map((item) => item.code);
  // A column the data lacks, a text column, a drawn column, a missing column.
  assert.ok(
    codes("{ id: goal, kind: target, column: plan }").includes(
      "unknown-column",
    ),
  );
  assert.ok(codes("{ id: goal, kind: target, column: region }").length > 0);
  assert.ok(
    codes("{ id: goal, kind: target, column: sales }").includes("bad-encoding"),
  );
  assert.ok(codes("{ id: goal, kind: target }").includes("missing-prop"));
  assert.ok(
    codes("{ id: goal, kind: target, column: goal, value: 3 }").length > 0,
  );
});
