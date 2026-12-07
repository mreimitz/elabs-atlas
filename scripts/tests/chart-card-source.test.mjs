/**
 * DG-562: the key-figure card forms of the chart format (src/spec/chart-card-source.mjs, its
 * catalogue src/spec/chart-card-schema.mjs and its starters). Every card starter is valid and
 * is the same chart after it is written back and read again, every card diagnostic code has a
 * failing source that yields that code at a stated path, every card limit has a source one
 * over it, and a chart of a drawn form is read exactly as before.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { parse, stringify } from "yaml";
import {
  CARD_OPTIONS,
  CARD_SENTENCES,
  CARD_VALUES,
  CHART_CARD_DIAGNOSTIC_CODES,
  CHART_CARD_LIMITS,
  cardPlaceholdersIn,
  isCardPlaceholder,
} from "../../src/spec/chart-card-schema.mjs";
import {
  CHART_CARD_FORMS,
  CHART_DIAGNOSTIC_CODES,
  CARD_DRAWS,
  CHART_FORMS,
  CHART_QUESTIONS,
  chartForm,
} from "../../src/spec/chart-schema.mjs";
import {
  isCardChart,
  loadChart,
  serializeChart,
} from "../../src/spec/chart-source.mjs";
import {
  CHART_CARD_STARTERS,
  CHART_CARD_STARTER_LABELS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";

const CARD_FORMS = [
  "target-bullet",
  "multi-baseline",
  "pace",
  "status-threshold",
  "streak",
  "forecast",
  "trend-reference",
  "composition",
  "movers",
  "distribution",
  "ratio-unit",
  "hero-satellites",
];

/** The diagnostics of a starter after `change` altered its plain value. */
function broken(starter, change) {
  const source = parse(CHART_CARD_STARTERS[starter]);
  change(source);
  const { chart, diagnostics } = loadChart(
    stringify(source, { aliasDuplicateObjects: false }),
  );
  assert.equal(chart, null, "a source with a diagnostic gives no chart");
  return diagnostics;
}
/** Asserts that the changed starter reports `code` at `path`. */
function refuses(starter, change, code, path) {
  const diagnostics = broken(starter, change);
  const found = diagnostics.find((d) => d.code === code && d.path === path);
  assert.ok(
    found,
    `expected ${code} at ${path}; got ${diagnostics.map((d) => `${d.code}@${d.path}`).join(", ")}`,
  );
  assert.equal(found.severity, "error");
  assert.ok(found.message.length > 0);
  return found;
}
const many = (n, make) => Array.from({ length: n }, (_, index) => make(index));

test("the catalogue lists twelve card forms: valid sources, drawn as cards", () => {
  assert.deepEqual(
    CHART_CARD_FORMS.map((form) => form.id),
    CARD_FORMS,
  );
  const questions = new Set(CHART_QUESTIONS.map((question) => question.id));
  for (const form of CHART_CARD_FORMS) {
    assert.equal(chartForm(form.id), form);
    assert.equal(form.card, true);
    assert.equal(form.valid, true);
    assert.equal(form.draws, CARD_DRAWS, `${form.id} is drawn as cards`);
    assert.equal(form.buildable, true);
    assert.ok(
      form.asks.endsWith("?"),
      `${form.id} names the question it answers`,
    );
    assert.ok(form.questions.length > 0);
    for (const question of form.questions) assert.ok(questions.has(question));
    assert.ok(Array.isArray(CARD_OPTIONS[form.id]));
    assert.ok(CARD_VALUES[form.id].length > 0);
  }
  // A drawn form is valid because it is buildable; no other form became valid.
  for (const form of CHART_FORMS)
    if (!form.card) {
      assert.equal(form.card, false);
      assert.equal(form.valid, form.buildable, form.id);
      assert.equal(form.asks, null);
    }
  assert.deepEqual(
    Object.fromEntries(
      CHART_CARD_FORMS.map((form) => [form.id, form.questions[0]]),
    ),
    {
      "target-bullet": "goal",
      "multi-baseline": "goal",
      pace: "goal",
      "status-threshold": "goal",
      streak: "goal",
      forecast: "change",
      "trend-reference": "change",
      composition: "whole",
      movers: "drivers",
      distribution: "spread",
      "ratio-unit": "number",
      "hero-satellites": "number",
    },
  );
});

test("card codes and limits are their own lists, beside the chart's", () => {
  assert.equal(CHART_CARD_DIAGNOSTIC_CODES.length, 10);
  for (const code of CHART_CARD_DIAGNOSTIC_CODES)
    assert.equal(CHART_DIAGNOSTIC_CODES.includes(code), false, code);
  assert.deepEqual(CHART_CARD_LIMITS, {
    measures: 12,
    baselines: 6,
    bands: 6,
    cards: 16,
    satellites: 6,
    segments: 50,
  });
});

test("there are two starters per card form and the three chart starters are untouched", () => {
  assert.deepEqual(
    Object.keys(CHART_CARD_STARTERS),
    CARD_FORMS.flatMap((form) => [form, `${form}-stressed`]),
  );
  assert.deepEqual(
    Object.keys(CHART_CARD_STARTER_LABELS),
    Object.keys(CHART_CARD_STARTERS),
  );
  assert.deepEqual(Object.keys(CHART_STARTERS), [
    "chart-only",
    "figures-above",
    "figures-and-note",
    "two-charts",
    "small-charts",
  ]);
});

for (const [id, text] of Object.entries(CHART_CARD_STARTERS))
  test(`starter ${id} is valid and survives a round trip`, () => {
    const { chart, diagnostics } = loadChart(text);
    assert.deepEqual(diagnostics, []);
    assert.equal(chart.form, id.replace(/-stressed$/, ""));
    assert.equal(isCardChart(chart), true);
    assert.ok(chart.measures.length >= 1);
    assert.ok(chart.parts.some((part) => part.kind === "card"));
    // Nothing is assumed: the period, the as-of and the source are authored in the starter.
    assert.ok(chart.period.label.length > 0);
    assert.match(chart.period.asOf, /^\d{4}-\d{2}-\d{2}/);
    assert.ok(chart.text.source.text.length > 0);
    const written = serializeChart(chart);
    const again = loadChart(written);
    assert.deepEqual(again.diagnostics, []);
    assert.deepEqual(again.chart, chart);
    assert.equal(serializeChart(again.chart), written);
  });

test("a stressed starter is the same pattern with other numbers", () => {
  for (const form of CARD_FORMS) {
    const plain = loadChart(CHART_CARD_STARTERS[form]).chart;
    const stressed = loadChart(CHART_CARD_STARTERS[`${form}-stressed`]).chart;
    assert.notDeepEqual(stressed, plain, form);
    assert.ok(CHART_CARD_STARTER_LABELS[`${form}-stressed`].length > 0);
  }
});

test("a card chart keeps the envelope of a chart", () => {
  const { chart } = loadChart(CHART_CARD_STARTERS.pace);
  assert.equal(chart.chart, 1);
  assert.equal(chart.title, "Will we make it by the end of the quarter?");
  assert.deepEqual(chart.encoding, { x: "week", y: [], series: null });
  assert.equal(chart.panels, null);
  assert.deepEqual(chart.marks, []);
  assert.deepEqual(chart.steps, []);
  assert.deepEqual(chart.period, {
    label: "Q3 (Jul–Sep)",
    asOf: "2026-08-31T09:40Z",
    day: 62,
    days: 92,
  });
  assert.deepEqual(chart.parts[1], {
    id: "orders-card",
    kind: "card",
    measure: "orders",
    title: "",
    sentence: "",
    width: "third",
    phone: "show",
  });
  const orders = chart.measures[1];
  assert.equal(orders.direction, "higher-better");
  assert.equal(orders.accumulates, true);
  assert.equal(orders.decimals, null);
  assert.deepEqual(orders.baselines, [
    { id: "target", label: "Quarter target", value: 9200, series: null },
  ]);
  assert.equal(chart.options.target, "target");
  assert.equal(chart.options.atRiskDays, 5);
});

test("steps of a card chart carry a title and narration, and no marks", () => {
  const source = parse(CHART_CARD_STARTERS.pace);
  source.steps = [
    { id: "first", title: "Where we are", narration: "Two of three on pace." },
  ];
  const { chart, diagnostics } = loadChart(stringify(source));
  assert.deepEqual(diagnostics, []);
  assert.equal(chart.steps.length, 1);
  assert.equal(chart.steps[0].title, "Where we are");
  assert.deepEqual(loadChart(serializeChart(chart)).chart, chart);
  refuses(
    "pace",
    (s) => {
      s.steps = [{ id: "first", title: "One", state: { marks: [] } }];
    },
    "unknown-prop",
    "steps[0].state.marks",
  );
});

test("a chart of a drawn form is read exactly as before", () => {
  for (const text of Object.values(CHART_STARTERS)) {
    const { chart, diagnostics } = loadChart(text);
    assert.deepEqual(diagnostics, []);
    assert.equal(isCardChart(chart), false);
    for (const key of ["period", "measures", "options"])
      assert.equal(Object.hasOwn(chart, key), false, key);
  }
  // The card fields are no part of a drawn form.
  const { diagnostics } = loadChart(
    `${CHART_STARTERS["chart-only"]}\nmeasures: []\n`,
  );
  assert.ok(
    diagnostics.some((d) => d.code === "unknown-prop" && d.path === "measures"),
  );
  // A catalogue form that is neither drawn nor a card form is still refused.
  const refused = loadChart(
    CHART_STARTERS["chart-only"].replace("form: line", "form: slope"),
  );
  assert.ok(refused.diagnostics.some((d) => d.code === "form-not-buildable"));
});

test("the example of docs/chart-format.md is a valid card chart", async () => {
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(
    new URL("../../docs/chart-format.md", import.meta.url),
    "utf8",
  );
  const section = doc.slice(doc.indexOf("## Key-figure card forms"));
  const example = /```yaml\n([\s\S]*?)```/.exec(section)[1];
  const { chart, diagnostics } = loadChart(example);
  assert.deepEqual(diagnostics, []);
  assert.equal(chart.form, "pace");
  // The page says in plain words that the chart sheet draws these forms.
  assert.match(section, /The chart sheet draws all twelve\s+as cards/);
  for (const form of CARD_FORMS)
    assert.ok(section.includes(`#### \`${form}\``), `no section for ${form}`);
});

// ── One failing source per card diagnostic code ────────────────────────────

test("unknown-measure: a card or a satellite names a measure the chart does not have", () => {
  const found = refuses(
    "pace",
    (s) => {
      s.parts[0].measure = "nope";
    },
    "unknown-measure",
    "parts[0].measure",
  );
  assert.match(found.message, /`on-time`, `orders`, `revenue`/);
  refuses(
    "hero-satellites",
    (s) => {
      s.options.satellites[0] = "nope";
    },
    "unknown-measure",
    "options.satellites[0]",
  );
});

test("missing-role: the form needs something the measure does not give", () => {
  refuses(
    "target-bullet",
    (s) => {
      s.measures[0].baselines = [];
    },
    "missing-role",
    "measures[0].baselines",
  );
  refuses(
    "target-bullet",
    (s) => {
      delete s.measures[0].value;
      delete s.measures[0].series;
    },
    "missing-role",
    "measures[0].value",
  );
  refuses(
    "multi-baseline",
    (s) => {
      s.options = { target: "nope" };
    },
    "missing-role",
    "measures[0].baselines",
  );
  refuses(
    "forecast",
    (s) => {
      delete s.measures[0].series;
    },
    "missing-role",
    "measures[0].series",
  );
  refuses(
    "movers",
    (s) => {
      delete s.measures[0].baselines;
    },
    "missing-role",
    "measures[0].baselines",
  );
  refuses(
    "distribution",
    (s) => {
      delete s.measures[0].records;
    },
    "missing-role",
    "measures[0].records",
  );
  refuses(
    "streak",
    (s) => {
      delete s.measures[0].thresholds;
    },
    "missing-role",
    "measures[0].thresholds",
  );
  // A total that builds up has a pace only with the position in the period.
  refuses(
    "pace",
    (s) => {
      delete s.period.day;
      delete s.period.days;
    },
    "missing-role",
    "period",
  );
});

test("bad-unit: a currency without a code, a code on another unit, a duration without a unit", () => {
  const found = refuses(
    "target-bullet",
    (s) => {
      delete s.measures[0].currency;
    },
    "bad-unit",
    "measures[0].currency",
  );
  assert.match(found.message, /no default/i);
  refuses(
    "target-bullet",
    (s) => {
      s.measures[0].currency = "euro";
    },
    "bad-unit",
    "measures[0].currency",
  );
  refuses(
    "target-bullet",
    (s) => {
      s.measures[1].currency = "EUR";
    },
    "bad-unit",
    "measures[1].currency",
  );
  refuses(
    "status-threshold-stressed",
    (s) => {
      delete s.measures[0].duration;
    },
    "bad-unit",
    "measures[0].duration",
  );
});

test("bad-thresholds: out of order for the measure's direction", () => {
  const higher = refuses(
    "target-bullet",
    (s) => {
      s.measures[1].thresholds = { onTrack: 90, atRisk: 95 };
    },
    "bad-thresholds",
    "measures[1].thresholds.atRisk",
  );
  assert.match(higher.message, /Higher is better/);
  const lower = refuses(
    "target-bullet",
    (s) => {
      s.measures[2].thresholds = { onTrack: 8.5, atRisk: 7.9 };
    },
    "bad-thresholds",
    "measures[2].thresholds.atRisk",
  );
  assert.match(lower.message, /Lower is better/);
  // The same numbers the other way round are in order for a lower-is-better measure.
  const source = parse(CHART_CARD_STARTERS["target-bullet"]);
  source.measures[2].thresholds = { onTrack: 7.9, atRisk: 8.5 };
  assert.deepEqual(loadChart(stringify(source)).diagnostics, []);
});

test("bad-bands: not low to high, or open before the last", () => {
  refuses(
    "target-bullet",
    (s) => {
      s.measures[1].bands = [
        { label: "a", to: 95 },
        { label: "b", to: 80 },
        { label: "c" },
      ];
    },
    "bad-bands",
    "measures[1].bands[1].to",
  );
  refuses(
    "target-bullet",
    (s) => {
      s.measures[1].bands = [{ label: "a" }, { label: "b", to: 80 }];
    },
    "bad-bands",
    "measures[1].bands[0]",
  );
});

test("bad-period: a day after the last day, an as-of that is no date", () => {
  refuses(
    "pace",
    (s) => {
      s.period.day = 93;
    },
    "bad-period",
    "period.day",
  );
  refuses(
    "pace",
    (s) => {
      s.period.asOf = "31.08.2026";
    },
    "bad-period",
    "period.asOf",
  );
});

test("bad-shares: a negative part, or parts that add up to nothing", () => {
  refuses(
    "composition",
    (s) => {
      s.data.rows[0][1] = -5;
    },
    "bad-shares",
    "measures[0].series",
  );
  refuses(
    "composition",
    (s) => {
      for (const row of s.data.rows) if (row[1] !== null) row[1] = 0;
    },
    "bad-shares",
    "measures[0].series",
  );
});

test("too-few-points: a projection or a trend from too little", () => {
  const found = refuses(
    "forecast",
    (s) => {
      s.data.rows = s.data.rows.slice(0, 3);
    },
    "too-few-points",
    "measures[0].series",
  );
  assert.match(found.message, /at least 4 numbers.*found 3/);
  refuses(
    "trend-reference",
    (s) => {
      s.data.rows = s.data.rows.slice(0, 1);
    },
    "too-few-points",
    "measures[0].series",
  );
  refuses(
    "movers",
    (s) => {
      s.data.rows = s.data.rows.slice(0, 1);
    },
    "too-few-points",
    "measures[0].series",
  );
});

test("bad-cards: no card, two heroes, a hero among its satellites", () => {
  refuses(
    "pace",
    (s) => {
      s.parts = [{ id: "note", kind: "text", text: "Only words." }];
    },
    "bad-cards",
    "parts",
  );
  refuses(
    "hero-satellites",
    (s) => {
      s.parts.push({ id: "second", kind: "card", measure: "orders" });
    },
    "bad-cards",
    "parts",
  );
  refuses(
    "hero-satellites",
    (s) => {
      s.options.satellites[0] = "revenue";
    },
    "bad-cards",
    "options.satellites[0]",
  );
});

test("unknown-card-placeholder: a name the card or the chart cannot fill", () => {
  refuses(
    "pace",
    (s) => {
      s.parts[0].sentence = "{nope} and {value}";
    },
    "unknown-card-placeholder",
    "parts[0].sentence",
  );
  refuses(
    "pace",
    (s) => {
      s.text.headline = { text: "{orders.nope}" };
    },
    "unknown-card-placeholder",
    "text.headline.text",
  );
  refuses(
    "pace",
    (s) => {
      s.text.headline = { text: "{nobody.value}" };
    },
    "unknown-card-placeholder",
    "text.headline.text",
  );
  // Known names are accepted; a single word in braces in a chart text is plain text.
  const source = parse(CHART_CARD_STARTERS.pace);
  source.text.headline = {
    text: "{orders.value} of {orders.target.value} in {period.label} {sic}",
  };
  source.parts[1].sentence = "{value} against {target.value}: {pace}.";
  assert.deepEqual(loadChart(stringify(source)).diagnostics, []);
});

test("every card code has a failing source in this file", async () => {
  const { readFile } = await import("node:fs/promises");
  const own = await readFile(new URL(import.meta.url), "utf8");
  for (const code of CHART_CARD_DIAGNOSTIC_CODES)
    assert.ok(own.includes(`"${code}",\n`), `no failing source for ${code}`);
});

// ── Codes shared with every chart ──────────────────────────────────────────

test("a measure's column must exist and hold numbers", () => {
  refuses(
    "pace",
    (s) => {
      s.measures[1].series = "nope";
    },
    "unknown-column",
    "measures[1].series",
  );
  refuses(
    "pace",
    (s) => {
      s.measures[1].series = "week";
    },
    "bad-column-type",
    "measures[1].series",
  );
  const found = refuses(
    "distribution",
    (s) => {
      s.data.columns.push({ key: "depot", type: "text" });
      for (const row of s.data.rows) row.push("North");
      s.measures[0].records = "depot";
    },
    "bad-column-type",
    "measures[0].records",
  );
  assert.match(found.message, /records needs a number column/);
});

test("fields of a drawn form, unknown keys and words out of the lists are refused", () => {
  refuses(
    "pace",
    (s) => {
      s.encoding = { x: "week", y: ["orders"] };
    },
    "unknown-prop",
    "encoding",
  );
  refuses(
    "pace",
    (s) => {
      s.options.top = 3;
    },
    "unknown-prop",
    "options.top",
  );
  refuses(
    "pace",
    (s) => {
      s.measures[0].colour = "red";
    },
    "unknown-prop",
    "measures[0].colour",
  );
  refuses(
    "pace",
    (s) => {
      s.options.statusLabels = { great: "Great" };
    },
    "unknown-prop",
    "options.statusLabels.great",
  );
  refuses(
    "pace",
    (s) => {
      s.measures[0].direction = "up";
    },
    "not-in-enum",
    "measures[0].direction",
  );
  refuses(
    "pace",
    (s) => {
      s.measures[0].decimals = 9;
    },
    "out-of-range",
    "measures[0].decimals",
  );
  refuses(
    "forecast",
    (s) => {
      s.options.window = 0;
    },
    "out-of-range",
    "options.window",
  );
  refuses(
    "forecast",
    (s) => {
      s.options.periods = 5;
    },
    "out-of-range",
    "options.periods",
  );
  refuses(
    "pace",
    (s) => {
      delete s.parts;
    },
    "missing-prop",
    "parts",
  );
  refuses(
    "hero-satellites",
    (s) => {
      delete s.options;
    },
    "missing-prop",
    "options.satellites",
  );
});

test("IDs: a reserved word and a repeated ID are refused", () => {
  refuses(
    "pace",
    (s) => {
      s.measures[0].id = "period";
    },
    "bad-id",
    "measures[0].id",
  );
  refuses(
    "pace",
    (s) => {
      s.measures[0].baselines[0].id = "limit";
    },
    "bad-id",
    "measures[0].baselines[0].id",
  );
  refuses(
    "pace",
    (s) => {
      s.measures[1].id = "on-time";
    },
    "duplicate-id",
    "measures[1].id",
  );
});

test("one over each card limit is refused with the limit's name", () => {
  const over = (starter, change, path, limit) =>
    assert.equal(
      refuses(starter, change, "capacity-exceeded", path).limit,
      limit,
    );
  over(
    "pace",
    (s) => {
      s.measures = many(CHART_CARD_LIMITS.measures + 1, (i) => ({
        ...structuredClone(s.measures[1]),
        id: `m-${i}`,
      }));
      s.parts = [{ id: "card", kind: "card", measure: "m-0" }];
    },
    "measures",
    "measures",
  );
  over(
    "multi-baseline",
    (s) => {
      s.measures[0].baselines = many(CHART_CARD_LIMITS.baselines + 1, (i) => ({
        id: `b-${i}`,
        label: `B${i}`,
        value: i + 1,
      }));
      s.options = { target: "b-0" };
    },
    "measures[0].baselines",
    "baselines",
  );
  over(
    "target-bullet",
    (s) => {
      s.measures[1].bands = many(CHART_CARD_LIMITS.bands + 1, (i) => ({
        label: `B${i}`,
        to: i,
      }));
    },
    "measures[1].bands",
    "bands",
  );
  over(
    "pace",
    (s) => {
      s.parts = many(CHART_CARD_LIMITS.cards + 1, (i) => ({
        id: `c-${i}`,
        kind: "card",
        measure: "orders",
      }));
    },
    "parts",
    "cards",
  );
  over(
    "hero-satellites",
    (s) => {
      s.measures.push(
        ...many(4, (i) => ({
          ...structuredClone(s.measures[1]),
          id: `s-${i}`,
        })),
      );
      s.options.satellites = [
        "orders",
        "on-time",
        "score",
        "s-0",
        "s-1",
        "s-2",
        "s-3",
      ];
    },
    "options.satellites",
    "satellites",
  );
  over(
    "composition",
    (s) => {
      s.data.rows = many(CHART_CARD_LIMITS.segments + 1, (i) => [
        `P${i}`,
        10,
        10,
        10,
        10,
      ]);
    },
    "measures[0].series",
    "segments",
  );
  // Exactly at the limit is fine.
  const source = parse(CHART_CARD_STARTERS.pace);
  source.parts = many(CHART_CARD_LIMITS.cards, (i) => ({
    id: `c-${i}`,
    kind: "card",
    measure: "orders",
  }));
  assert.deepEqual(loadChart(stringify(source)).diagnostics, []);
});

// ── Placeholders and the sentence table ────────────────────────────────────

test("card placeholders: plain names, a baseline's values, the period", () => {
  assert.deepEqual(
    cardPlaceholdersIn("{value} against {target.value} in {period.label}"),
    ["value", "target.value", "period.label"],
  );
  assert.equal(isCardPlaceholder("pace", "expected", []), true);
  assert.equal(isCardPlaceholder("pace", "median", []), false);
  assert.equal(isCardPlaceholder("distribution", "median", []), true);
  assert.equal(isCardPlaceholder("pace", "period.as-of", []), true);
  assert.equal(
    isCardPlaceholder("multi-baseline", "budget.delta", ["budget"]),
    true,
  );
  assert.equal(isCardPlaceholder("multi-baseline", "budget.delta", []), false);
  assert.equal(
    isCardPlaceholder("multi-baseline", "budget.nope", ["budget"]),
    false,
  );
});

test("every default sentence uses only values its form computes", () => {
  for (const [key, templates] of Object.entries(CARD_SENTENCES)) {
    const form = key.split(".")[0];
    assert.ok(CARD_FORMS.includes(form), key);
    assert.ok(templates.length > 0);
    for (const template of templates)
      for (const name of cardPlaceholdersIn(template))
        assert.equal(
          isCardPlaceholder(form, name, []),
          true,
          `${key}: {${name}}`,
        );
  }
});
