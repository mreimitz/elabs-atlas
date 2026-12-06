/**
 * The drawable model of the key-figure card forms (DG-562): what the chart sheet draws for
 * each of the twelve patterns, on its default and its stressed starter. All wording and number
 * formatting is decided here, so it is tested here: singular and plural, negative, zero and
 * level values, a missing baseline, the tone by a measure's direction, and what the narrow
 * arrangement of a card keeps. No component and no stylesheet is loaded.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CARD_COMPACT_BELOW,
  chartCardSheetModel,
  comparisonOf,
} from "../../src/chart/chart-card-model.mjs";
import { sheetDrawMode } from "../../src/chart/chart-sheet-model.mjs";
import { CHART_CARD_FORMS } from "../../src/spec/chart-schema.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";

const PERIOD = "Q3 (Jul–Sep). As of 31 Aug 2026, 09:40 UTC.";

function sheet(text, width = "full") {
  const loaded = loadChart(text);
  assert.ok(loaded.chart, JSON.stringify(loaded.diagnostics));
  return chartCardSheetModel(loaded.chart, { width });
}
const starter = (id, width) => sheet(CHART_CARD_STARTERS[id], width);
const cards = (model) =>
  model.parts.filter((part) => part.kind === "card").map((part) => part.card);
const card = (id, title) => {
  const found = cards(starter(id)).find((entry) => entry.title === title);
  assert.ok(found, `${id}: no card titled ${title}`);
  return found;
};
/** A starter with one piece of its source replaced; the piece must be there. */
function edited(id, from, to) {
  const text = CHART_CARD_STARTERS[id];
  assert.ok(
    typeof from === "string" ? text.includes(from) : from.test(text),
    `${id}: the starter no longer holds ${from}`,
  );
  return cards(sheet(text.replace(from, to)));
}

test("every card form has a default and a stressed starter that the sheet can draw", () => {
  assert.equal(CHART_CARD_FORMS.length, 12);
  for (const form of CHART_CARD_FORMS) {
    assert.equal(sheetDrawMode(form.id), "card", form.id);
    for (const id of [form.id, `${form.id}-stressed`]) {
      const model = starter(id);
      assert.equal(model.form.id, form.id, id);
      assert.equal(model.form.asks, form.asks, id);
      assert.deepEqual(model.unresolved, [], id);
      assert.ok(cards(model).length > 0, id);
      for (const entry of cards(model)) {
        assert.equal(entry.form, form.id, id);
        assert.ok(entry.title, id);
        assert.ok(entry.visual, `${id}: ${entry.title} has no drawing`);
        assert.deepEqual(entry.unresolved, [], id);
        // The text alternative is a sentence (the author's own, when written) and ends
        // with the period it speaks of.
        assert.ok(entry.alt.length > model.period.length + 10, entry.alt);
        assert.ok(entry.alt.endsWith(model.period), entry.alt);
        // No number is left unformatted and no noun is written "1 days".
        const texts = [
          entry.alt,
          entry.headline?.text ?? "",
          ...entry.notes,
          ...entry.facts.map((fact) => fact.text),
          ...entry.comparisons.map((comparison) => comparison.alt),
        ].join(" ");
        assert.doesNotMatch(texts, /NaN|undefined|null|Infinity/, id);
        assert.doesNotMatch(
          texts,
          /(^|[^\d.,])1 (days|weeks|depots|detractors|points)\b/,
          `${id}: ${texts}`,
        );
      }
    }
  }
});

test("the sheet names the period and gives each part its width", () => {
  assert.equal(starter("target-bullet").period, PERIOD);
  assert.equal(
    starter("streak").period,
    "Last 30 days. As of 31 Aug 2026, 09:40 UTC.",
  );
  const spans = (id, width) =>
    starter(id, width).parts.map((part) => part.span);
  assert.deepEqual(spans("target-bullet", "full"), [4, 4, 4]);
  assert.deepEqual(spans("multi-baseline", "full"), [6, 6]);
  assert.deepEqual(spans("hero-satellites", "full"), [12]);
  // On the phone every part is as wide as the page.
  assert.deepEqual(spans("target-bullet", "phone"), [12, 12, 12]);
  assert.deepEqual(spans("multi-baseline", "phone"), [12, 12]);
  // A third of the wide sheet is narrower than the compact limit, a half is not.
  assert.equal(CARD_COMPACT_BELOW, 304);
});

test("target card: bullet with a scale, the status and the gap to the target", () => {
  const revenue = card("target-bullet", "Revenue");
  assert.equal(revenue.headline.text, "€2.89M");
  assert.deepEqual(
    [revenue.status.label, revenue.status.tone],
    ["At risk", "warning"],
  );
  assert.equal(
    revenue.comparisons[0].alt,
    "−€147K (−4.8%) against Target (€3.03M): worse.",
  );
  assert.equal(revenue.visual.type, "bullet");
  assert.equal(revenue.visual.target, 3032609);
  assert.equal(revenue.visual.max, 3500000);
  assert.deepEqual(revenue.visual.scale, { min: "€0", max: "€3.5M" });
  assert.equal(revenue.visual.band, "On track");
  assert.deepEqual(revenue.compact, { axis: false });
  // A percent measure ends its scale at 100 and writes the gap in points, without a percent.
  const onTime = card("target-bullet", "On-time delivery");
  assert.deepEqual(onTime.visual.scale, { min: "0%", max: "100%" });
  assert.equal(
    onTime.comparisons[0].alt,
    "−3.6 pp against Target (95%): worse.",
  );
  assert.equal(onTime.comparisons[0].changeText, "");

  const stressed = card("target-bullet-stressed", "Revenue");
  assert.equal(stressed.status.label, "Off track");
  assert.equal(stressed.status.tone, "destructive");
  assert.equal(stressed.visual.band, "Behind");
});

test("the tone follows the measure's direction, and is always also a word", () => {
  // Higher is better: below the target is bad.
  const revenue = card("target-bullet", "Revenue").comparisons[0];
  assert.deepEqual(
    [revenue.arrow, revenue.tone, revenue.word],
    ["down", "bad", "worse"],
  );
  // Lower is better: above the target is bad, and the card says which way is good.
  const cost = card("target-bullet", "Cost per shipment");
  assert.deepEqual(
    [cost.comparisons[0].arrow, cost.comparisons[0].tone],
    ["up", "bad"],
  );
  assert.equal(cost.comparisons[0].word, "worse");
  assert.deepEqual(cost.notes, ["Lower is better."]);
  assert.equal(cost.visual.higherIsBetter, false);
  // The same sign, the other direction: up is good.
  const lastYear = card("multi-baseline", "Revenue").comparisons[1];
  assert.deepEqual(
    [lastYear.arrow, lastYear.tone, lastYear.word],
    ["up", "good", "better"],
  );
  // Up on a lower-is-better series is bad too.
  const delivery = card("trend-reference", "Delivery time").comparisons[0];
  assert.deepEqual([delivery.arrow, delivery.tone], ["up", "bad"]);
  for (const id of Object.keys(CHART_CARD_STARTERS))
    for (const entry of cards(starter(id)))
      for (const comparison of entry.comparisons) {
        assert.ok(comparison.word, `${id}: a comparison without its word`);
        assert.ok(comparison.alt.endsWith(`: ${comparison.word}.`), id);
      }
});

test("level, zero and negative values are worded, not left to the sign", () => {
  const [, , level] = edited("target-bullet", "value: 8.4\n", "value: 7.9\n");
  assert.equal(level.status.label, "On track");
  assert.deepEqual(
    [
      level.comparisons[0].alt,
      level.comparisons[0].arrow,
      level.comparisons[0].tone,
      level.comparisons[0].deltaText,
    ],
    ["Level with Target (€7.90): level.", "flat", "neutral", ""],
  );

  const [zero] = edited("target-bullet", "value: 2885870", "value: 0");
  assert.equal(zero.status.label, "Off track");
  assert.equal(
    zero.comparisons[0].alt,
    "−€3.03M (−100%) against Target (€3.03M): worse.",
  );
  assert.equal(zero.visual.value, 0);

  const [negative] = edited(
    "target-bullet",
    "value: 2885870",
    "value: -120000",
  );
  assert.equal(negative.headline.text, "−€120K");
  assert.equal(negative.visual.min, -120000);
  assert.deepEqual(negative.visual.scale, { min: "−€120K", max: "€3.5M" });
  assert.equal(negative.comparisons[0].arrow, "down");

  // A zero baseline has no percent change: the difference stands alone.
  const [zeroBase] = edited(
    "multi-baseline",
    /label: Last year, value: \d+/,
    "label: Last year, value: 0",
  );
  assert.equal(
    zeroBase.comparisons[1].text,
    "+€2.89M against Last year (€0.00)",
  );
  assert.equal(zeroBase.comparisons[1].changeText, "");
});

test("a missing baseline leaves its row out and draws the rest", () => {
  assert.equal(comparisonOf(null, { unit: "count" }), null);
  assert.equal(comparisonOf(undefined, {}), null);
  assert.equal(
    comparisonOf(
      {
        id: "target",
        label: "Target",
        value: null,
        valueText: "",
        delta: null,
        deltaText: "",
        change: null,
        changeText: "",
        verdict: null,
      },
      { unit: "count" },
    ),
    null,
  );
  const [revenue, score] = edited(
    "multi-baseline",
    "      - { id: last-year, label: Last year, value: 2650000 }\n",
    "",
  );
  assert.deepEqual(
    revenue.comparisons.map((comparison) => comparison.id),
    ["target", "budget"],
  );
  assert.equal(revenue.visual.dots.length, 3);
  assert.equal(score.comparisons.length, 3);
  // The subject of a comparison that is not the headline leads its row.
  const named = comparisonOf(
    {
      id: "before",
      label: "Last quarter",
      value: 10,
      valueText: "10",
      delta: 0,
      deltaText: "0",
      change: 0,
      changeText: "0%",
      verdict: "level",
    },
    { unit: "count" },
    "P90",
  );
  assert.equal(named.alt, "P90 level with Last quarter (10): level.");
});

test("baselines card: one row per baseline and a dot for each", () => {
  const revenue = card("multi-baseline", "Revenue");
  assert.deepEqual(
    revenue.comparisons.map((comparison) => comparison.alt),
    [
      "−€147K (−4.8%) against Target (€3.03M): worse.",
      "+€236K (+8.9%) against Last year (€2.65M): better.",
      "−€79.3K (−2.7%) against Budget (€2.97M): worse.",
    ],
  );
  assert.equal(revenue.visual.type, "dots");
  assert.equal(revenue.visual.dots.length, 4);
  assert.equal(revenue.visual.dots.filter((dot) => dot.value).length, 1);
  for (const dot of revenue.visual.dots)
    assert.ok(dot.at >= 0 && dot.at <= 1, JSON.stringify(dot));
  // The narrow card keeps the rows and drops the drawing.
  assert.deepEqual(revenue.compact, { visual: false });
  const stressed = card("multi-baseline-stressed", "Customer score");
  assert.equal(stressed.headline.text, "29 points");
  assert.ok(
    stressed.comparisons.every((comparison) => comparison.tone === "bad"),
  );
});

test("pace card: a gauge for a rate, progress and days of pace for a total", () => {
  const rate = card("pace", "On-time delivery");
  assert.equal(rate.kind, "gauge");
  assert.equal(rate.visual.type, "gauge");
  assert.equal(rate.visual.target, 95);
  assert.deepEqual(rate.compact, { width: 160 });
  const orders = card("pace", "Orders shipped");
  assert.equal(orders.kind, "progress");
  assert.equal(orders.status.label, "On track");
  assert.equal(orders.visual.tone, "success");
  assert.deepEqual(orders.notes, [
    "6,200 expected by day 62 of 92.",
    "1 day ahead of pace.",
  ]);
  assert.deepEqual(
    orders.facts.map((fact) => [fact.label, fact.text]),
    [["of Quarter target (9,200)", "68%"]],
  );
  assert.deepEqual(card("pace", "Revenue").notes, [
    "€3.03M expected by day 62 of 92.",
    "3 days behind pace.",
  ]);
  const stressed = card("pace-stressed", "Orders shipped");
  assert.equal(stressed.status.tone, "destructive");
  assert.equal(stressed.visual.tone, "destructive");
  assert.equal(stressed.notes[1], "14 days behind pace.");
});

test("status card: the zones, the marker and how long the status has held", () => {
  const status = card("status-threshold", "On-time delivery");
  assert.equal(status.status.label, "At risk");
  assert.deepEqual(status.notes, ["At risk for 6 weeks."]);
  assert.equal(status.visual.type, "track");
  assert.equal(status.visual.zones.filter((zone) => zone.holds).length, 1);
  assert.equal(status.visual.zones.find((zone) => zone.holds).label, "At risk");
  assert.ok(status.visual.series.values.length > 0);
  assert.deepEqual(status.compact, { series: false });
  const stressed = card("status-threshold-stressed", "Delivery time");
  assert.equal(stressed.headline.text, "36.2 h");
  assert.deepEqual(stressed.notes, ["Off track for 13 weeks."]);
  assert.equal(stressed.comparisons[0].tone, "bad");
});

test("streak card: days met, the runs in singular and plural, the missed days", () => {
  const streak = card("streak", "On-time days");
  assert.equal(streak.headline.text, "27 of 30 days");
  assert.equal(streak.status, null);
  assert.deepEqual(
    streak.facts.map((fact) => [fact.label, fact.text]),
    [
      ["Current run", "6 days"],
      ["Longest run", "8 days"],
      ["Met", "90%"],
    ],
  );
  assert.equal(streak.visual.type, "days");
  assert.equal(streak.visual.cells.length, 30);
  assert.equal(streak.visual.cells.filter((cell) => !cell.hit).length, 3);
  assert.equal(streak.notes[1], "Missed: 10 Aug, 19 Aug, 25 Aug.");

  const stressed = card("streak-stressed", "On-time days");
  assert.equal(stressed.facts[0].text, "1 day");
  assert.equal(stressed.facts[1].text, "3 days");
  assert.equal(stressed.comparisons[0].tone, "bad");
  // The narrow card names three missed days and counts the rest.
  assert.equal(
    stressed.compact.missedText,
    "Missed: 2 Aug, 6 Aug, 10 Aug and 7 more.",
  );
  assert.match(
    card("streak-stressed", "Incident-free days").alt,
    /^1 day in a row without an incident;/,
  );
});

test("forecast card: where it lands, the range, the method in words", () => {
  const forecast = card("forecast", "Revenue");
  assert.equal(forecast.headline.prefix, "Lands at");
  assert.equal(forecast.headline.text, "€4.04M");
  assert.deepEqual(
    forecast.facts.map((fact) => [fact.label, fact.text]),
    [
      ["after 9 of 13 weeks", "€2.77M"],
      ["Range", "€3.71M to €4.36M"],
      ["of Quarter target (€4.5M)", "90%"],
    ],
  );
  assert.match(forecast.notes[0], /^Method: the average of the last 4 weeks/);
  const visual = forecast.visual;
  assert.equal(visual.type, "projection");
  assert.equal(visual.rows.length, 13);
  assert.equal(visual.target, 4500000);
  // DG-554: the target is named in the legend, where the projected line cannot paint over it.
  assert.deepEqual(visual.legend, [
    "Solid line: actual",
    "Dashed line: projection",
    "Shaded: likely range (±8%)",
    "Dotted line: Quarter target €4.5M",
  ]);
  // Up to today the range is the value itself; after it the range opens.
  const today = visual.rows[visual.todayIndex];
  assert.equal(today.low, today.value);
  const last = visual.rows.at(-1);
  assert.ok(last.low < last.value && last.value < last.high);
  assert.deepEqual(forecast.compact, { method: false, height: 148 });
  // The text alternative keeps the method the narrow card leaves out.
  assert.match(forecast.alt, /Method: the average/);
  const stressed = card("forecast-stressed", "Orders shipped");
  assert.equal(stressed.headline.text, "8,186");
  assert.equal(stressed.status.label, "Off track");
});

test("trend card: the latest value against last year and the normal range", () => {
  const orders = card("trend-reference", "Orders shipped per week");
  assert.equal(orders.headline.text, "712");
  assert.equal(orders.visual.type, "trend");
  assert.equal(orders.visual.values.length, 13);
  assert.deepEqual(orders.visual.band, [665, 705]);
  assert.deepEqual(orders.notes, ["Above the normal range (665 to 705)."]);
  assert.deepEqual(
    orders.facts.map((fact) => fact.text),
    ["Rising"],
  );
  assert.deepEqual(orders.compact, { legend: false });
  assert.deepEqual(card("trend-reference", "Customer score").notes, [
    "Inside the normal range (38 points to 44 points).",
  ]);
  const stressed = card("trend-reference-stressed", "Orders shipped per week");
  assert.deepEqual(stressed.notes, ["Below the normal range (665 to 705)."]);
  assert.deepEqual(
    stressed.facts.map((fact) => fact.text),
    ["Falling"],
  );
  assert.equal(stressed.comparisons[0].tone, "bad");
});

test("composition card: whole-percent shares that add up, the small ones merged", () => {
  const channels = card("composition", "Revenue by channel");
  assert.equal(channels.visual.type, "shares");
  assert.deepEqual(
    channels.visual.segments.map((segment) => [segment.label, segment.share]),
    [
      ["Direct", 46],
      ["Partners", 34],
      ["Marketplace", 16],
      ["Other", 4],
    ],
  );
  for (const id of ["composition", "composition-stressed"])
    for (const entry of cards(starter(id)))
      assert.equal(
        entry.visual.segments.reduce((sum, segment) => sum + segment.share, 0),
        100,
        `${id}: ${entry.title}`,
      );
  assert.deepEqual(channels.notes, ["4 channels."]);
  // The narrow card lists three rows and sums the rest.
  assert.deepEqual(channels.compact, { rows: 3, restText: "1 more: 4%" });
  assert.equal(
    card("composition", "Shipments by region").compact.restText,
    "2 more: 14%",
  );
  const dominant = card("composition-stressed", "Shipments by region");
  assert.deepEqual(
    dominant.visual.segments.map((segment) => segment.share),
    [76, 18, 6],
  );
  assert.equal(dominant.compact.restText, "");
});

test("movers card: who rose and who fell most, on one stated scale", () => {
  const movers = card("movers", "On-time delivery by depot");
  assert.equal(movers.headline, null);
  assert.equal(movers.visual.type, "movers");
  assert.equal(movers.visual.groups.length, 2);
  assert.deepEqual(movers.notes, [
    "10 depots against last quarter.",
    "Bars on a scale of ±10 pp.",
  ]);
  for (const group of movers.visual.groups)
    for (const row of group.rows) {
      assert.ok(row.length >= 0 && row.length <= 1, JSON.stringify(row));
      assert.ok(row.word, "a mover without its tone word");
    }
  assert.match(movers.alt, /Hilltop rose most \(\+5\.7 pp\), Garden fell most/);
  assert.deepEqual(movers.compact, { rows: 2, places: false });
  // Small changes get a smaller scale, not longer bars.
  assert.equal(
    card("movers-stressed", "On-time delivery by depot").notes[1],
    "Bars on a scale of ±5 pp.",
  );
});

test("distribution card: median, the five numbers, the share past the promise", () => {
  const delivery = card("distribution", "Delivery time");
  assert.equal(delivery.headline.text, "33.6 h");
  assert.equal(delivery.headlineLabel, "Median of 400 deliveries");
  assert.deepEqual(
    delivery.facts.map((fact) => [fact.label, fact.text]),
    [
      ["Min", "26.6 h"],
      ["Q1", "28.3 h"],
      ["Q3", "42.5 h"],
      ["P90", "49.6 h"],
      ["Max", "54.9 h"],
    ],
  );
  assert.equal(delivery.visual.type, "box");
  assert.equal(delivery.visual.values.length, 400);
  assert.deepEqual(delivery.visual.limit, {
    value: 48,
    label: "the 48 h promise",
  });
  assert.equal(
    delivery.comparisons[0].alt,
    "P90 +7.8 h (+18.5%) against Last quarter (41.8 h): worse.",
  );
  assert.deepEqual(delivery.notes, [
    "13% of deliveries past the 48 h promise.",
  ]);
  // The narrow card keeps the one fact marked as key.
  assert.deepEqual(delivery.compact, { facts: "key" });
  assert.deepEqual(
    delivery.facts.filter((fact) => fact.key).map((fact) => fact.label),
    ["P90"],
  );
  assert.equal(card("distribution", "Pick time").status.label, "On track");
  const stressed = card("distribution-stressed", "Pick time");
  assert.equal(stressed.status.label, "Off track");
  assert.deepEqual(stressed.notes, ["25% of picks past the 20 min promise."]);
});

test("ratio card: one in so many, with the noun in singular where it is one", () => {
  const late = card("ratio-unit", "Late deliveries");
  assert.equal(late.kind, "rate");
  assert.equal(late.headline.text, "1 in 12 deliveries");
  assert.equal(late.visual.type, "waffle");
  assert.equal(late.visual.total, 12);
  assert.deepEqual(late.notes, ["Last year: 1 in 14 (6.9%)."]);
  assert.equal(
    late.comparisons[0].alt,
    "+1.7 pp against last year (6.9%): worse.",
  );
  const recommend = card("ratio-unit", "Would recommend us");
  assert.equal(recommend.kind, "shares");
  assert.equal(recommend.headline.text, "5 in 10 promoters");
  assert.equal(
    recommend.visual.data.reduce((sum, entry) => sum + entry.value, 0),
    10,
  );
  assert.match(recommend.alt, /5 promoters, 4 passives, 1 detractor\./);
  const stressed = cards(starter("ratio-unit-stressed"));
  assert.equal(stressed[0].headline.text, "1 in 5 deliveries");
  assert.equal(stressed[0].visual.total, 5);
  assert.match(stressed[1].alt, /4 promoters, 4 passives, 2 detractors\./);
});

test("headline card: the hero with its baselines and the satellites beside it", () => {
  const hero = card("hero-satellites", "Revenue");
  assert.equal(hero.headline.text, "€2.89M");
  assert.equal(hero.status.label, "At risk");
  assert.equal(hero.comparisons.length, 3);
  assert.equal(hero.visual.type, "satellites");
  assert.deepEqual(
    hero.visual.satellites.map((satellite) => [
      satellite.label,
      satellite.valueText,
    ]),
    [
      ["Orders shipped", "6,300"],
      ["On-time delivery", "91.4%"],
      ["Customer score", "42 points"],
    ],
  );
  // The narrow card stacks the satellites under the hero.
  assert.deepEqual(hero.compact, { stacked: true });
  const stressed = card("hero-satellites-stressed", "Revenue");
  assert.equal(stressed.status.tone, "destructive");
  assert.match(stressed.alt, /Beside it: Orders shipped 4,900/);
});
