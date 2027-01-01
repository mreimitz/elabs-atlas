/**
 * DG-561 (milestone 3): publishing refuses a chart with a blocking check. These tests pin the
 * pure parts of the rule: which stored text is refused, how the HTTP route answers the refusal
 * (422 validation-failed, the chart named, each check's id and route as a problem, valid
 * against the contract's Error schema), how an MCP tool answers it, and the palette the MCP
 * chart tool checks colours against. The publish path itself is proven in
 * scripts/integration/managed-chart-publish-checks.integration.mjs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import contract from "../../schema/managed-api.v1.json" with { type: "json" };
import {
  CHART_PLACES,
  blockingChartChecks,
  chartColumnUses,
  chartNames,
  chartPublishRefusal,
  revisionText,
} from "../../server/managed/chart-publish-checks.mjs";
import chartSchema from "../../schema/chart.v1.json" with { type: "json" };
import { checkChart } from "../../src/chart/chart-checks.mjs";
import { readChart, serializeChart } from "../../src/spec/chart-source.mjs";
import { resolveChart, tableFormOf } from "../../src/spec/chart-table-rows.mjs";
import {
  CHART_FORM_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";
import { basePalette } from "../../server/managed/chart-palette.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

/** A stored chart's text; JSON is YAML, so the reader takes it as an author's file. */
function chartText({ form = "pie", rows }) {
  return JSON.stringify(
    {
      chart: 1,
      title: "Sample",
      form,
      data: {
        columns: [
          { key: "k", label: "Name", type: "text" },
          { key: "v", label: "Value", type: "number" },
        ],
        rows,
      },
      encoding: { x: "k", y: "v" },
      text: {
        headline: { text: "Beta leads" },
        source: { text: "Source: sample data." },
      },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
    },
    null,
    1,
  );
}

const negativePie = chartText({
  rows: [
    ["Alpha", 3],
    ["Beta", -5],
  ],
});
const positivePie = chartText({
  rows: [
    ["Alpha", 3],
    ["Beta", 5],
  ],
});

test("a pie with a negative value is refused, naming the chart and the check", () => {
  const refusal = chartPublishRefusal(negativePie, "Sales by region");
  assert.ok(refusal, "the negative pie is refused");
  assert.equal(refusal.name, "StoreError");
  assert.equal(refusal.code, "chart-checks-refused");
  assert.equal(refusal.title, "Sales by region");
  assert.deepEqual(
    refusal.checks.map((check) => check.id),
    ["pie-negative"],
  );
  for (const check of refusal.checks) {
    assert.equal(typeof check.message, "string");
    assert.ok(check.message.length > 0);
    assert.equal(
      check.route?.view === "chart" || check.route?.view === "data",
      true,
    );
  }
});

test("a chart without a blocking check, and text that is no chart, are not refused", () => {
  assert.equal(chartPublishRefusal(positivePie, "Fine"), null);
  assert.deepEqual(blockingChartChecks(positivePie), []);
  assert.equal(chartPublishRefusal("not: [a chart", "Broken"), null);
  assert.equal(chartPublishRefusal("", "Empty"), null);
  // Colour warnings never decide a publication: bars with negative values and many series are
  // warned about at most.
  const bars = chartText({
    form: "bars",
    rows: [
      ["Alpha", -3],
      ["Beta", 5],
    ],
  });
  assert.equal(chartPublishRefusal(bars, "Bars"), null);
});

const TABLE = { ref: "ws/3f0c2a52-6f0e-4b52-9b0d-2f3a7c1e9d10" };
/** The sample chart, reading a table instead of its own rows. */
function readingTable(edit = () => {}) {
  const value = JSON.parse(positivePie);
  const { columns } = value.data;
  value.data = { table: { ...TABLE, columns } };
  edit(value);
  return JSON.stringify(value);
}

test("a chart that reads a table is refused, whatever else its text holds", () => {
  const texts = {
    valid: readingTable(),
    "an unknown key": readingTable((v) => (v.unknown = 1)),
    "no form": readingTable((v) => delete v.form),
    "its own rows as well": readingTable((v) => (v.data.rows = [])),
    "a table that is no reference": readingTable((v) => (v.data.table = 7)),
    "an empty table": "data:\n  table:\n",
    "a key given twice": "title: A\ntitle: B\ndata: { table: { ref: x } }\n",
    "data given twice": "data: { table: { ref: x } }\ndata: { rows: [] }\n",
    "an anchor and an alias": "other: &a { table: { ref: x } }\ndata: *a\n",
    "an escaped key": '"d\\x61ta": { "t\\x61ble": { ref: x } }\n',
    "text after it that cannot be read": "data: { table: { ref: x } }\nx: [\n",
    "over the size limit": `${readingTable()}\n#${" ".repeat(2_000_000)}`,
  };
  for (const [name, text] of Object.entries(texts)) {
    const refusal = chartPublishRefusal(text, "Sales by region");
    assert.equal(refusal?.code, "chart-checks-refused", name);
    assert.deepEqual(
      refusal.checks,
      [
        {
          id: "reads-table",
          message:
            "This chart reads its rows from a table and cannot be published yet.",
          route: { view: "data" },
        },
      ],
      name,
    );
    assert.ok(!JSON.stringify(refusal).includes("3f0c2a52"), name);
  }
});

test("a chart with its own rows gets the answer it always got", () => {
  // The settings of the form `table` are no data.
  const settings = JSON.stringify({ ...JSON.parse(positivePie), table: {} });
  const named = positivePie.replaceAll("Alpha", "data.table");
  for (const text of [
    positivePie,
    settings,
    named,
    "data: table\n",
    "table: 1",
  ])
    assert.equal(chartPublishRefusal(text, "Fine"), null, text);
  // Every chart of the starters: what the checks say of it, and nothing else.
  const starters = { ...CHART_STARTERS, ...CHART_FORM_STARTERS };
  for (const [name, text] of Object.entries({ ...starters, negativePie })) {
    const { chart } = readChart(text);
    assert.ok(chart, name);
    assert.deepEqual(
      blockingChartChecks(text),
      checkChart(chart).results.filter((r) => r.severity === "blocking"),
      name,
    );
  }
});

test("the refusal of a chart that reads a table reaches HTTP and MCP as the others do", () => {
  const refusal = chartPublishRefusal(readingTable(), "Sales by region");
  const mapped = publicError(writeError(refusal));
  assert.equal(mapped.status, 422);
  assert.equal(
    mapped.message,
    "This chart cannot be published. “Sales by region”: This chart reads its rows from a table and cannot be published yet.",
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  ajv.addSchema(contract, "managed-api");
  const check = ajv.getSchema("managed-api#/components/schemas/Error");
  assert.deepEqual(
    mapped.problems.map(({ code, route }) => ({ code, route })),
    [{ code: "reads-table", route: { view: "data" } }],
  );
  const body = {
    error: mapped.message,
    code: mapped.code,
    requestId: "00000000-0000-4000-8000-000000000000",
    problems: mapped.problems,
  };
  assert.equal(check(body), true, JSON.stringify(check.errors));
  const result = toolError(refusal, { mapError: writeError, requestId: "r1" });
  const answer = JSON.parse(result.content[0].text);
  assert.equal(result.isError, true);
  assert.deepEqual(
    answer.checks.map(({ id, severity }) => ({ id, severity })),
    [{ id: "reads-table", severity: "blocking" }],
  );
});

test("a stored revision's bytes are read as the chart text", () => {
  assert.equal(
    revisionText({ sourceBytes: Buffer.from(negativePie, "utf8") }),
    negativePie,
  );
  assert.equal(revisionText(undefined), "");
});

test("the HTTP route answers the refusal as 422 validation-failed with the checks as problems", () => {
  const refusal = chartPublishRefusal(negativePie, "Sales by region");
  const mapped = publicError(writeError(refusal));
  assert.equal(mapped.status, 422);
  assert.equal(mapped.code, "validation-failed");
  assert.match(
    mapped.message,
    /^This chart cannot be published\. “Sales by region”: /,
  );
  assert.ok(mapped.message.includes(refusal.checks[0].message));
  assert.deepEqual(
    mapped.problems.map(({ code, sceneId, line }) => ({ code, sceneId, line })),
    [{ code: "pie-negative", sceneId: null, line: null }],
  );
  assert.deepEqual(mapped.problems[0].route, refusal.checks[0].route);

  const ajv = new Ajv2020({ strict: false, allErrors: true });
  ajv.addSchema(contract, "managed-api");
  const check = ajv.getSchema("managed-api#/components/schemas/Error");
  const body = {
    error: mapped.message,
    code: mapped.code,
    requestId: "00000000-0000-4000-8000-000000000000",
    problems: mapped.problems,
  };
  assert.equal(check(body), true, JSON.stringify(check.errors));
});

test("the hosted page reads the refusal: its sentence and each check's code and route", async () => {
  const guards = await load("src/managed/guards.ts");
  const client = await load("src/managed/client.ts");
  const mapped = publicError(
    writeError(chartPublishRefusal(negativePie, "Sales by region")),
  );
  const body = guards.parseErrorBody({
    error: mapped.message,
    code: mapped.code,
    requestId: "req-1",
    problems: mapped.problems,
  });
  assert.ok(body, "the refusal body matches the client's contract guard");
  assert.equal(body.problems[0].code, "pie-negative");
  assert.deepEqual(body.problems[0].route, mapped.problems[0].route);
  // The decision block says the server's sentence, which names the chart.
  const error = new client.ManagedApiError(
    422,
    body.code,
    body.error,
    body.requestId,
    body.problems,
  );
  assert.match(
    client.managedErrorMessage(error),
    /^This chart cannot be published\. “Sales by region”: /,
  );
  // A route the contract does not know is refused, as every unknown field is.
  assert.equal(
    guards.parseErrorBody({
      error: mapped.message,
      code: mapped.code,
      requestId: "req-1",
      problems: [{ ...mapped.problems[0], route: { view: "elsewhere" } }],
    }),
    null,
  );
});

test("an untitled chart is named as such", () => {
  const mapped = publicError(writeError(chartPublishRefusal(negativePie, "")));
  assert.match(mapped.message, /“Untitled chart”: /);
});

test("an MCP tool answers the refusal with the checks and the chart advice", () => {
  const refusal = chartPublishRefusal(negativePie, "Sales by region");
  const result = toolError(refusal, { mapError: writeError, requestId: "r1" });
  const body = JSON.parse(result.content[0].text);
  assert.equal(result.isError, true);
  assert.equal(body.code, "validation-failed");
  assert.deepEqual(
    body.checks.map(({ id, severity }) => ({ id, severity })),
    [{ id: "pie-negative", severity: "blocking" }],
  );
  assert.deepEqual(body.checks[0].route, refusal.checks[0].route);
  assert.match(body.hint, /cannot be published/);
});

test("the MCP chart tool checks colours against the shipped light palette, resolved to colours", () => {
  const light = basePalette("light");
  const dark = basePalette("dark");
  assert.equal(light.length, 12);
  assert.equal(dark.length, 12);
  for (const colour of [...light, ...dark]) {
    assert.equal(typeof colour, "string");
    assert.ok(colour.length > 0);
    assert.ok(!colour.includes("var("), `${colour} is resolved`);
  }
});

// ── DG-593: a chart that reads a table, on the fixed copy of its rows ──────

const DEFINITION = {
  columns: [
    { key: "name", label: "Name", type: "text" },
    { key: "region", label: "Region", type: "text" },
    { key: "amount", label: "Amount", type: "number" },
    { key: "secret", label: "Codename", type: "text", internal: true },
    { key: "margin", label: "Margin", type: "number", internal: true },
  ],
};
const EVERY_ROW = [
  { name: "Alpha", region: "North", amount: 3, secret: "Falcon", margin: 7411 },
  { name: "Beta", region: "South", amount: 5, secret: "North", margin: 5 },
].map((cells) => ({ cells }));

/** No column is closed to readers. */
const OPEN = { hidden: [], closedLinks: [], leftOut: [], leavesForReaders: [] };

/** The argument of a table chart: the copy holds no internal column, `everyRow` every one. */
function copyOf(patch = {}) {
  return {
    table: DEFINITION,
    rows: EVERY_ROW.map(
      ({ cells: { secret: _secret, margin: _margin, ...cells } }) => ({
        cells,
      }),
    ),
    internal: ["secret", "margin"],
    everyRow: EVERY_ROW,
    ...OPEN,
    mayOpenTable: true,
    ...patch,
  };
}

const declare = (key) => {
  const column = DEFINITION.columns.find((one) => one.key === key);
  return { key, type: column.type, label: column.label };
};

/** A chart that reads the table: names by amount, unless `edit` says otherwise. */
function tableChart({
  form = "bars",
  columns = ["name", "amount"],
  edit,
} = {}) {
  const value = JSON.parse(positivePie);
  value.form = form;
  value.data = { table: { ...TABLE, columns: columns.map(declare) } };
  value.encoding = { x: "name", y: "amount" };
  value.text.headline.text = "By name";
  edit?.(value);
  return JSON.stringify(value);
}

const said = (text, copy) => {
  const refusal = chartPublishRefusal(text, "Sample", copy);
  return refusal ? refusal.checks.map((check) => check.message).join(" ") : "";
};
const idsOf = (text, copy) =>
  blockingChartChecks(text, copy).map((check) => check.id);

test("a table chart that is in order on its copy is not refused", () => {
  assert.equal(
    chartPublishRefusal(tableChart(), "Sample", copyOf()),
    null,
    said(tableChart(), copyOf()),
  );
});

test("the checks of a table chart look at the copied rows", () => {
  const rows = [
    { cells: { name: "Alpha", amount: 3 } },
    { cells: { name: "Beta", amount: -5 } },
  ];
  const text = tableChart({ form: "pie" });
  const refusal = chartPublishRefusal(text, "Sample", copyOf({ rows }));
  assert.equal(refusal?.code, "chart-checks-refused");
  assert.deepEqual(
    refusal.checks.map((check) => check.id),
    ["pie-negative"],
  );
  assert.match(refusal.checks[0].message, /Beta/);
  assert.equal(chartPublishRefusal(text, "Sample", copyOf()), null);
});

test("without the copy, or with one that is not complete, a table chart is refused", () => {
  const partial = [
    undefined,
    null,
    {},
    "rows",
    copyOf({ rows: undefined }),
    copyOf({ rows: [1] }),
    copyOf({ table: undefined }),
    copyOf({ internal: undefined }),
    copyOf({ everyRow: undefined }),
    copyOf({ leftOut: "name" }),
    copyOf({ hiddenColumns: ["amount"] }),
    copyOf({ hidden: undefined }),
    copyOf({ closedLinks: undefined }),
    copyOf({ leftOut: undefined }),
    copyOf({ leavesForReaders: undefined }),
    copyOf({ internal: ["secret", "margin", "nothing"] }),
    // The table marks `secret` internal.
    copyOf({ internal: ["margin"] }),
    copyOf({ everyRow: EVERY_ROW.slice(1) }),
    // One that fails on the way.
    Object.defineProperty(copyOf(), "people", {
      get() {
        throw new Error("Codename");
      },
    }),
  ];
  for (const [index, copy] of partial.entries()) {
    const refusal = chartPublishRefusal(tableChart(), "Sample", copy);
    assert.deepEqual(
      refusal?.checks.map((check) => check.id),
      ["reads-table"],
      String(index),
    );
  }
});

test("an inline chart is judged alike with and without the argument", () => {
  for (const text of [positivePie, negativePie, "not: [a chart"])
    for (const copy of [copyOf(), null, {}])
      assert.deepEqual(
        blockingChartChecks(text, copy),
        blockingChartChecks(text),
      );
});

const twoValues = (edit) =>
  tableChart({
    columns: ["name", "amount", "margin"],
    edit(value) {
      value.encoding.y = ["amount", "margin"];
      edit(value);
    },
  });

test("a step that shows an internal column is refused, with the step and the column", () => {
  const text = twoValues((value) => {
    value.steps = [
      { id: "costs", title: "Costs", state: { series: ["margin"] } },
      { id: "two", state: { emphasis: { mode: "pick", pick: "margin" } } },
    ];
  });
  const message = said(text, copyOf());
  assert.match(message, /The column “Margin”/);
  assert.match(message, /the step “Costs” \(its series\)/);
  assert.match(message, /step 2 \(its emphasis\)/);
  assert.deepEqual(idsOf(text, copyOf()), ["internal-column"]);
});

test("an emphasis that names an internal column is refused, with the place", () => {
  const text = twoValues((value) => {
    value.emphasis = { mode: "pick", picks: [{ series: "margin" }] };
  });
  assert.match(said(text, copyOf()), /The column “Margin”.*the emphasis/);
});

test("a column worked out from an internal one is internal", () => {
  const text = tableChart({
    columns: ["name", "margin"],
    edit(value) {
      value.data.table.columns.push(
        { key: "double", type: "number", formula: "{margin} * 2" },
        { key: "four", type: "number", formula: "{double} * 2" },
      );
      value.encoding.y = "four";
    },
  });
  const message = said(text, copyOf());
  assert.match(message, /The column “four”.*the value axis/);
  assert.match(message, /The column “double”.*a formula/);
});

/** Every role of the format that can name a column, and the place an answer says. */
const ROLES = {
  "encoding.x": "the category axis",
  "encoding.y": "the value axis",
  "encoding.series": "the series",
  "panels.by": "the panels",
  "panels.baseline": "the panels",
  "table.columns[].key": "a table column",
  "table.columns[].values": "a small line",
  "table.columns[].compare": "a small line",
  "table.columns[].target": "a target",
  "table.sort.key": "the order of the table",
  "map.symbols": "the map",
  "tree.parent": "the tree",
  "tree.operator": "the tree",
  "tree.unit": "the tree",
  "marks[].column": "a target",
  "marks[].at.series": "a note",
  "emphasis.pick": "the emphasis",
  "emphasis.picks[].series": "the emphasis",
  "parts[].series": "a part of the chart",
  "measures[].series": "a measure",
  "measures[].records": "a measure",
  "measures[].labels": "a measure",
  "measures[].baselines[].series": "a comparison of a measure",
  "steps[].state.panels.by": "its panels",
  "steps[].state.panels.baseline": "its panels",
  "steps[].state.emphasis.pick": "its emphasis",
  "steps[].state.emphasis.picks[].series": "its emphasis",
  "steps[].state.series": "its series",
  "design.colorBy.key": "the setting “Colour by column”",
  "design.groupBy": "the setting “Group by column”",
  "design.comparison.key": "the setting “Compare with column”",
  "design.size.key": "the setting “Size by column”",
  "design.labels.points.key": "the setting “Point labels from”",
  "design.shapeBy.key": "the setting “Shape by column”",
  "design.tone.key": "the setting “Tone by column”",
  "design.stripes.key": "the setting “Stripes by column”",
};
/** The places that hold a value or a sentence. */
const VALUES = [
  "marks[].at.x",
  "marks[].textAt.x",
  "marks[].from",
  "marks[].to",
  "window.from",
  "window.to",
  "emphasis.picks[].x",
  "steps[].title",
  "steps[].narration",
  "steps[].state.emphasis.picks[].x",
  "steps[].state.period.from",
  "steps[].state.period.to",
  "steps[].state.open",
];
/**
 * Properties of the format that name no column and no value of a text column: shapes, IDs,
 * settings of the drawing, numbers of the value axis and the chart's own texts.
 */
const NAMES_NOTHING =
  `chart title language form data encoding window panels marks emphasis table
  map tree text parts sizes steps design period measures options
  panels.order panels.sharedScale panels.columns panels.title
  marks[].id marks[].kind marks[].value marks[].label marks[].shade marks[].axis marks[].at
  marks[].text marks[].textAt marks[].textAt.y
  emphasis.mode emphasis.rule emphasis.picks
  table.columns table.columns[].kind table.columns[].good table.columns[].near
  table.columns[].label table.columns[].width table.columns[].phone table.columns[].column
  table.sort table.sort.order table.narrow
  map.layer map.edition map.scale map.steps map.breaks map.labels map.inset map.fit tree.direction
  parts[].id parts[].kind parts[].width parts[].value parts[].phone parts[].column parts[].form
  parts[].height parts[].text parts[].measure parts[].title parts[].sentence
  steps[].id steps[].state steps[].state.marks steps[].state.emphasis
  steps[].state.emphasis.mode steps[].state.emphasis.rule steps[].state.emphasis.picks
  steps[].state.panels steps[].state.panels.order steps[].state.panels.sharedScale
  steps[].state.panels.columns steps[].state.panels.title steps[].state.period
  steps[].state.focus
  period.label period.asOf period.day period.days
  measures[].id measures[].label measures[].unit measures[].currency measures[].duration
  measures[].decimals measures[].direction measures[].accumulates measures[].value
  measures[].noun measures[].baselines measures[].baselines[].id measures[].baselines[].label
  measures[].baselines[].value measures[].thresholds measures[].thresholds.onTrack
  measures[].thresholds.atRisk measures[].bands measures[].bands[].label measures[].bands[].to
  measures[].limit measures[].limit.value measures[].limit.label measures[].normal
  measures[].normal.low measures[].normal.high measures[].normal.label
  sizes.column sizes.column.order sizes.column.beside sizes.column.stacked
  sizes.phone sizes.phone.order sizes.phone.beside sizes.phone.stacked
  text.headline text.headline.text text.headline.show text.subheader text.subheader.text
  text.subheader.show text.note text.note.text text.note.show text.source text.source.text
  text.source.show text.byline text.byline.text text.byline.show text.download
  text.download.show text.logo text.logo.show text.description text.description.text
  data.columns data.columns[].key data.columns[].label data.columns[].type
  data.columns[].unit data.columns[].format data.columns[].format.style
  data.columns[].format.decimals data.columns[].formula data.rows data.table data.table.ref
  data.table.view data.table.columns data.table.columns[].key data.table.columns[].label
  data.table.columns[].type data.table.columns[].unit data.table.columns[].format
  data.table.columns[].format.style data.table.columns[].format.decimals
  data.table.columns[].formula`.split(/\s+/);

/** Every property path of the format's schema. */
function formatPaths() {
  const found = new Set();
  const walk = (node, path, inside) => {
    if (Array.isArray(node))
      return node.forEach((item) => walk(item, path, inside));
    if (typeof node !== "object" || node === null) return;
    const name = node.$ref?.split("/").at(-1);
    if (name && !inside.includes(name))
      walk(chartSchema.$defs[name], path, [...inside, name]);
    for (const [key, value] of Object.entries(node))
      if (key === "properties")
        for (const [property, sub] of Object.entries(value)) {
          const at = path ? `${path}.${property}` : property;
          found.add(at);
          walk(sub, at, inside);
        }
      else if (key === "items") walk(value, `${path}[]`, inside);
      else if (["oneOf", "anyOf", "allOf", "then", "else"].includes(key))
        walk(value, path, inside);
  };
  walk(chartSchema, "", []);
  return [...found];
}

test("every property of the chart format is judged: a column, a value or nothing", () => {
  const judged = new Set([...Object.keys(ROLES), ...VALUES, ...NAMES_NOTHING]);
  assert.deepEqual(
    formatPaths().filter((path) => !judged.has(path)),
    [],
    "new in the format: add it to CHART_PLACES when it names a column or a value",
  );
  assert.deepEqual(
    CHART_PLACES.map(({ path }) => path).sort(),
    [...Object.keys(ROLES), ...VALUES].sort(),
  );
});

/** A source that holds `leaf` at `path`, beside the declared column `secret`. */
function sourceAt(path, leaf) {
  const built = path
    .split(".")
    .reverse()
    .reduce(
      (inner, name) =>
        name.endsWith("[]")
          ? { [name.slice(0, -2)]: [inner] }
          : { [name]: inner },
      leaf,
    );
  return { ...built, data: { table: { columns: [{ key: "secret" }] } } };
}

test("a column is found in every role, with its place", () => {
  for (const [path, place] of Object.entries(ROLES)) {
    const uses = chartNames(sourceAt(path, "secret")).columns.filter(
      (use) => use.place !== "the data",
    );
    assert.deepEqual(
      uses.map((use) => [use.column, use.place, use.step]),
      [["secret", place, path.startsWith("steps") ? 1 : null]],
      path,
    );
  }
});

test("an internal column on the category axis, the values, the series or as a target is refused", () => {
  const roles = {
    "the category axis": ["secret", (v) => (v.encoding.x = "secret")],
    "the value axis": ["margin", (v) => (v.encoding.y = "margin")],
    "the series": ["secret", (v) => (v.encoding.series = "secret")],
    "a target": [
      "margin",
      (v) => (v.marks = [{ id: "t", kind: "target", column: "margin" }]),
    ],
  };
  for (const [place, [key, edit]] of Object.entries(roles)) {
    const text = tableChart({ columns: ["name", "amount", key], edit });
    assert.ok(
      chartColumnUses(text).some((use) => use.column === key),
      place,
    );
    const message = said(text, copyOf());
    assert.ok(message.includes(declare(key).label), `${place}: ${message}`);
    assert.ok(message.includes(place), `${place}: ${message}`);
  }
});

test("every starter chart, moved to a table, is refused for each column it reads", () => {
  let tried = 0;
  for (const [name, source] of Object.entries({
    ...CHART_STARTERS,
    ...CHART_FORM_STARTERS,
  })) {
    const moved = tableFormOf(readChart(source).chart, { ref: TABLE.ref });
    if (!moved.chart) continue;
    const text = serializeChart(moved.chart);
    const rows = moved.rows.map((cells) => ({ cells }));
    for (const column of moved.chart.data.columns) {
      const copy = {
        table: moved.table,
        rows,
        internal: [column.key],
        everyRow: rows,
        ...OPEN,
        mayOpenTable: true,
      };
      const ids = idsOf(text, copy);
      assert.ok(ids.includes("internal-column"), `${name}: ${column.key}`);
      tried += 1;
    }
  }
  assert.ok(tried > 20, String(tried));
});

const bySeries = (edit) =>
  tableChart({
    columns: ["name", "region", "amount"],
    edit(value) {
      value.encoding.series = "region";
      edit(value);
    },
  });

test("a value that stands only in an internal column is refused, and never repeated", () => {
  const places = {
    "step 1 (its text)": (v) =>
      (v.steps = [{ id: "a", narration: "Then falcon, at 7411." }]),
    "step 1 (its title)": (v) =>
      (v.steps = [{ id: "a", title: "Falcon leads" }]),
    "the emphasis": (v) => (v.emphasis = { mode: "pick", pick: "Falcon" }),
    "a part of the chart": (v) => (v.parts[0].series = "FALCON"),
    "a note": (v) =>
      (v.marks = [
        { id: "n", kind: "note", at: { x: "Falcon" }, text: "Here" },
      ]),
  };
  for (const [place, edit] of Object.entries(places)) {
    const refusal = chartPublishRefusal(bySeries(edit), "Sample", copyOf());
    assert.ok(refusal, place);
    const all = JSON.stringify(refusal);
    assert.match(all, /“Codename”/, place);
    assert.ok(all.includes(place), `${place}: ${all}`);
    assert.doesNotMatch(all, /falcon/i, place);
  }
  // A number that only an internal column holds.
  const narration = (text) =>
    bySeries((v) => (v.steps = [{ id: "a", narration: text }]));
  assert.match(said(narration("Up to 7411 now"), copyOf()), /“Margin”/);
  assert.doesNotMatch(said(narration("Up to 7411 now"), copyOf()), /7411/);
  // Part of a longer word or number is another one.
  assert.equal(said(narration("Falconry since 174110"), copyOf()), "");
});

test("a value that another column holds too, or a setting that says nothing secret, is no reason", () => {
  // "North" is a codename and also a region; 5 is a margin and also an amount.
  const text = bySeries((value) => {
    value.emphasis = { mode: "pick", pick: "North" };
    value.steps = [{ id: "a", narration: "North and Codename: 5 of them" }];
  });
  assert.equal(said(text, copyOf()), "");
});

test("without the right to the table no answer names anything of it", () => {
  const hidden = [
    /codename/i,
    /margin/i,
    /secret/i,
    /falcon/i,
    /amount/i,
    /name\b/i,
    /region/i,
    /Beta/,
    /3f0c2a52/,
  ];
  const cases = {
    use: [twoValues(() => {}), {}],
    value: [
      bySeries((v) => (v.steps = [{ id: "a", narration: "Falcon" }])),
      {},
    ],
    unreadable: [tableChart(), { leftOut: ["amount"] }],
    broken: [tableChart({ edit: (v) => (v.encoding.y = "nothing") }), {}],
    check: [
      tableChart({ form: "pie" }),
      { rows: [{ cells: { name: "Beta", amount: -5 } }] },
    ],
    empty: [tableChart(), { rows: [] }],
  };
  for (const [name, [text, patch]] of Object.entries(cases))
    for (const mayOpenTable of [false, undefined, "yes"]) {
      const copy = copyOf({ ...patch, mayOpenTable });
      const refusal = chartPublishRefusal(text, "Sample", copy);
      assert.ok(refusal, name);
      const all = JSON.stringify(refusal.checks);
      for (const pattern of hidden)
        assert.doesNotMatch(all, pattern, `${name}: ${pattern}`);
    }
});

test("a column readers would not get for another reason than people's names refuses", () => {
  const amount = (patch) => said(tableChart(), copyOf(patch));
  const reasons = {
    hidden: { hidden: ["amount"] },
    closedLinks: { closedLinks: ["amount"] },
    leftOut: { leftOut: ["amount"] },
    leavesForReaders: { leavesForReaders: ["amount"] },
    mark: {
      rows: [{ cells: { name: "Alpha", amount: { error: "hidden-source" } } }],
    },
  };
  for (const [name, patch] of Object.entries(reasons)) {
    assert.match(
      amount(patch),
      /The column “Amount” .*cannot be published/,
      name,
    );
    assert.deepEqual(
      idsOf(tableChart(), copyOf(patch)),
      ["column-not-readable"],
      name,
    );
  }
});

test("a column made from people's names is left out with its sentence, unless the chart needs it", () => {
  const columns = ["name", "amount", "region"];
  const text = tableChart({
    form: "table-with-small-charts",
    columns,
    edit(value) {
      value.table = {
        columns: columns.map((key) => ({
          key,
          kind: key === "amount" ? "number" : "text",
        })),
      };
    },
  });
  const copy = copyOf({ personOrigins: { region: "derived" } });
  assert.equal(said(text, copy), "");
  assert.deepEqual(
    resolveChart(text, copy).diagnostics.map((item) => item.message),
    ["Region is worked out from people's names and is left out of the chart."],
  );
  // On the category axis the chart cannot do without it.
  const needed = copyOf({ personOrigins: { name: "derived" } });
  assert.match(said(tableChart(), needed), /Name is worked out from people/);
});

test("a chart with nothing left to draw is refused", () => {
  assert.deepEqual(idsOf(tableChart(), copyOf({ rows: [] })), ["table-empty"]);
  const derived = copyOf({ personOrigins: { amount: "derived" } });
  assert.ok(chartPublishRefusal(tableChart(), "Sample", derived));
  const none = copyOf({ rows: [{ cells: { name: "Alpha" } }] });
  assert.deepEqual(idsOf(tableChart(), none), ["table-empty"]);
});

/** A table whose columns all may be internal, with one row of `cells` under the internal ones. */
function onTable(columns, cells, patch = {}) {
  const table = { columns: [...DEFINITION.columns.slice(0, 3), ...columns] };
  const everyRow = [{ cells: { ...EVERY_ROW[0].cells, ...cells } }];
  const { name, region, amount } = EVERY_ROW[0].cells;
  return copyOf({
    table,
    rows: [{ cells: { name, region, amount } }],
    everyRow,
    internal: [
      "secret",
      "margin",
      ...columns.filter((column) => column.internal).map(({ key }) => key),
    ].filter((key) => table.columns.some((column) => column.key === key)),
    ...patch,
  });
}

const narrated = (narration) =>
  bySeries((value) => (value.steps = [{ id: "a", narration }]));

test("a value of a link, of a lookup of links and of a typed name is found", () => {
  const link = { key: "deal", label: "Deal", type: "link", internal: true };
  const shown = { key: "shown", label: "Shown", type: "link" };
  const cells = { deal: [{ id: "r1", text: "Osprey" }] };
  const text = narrated("Then Osprey won");
  assert.match(said(text, onTable([link], cells)), /“Deal”/);
  // The same name in an open link column is no secret.
  const open = onTable([link, shown], {
    ...cells,
    shown: [{ id: "r1", text: "Osprey" }],
  });
  assert.equal(said(text, open), "");
  const lookup = { key: "via", label: "Via", type: "lookup", internal: true };
  const looked = onTable(
    [lookup],
    { via: [{ id: "r2", text: "Osprey" }] },
    { linkedColumns: { via: { type: "link" } } },
  );
  assert.match(said(text, looked), /“Via”/);
  const person = { key: "who", label: "Who", type: "person", internal: true };
  const typed = onTable([person], { who: { v: "Ada", bad: true } });
  assert.match(said(narrated("Ask Ada first"), typed), /“Who”/);
});

test("the values of a cell with several are found as the chart joins them", () => {
  const tags = { key: "tags", label: "Tags", type: "choice", internal: true };
  const text = bySeries(
    (value) => (value.emphasis = { mode: "pick", pick: "Osprey; Heron" }),
  );
  assert.match(
    said(text, onTable([tags], { tags: ["Osprey", "Heron"] })),
    /“Tags”/,
  );
});

test("a person column is known by its own linked type, whatever its key", () => {
  const person = {
    key: "constructor",
    label: "Who",
    type: "person",
    internal: true,
  };
  const copy = onTable(
    [person],
    { constructor: "u1" },
    { people: { u1: "Ada" }, linkedColumns: {} },
  );
  assert.match(said(narrated("Ask Ada first"), copy), /“Who”/);
});

test("a text that is no sound chart is refused without a word of it", () => {
  const text = tableChart({
    edit: (value) => (value.emphasis = { mode: "pick", pick: "Falcon" }),
  });
  assert.deepEqual(idsOf(text, copyOf()), ["table-rows"]);
  assert.doesNotMatch(
    JSON.stringify(chartPublishRefusal(text, "Sample", copyOf())),
    /falcon/i,
  );
});

test("any run of white space in a sentence counts as one space", () => {
  const code = { key: "code", label: "Code", type: "text", internal: true };
  const copy = onTable([code], { code: "Red  Heron" });
  for (const gap of [" ", "\n", "\u00a0", "  "])
    assert.match(
      said(narrated(`The red${gap}heron flies`), copy),
      /“Code”/,
      JSON.stringify(gap),
    );
});

test("the chart's own label of an open column clears no value", () => {
  const text = bySeries((value) => {
    value.data.table.columns[0].label = "Falcon";
    value.steps = [{ id: "a", narration: "Falcon" }];
  });
  const refusal = chartPublishRefusal(text, "Sample", copyOf());
  assert.match(JSON.stringify(refusal), /“Codename”/);
  assert.doesNotMatch(JSON.stringify(refusal), /falcon/i);
});

test("an answer whose column name would repeat the value names nothing", () => {
  const text = tableChart({
    columns: ["name", "amount", "secret"],
    edit(value) {
      value.data.table.columns[2].label = "Falcon list";
      value.steps = [{ id: "a", narration: "Falcon" }];
    },
  });
  const refusal = chartPublishRefusal(text, "Sample", copyOf());
  assert.deepEqual(
    refusal.checks.map((check) => check.message),
    ["This chart uses an internal column and cannot be published."],
  );
});

test("a text written out in a formula is a written value", () => {
  const text = tableChart({
    edit(value) {
      value.data.table.columns.push({
        key: "picked",
        type: "number",
        formula: 'IF({name} = "Falcon", {amount}, 0)',
      });
      value.encoding.y = "picked";
    },
  });
  const message = said(text, copyOf());
  assert.match(message, /“Codename”.*a formula/);
  assert.doesNotMatch(message, /falcon/i);
});

test("a value is found in every place that holds one, with the place", () => {
  for (const path of VALUES) {
    const { values } = chartNames(sourceAt(path, "Falcon"));
    const place = CHART_PLACES.find((one) => one.path === path).place;
    assert.deepEqual(
      values.map((one) => [one.value, one.place, one.step]),
      [["Falcon", place, path.startsWith("steps") ? 1 : null]],
      path,
    );
  }
});
