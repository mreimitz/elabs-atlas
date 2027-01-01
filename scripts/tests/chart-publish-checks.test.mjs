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
  blockingChartChecks,
  chartPublishRefusal,
  revisionText,
} from "../../server/managed/chart-publish-checks.mjs";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import { readChart } from "../../src/spec/chart-source.mjs";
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
