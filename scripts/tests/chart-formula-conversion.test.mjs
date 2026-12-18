/**
 * DG-596 M4: the chart formula conversion job (server/managed/chart-formula-conversion.mjs) and
 * its command (scripts/convert-chart-formulas.mjs), against a stub port. What it writes (one head
 * revision per changed chart, the old formulas moved to the Atlas formula language: the plain
 * conversion where it gives the old values on the chart's data, wrapped only where its empties
 * need it), what it skips (already new, nothing to do), what it leaves unchanged
 * (a failure, a chart saved in between), and that a second run writes nothing. The database side
 * is scripts/integration/managed-chart-formula-conversion.test.mjs.
 *
 * Run: node --test scripts/tests/chart-formula-conversion.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { parse as parseYaml } from "yaml";
import {
  CONVERSION_AUDIT_ACTION,
  CONVERSION_MESSAGE,
  CONVERSION_PAGE,
  ConversionError,
  createChartConversionPort,
  formatConversionReport,
  planChartConversion,
  proofOf,
  rewriteFormulas,
  runChartFormulaConversion,
} from "../../server/managed/chart-formula-conversion.mjs";
import { revisionHookNames } from "../../server/managed/revision-hooks.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { storedFormulaFor } from "../../src/spec/chart-formula.mjs";
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";
import {
  loadConvertEnvironment,
  parseConvertArgs,
  runConvertCli,
} from "../convert-chart-formulas.mjs";

const ACTOR = "00000000-0000-4000-8000-000000000001";
/** The author of every stub chart's head revision (not the administrator who runs the job). */
const AUTHOR = "00000000-0000-4000-8000-0000000000a1";

/** A chart text with a text column `m`, the given columns and rows (YAML flow lines). */
const chart = (columns, rows, y = "c") => `chart: 1
title: Revenue  # the title stays
form: line
data:
  columns:
    - { key: m, label: Month, type: text }
${columns.map((c) => `    - ${c}`).join("\n")}
  rows:
${rows.map((r) => `    - ${r}`).join("\n")}
encoding:
  x: m
  y: ${y}
parts:
  - { id: p1, kind: chart }
`;

const SIMPLE = chart(
  [
    "{ key: a, type: number }",
    "{ key: b, type: number }",
    "{ key: c, type: number, formula: a - b }",
  ],
  ["[Jan, 5, 2]", "[Feb, 7, 1]"],
);
const EMPTY = chart(
  [
    "{ key: a, type: number }",
    "{ key: b, type: number }",
    "{ key: c, type: number, formula: a - b }",
  ],
  ["[Jan, 5, 2]", "[Feb, null, 1]"],
);
const ALREADY_NEW = chart(
  ["{ key: a, type: number }", '{ key: c, type: number, formula: "{a} * 2" }'],
  ["[Jan, 5]"],
);
const NO_FORMULAS = chart(
  ["{ key: a, type: number }", "{ key: c, type: number }"],
  ["[Jan, 5, 1]"],
);

const formulasOf = (text) =>
  parseYaml(text)
    .data.columns.filter((column) => column.formula !== undefined)
    .map((column) => column.formula);

/**
 * A port over an in-memory set of documents, each with its revisions; the head is the last one.
 * Records every read of a head and every append, and fails an append the test asks it to.
 */
function stubPort(texts, { administrators = [ACTOR], failAppend = {} } = {}) {
  const documents = new Map();
  for (const [id, text] of Object.entries(texts))
    documents.set(id, {
      version: "1",
      revisions: [{ id: `${id}-r1`, text, published: true }],
    });
  const calls = { heads: [], appends: [] };
  const port = {
    documents,
    calls,
    async isAdministrator(actorId) {
      return administrators.includes(actorId);
    },
    async chartIds({ after, limit }) {
      return [...documents.keys()]
        .sort()
        .filter((id) => after === null || id > after)
        .slice(0, limit);
    },
    async head(id) {
      calls.heads.push(id);
      const document = documents.get(id);
      if (!document) return null;
      const head = document.revisions.at(-1);
      return {
        revisionId: head.id,
        version: document.version,
        title: `Chart ${id}`,
        deleted: false,
        text: head.text,
        schemaVersion: "1",
        rendererVersion: "1",
        authorId: head.authorId ?? AUTHOR,
      };
    },
    async appendHead(input) {
      calls.appends.push(input);
      if (failAppend[input.id]) throw failAppend[input.id];
      const document = documents.get(input.id);
      const head = document.revisions.at(-1);
      if (
        head.id !== input.expectedRevisionId ||
        document.version !== input.expectedVersion
      )
        throw new StoreError("conflict", "stale");
      const revisionId = `${input.id}-r${document.revisions.length + 1}`;
      document.revisions.push({
        id: revisionId,
        text: input.text,
        published: false,
        authorId: input.authorId,
        auditActorId: input.actorId,
        requestId: input.requestId,
      });
      document.version = String(Number(document.version) + 1);
      return revisionId;
    },
  };
  return port;
}

const run = (port, options = {}) =>
  runChartFormulaConversion({
    port,
    apply: true,
    actorId: ACTOR,
    runId: "run-1",
    ...options,
  });

const SUB = "{a} - {b}";
const STORED_SIMPLE = 'IF(OR({a} = "", {b} = ""), "", {a} - {b})';

test("an old formula is stored as its plain conversion when the data allows, wrapped only where its empties need it, the rest of the text byte for byte", () => {
  const plan = planChartConversion(SIMPLE);
  assert.equal(plan.action, "convert");
  assert.deepEqual(plan.columns, [
    { key: "c", before: "a - b", after: SUB, wrapped: false },
  ]);
  assert.deepEqual(plan.wrapped, []);
  assert.equal(
    plan.text,
    SIMPLE.replace("formula: a - b }", `formula: ${JSON.stringify(SUB)} }`),
  );
  // An empty cell the old language left empty would be 0 in the plain form: wrapped.
  assert.equal(storedFormulaFor("a - b"), STORED_SIMPLE);
  const empty = planChartConversion(EMPTY);
  assert.equal(empty.action, "convert");
  assert.deepEqual(empty.columns, [
    { key: "c", before: "a - b", after: STORED_SIMPLE, wrapped: true },
  ]);
  assert.deepEqual(empty.wrapped, ["c"]);
  assert.equal(
    empty.text,
    EMPTY.replace(
      "formula: a - b }",
      `formula: ${JSON.stringify(STORED_SIMPLE)} }`,
    ),
  );
});

test("empties, chains and column functions keep their values: storedFormulaFor's form where the data needs it, else the plain one", () => {
  const cases = [
    [EMPTY, ["a - b"]],
    [
      chart(
        [
          "{ key: a, type: number }",
          "{ key: b, type: number }",
          "{ key: d, type: number, formula: a + b }",
          "{ key: c, type: number, formula: d * 2 }",
        ],
        ["[Jan, 5, 2]", "[Feb, ~, 1]"],
      ),
      ["a + b", "d * 2"],
    ],
    [
      chart(
        [
          "{ key: a, type: number }",
          "{ key: c, type: number, formula: a - previous(a) }",
        ],
        ["[Jan, 5]", "[Feb, 7]"],
      ),
      ["a - previous(a)"],
    ],
    [
      chart(
        [
          "{ key: a, type: number }",
          "{ key: c, type: number, formula: running(a) }",
        ],
        ["[Jan, 1]", "[Feb, ~]", "[Mar, 3]"],
      ),
      ["running(a)"],
    ],
    [
      chart(
        [
          "{ key: a, type: number }",
          "{ key: g, type: text }",
          '{ key: c, type: number, formula: "total(a, g)" }',
        ],
        ["[Jan, ~, x]", "[Feb, ~, x]", "[Mar, 3, y]"],
      ),
      ["total(a, g)"],
    ],
    [
      chart(
        [
          "{ key: a, type: number }",
          "{ key: g, type: text }",
          '{ key: c, type: number, formula: "a / total(a, g) * 100" }',
        ],
        ["[Jan, 5, x]", "[Feb, 15, x]", "[Mar, 3, y]"],
      ),
      ["a / total(a, g) * 100"],
      ["{a} / SUM(ALLROWS({a}, {g})) * 100"],
    ],
  ];
  for (const [text, olds, plain] of cases) {
    const plan = planChartConversion(text);
    assert.equal(plan.action, "convert", JSON.stringify(plan));
    assert.deepEqual(
      formulasOf(plan.text),
      plain ?? olds.map(storedFormulaFor),
    );
    assert.deepEqual(plan.wrapped.length > 0, plain === undefined);
  }
});

test("a division by 0 is an error before and after: the chart converts and counts the cell", () => {
  const div0 = chart(
    [
      "{ key: a, type: number }",
      "{ key: b, type: number }",
      "{ key: c, type: number, formula: a / b }",
    ],
    ["[Jan, 5, 0]", "[Feb, 7, 2]"],
  );
  const plan = planChartConversion(div0);
  assert.equal(plan.action, "convert", JSON.stringify(plan));
  assert.equal(plan.errorCells, 1);
});

test("a chart already in the new language, or with nothing to change, is skipped", () => {
  assert.deepEqual(planChartConversion(ALREADY_NEW), {
    action: "skip",
    reason: "already-new",
  });
  assert.deepEqual(planChartConversion(NO_FORMULAS), {
    action: "skip",
    reason: "no-formulas",
  });
  const constant = chart(
    ["{ key: a, type: number }", '{ key: c, type: number, formula: "1 + 2" }'],
    ["[Jan, 5]"],
  );
  assert.deepEqual(planChartConversion(constant), {
    action: "skip",
    reason: "unchanged",
  });
  assert.deepEqual(planChartConversion("not: [a chart"), {
    action: "skip",
    reason: "no-formulas",
  });
});

test("every converted text is new on its next reading: the conversion never applies twice", () => {
  const texts = [
    SIMPLE,
    EMPTY,
    chart(
      [
        "{ key: a, type: number }",
        '{ key: c, type: number, formula: "round(min(a, 3) / 3, 2)" }',
      ],
      ["[Jan, 5]", "[Feb, 1]"],
    ),
    chart(
      [
        "{ key: a, type: number }",
        "{ key: d, type: number, formula: running(a) }",
        "{ key: c, type: number, formula: d - previous(d) }",
      ],
      ["[Jan, 1]", "[Feb, 2]", "[Mar, 4]"],
    ),
  ];
  for (const text of texts) {
    const plan = planChartConversion(text);
    assert.equal(plan.action, "convert", JSON.stringify(plan));
    assert.deepEqual(planChartConversion(plan.text), {
      action: "skip",
      reason: "already-new",
    });
  }
});

test("a chart that cannot be converted safely fails, with the reason and its formulas", () => {
  const unreadable = chart(
    ["{ key: a, type: number }", '{ key: c, type: number, formula: "a ^ 2" }'],
    ["[Jan, 3]"],
  );
  const failed = planChartConversion(unreadable);
  assert.equal(failed.action, "fail");
  assert.equal(failed.reason, "unreadable-formula");
  assert.deepEqual(failed.columns, [
    { key: "c", formula: "a ^ 2", state: "unreadable" },
  ]);
  const mixed = chart(
    [
      "{ key: a, type: number }",
      "{ key: d, type: number, formula: a * 2 }",
      '{ key: c, type: number, formula: "{a} * 3" }',
    ],
    ["[Jan, 3]"],
  );
  assert.equal(planChartConversion(mixed).reason, "mixed-formulas");
  const block = SIMPLE.replace(
    "    - { key: c, type: number, formula: a - b }",
    "    - key: c\n      type: number\n      formula: |\n        a - b",
  );
  assert.equal(planChartConversion(block).reason, "text-rewrite");
});

/** `a / b + c` over b = 0 and an empty c: the old language reports the division, the plain form too. */
const ERROR_NEXT_TO_EMPTY = chart(
  [
    "{ key: a, type: number }",
    "{ key: b, type: number }",
    "{ key: e, type: number }",
    "{ key: c, type: number, formula: a / b + e }",
  ],
  ["[Jan, 5, 0, ~]", "[Feb, 6, 2, 1]"],
);

/** `total(a, g)` over groups "X" and "x": two groups in the old language, one in Excel's. */
const CASE_GROUPS = chart(
  [
    "{ key: a, type: number }",
    "{ key: g, type: text }",
    '{ key: c, type: number, formula: "total(a, g)" }',
  ],
  ["[Jan, 1, X]", "[Feb, 2, x]"],
);

test("an error next to an empty cell is an error in the plain form too: the chart converts unwrapped", () => {
  const plan = planChartConversion(ERROR_NEXT_TO_EMPTY);
  assert.equal(plan.action, "convert", JSON.stringify(plan));
  assert.deepEqual(formulasOf(plan.text), ["{a} / {b} + {e}"]);
  assert.deepEqual(plan.wrapped, []);
});

test("values that would change fail the chart (values-differ) with the first differing cell; it keeps its formula", () => {
  const plan = planChartConversion(CASE_GROUPS);
  assert.equal(plan.action, "fail", JSON.stringify(plan));
  assert.equal(plan.reason, "values-differ");
  assert.equal(plan.differing, 2);
  assert.deepEqual(plan.differ, [
    { column: "c", row: 0, before: 1, after: 3 },
    { column: "c", row: 1, before: 2, after: 3 },
  ]);
  assert.match(plan.message, /row 1 of c/);
  assert.deepEqual(plan.proposed, [
    { key: "c", formula: storedFormulaFor("total(a, g)") },
  ]);
  assert.equal(plan.text, undefined);
});

/** `a / b` over an empty b: the old language leaves the cell empty, Excel's divides by 0. */
const DIVIDE_BY_EMPTY = chart(
  [
    "{ key: a, type: number }",
    "{ key: b, type: number }",
    "{ key: c, type: number, formula: a / b }",
  ],
  ["[Jan, 6, ~]", "[Feb, 6, 2]"],
);

test("a new error where the old language left a cell silently empty is no match: the wrapped form is stored", () => {
  const plan = planChartConversion(DIVIDE_BY_EMPTY);
  assert.equal(plan.action, "convert", JSON.stringify(plan));
  assert.deepEqual(formulasOf(plan.text), [storedFormulaFor("a / b")]);
  assert.deepEqual(plan.wrapped, ["c"]);
  assert.equal(plan.errorCells, 0);
});

test("the proof: an old number against a new error differs, an error on both sides does not", () => {
  const columns = [
    { key: "m", type: "text" },
    { key: "a", type: "number" },
    { key: "b", type: "number" },
    { key: "c", type: "number", formula: "a * 1" },
  ];
  const rows = [
    ["Jan", 6, 0],
    ["Feb", 6, 2],
  ];
  const withFormula = (formula) =>
    columns.map((column) => (column.formula ? { ...column, formula } : column));
  // Row 0: 6 before, #DIV/0! after.
  assert.deepEqual(proofOf(columns, withFormula("{a} / {b} * {b}"), rows), {
    differ: [{ column: "c", row: 0, before: 6, after: "(error)" }],
    errorCells: 0,
  });
  const dividing = withFormula("a / b");
  assert.deepEqual(proofOf(dividing, withFormula("{a} / {b}"), rows), {
    differ: [],
    errorCells: 1,
  });
});

test("a stored formula past the format's limit fails the chart (too-long)", () => {
  const keys = Array.from(
    { length: 12 },
    (_, i) =>
      `quarterly_revenue_of_the_northern_sales_region_${String(i).padStart(2, "0")}`,
  );
  const old = keys.join(" + ");
  assert.ok(old.length <= CHART_LIMITS.formula, `${old.length}`);
  assert.ok(storedFormulaFor(old).length > CHART_LIMITS.formula);
  const text = chart(
    [
      ...keys.map((key) => `{ key: ${key}, type: number }`),
      `{ key: c, type: number, formula: ${JSON.stringify(old)} }`,
    ],
    // An empty cell: the plain form would add it as 0, so only the wrapped form keeps the values.
    [
      `[Jan, ~, ${keys
        .slice(1)
        .map(() => "1")
        .join(", ")}]`,
    ],
  );
  const plan = planChartConversion(text);
  assert.equal(plan.action, "fail", JSON.stringify(plan));
  assert.equal(plan.reason, "too-long");
  assert.match(plan.message, /the limit is 1000/);
});

test("rewriteFormulas changes only the formula values, comments and spacing kept", () => {
  const text = `# a comment\ndata:\n  columns:\n    - key: a   # first\n      type: number\n    - { key: c, type: number, formula: 'a * 2' }  # computed\n  rows: [[1]]\n`;
  assert.equal(
    rewriteFormulas(text, new Map([[1, '{a} * 2 & "x"']])),
    text.replace("'a * 2'", '"{a} * 2 & \\"x\\""'),
  );
  assert.equal(rewriteFormulas(text, new Map([[0, "x"]])), null);
});

test("rewriteFormulas refuses an edit that would change more than the formula: an anchored formula read again through an alias", () => {
  const text = `data:\n  columns:\n    - { key: a, type: number }\n    - { key: c, type: number, formula: &f a * 2 }\n  rows: [[1]]\nnote: *f\n`;
  assert.equal(rewriteFormulas(text, new Map([[1, "{a} * 2"]])), null);
});

test("the run writes one head revision per changed chart, read at its head, and the report counts it", async () => {
  const port = stubPort({
    c1: SIMPLE,
    c2: EMPTY,
    c3: ALREADY_NEW,
    c4: NO_FORMULAS,
  });
  const report = await run(port);
  assert.deepEqual(report.counts, {
    charts: 4,
    converted: 2,
    wrapped: 1,
    skipped: 2,
    failed: 0,
  });
  assert.equal(report.mode, "apply");
  assert.equal(report.message, CONVERSION_MESSAGE);
  assert.deepEqual(report.skipped, {
    "no-formulas": 1,
    "already-new": 1,
    unchanged: 0,
    gone: 0,
  });
  assert.deepEqual(report.converted, [
    { id: "c1", revisionId: "c1-r2", fromRevisionId: "c1-r1" },
    { id: "c2", revisionId: "c2-r2", fromRevisionId: "c2-r1" },
  ]);
  assert.deepEqual(report.wrapped, [
    {
      id: "c2",
      title: "Chart c2",
      columns: [
        { key: "c", before: "a - b", after: STORED_SIMPLE, wrapped: true },
      ],
    },
  ]);
  // Head only: each append names the head and version it read; earlier revisions untouched.
  assert.deepEqual(
    port.calls.appends.map((a) => [
      a.id,
      a.expectedRevisionId,
      a.expectedVersion,
    ]),
    [
      ["c1", "c1-r1", "1"],
      ["c2", "c2-r1", "1"],
    ],
  );
  for (const append of port.calls.appends) {
    assert.equal(append.actorId, ACTOR);
    assert.equal(append.requestId, "chart-formula-conversion:run-1");
  }
  assert.equal(port.documents.get("c1").revisions[0].text, SIMPLE);
  assert.equal(port.documents.get("c1").revisions[0].published, true);
  assert.equal(port.documents.get("c3").revisions.length, 1);
  assert.equal(port.documents.get("c4").revisions.length, 1);
  assert.match(formatConversionReport(report), /converted 2, wrapped 1/);
});

test("a converted revision keeps its old head's author; the audit names the administrator", async () => {
  const OTHER_AUTHOR = "00000000-0000-4000-8000-0000000000a2";
  const port = stubPort({ c1: SIMPLE });
  port.documents.get("c1").revisions[0].authorId = OTHER_AUTHOR;
  const report = await run(port);
  assert.equal(report.counts.converted, 1);
  const [, written] = port.documents.get("c1").revisions;
  assert.equal(written.authorId, OTHER_AUTHOR);
  assert.equal(written.auditActorId, ACTOR);
  // Only the author is carried: review target and base are append's to derive.
  const [append] = port.calls.appends;
  assert.equal("reviewTargetId" in append, false);
  assert.equal("reviewBasePublicationId" in append, false);
});

test("a second run writes nothing: every converted chart is already new", async () => {
  const port = stubPort({ c1: SIMPLE, c2: EMPTY });
  await run(port);
  port.calls.appends.length = 0;
  const again = await run(port, { runId: "run-2" });
  assert.equal(port.calls.appends.length, 0);
  assert.deepEqual(again.counts, {
    charts: 2,
    converted: 0,
    wrapped: 0,
    skipped: 2,
    failed: 0,
  });
  assert.equal(again.skipped["already-new"], 2);
});

test("the dry run works out the same and writes nothing", async () => {
  const port = stubPort({ c1: SIMPLE, c2: EMPTY });
  const report = await runChartFormulaConversion({
    port,
    runId: "proof",
  });
  assert.equal(report.mode, "dry-run");
  assert.equal(port.calls.appends.length, 0);
  assert.deepEqual(report.counts.converted, 2);
  assert.deepEqual(report.converted, [
    { id: "c1", fromRevisionId: "c1-r1" },
    { id: "c2", fromRevisionId: "c2-r1" },
  ]);
});

test("a chart that fails is left unchanged and listed; the others still convert", async () => {
  const bad = chart(
    ["{ key: a, type: number }", '{ key: c, type: number, formula: "a ^ 2" }'],
    ["[Jan, 3]"],
  );
  const port = stubPort(
    { c0: CASE_GROUPS, c1: bad, c2: SIMPLE, c3: EMPTY },
    {
      failAppend: {
        c2: new StoreError("conflict", "stale"),
        c3: new StoreError("locked", "editing"),
      },
    },
  );
  const report = await run(port);
  assert.equal(report.counts.failed, 4);
  assert.equal(report.counts.converted, 0);
  assert.deepEqual(
    report.failed.map((f) => [f.id, f.reason]),
    [
      ["c0", "values-differ"],
      ["c1", "unreadable-formula"],
      ["c2", "changed-during-run"],
      ["c3", "locked"],
    ],
  );
  for (const id of ["c0", "c1", "c2", "c3"])
    assert.equal(port.documents.get(id).revisions.length, 1);
  // Only the charts that passed the proof reached a write.
  assert.deepEqual(
    port.calls.appends.map((a) => a.id),
    ["c2", "c3"],
  );
  assert.deepEqual(report.failed[0].differ, [
    { column: "c", row: 0, before: 1, after: 3 },
    { column: "c", row: 1, before: 2, after: 3 },
  ]);
  // The next run tries them again.
  const next = stubPort({ c2: SIMPLE });
  assert.equal((await run(next)).counts.converted, 1);
});

test("a chart saved between the read and the write is not overwritten", async () => {
  const port = stubPort({ c1: SIMPLE });
  const head = port.head.bind(port);
  port.head = async (id) => {
    const read = await head(id);
    // Someone saves after the job read the head.
    port.documents.get(id).revisions.push({ id: "c1-user", text: EMPTY });
    port.documents.get(id).version = "2";
    return read;
  };
  const report = await run(port);
  assert.deepEqual(
    report.failed.map((f) => f.reason),
    ["changed-during-run"],
  );
  assert.equal(port.documents.get("c1").revisions.at(-1).id, "c1-user");
});

test("charts are read page by page, every one once", async () => {
  const texts = {};
  for (let i = 0; i < CONVERSION_PAGE + 3; i++)
    texts[`c${String(i).padStart(4, "0")}`] = NO_FORMULAS;
  const port = stubPort(texts);
  const report = await run(port);
  assert.equal(report.counts.charts, CONVERSION_PAGE + 3);
  assert.equal(new Set(port.calls.heads).size, CONVERSION_PAGE + 3);
});

test("writing needs an active Atlas administrator and a run id", async () => {
  const port = stubPort({ c1: SIMPLE });
  await assert.rejects(
    run(port, { actorId: "00000000-0000-4000-8000-000000000002" }),
    (error) => error.code === "administrator-required",
  );
  await assert.rejects(
    run(port, { actorId: null }),
    (error) => error.code === "administrator-required",
  );
  await assert.rejects(
    run(port, { runId: "" }),
    (error) => error instanceof ConversionError && error.code === "usage",
  );
  assert.equal(port.calls.appends.length, 0);
  assert.equal(port.calls.heads.length, 0);
});

/**
 * A store over one chart `c1` (head `SIMPLE`, written by `AUTHOR`) for the database port; `held`
 * names the holder of a live editing lock on it, answered as the lock query asks (`holder_id <> $2`).
 */
function fakeStore({ held = null } = {}) {
  const seen = [];
  const store = {
    seen,
    read: async (fn) =>
      fn({
        query: async (sql, params) => {
          seen.push([sql, params]);
          if (sql.includes("FROM subjects")) return { rows: [{}] };
          if (sql.startsWith("SELECT id FROM documents"))
            return { rows: params[0] === null ? [{ id: "c1" }] : [] };
          if (params[0] !== "c1") return { rows: [] };
          return {
            rows: [
              {
                version: "3",
                head_revision_id: "r1",
                title: "Chart c1",
                deleted: false,
                source_bytes: Buffer.from(SIMPLE),
                schema_version: "1",
                renderer_version: "1",
                actor_id: AUTHOR,
              },
            ],
          };
        },
      }),
    transaction: async (fn) =>
      fn({
        query: async (sql, params) => {
          seen.push([sql, params]);
          if (sql.includes("pg_attribute"))
            return { rows: [{ editing_locks: true }] };
          if (sql.includes("editing_locks"))
            return {
              rows:
                held !== null && held !== params[1]
                  ? [{ display_name: "Ann Author" }]
                  : [],
            };
          return { rows: [] };
        },
        documents: {
          lockIds: async (ids) => {
            seen.push(["lockIds", ids]);
            return ids;
          },
          append: async (input) => {
            seen.push(["append", input]);
            return { headRevisionId: "r2" };
          },
        },
      }),
  };
  return store;
}

test("the database port writes through documents.append as the old head's author, with the message, the head and the audit action", async () => {
  const store = fakeStore();
  const { seen } = store;
  const port = createChartConversionPort(store);
  assert.equal(await port.isAdministrator("not-a-uuid"), false);
  assert.equal(seen.length, 0);
  assert.equal(await port.head("d1"), null);
  assert.match(seen[0][0], /JOIN revisions r ON r\.id=d\.head_revision_id/);
  assert.match(seen[0][0], /r\.actor_id FROM/);
  assert.equal((await port.head("c1")).authorId, AUTHOR);
  const id = await port.appendHead({
    id: "c1",
    expectedRevisionId: "r1",
    expectedVersion: "3",
    text: "x",
    schemaVersion: "1",
    rendererVersion: "1",
    actorId: ACTOR,
    authorId: AUTHOR,
    requestId: "chart-formula-conversion:run",
  });
  assert.equal(id, "r2");
  const [, input] = seen.at(-1);
  // The chart's row is locked before the editing-lock check, so no lock is taken in between.
  const order = seen.map(([what]) =>
    what === "lockIds" || what === "append"
      ? what
      : String(what).includes("FROM public.editing_locks")
        ? "editing-lock"
        : null,
  );
  assert.deepEqual(
    order.filter((what) => what !== null),
    ["lockIds", "editing-lock", "append"],
  );
  assert.deepEqual(seen.find(([what]) => what === "lockIds")[1], ["c1"]);
  // The revision is the old head's author's, the audit row the administrator's; no explicit
  // review base or target: append derives them as for any save without one.
  assert.equal(input.revision.actorId, AUTHOR);
  assert.equal("reviewBasePublicationId" in input.revision, false);
  assert.equal("reviewTargetId" in input.revision, false);
  assert.equal("reviewBasePublicationId" in input, false);
  assert.equal(input.expectedHeadRevisionId, "r1");
  assert.equal(input.expectedVersion, "3");
  assert.equal(input.revision.summary, CONVERSION_MESSAGE);
  assert.equal(input.revision.kind, "edit");
  assert.equal(Buffer.from(input.revision.sourceBytes).toString(), "x");
  assert.deepEqual(input.audit, {
    actorId: ACTOR,
    action: CONVERSION_AUDIT_ACTION,
    requestId: "chart-formula-conversion:run",
  });
});

test("a chart its own author holds open is not converted: listed as locked, nothing appended", async () => {
  const store = fakeStore({ held: AUTHOR });
  const report = await runChartFormulaConversion({
    port: createChartConversionPort(store),
    apply: true,
    actorId: ACTOR,
    runId: "run-1",
  });
  assert.deepEqual(
    report.failed.map((entry) => [entry.id, entry.reason]),
    [["c1", "locked"]],
  );
  assert.equal(report.counts.converted, 0);
  assert.equal(store.seen.filter(([kind]) => kind === "append").length, 0);
  // Nobody holding it: the same chart converts.
  const free = fakeStore();
  const converted = await runChartFormulaConversion({
    port: createChartConversionPort(free),
    apply: true,
    actorId: ACTOR,
    runId: "run-1",
  });
  assert.equal(converted.counts.converted, 1);
});

test("a process that runs the job alone registers the hooks every save runs", () => {
  const names = revisionHookNames();
  for (const name of [
    "editing.lock",
    "search.text",
    "history.digest",
    "blocks.pins",
  ])
    assert.ok(names.includes(name), name);
});

test("the command needs one mode, an administrator to write, and a database the operator names", async () => {
  assert.throws(() => parseConvertArgs([]), /exactly one/);
  assert.throws(
    () => parseConvertArgs(["--dry-run", "--apply"]),
    /exactly one/,
  );
  assert.throws(() => parseConvertArgs(["--apply"]), /--actor/);
  assert.throws(
    () => parseConvertArgs(["--apply", "--actor", "someone"]),
    /--actor/,
  );
  assert.throws(
    () => parseConvertArgs(["--dry-run", "--actor", ACTOR]),
    /--apply only/,
  );
  assert.throws(() => parseConvertArgs(["--dry-run", "--force"]), /Unknown/);
  assert.deepEqual(
    parseConvertArgs(["--apply", "--actor", ACTOR]).actorId,
    ACTOR,
  );
  assert.throws(
    () => loadConvertEnvironment({ DATABASE_URL: "postgres://x", PGHOST: "x" }),
    (error) => error.code === "database-config-required",
  );
  assert.throws(
    () =>
      loadConvertEnvironment({
        ATLAS_ADMIN_DATABASE_URL: "postgres://x",
        ATLAS_ADMIN_DATABASE_TLS: "off",
      }),
    (error) => error.code === "database-config-required",
  );
  assert.equal(
    loadConvertEnvironment({ ATLAS_ADMIN_DATABASE_URL: "postgres://x" }).tls,
    "verify",
  );
  let created = 0;
  const createStore = () => {
    created += 1;
    return { ready: async () => true, close: async () => {} };
  };
  await assert.rejects(
    runConvertCli({ argv: ["--dry-run"], env: {}, deps: { createStore } }),
    (error) => error.code === "database-config-required",
  );
  assert.equal(created, 0, "nothing reaches the database before the checks");
});

test("the command's dry run reads through the store, writes the report to a new file and closes", async () => {
  const port = stubPort({ c1: SIMPLE });
  let closed = false;
  const written = [];
  const store = {
    ready: async () => true,
    close: async () => {
      closed = true;
    },
    read: async (fn) =>
      fn({
        query: async (sql, params) => {
          if (sql.startsWith("SELECT id FROM documents"))
            return {
              rows: (
                await port.chartIds({ after: params[0], limit: params[1] })
              ).map((id) => ({ id })),
            };
          const head = await port.head(params[0]);
          return {
            rows: [
              {
                version: head.version,
                head_revision_id: head.revisionId,
                title: head.title,
                deleted: false,
                source_bytes: Buffer.from(head.text),
                schema_version: "1",
                renderer_version: "1",
              },
            ],
          };
        },
      }),
    transaction: async () => assert.fail("the dry run writes nothing"),
  };
  const out = await runConvertCli({
    argv: ["--dry-run", "--report", "report.json"],
    env: {
      ATLAS_ADMIN_DATABASE_URL: "postgres://x",
      ATLAS_ADMIN_DATABASE_TLS: "disable",
    },
    cwd: "/reports",
    deps: {
      createStore: () => store,
      runId: "cli",
      writeReport: async (...args) => written.push(args),
    },
  });
  assert.equal(out.report.counts.converted, 1);
  assert.equal(out.report.mode, "dry-run");
  assert.ok(closed);
  assert.equal(written.length, 1);
  assert.equal(written[0][0], "/reports/report.json");
  assert.deepEqual(written[0][2], { flag: "wx", mode: 0o600 });
  assert.equal(JSON.parse(written[0][1]).run, "cli");
});
