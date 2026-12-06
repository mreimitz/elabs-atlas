/**
 * DG-562: everything a key-figure card states is computed (src/spec/chart-card-values.mjs).
 * Each rule is checked against numbers worked out by hand (the working is in the comments),
 * including the stressed cases: lower is better, a zero or missing baseline, ties in ranks, a
 * single segment, all days hit, all days missed, a projection from flat data, and shares that
 * add up to 100 after the small parts are merged.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { stringify } from "yaml";
import {
  CARD_SENTENCES,
  CARD_VALUES,
} from "../../src/spec/chart-card-schema.mjs";
import {
  bandOf,
  competitionRanks,
  composeShares,
  computeCardValues,
  fillCardText,
  fiveNumbers,
  formatAsOf,
  formatCardDate,
  formatCardNumber,
  nearestUnitFraction,
  paceOf,
  percentChange,
  projectRunRate,
  quantile,
  rankMoves,
  roundShares,
  sharedScale,
  statusOf,
  streakOf,
} from "../../src/spec/chart-card-values.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-starters.mjs";

const near = (actual, expected, message) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-6,
    `${message ?? "value"}: ${actual} is not ${expected}`,
  );
const sum = (values) => values.reduce((total, value) => total + value, 0);

/** The view model of a starter. */
function starter(id) {
  const { chart, diagnostics } = loadChart(CHART_CARD_STARTERS[id]);
  assert.deepEqual(diagnostics, []);
  return computeCardValues(chart);
}
/** The view model of a small card chart: one card per measure. */
function view(
  form,
  {
    columns = [["label", "text"]],
    rows = [["a"]],
    measures,
    options,
    period,
    parts,
    text,
  },
) {
  const source = {
    chart: 1,
    title: "A test chart",
    form,
    ...(period ? { period } : {}),
    data: { columns: columns.map(([key, type]) => ({ key, type })), rows },
    measures,
    ...(options ? { options } : {}),
    ...(text ? { text } : {}),
    parts:
      parts ??
      measures.map((measure) => ({
        id: `${measure.id}-card`,
        kind: "card",
        measure: measure.id,
      })),
  };
  const { chart, diagnostics } = loadChart(stringify(source));
  assert.deepEqual(diagnostics, []);
  return computeCardValues(chart);
}

// ── Writing numbers and dates ──────────────────────────────────────────────

test("a number is written in its measure's unit", () => {
  const eur = { unit: "currency", currency: "EUR" };
  assert.equal(formatCardNumber(91.4, { unit: "percent" }), "91.4%");
  assert.equal(formatCardNumber(95, { unit: "percent" }), "95%");
  assert.equal(
    formatCardNumber(95, { unit: "percent", decimals: 2 }),
    "95.00%",
  );
  assert.equal(formatCardNumber(8.4, eur), "€8.40");
  // Three significant digits from 10,000: 2,885,870 → 2.89M; 146,739 → 147K; 12,500 → 12.5K.
  assert.equal(formatCardNumber(2885870, eur), "€2.89M");
  assert.equal(formatCardNumber(146739, eur), "€147K");
  assert.equal(formatCardNumber(12500, { unit: "count" }), "12.5K");
  assert.equal(formatCardNumber(4500000, eur), "€4.5M");
  assert.equal(formatCardNumber(3200000000, eur), "€3.2B");
  assert.equal(formatCardNumber(6300, { unit: "count" }), "6,300");
  assert.equal(formatCardNumber(9999, { unit: "count" }), "9,999");
  assert.equal(
    formatCardNumber(36.2, { unit: "duration", duration: "hours" }),
    "36.2 h",
  );
  assert.equal(
    formatCardNumber(9.45, {
      unit: "duration",
      duration: "minutes",
      decimals: 0,
    }),
    "9 min",
  );
  assert.equal(formatCardNumber(42, { unit: "points" }), "42 points");
  assert.equal(formatCardNumber(1234.5, { unit: null }), "1,234.5");
  assert.equal(formatCardNumber(null, eur), "");
  assert.equal(formatCardNumber(Number.NaN, eur), "");
});

test("a currency is written with the authored code; there is no default", () => {
  assert.equal(
    formatCardNumber(8.4, { unit: "currency", currency: "USD" }),
    "$8.40",
  );
  assert.equal(
    formatCardNumber(8.4, { unit: "currency", currency: "GBP" }),
    "£8.40",
  );
  // A code without a sign of its own is written out.
  assert.equal(
    formatCardNumber(8.4, { unit: "currency", currency: "CHF" }),
    "CHF 8.40",
  );
});

test("a difference has a sign, and a difference of percents is in percentage points", () => {
  const percent = { unit: "percent" };
  assert.equal(
    formatCardNumber(-3.6, percent, { signed: true, delta: true }),
    "−3.6 pp",
  );
  assert.equal(
    formatCardNumber(5.7, percent, { signed: true, delta: true }),
    "+5.7 pp",
  );
  assert.equal(formatCardNumber(3.6, percent, { delta: true }), "3.6 pp");
  assert.equal(
    formatCardNumber(
      -146739,
      { unit: "currency", currency: "EUR" },
      { signed: true },
    ),
    "−€147K",
  );
  assert.equal(
    formatCardNumber(
      0.5,
      { unit: "currency", currency: "EUR" },
      { signed: true },
    ),
    "+€0.50",
  );
  // A value that rounds to zero has no sign.
  assert.equal(formatCardNumber(-0.01, percent, { signed: true }), "0%");
  assert.equal(formatCardNumber(0, { unit: "count" }, { signed: true }), "0");
});

test("dates are written from their own text, in no time zone", () => {
  assert.equal(formatCardDate("2026-08-31"), "31 Aug 2026");
  assert.equal(formatCardDate("2026-08-02", { year: false }), "2 Aug");
  assert.equal(formatCardDate("2026-08"), "Aug 2026");
  assert.equal(formatCardDate("2026"), "2026");
  assert.equal(formatAsOf("2026-08-31T09:40Z"), "31 Aug 2026, 09:40 UTC");
  assert.equal(formatAsOf("2026-08-31T09:40"), "31 Aug 2026, 09:40");
  assert.equal(formatAsOf("2026-08-31"), "31 Aug 2026");
  assert.equal(formatAsOf("31.08.2026"), "");
  assert.equal(formatAsOf(null), "");
  // The reader's time zone changes nothing: 23:30 UTC stays the 31st 14 hours further east.
  const before = process.env.TZ;
  try {
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "UTC"]) {
      process.env.TZ = zone;
      assert.equal(
        formatAsOf("2026-08-31T23:30Z"),
        "31 Aug 2026, 23:30 UTC",
        zone,
      );
      assert.equal(formatAsOf("2026-01-01T00:10"), "1 Jan 2026, 00:10", zone);
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

test("a text has its placeholders filled; an unknown one stays and is reported", () => {
  assert.deepEqual(
    fillCardText("{value} against {target.value}: {nope}, {nope}.", {
      value: "91.4%",
      "target.value": "95%",
    }),
    { text: "91.4% against 95%: {nope}, {nope}.", unresolved: ["nope"] },
  );
  assert.deepEqual(fillCardText(undefined, {}), { text: "", unresolved: [] });
});

// ── The rules ──────────────────────────────────────────────────────────────

test("percentChange: relative to the baseline, null for a zero or missing baseline", () => {
  assert.equal(percentChange(110, 100), 10);
  assert.equal(percentChange(90, 100), -10);
  // From −50 to −25 is a gain of 25 on a size of 50.
  assert.equal(percentChange(-25, -50), 50);
  assert.equal(percentChange(5, 0), null);
  assert.equal(percentChange(5, null), null);
  assert.equal(percentChange(null, 5), null);
});

test("statusOf: thresholds honour the direction", () => {
  const higher = {
    direction: "higher-better",
    thresholds: { onTrack: 95, atRisk: 90 },
  };
  assert.equal(statusOf(96, higher), "on-track");
  assert.equal(statusOf(95, higher), "on-track");
  assert.equal(statusOf(91.4, higher), "at-risk");
  assert.equal(statusOf(90, higher), "at-risk");
  assert.equal(statusOf(89.9, higher), "off-track");
  const lower = {
    direction: "lower-better",
    thresholds: { onTrack: 7.9, atRisk: 8.3 },
  };
  assert.equal(statusOf(7.5, lower), "on-track");
  assert.equal(statusOf(7.9, lower), "on-track");
  assert.equal(statusOf(8.3, lower), "at-risk");
  assert.equal(statusOf(8.4, lower), "off-track");
  // Without an at-risk mark there are two states.
  assert.equal(
    statusOf(94, {
      direction: "higher-better",
      thresholds: { onTrack: 95, atRisk: null },
    }),
    "off-track",
  );
  // Without thresholds the target decides; with neither there is no status.
  const none = { direction: "higher-better", thresholds: null };
  assert.equal(statusOf(100, none, 100), "on-track");
  assert.equal(statusOf(99, none, 100), "off-track");
  assert.equal(
    statusOf(99, { direction: "lower-better", thresholds: null }, 100),
    "on-track",
  );
  assert.equal(statusOf(99, none), null);
  assert.equal(statusOf(null, higher), null);
});

test("bandOf: the first band the value does not pass", () => {
  const bands = [{ to: 80 }, { to: 95 }, { to: null }];
  assert.equal(bandOf(bands, 79), 0);
  assert.equal(bandOf(bands, 80), 0);
  assert.equal(bandOf(bands, 80.1), 1);
  assert.equal(bandOf(bands, 200), 2);
  // Past a closed last band the value is still in the last band.
  assert.equal(bandOf([{ to: 80 }, { to: 95 }], 99), 1);
  assert.equal(bandOf([], 5), -1);
  assert.equal(bandOf(bands, null), -1);
});

test("quantile and fiveNumbers interpolate between neighbours", () => {
  // [1,2,3,4]: the median sits at position 1.5 → 2.5; P25 at 0.75 → 1.75; P90 at 2.7 → 3.7.
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([1, 2, 3, 4], 0.25), 1.75);
  near(quantile([1, 2, 3, 4], 0.9), 3.7);
  assert.equal(quantile([7], 0.9), 7);
  assert.equal(quantile([], 0.5), null);
  const five = fiveNumbers([50, 10, 30, 20, 40]);
  assert.deepEqual(
    {
      count: five.count,
      min: five.min,
      q1: five.q1,
      median: five.median,
      q3: five.q3,
      max: five.max,
    },
    { count: 5, min: 10, q1: 20, median: 30, q3: 40, max: 50 },
  );
  assert.deepEqual(five.sorted, [10, 20, 30, 40, 50]);
  assert.equal(fiveNumbers([]).median, null);
});

test("roundShares: whole percents that add up to exactly 100", () => {
  // Thirds: 33.33 each, one left over, the earliest gets it.
  assert.deepEqual(roundShares([1, 1, 1]), [34, 33, 33]);
  // 33.3, 33.3, 31.4, 2.0: floors add to 99, the largest remainder (0.4) gets the last one.
  assert.deepEqual(roundShares([333, 333, 314, 20]), [33, 33, 32, 2]);
  assert.deepEqual(roundShares([5]), [100]);
  assert.deepEqual(roundShares([0, 0]), [0, 0]);
  assert.deepEqual(roundShares([1, 2, 7], 10), [1, 2, 7]);
});

test("competitionRanks: ties share a rank and the next rank is skipped", () => {
  assert.deepEqual(competitionRanks([10, 20, 20, 5]), [3, 1, 1, 4]);
  assert.deepEqual(
    competitionRanks([10, 20, 20, 5], "lower-better"),
    [2, 3, 3, 1],
  );
  assert.deepEqual(competitionRanks([7]), [1]);
});

test("composeShares: shares, ranks and the small parts merged into Other", () => {
  const parts = [
    { label: "Marketplace", value: 160, prior: 150 },
    { label: "Direct", value: 460, prior: 400 },
    { label: "Returns", value: 15, prior: 20 },
    { label: "Partners", value: 340, prior: 400 },
    { label: "Gifts", value: 25, prior: 30 },
  ];
  // Total 1,000 (before: 1,000). Below 3%: Returns (1.5%) and Gifts (2.5%) → Other 40 (4%).
  const whole = composeShares(parts, { mergeBelow: 3 });
  assert.equal(whole.total, 1000);
  assert.equal(whole.priorTotal, 1000);
  assert.equal(whole.merged, 2);
  assert.deepEqual(
    whole.segments.map((s) => [
      s.label,
      s.value,
      s.share,
      s.shareRounded,
      s.rank,
      s.other,
    ]),
    [
      ["Direct", 460, 46, 46, 1, false],
      ["Partners", 340, 34, 34, 2, false],
      ["Marketplace", 160, 16, 16, 3, false],
      ["Other", 40, 4, 4, null, true],
    ],
  );
  assert.equal(sum(whole.segments.map((s) => s.shareRounded)), 100);
  // Against before: Direct 46 − 40 = +6 pp; Partners 34 − 40 = −6 pp; Other 4 − 5 = −1 pp.
  near(whole.segments[0].deltaPp, 6);
  near(whole.segments[1].deltaPp, -6);
  near(whole.segments[3].deltaPp, -1);
  assert.equal(whole.segments[3].prior, 50);
  assert.equal(whole.segments[3].merged, 2);
});

test("composeShares: rounded shares still add up to 100 after the merge", () => {
  // 333, 333, 304 and two parts of 15 (1.5% each) → Other 30 (3%).
  // Exact: 33.3, 33.3, 30.4, 3.0 → floors 33+33+30+3 = 99 → 30.4 gets the last one.
  const whole = composeShares(
    [
      { label: "A", value: 333 },
      { label: "B", value: 333 },
      { label: "C", value: 304 },
      { label: "D", value: 15 },
      { label: "E", value: 15 },
    ],
    { mergeBelow: 3 },
  );
  assert.deepEqual(
    whole.segments.map((s) => [s.label, s.shareRounded]),
    [
      ["A", 33],
      ["B", 33],
      ["C", 31],
      ["Other", 3],
    ],
  );
  assert.equal(sum(whole.segments.map((s) => s.shareRounded)), 100);
  assert.equal(whole.priorTotal, null);
  assert.equal(whole.segments[0].deltaPp, null);
});

test("composeShares: one small part is not renamed, a single segment is the whole, ties share a rank", () => {
  const one = composeShares(
    [
      { label: "A", value: 60 },
      { label: "B", value: 38 },
      { label: "C", value: 2 },
    ],
    { mergeBelow: 3 },
  );
  assert.equal(one.merged, 0);
  assert.deepEqual(
    one.segments.map((s) => s.label),
    ["A", "B", "C"],
  );
  // An authored "Other" takes the single small part in.
  const named = composeShares(
    [
      { label: "A", value: 90 },
      { label: "Other", value: 8 },
      { label: "C", value: 2 },
    ],
    { mergeBelow: 3 },
  );
  assert.deepEqual(
    named.segments.map((s) => [s.label, s.value]),
    [
      ["A", 90],
      ["Other", 10],
    ],
  );
  const single = composeShares([{ label: "Only", value: 5 }], {
    mergeBelow: 3,
  });
  assert.deepEqual(
    single.segments.map((s) => [s.label, s.share, s.shareRounded, s.rank]),
    [["Only", 100, 100, 1]],
  );
  const tie = composeShares([
    { label: "A", value: 30 },
    { label: "B", value: 40 },
    { label: "C", value: 30 },
  ]);
  assert.deepEqual(
    tie.segments.map((s) => [s.label, s.rank]),
    [
      ["B", 1],
      ["A", 2],
      ["C", 2],
    ],
  );
  // Another word for the merged part.
  const word = composeShares(
    [
      { label: "A", value: 96 },
      { label: "B", value: 2 },
      { label: "C", value: 2 },
    ],
    { mergeBelow: 3, otherLabel: "Rest" },
  );
  assert.equal(word.segments.at(-1).label, "Rest");
});

test("streakOf: hits, the run at the end and the longest run", () => {
  const yes = true;
  const no = false;
  assert.deepEqual(streakOf([yes, yes, no, yes, yes, yes]), {
    count: 6,
    hits: 5,
    misses: 1,
    ratio: (5 / 6) * 100,
    current: 3,
    longest: 3,
  });
  // A longer run earlier, a miss on the last day.
  assert.deepEqual(streakOf([yes, yes, yes, yes, no, yes, no]), {
    count: 7,
    hits: 5,
    misses: 2,
    ratio: (5 / 7) * 100,
    current: 0,
    longest: 4,
  });
  // All days hit, all days missed, no days.
  assert.deepEqual(streakOf([yes, yes, yes]), {
    count: 3,
    hits: 3,
    misses: 0,
    ratio: 100,
    current: 3,
    longest: 3,
  });
  assert.deepEqual(streakOf([no, no, no]), {
    count: 3,
    hits: 0,
    misses: 3,
    ratio: 0,
    current: 0,
    longest: 0,
  });
  assert.equal(streakOf([]).ratio, null);
});

test("projectRunRate: flat data lands on a straight line with no range of its own", () => {
  // Four points of 100, eight in the period: 400 to date + 4 × 100 = 800; no spread.
  const flat = projectRunRate([100, 100, 100, 100], { periods: 8 });
  assert.equal(flat.toDate, 400);
  assert.equal(flat.runRate, 100);
  assert.equal(flat.remaining, 4);
  assert.equal(flat.band, 0);
  assert.equal(flat.landing, 800);
  assert.equal(flat.low, 800);
  assert.equal(flat.high, 800);
  assert.deepEqual(
    flat.steps.map((step) => [step.period, step.value]),
    [
      [5, 500],
      [6, 600],
      [7, 700],
      [8, 800],
    ],
  );
  // A minimum range of 10%: ±80 at the end; after one of four steps half of ±10% of 500 = ±25.
  const banded = projectRunRate([100, 100, 100, 100], {
    periods: 8,
    minBand: 10,
  });
  assert.equal(banded.band, 10);
  near(banded.low, 720);
  near(banded.high, 880);
  near(banded.steps[0].low, 475);
  near(banded.steps[0].high, 525);
});

test("projectRunRate: the last points carried forward, the range from their spread", () => {
  // Last two of [10,20,30,40]: mean 35, standard deviation 5 → range 5/35 = 14.2857%.
  // To date 100, two to go: 100 + 2 × 35 = 170; ±14.2857% of 170 = ±24.2857.
  const out = projectRunRate([10, 20, 30, 40], {
    periods: 6,
    window: 2,
    minBand: 8,
  });
  assert.equal(out.elapsed, 4);
  assert.equal(out.window, 2);
  assert.equal(out.runRate, 35);
  near(out.band, 100 / 7);
  assert.equal(out.landing, 170);
  near(out.low, 170 - 170 / 7);
  near(out.high, 170 + 170 / 7);
  // An authored total to date replaces the sum of the points.
  assert.equal(
    projectRunRate([10, 20, 30, 40], { periods: 6, window: 2, toDate: 120 })
      .landing,
    190,
  );
  // A window longer than the data uses all of it; a period already over lands on the total.
  assert.equal(projectRunRate([10, 30], { periods: 3, window: 4 }).runRate, 20);
  const over = projectRunRate([10, 30], { periods: 2 });
  assert.deepEqual(
    [over.remaining, over.landing, over.low, over.high, over.steps.length],
    [0, 40, 40, 40, 0],
  );
});

test("paceOf: what was expected by now, and days ahead or behind an even pace", () => {
  // Day 62 of 92, target 9,200: 100 a day → 6,200 expected. 6,300 is day 63's total: 1 ahead.
  const ahead = paceOf(6300, 9200, 62, 92);
  near(ahead.expected, 6200);
  near(ahead.daysBehind, -1);
  near(ahead.share, (6300 / 9200) * 100);
  near(ahead.expectedShare, (62 / 92) * 100);
  // 4,800 is day 48's total: 14 behind.
  near(paceOf(4800, 9200, 62, 92).daysBehind, 14);
  near(paceOf(6200, 9200, 62, 92).daysBehind, 0);
  // Lower is better (a budget being spent): 60 of 100 on day 30 of 60 is day 36's total, 6 behind.
  near(paceOf(60, 100, 30, 60, "lower-better").daysBehind, 6);
  near(paceOf(40, 100, 30, 60, "lower-better").daysBehind, -6);
  // A zero target has no pace.
  assert.deepEqual(paceOf(5, 0, 30, 60), {
    expected: 0,
    expectedShare: 50,
    share: null,
    daysBehind: null,
  });
});

test("rankMoves: change, rank then and now, places moved, risers and fallers", () => {
  const items = [
    { label: "A", value: 10, prior: 5 },
    { label: "B", value: 8, prior: 9 },
    { label: "C", value: 8, prior: 8 },
    { label: "D", value: 2, prior: 12 },
  ];
  // Now 10, 8, 8, 2 → ranks 1, 2, 2, 4 (a tie). Then 5, 9, 8, 12 → ranks 4, 2, 3, 1.
  const moves = rankMoves(items, { top: 3 });
  assert.deepEqual(
    moves.items.map((item) => [
      item.label,
      item.change,
      item.rank,
      item.priorRank,
      item.places,
    ]),
    [
      ["A", 5, 1, 4, 3],
      ["B", -1, 2, 2, 0],
      ["C", 0, 2, 3, 1],
      ["D", -10, 4, 1, -3],
    ],
  );
  assert.deepEqual(
    moves.risers.map((item) => item.label),
    ["A"],
  );
  assert.deepEqual(
    moves.fallers.map((item) => item.label),
    ["D", "B"],
  );
  assert.equal(moves.scale, 10);
  // A scale in steps of 4 that holds ±10 is ±12; `top` cuts the lists.
  assert.equal(rankMoves(items, { scaleStep: 4 }).scale, 12);
  assert.deepEqual(
    rankMoves(items, { top: 1 }).fallers.map((item) => item.label),
    ["D"],
  );
  // Relative: A +100%, B −11.1%, D −83.3%; from zero there is no percent, so 0.
  const relative = rankMoves([...items, { label: "E", value: 4, prior: 0 }], {
    change: "relative",
  });
  near(relative.items[0].change, 100);
  near(relative.items[1].change, -100 / 9);
  near(relative.items[3].change, -(10 / 12) * 100);
  assert.equal(relative.items[4].change, 0);
  // Lower is better: the smallest value ranks first.
  assert.deepEqual(
    rankMoves(items, { direction: "lower-better" }).items.map(
      (item) => item.rank,
    ),
    [4, 2, 2, 1],
  );
  // Nothing moved.
  const still = rankMoves([
    { label: "A", value: 1, prior: 1 },
    { label: "B", value: 2, prior: 2 },
  ]);
  assert.deepEqual([still.risers, still.fallers, still.scale], [[], [], 0]);
});

test("nearestUnitFraction: a rate as 1 in N", () => {
  // 100 / 8.6 = 11.6 → 12; 100 / 6.9 = 14.5 → 14; 100 / 19 = 5.3 → 5.
  assert.deepEqual(nearestUnitFraction(8.6), { numerator: 1, denominator: 12 });
  assert.deepEqual(nearestUnitFraction(6.9), { numerator: 1, denominator: 14 });
  assert.deepEqual(nearestUnitFraction(19), { numerator: 1, denominator: 5 });
  assert.deepEqual(nearestUnitFraction(50), { numerator: 1, denominator: 2 });
  assert.deepEqual(nearestUnitFraction(150), { numerator: 1, denominator: 1 });
  assert.equal(nearestUnitFraction(0), null);
  assert.equal(nearestUnitFraction(-3), null);
});

test("sharedScale: one scale for a value and its baselines, a tenth of the spread around", () => {
  // 38 to 50 is a spread of 12 → 1.2 on each side.
  const scale = sharedScale([42, 50, 38, 45, null]);
  near(scale.low, 36.8);
  near(scale.high, 51.2);
  assert.deepEqual(sharedScale([5, 5]), { low: 4.5, high: 5.5 });
  assert.deepEqual(sharedScale([0]), { low: -1, high: 1 });
  assert.equal(sharedScale([null]), null);
});

// ── One view model per form ────────────────────────────────────────────────

test("every card of every starter has a full sentence and a text alternative", () => {
  for (const id of Object.keys(CHART_CARD_STARTERS)) {
    const model = starter(id);
    assert.ok(model.cards.length > 0, id);
    for (const card of model.cards) {
      assert.deepEqual(card.unresolved, [], `${id} ${card.id}`);
      assert.doesNotMatch(
        card.sentence,
        /[{}]|undefined|null|NaN/,
        `${id} ${card.id}`,
      );
      assert.ok(
        card.alt.startsWith(card.sentence) || card.alt.includes(card.sentence),
      );
      assert.ok(
        card.alt.includes(model.period.label),
        `${id}: the alt names the period`,
      );
      assert.ok(
        card.alt.endsWith("As of 31 Aug 2026, 09:40 UTC."),
        `${id}: the alt ends with the as-of`,
      );
      assert.ok(card.valueText !== undefined);
      // The sentence is the form's default unless the card has its own.
      assert.ok(
        Array.isArray(CARD_SENTENCES[card.sentenceKey]),
        card.sentenceKey,
      );
      // Every value the card states is one the form declares, so a sentence can name it.
      const form = id.replace(/-stressed$/, "");
      for (const name of Object.keys(card.values))
        assert.ok(
          CARD_VALUES[form].includes(name) ||
            name.startsWith("period.") ||
            /^[a-z][a-z0-9-]*\.(label|value|delta|change|verdict)$/.test(name),
          `${id}: ${name} is not declared in CARD_VALUES`,
        );
    }
    for (const slot of Object.values(model.text))
      assert.deepEqual(slot.unresolved, []);
  }
});

test("target-bullet: gap, attainment, status and the band the value is in", () => {
  const [revenue, onTime, cost] = starter("target-bullet").cards;
  // 2,885,870 against 3,032,609: gap 146,739; 95.16% of target; at risk from 2,880,000.
  assert.equal(revenue.value, 2885870);
  assert.equal(revenue.valueText, "€2.89M");
  assert.equal(revenue.numbers.target, 3032609);
  assert.equal(revenue.numbers.gap, 146739);
  near(revenue.numbers.attainment, (2885870 / 3032609) * 100);
  assert.deepEqual(revenue.status, { key: "at-risk", label: "at risk" });
  assert.equal(revenue.values.band, "On track");
  assert.equal(revenue.baselines[0].deltaText, "−€147K");
  assert.equal(revenue.baselines[0].changeText, "−4.8%");
  assert.equal(revenue.baselines[0].verdict, "worse");
  // A percent against a percent differs in percentage points: 91.4 − 95 = −3.6 pp.
  near(onTime.baselines[0].delta, -3.6);
  assert.equal(onTime.baselines[0].deltaText, "−3.6 pp");
  assert.equal(onTime.values.gap, "3.6 pp");
  // Lower is better: €8.40 against €7.90 is +€0.50 and worse; past at-risk (8.30) is off track.
  near(cost.baselines[0].delta, 0.5);
  assert.equal(cost.baselines[0].deltaText, "+€0.50");
  assert.equal(cost.baselines[0].verdict, "worse");
  assert.equal(cost.status.key, "off-track");
  assert.equal(cost.values.band, "Watch");
  assert.equal(
    revenue.sentence,
    "Revenue is €2.89M, −€147K against Target of €3.03M: at risk, in the range On track.",
  );
});

test("multi-baseline: one difference per baseline, on a shared scale; a zero baseline has no percent", () => {
  const model = view("multi-baseline", {
    measures: [
      {
        id: "score",
        label: "Customer score",
        unit: "points",
        value: 42,
        baselines: [
          { id: "target", label: "Target", value: 50 },
          { id: "last-year", label: "Last year", value: 38 },
          { id: "start", label: "Start", value: 0 },
        ],
      },
      {
        id: "cost",
        label: "Cost",
        unit: "currency",
        currency: "EUR",
        direction: "lower-better",
        value: 8,
        baselines: [
          { id: "target", label: "Target", value: 10 },
          { id: "budget", label: "Budget", value: 8 },
        ],
      },
    ],
  });
  const [score, cost] = model.cards;
  assert.deepEqual(
    score.baselines.map((b) => [
      b.id,
      b.delta,
      b.deltaText,
      b.change,
      b.changeText,
      b.verdict,
    ]),
    [
      // 42 − 50 = −8, −16% of 50; 42 − 38 = +4, +10.5% of 38; against 0 there is no percent.
      ["target", -8, "−8 points", -16, "−16%", "worse"],
      ["last-year", 4, "+4 points", (4 / 38) * 100, "+10.5%", "better"],
      ["start", 42, "+42 points", null, "", "better"],
    ],
  );
  // The scale holds 0 to 50 with a tenth (5) on each side.
  assert.deepEqual(score.numbers.scale, { low: -5, high: 55 });
  assert.equal(score.numbers.count, 3);
  assert.equal(score.status.key, "off-track");
  // Lower is better: below the target is better and on track; equal to the budget is level.
  assert.deepEqual(
    cost.baselines.map((b) => [b.id, b.delta, b.verdict]),
    [
      ["target", -2, "better"],
      ["budget", 0, "level"],
    ],
  );
  assert.equal(cost.status.key, "on-track");
  assert.equal(model.values["score.last-year.delta"], "+4 points");
});

test("pace: a total that builds up gets a progress card, a level a gauge card", () => {
  const model = starter("pace");
  const [onTime, orders, revenue] = model.cards;
  assert.deepEqual(
    model.cards.map((card) => card.kind),
    ["gauge", "progress", "progress"],
  );
  assert.equal(onTime.sentenceKey, "pace.gauge");
  near(onTime.numbers.gap, 3.6);
  assert.equal(onTime.status.key, "at-risk");
  // Orders: day 62 of 92 of 9,200 → 6,200 expected; 6,300 is one day ahead; 68% of target.
  assert.equal(orders.sentenceKey, "pace.progress");
  near(orders.numbers.expected, 6200);
  near(orders.numbers.daysBehind, -1);
  assert.equal(orders.numbers.gap, 2900);
  assert.equal(orders.values.share, "68%");
  assert.equal(orders.values.expected, "6,200");
  assert.equal(orders.values.pace, "1 day ahead of pace");
  assert.equal(orders.status.key, "on-track");
  // Revenue: 2,885,870 / 4,500,000 × 92 = day 59.0 → 3 days behind; at risk up to 5 days.
  near(revenue.numbers.daysBehind, 62 - (2885870 / 4500000) * 92);
  assert.equal(revenue.numbers.days, 3);
  assert.equal(revenue.values.pace, "3 days behind pace");
  assert.equal(revenue.status.key, "at-risk");
  // Stressed: 4,800 orders is day 48 → 14 days behind, past the 5 at-risk days: off track.
  const stressed = starter("pace-stressed").cards[1];
  near(stressed.numbers.daysBehind, 14);
  assert.equal(stressed.status.key, "off-track");
  assert.equal(model.period.elapsed, 62 / 92);
});

test("pace: lower is better, and exactly on pace", () => {
  const model = view("pace", {
    period: { label: "June", day: 15, days: 30 },
    measures: [
      {
        id: "spend",
        label: "Budget spent",
        unit: "count",
        direction: "lower-better",
        accumulates: true,
        value: 60,
        baselines: [{ id: "target", label: "Budget", value: 100 }],
      },
      {
        id: "orders",
        label: "Orders",
        unit: "count",
        accumulates: true,
        value: 50,
        baselines: [{ id: "target", label: "Target", value: 100 }],
      },
    ],
    options: { atRiskDays: 2 },
  });
  const [spend, orders] = model.cards;
  // 60 of 100 is day 18's spend on day 15: 3 days behind (too fast), past 2 at-risk days.
  near(spend.numbers.daysBehind, 3);
  assert.equal(spend.status.key, "off-track");
  near(orders.numbers.daysBehind, 0);
  assert.equal(orders.values.pace, "exactly on pace");
  assert.equal(orders.status.key, "on-track");
  assert.equal(orders.alt.endsWith("June."), true);
});

test("status-threshold: the status and how long it has held", () => {
  const model = view("status-threshold", {
    columns: [
      ["week", "text"],
      ["on_time", "number"],
      ["hours", "number"],
    ],
    rows: [
      ["W1", 96, 30],
      ["W2", 89, 31],
      ["W3", 91, 36],
      ["W4", 92, 37],
      ["W5", 93, 38],
    ],
    measures: [
      {
        id: "on-time",
        label: "On-time delivery",
        unit: "percent",
        series: "on_time",
        labels: "week",
        noun: "weeks",
        thresholds: { onTrack: 95, atRisk: 90 },
      },
      {
        id: "hours",
        label: "Delivery time",
        unit: "duration",
        duration: "hours",
        direction: "lower-better",
        series: "hours",
        labels: "week",
        noun: "weeks",
        thresholds: { onTrack: 32, atRisk: 35 },
      },
    ],
  });
  const [onTime, hours] = model.cards;
  // The last point is the value: 93 is at risk, as were 91 and 92 → a run of 3 (89 was off track).
  assert.equal(onTime.value, 93);
  assert.equal(onTime.status.key, "at-risk");
  assert.equal(onTime.numbers.run, 3);
  near(onTime.numbers.gap, 2);
  assert.equal(onTime.values.gap, "2 pp");
  assert.deepEqual(
    onTime.detail.points.map((point) => point.status),
    ["on-track", "off-track", "at-risk", "at-risk", "at-risk"],
  );
  assert.equal(
    onTime.sentence,
    "On-time delivery is 93%: at risk for 3 weeks.",
  );
  // Lower is better: 38 h is past 35 → off track since W3 (36, 37, 38).
  assert.equal(hours.status.key, "off-track");
  assert.equal(hours.numbers.run, 3);
  assert.equal(hours.values.threshold, "32 h");
});

test("status labels can be reworded", () => {
  const model = view("status-threshold", {
    measures: [
      {
        id: "rate",
        label: "Rate",
        unit: "percent",
        value: 80,
        thresholds: { onTrack: 95, atRisk: 90 },
      },
    ],
    options: { statusLabels: { "off-track": "needs attention" } },
  });
  assert.deepEqual(model.cards[0].status, {
    key: "off-track",
    label: "needs attention",
  });
});

test("streak: days that met the mark, the current and longest run, and the window before", () => {
  const days = [
    ["2026-08-01", 96, 90, 0],
    ["2026-08-02", 97, 96, 0],
    ["2026-08-03", 94, 96, 1],
    ["2026-08-04", 95, 90, 0],
    ["2026-08-05", 96, 90, 2],
    ["2026-08-06", 99, 96, 0],
  ];
  const model = view("streak", {
    columns: [
      ["day", "date"],
      ["on_time", "number"],
      ["before", "number"],
      ["incidents", "number"],
    ],
    rows: days,
    measures: [
      {
        id: "on-time",
        label: "On-time days",
        unit: "percent",
        series: "on_time",
        labels: "day",
        noun: "days",
        baselines: [
          { id: "before", label: "the 6 days before", series: "before" },
        ],
        thresholds: { onTrack: 95 },
      },
      {
        id: "incidents",
        label: "Incident-free days",
        unit: "count",
        direction: "lower-better",
        series: "incidents",
        labels: "day",
        noun: "days",
        thresholds: { onTrack: 0 },
      },
    ],
  });
  const [onTime, incidents] = model.cards;
  // 96 97 [94] 95 96 99 against 95: 5 of 6 hit, the last 3 in a row, longest 3. Before: 3 of 6.
  assert.equal(onTime.numbers.hits, 5);
  assert.equal(onTime.numbers.misses, 1);
  assert.equal(onTime.numbers.count, 6);
  near(onTime.numbers.ratio, (5 / 6) * 100);
  assert.equal(onTime.numbers.current, 3);
  assert.equal(onTime.numbers.longest, 3);
  assert.deepEqual(onTime.numbers.prior, { count: 6, hits: 3 });
  assert.equal(onTime.numbers.priorDelta, 2);
  assert.equal(onTime.values.ratio, "83%");
  assert.equal(onTime.values["missed-on"], "3 Aug");
  assert.equal(onTime.values["prior-delta"], "+2");
  assert.equal(onTime.status, null);
  assert.equal(
    onTime.sentence,
    "On-time days: 5 of 6 days met 95%; the current run is 3, the longest 3.",
  );
  // Lower is better: a day with 0 incidents is a hit → 0 0 [1] 0 [2] 0: 4 of 6, current 1, longest 2.
  assert.deepEqual(
    [
      incidents.numbers.hits,
      incidents.numbers.current,
      incidents.numbers.longest,
      incidents.numbers.prior,
    ],
    [4, 1, 2, null],
  );
});

test("streak: all days hit, all days missed, and the run as the headline", () => {
  const model = view("streak", {
    columns: [
      ["day", "text"],
      ["good", "number"],
      ["bad", "number"],
    ],
    rows: [
      ["Mon", 99, 10],
      ["Tue", 98, 20],
      ["Wed", 97, 30],
    ],
    measures: [
      {
        id: "good",
        label: "Good days",
        unit: "percent",
        series: "good",
        labels: "day",
        thresholds: { onTrack: 95 },
      },
      {
        id: "bad",
        label: "Bad days",
        unit: "percent",
        series: "bad",
        labels: "day",
        thresholds: { onTrack: 95 },
      },
    ],
    options: { headline: "run" },
  });
  const [good, bad] = model.cards;
  assert.deepEqual(
    [
      good.numbers.hits,
      good.numbers.misses,
      good.numbers.ratio,
      good.numbers.current,
      good.numbers.longest,
    ],
    [3, 0, 100, 3, 3],
  );
  // With no missed day there is no such value; the default sentence does not need it.
  assert.equal(Object.hasOwn(good.values, "missed-on"), false);
  assert.deepEqual(
    [
      bad.numbers.hits,
      bad.numbers.misses,
      bad.numbers.ratio,
      bad.numbers.current,
      bad.numbers.longest,
    ],
    [0, 3, 0, 0, 0],
  );
  assert.equal(bad.values["missed-on"], "Mon, Tue, Wed");
  assert.equal(good.sentenceKey, "streak.run");
  assert.deepEqual(good.unresolved, []);
  assert.deepEqual(bad.unresolved, []);
});

test("forecast: the run rate carried to the end of the period, with a range and its method", () => {
  const [revenue, orders] = starter("forecast").cards;
  // Nine weeks sum to 2,773,000. Last four: 315, 308, 318, 322 thousand → 315,750 a week.
  // Four weeks to go: 2,773,000 + 4 × 315,750 = 4,036,000; the weeks spread by 1.6%, so the
  // authored minimum of 8% holds: ±322,880. 4,036,000 / 4,500,000 = 89.7% of target.
  assert.equal(revenue.numbers.elapsed, 9);
  assert.equal(revenue.numbers.periods, 13);
  assert.equal(revenue.numbers.remaining, 4);
  assert.equal(revenue.numbers.toDate, 2773000);
  assert.equal(revenue.numbers.runRate, 315750);
  assert.equal(revenue.numbers.landing, 4036000);
  assert.equal(revenue.numbers.band, 8);
  near(revenue.numbers.low, 4036000 - 322880);
  near(revenue.numbers.high, 4036000 + 322880);
  near(revenue.numbers.targetShare, (4036000 / 4500000) * 100);
  assert.equal(revenue.status.key, "off-track");
  assert.equal(revenue.values.landing, "€4.04M");
  assert.equal(revenue.values["target-share"], "90%");
  assert.equal(
    revenue.values.method,
    "Method: the average of the last 4 weeks carried forward, with a range of ±8% that widens to the end of the period.",
  );
  assert.equal(revenue.detail.steps.length, 4);
  // The range widens: each step's is wider than the one before.
  const widths = revenue.detail.steps.map((step) => step.high - step.low);
  for (let i = 1; i < widths.length; i += 1)
    assert.ok(widths[i] > widths[i - 1]);
  // Orders land at 9,002 of 9,200 (98%): inside the at-risk mark of 8,740.
  assert.equal(orders.numbers.landing, 9002);
  assert.equal(orders.status.key, "at-risk");
});

test("forecast: flat data lands on the straight line", () => {
  const model = view("forecast", {
    columns: [
      ["week", "text"],
      ["orders", "number"],
    ],
    rows: [
      ["W1", 100],
      ["W2", 100],
      ["W3", 100],
      ["W4", 100],
    ],
    measures: [
      {
        id: "orders",
        label: "Orders",
        unit: "count",
        accumulates: true,
        series: "orders",
        labels: "week",
        noun: "weeks",
        baselines: [{ id: "target", label: "Target", value: 800 }],
      },
    ],
    options: { periods: 8 },
  });
  const [orders] = model.cards;
  assert.deepEqual(
    [
      orders.numbers.toDate,
      orders.numbers.runRate,
      orders.numbers.landing,
      orders.numbers.low,
      orders.numbers.high,
      orders.numbers.band,
    ],
    [400, 100, 800, 800, 800, 0],
  );
  assert.equal(orders.numbers.targetShare, 100);
  assert.equal(orders.status.key, "on-track");
  assert.deepEqual(orders.unresolved, []);
});

test("trend-reference: the latest point against last year and the normal range", () => {
  const model = view("trend-reference", {
    columns: [
      ["week", "text"],
      ["orders", "number"],
      ["last_year", "number"],
      ["hours", "number"],
    ],
    rows: [
      ["W1", 650, 600, 36],
      ["W2", 670, 640, 34],
      ["W3", 700, 660, 33],
      ["W4", 712, 660, 32],
    ],
    measures: [
      {
        id: "orders",
        label: "Orders per week",
        unit: "count",
        series: "orders",
        labels: "week",
        noun: "weeks",
        baselines: [
          {
            id: "last-year",
            label: "the same week last year",
            series: "last_year",
          },
        ],
        normal: { low: 665, high: 705 },
      },
      {
        id: "hours",
        label: "Delivery time",
        unit: "duration",
        duration: "hours",
        direction: "lower-better",
        series: "hours",
        labels: "week",
        noun: "weeks",
        normal: { low: 33, high: 35 },
      },
    ],
  });
  const [orders, hours] = model.cards;
  // 650 → 712 rises; 712 is above 705; 670 and 700 are inside (2 of 4); 712 − 660 = +52.
  assert.deepEqual(
    [
      orders.numbers.first,
      orders.numbers.last,
      orders.numbers.count,
      orders.numbers.trend,
      orders.numbers.position,
      orders.numbers.inside,
    ],
    [650, 712, 4, "rising", "above", 2],
  );
  assert.equal(orders.baselines[0].delta, 52);
  assert.equal(orders.baselines[0].verdict, "better");
  assert.equal(
    orders.sentence,
    "Orders per week was 712 in the latest of 4 weeks, +52 against the same week last year and above the normal range (665 to 705).",
  );
  // Lower is better, no baseline: 36 → 32 falls and ends below the range; 34 and 33 are inside.
  assert.deepEqual(
    [hours.numbers.trend, hours.numbers.position, hours.numbers.inside],
    ["falling", "below", 2],
  );
  assert.deepEqual(hours.unresolved, []);
});

test("composition: shares that add up to 100, the largest part, and the merged rest", () => {
  const model = view("composition", {
    columns: [
      ["part", "text"],
      ["revenue", "number"],
      ["before", "number"],
      ["only", "number"],
    ],
    rows: [
      ["Marketplace", 160, 150, null],
      ["Direct", 460, 400, 5],
      ["Returns", 15, 20, null],
      ["Partners", 340, 400, null],
      ["Gifts", 25, 30, null],
    ],
    measures: [
      {
        id: "revenue",
        label: "Revenue by channel",
        unit: "count",
        series: "revenue",
        labels: "part",
        noun: "channels",
        baselines: [{ id: "before", label: "Last year", series: "before" }],
      },
      {
        id: "only",
        label: "One part",
        unit: "count",
        series: "only",
        labels: "part",
        noun: "parts",
      },
    ],
    options: { mergeBelow: 3 },
  });
  const [revenue, only] = model.cards;
  assert.equal(revenue.value, 1000);
  assert.deepEqual(
    [
      revenue.numbers.total,
      revenue.numbers.priorTotal,
      revenue.numbers.count,
      revenue.numbers.merged,
    ],
    [1000, 1000, 4, 2],
  );
  assert.deepEqual(
    revenue.detail.segments.map((s) => [s.label, s.shareRounded, s.rank]),
    [
      ["Direct", 46, 1],
      ["Partners", 34, 2],
      ["Marketplace", 16, 3],
      ["Other", 4, null],
    ],
  );
  assert.equal(sum(revenue.detail.segments.map((s) => s.shareRounded)), 100);
  assert.equal(
    revenue.sentence,
    "Revenue by channel is 1,000 across 4 channels; Direct is the largest with 46%. Direct 46%, Partners 34%, Marketplace 16%, Other 4%.",
  );
  // A single segment is the whole.
  assert.deepEqual(
    only.detail.segments.map((s) => [s.label, s.share, s.shareRounded, s.rank]),
    [["Direct", 100, 100, 1]],
  );
  assert.equal(only.numbers.count, 1);
  assert.deepEqual(only.unresolved, []);
});

test("movers: who rose and who fell most, as a difference or relative", () => {
  const columns = [
    ["depot", "text"],
    ["now", "number"],
    ["then", "number"],
  ];
  const rows = [
    ["North", 10, 5],
    ["South", 8, 9],
    ["East", 8, 8],
    ["West", 2, 12],
  ];
  const measure = {
    id: "orders",
    label: "Orders by depot",
    unit: "count",
    series: "now",
    labels: "depot",
    noun: "depots",
    baselines: [{ id: "last-quarter", label: "last quarter", series: "then" }],
  };
  const [difference] = view("movers", {
    columns,
    rows,
    measures: [measure],
    options: { change: "difference", scaleStep: 4 },
  }).cards;
  assert.deepEqual(
    [
      difference.numbers.count,
      difference.numbers.scale,
      difference.numbers.relative,
    ],
    [4, 12, false],
  );
  assert.deepEqual(
    difference.detail.items.map((item) => [
      item.label,
      item.change,
      item.rank,
      item.priorRank,
      item.places,
    ]),
    [
      ["North", 5, 1, 4, 3],
      ["South", -1, 2, 2, 0],
      ["East", 0, 2, 3, 1],
      ["West", -10, 4, 1, -3],
    ],
  );
  assert.equal(
    difference.sentence,
    "Orders by depot across 4 depots against last quarter: North rose most (+5), West fell most (−10).",
  );
  // Relative, which is what a count or a currency gets when nothing is said (a percent gets
  // the difference): North +100%, West −83.3% of 12.
  const [relative] = view("movers", {
    columns,
    rows,
    measures: [measure],
  }).cards;
  assert.equal(relative.numbers.relative, true);
  near(relative.detail.items[0].change, 100);
  assert.equal(relative.detail.items[0].changeText, "+100%");
  assert.equal(relative.detail.items[3].changeText, "−83.3%");
  // A percent measure moves in percentage points.
  const starterCard = starter("movers").cards[0];
  // Hilltop: 95.8 − 90.1 = +5.7 pp, the largest rise.
  assert.match(starterCard.sentence, /Hilltop rose most \(\+5\.7 pp\)/);
});

test("distribution: median, quartiles, a percentile and the share past the limit", () => {
  const model = view("distribution", {
    columns: [
      ["hours", "number"],
      ["score", "number"],
    ],
    rows: [
      [50, 5],
      [10, 9],
      [30, 7],
      [20, 8],
      [40, 3],
    ],
    measures: [
      {
        id: "hours",
        label: "Delivery time",
        unit: "duration",
        duration: "hours",
        direction: "lower-better",
        records: "hours",
        noun: "deliveries",
        thresholds: { onTrack: 45, atRisk: 48 },
        limit: { value: 35, label: "the 35 h promise" },
      },
      {
        id: "score",
        label: "Score",
        unit: "points",
        records: "score",
        noun: "answers",
        limit: { value: 6 },
      },
    ],
    options: { percentile: 90 },
  });
  const [hours, score] = model.cards;
  // 10 20 30 40 50: quartiles 20, 30, 40; P90 at position 3.6 → 46; over 35: 40 and 50 → 40%.
  assert.deepEqual(
    [
      hours.numbers.count,
      hours.numbers.min,
      hours.numbers.q1,
      hours.numbers.median,
      hours.numbers.q3,
      hours.numbers.max,
    ],
    [5, 10, 20, 30, 40, 50],
  );
  assert.equal(hours.value, 30);
  near(hours.numbers.percentileValue, 46);
  assert.equal(hours.numbers.overCount, 2);
  assert.equal(hours.numbers.overShare, 40);
  // P90 of 46 h is past on-track (45) and inside at-risk (48).
  assert.equal(hours.status.key, "at-risk");
  assert.equal(
    hours.sentence,
    "Delivery time: the median of 5 deliveries is 30 h, P90 is 46 h, and 40% are past the 35 h promise.",
  );
  // Higher is better: past the limit means below it → 5 and 3 of 3 5 7 8 9: 40%.
  assert.equal(score.numbers.overCount, 2);
  assert.equal(score.numbers.median, 7);
  assert.equal(score.status, null);
  assert.deepEqual(score.unresolved, []);
});

test("ratio-unit: a rate as 1 in N, and shares as people out of ten", () => {
  const model = starter("ratio-unit");
  const [late, answers] = model.cards;
  assert.deepEqual(
    model.cards.map((card) => card.kind),
    ["rate", "shares"],
  );
  // 8.6% → 1 in 12 (100 / 8.6 = 11.6); last year 6.9% → 1 in 14.
  assert.deepEqual(late.numbers.fraction, { numerator: 1, denominator: 12 });
  assert.deepEqual(late.numbers.compareFraction, {
    numerator: 1,
    denominator: 14,
  });
  assert.equal(late.values.fraction, "1 in 12");
  // Lower is better: 8.6 against 6.9 is +1.7 pp and worse.
  near(late.baselines[0].delta, 1.7);
  assert.equal(late.baselines[0].verdict, "worse");
  // 50, 42 and 8 percent of 10 people: 5.0, 4.2, 0.8 → 5 + 4 + 0 = 9, the largest rest (0.8) gets one.
  assert.deepEqual(
    answers.detail.units.map((unit) => [unit.label, unit.count]),
    [
      ["promoters", 5],
      ["passives", 4],
      ["detractors", 1],
    ],
  );
  assert.equal(sum(answers.detail.units.map((unit) => unit.count)), 10);
  assert.equal(answers.numbers.outOf, 10);
  // Stressed: 19% → 1 in 5.
  assert.deepEqual(starter("ratio-unit-stressed").cards[0].numbers.fraction, {
    numerator: 1,
    denominator: 5,
  });
});

test("hero-satellites: one hero with its target, the other measures beside it", () => {
  const model = starter("hero-satellites");
  assert.equal(model.cards.length, 1);
  const [hero] = model.cards;
  assert.equal(hero.measure, "revenue");
  assert.equal(hero.numbers.count, 3);
  assert.equal(hero.numbers.target, 3032609);
  assert.equal(hero.status.key, "at-risk");
  assert.deepEqual(
    hero.detail.satellites.map((s) => [s.measure, s.valueText, s.status.key]),
    [
      ["orders", "6,300", "on-track"],
      ["on-time", "91.4%", "at-risk"],
      // 42 points against thresholds 50 and 45.
      ["score", "42 points", "off-track"],
    ],
  );
  assert.equal(
    hero.sentence,
    "Revenue is €2.89M, −€147K against Target of €3.03M: at risk. Beside it: Orders shipped 6,300, On-time delivery 91.4%, Customer score 42 points.",
  );
  // Every measure has a view, shown as a card or not.
  assert.deepEqual(Object.keys(model.measures).sort(), [
    "on-time",
    "orders",
    "revenue",
    "score",
  ]);
});

test("a card can have its own title and sentence, and chart texts name any measure", () => {
  const model = view("target-bullet", {
    period: { label: "Q3", asOf: "2026-08-31" },
    measures: [
      {
        id: "on-time",
        label: "On-time delivery",
        unit: "percent",
        value: 91.4,
        baselines: [{ id: "target", label: "Target", value: 95 }],
      },
    ],
    text: {
      headline: {
        text: "On-time delivery is {on-time.target.delta} from target in {period.label}",
      },
      source: { text: "Source: order system, {period.as-of}" },
    },
    parts: [
      {
        id: "card",
        kind: "card",
        measure: "on-time",
        title: "Punctuality",
        sentence:
          "{value} now, {target.delta} against {target.label} ({target.verdict}).",
      },
      { id: "note", kind: "text", text: "Target: {on-time.target.value}." },
    ],
  });
  assert.equal(
    model.text.headline.text,
    "On-time delivery is −3.6 pp from target in Q3",
  );
  assert.equal(model.text.source.text, "Source: order system, 31 Aug 2026");
  const [card] = model.cards;
  assert.equal(card.title, "Punctuality");
  assert.equal(card.sentence, "91.4% now, −3.6 pp against Target (worse).");
  assert.equal(
    card.alt,
    "Punctuality: 91.4% now, −3.6 pp against Target (worse). Q3. As of 31 Aug 2026.",
  );
  // No thresholds: the target decides the status.
  assert.equal(card.status.key, "off-track");
  assert.deepEqual(model.parts[1], {
    id: "note",
    kind: "text",
    text: "Target: 95%.",
    unresolved: [],
  });
});

test("a missing baseline leaves its values out instead of inventing them", () => {
  const model = view("status-threshold", {
    measures: [
      {
        id: "rate",
        label: "Rate",
        unit: "percent",
        value: 96,
        thresholds: { onTrack: 95, atRisk: 90 },
      },
    ],
  });
  const [card] = model.cards;
  assert.deepEqual(card.baselines, []);
  assert.equal(card.numbers.target, null);
  assert.equal(card.status.key, "on-track");
  assert.equal(Object.hasOwn(card.values, "target.value"), false);
  assert.deepEqual(card.unresolved, []);
  // No period and no as-of were authored, so the alt states neither.
  assert.equal(card.alt, card.sentence);
});
