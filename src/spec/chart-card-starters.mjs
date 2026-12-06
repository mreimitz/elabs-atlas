/**
 * DG-562: the starters of the twelve key-figure card forms. Each form has two: the pattern as
 * it is first met, and the same pattern under stress (off target, concentrated, a tight race).
 * Every starter is a valid chart source (chart-source.mjs) in neutral words: one sample
 * quarter of a delivery business, its revenue, orders, regions and depots. Everything a card
 * states is computed from the data (chart-card-values.mjs), so it stays right when an author
 * changes a number. Nothing draws these forms yet.
 */
import { Document, isSeq } from "yaml";
import { CHART_CARD_FORMS } from "./chart-schema.mjs";

const PERIOD = {
  label: "Q3 (Jul–Sep)",
  asOf: "2026-08-31T09:40Z",
  day: 62,
  days: 92,
};
const SOURCE = { source: { text: "Source: order system" } };

/** Thirteen weeks of the sample quarter, and the same weeks a year before. */
const WEEKLY = {
  revenue: [
    298000, 302000, 295000, 310000, 305000, 315000, 308000, 318000, 322000,
    316000, 328000, 321000, 325870,
  ],
  revenue_last_year: [
    275000, 278000, 271000, 285000, 280000, 288000, 283000, 291000, 295000,
    289000, 298000, 293000, 296500,
  ],
  on_time: [
    89.8, 90.5, 88.9, 91.2, 90.0, 92.1, 89.5, 90.8, 91.6, 90.2, 92.4, 90.9,
    91.4,
  ],
  on_time_last_year: [
    92.5, 93.1, 91.8, 93.6, 92.9, 94.0, 92.3, 93.4, 93.8, 92.6, 94.2, 93.0,
    93.1,
  ],
  orders: [655, 668, 672, 690, 701, 685, 710, 695, 718, 702, 725, 708, 712],
  orders_last_year: [
    598, 610, 605, 622, 630, 615, 640, 625, 648, 632, 655, 638, 660,
  ],
  cost: [
    8.1, 8.25, 8.05, 8.35, 8.2, 8.45, 8.15, 8.5, 8.3, 8.55, 8.25, 8.6, 8.4,
  ],
  score: [37, 39, 36, 41, 38, 43, 39, 44, 40, 45, 41, 46, 42],
  score_last_year: [33, 35, 32, 37, 34, 39, 35, 40, 36, 41, 37, 42, 38],
  hours: [
    35.0, 35.6, 34.4, 36.2, 35.1, 37.0, 35.4, 37.4, 35.8, 37.8, 36.0, 38.0,
    36.2,
  ],
  hours_last_year: [
    33.2, 33.8, 32.6, 34.4, 33.3, 35.2, 33.6, 35.6, 34.0, 36.0, 34.2, 36.4,
    34.5,
  ],
};
const COLUMN_LABELS = {
  revenue: "Revenue",
  revenue_last_year: "Revenue last year",
  on_time: "On-time delivery",
  on_time_last_year: "On-time delivery last year",
  orders: "Orders shipped",
  orders_last_year: "Orders shipped last year",
  cost: "Cost per shipment",
  score: "Customer score",
  score_last_year: "Customer score last year",
  hours: "Delivery time",
  hours_last_year: "Delivery time last year",
};

/** A table of weeks; `change` replaces whole columns, `weeks` cuts the later weeks to gaps. */
function weekly(keys, { change = {}, weeks = 13 } = {}) {
  return {
    columns: [
      { key: "week", label: "Week", type: "text" },
      ...keys.map((key) => ({
        key,
        label: COLUMN_LABELS[key],
        type: "number",
      })),
    ],
    rows: WEEKLY.revenue.map((unused, index) => [
      `W${index + 1}`,
      ...keys.map((key) =>
        index < weeks || key.endsWith("_last_year")
          ? (change[key] ?? WEEKLY[key])[index]
          : null,
      ),
    ]),
  };
}

const table = (columns, rows) => ({
  columns: columns.map(([key, label, type]) => ({ key, label, type })),
  rows,
});
const cards = (ids, more = {}) =>
  ids.map((id) => ({ id: `${id}-card`, kind: "card", measure: id, ...more }));
const lastOf = (key, value) => ({
  [key]: [...WEEKLY[key].slice(0, -1), value],
});

const EUR = { unit: "currency", currency: "EUR" };

// ── Measures shared by several starters ────────────────────────────────────

const revenue = (value, more = {}) => ({
  id: "revenue",
  label: "Revenue",
  ...EUR,
  accumulates: true,
  value,
  series: "revenue",
  labels: "week",
  noun: "weeks",
  ...more,
});
const onTime = (value, more = {}) => ({
  id: "on-time",
  label: "On-time delivery",
  unit: "percent",
  value,
  series: "on_time",
  labels: "week",
  noun: "weeks",
  ...more,
});
const orders = (value, more = {}) => ({
  id: "orders",
  label: "Orders shipped",
  unit: "count",
  accumulates: true,
  value,
  series: "orders",
  labels: "week",
  noun: "weeks",
  ...more,
});
const cost = (value, more = {}) => ({
  id: "cost",
  label: "Cost per shipment",
  ...EUR,
  direction: "lower-better",
  value,
  series: "cost",
  labels: "week",
  noun: "weeks",
  ...more,
});
const score = (value, more = {}) => ({
  id: "score",
  label: "Customer score",
  unit: "points",
  value,
  series: "score",
  labels: "week",
  noun: "weeks",
  ...more,
});
const hours = (value, more = {}) => ({
  id: "delivery-time",
  label: "Delivery time",
  unit: "duration",
  duration: "hours",
  direction: "lower-better",
  value,
  series: "hours",
  labels: "week",
  noun: "weeks",
  ...more,
});
const three = (target, lastYear, budget) => [
  { id: "target", label: "Target", value: target },
  { id: "last-year", label: "Last year", value: lastYear },
  { id: "budget", label: "Budget", value: budget },
];
const target = (value, label = "Target") => [{ id: "target", label, value }];

// ── The forms ──────────────────────────────────────────────────────────────

function targetBullet(stressed) {
  return {
    title: "Are we on target?",
    form: "target-bullet",
    period: PERIOD,
    data: weekly(["revenue", "on_time", "cost"]),
    measures: [
      revenue(stressed ? 2180000 : 2885870, {
        baselines: target(3032609),
        thresholds: { onTrack: 3032609, atRisk: 2880000 },
        bands: [
          { label: "Behind", to: 2577718 },
          { label: "On track", to: 3032609 },
          { label: "Ahead" },
        ],
      }),
      onTime(stressed ? 79.5 : 91.4, {
        baselines: target(95),
        thresholds: { onTrack: 95, atRisk: 90 },
        bands: [
          { label: "Behind", to: 80.75 },
          { label: "On track", to: 95 },
          { label: "Ahead" },
        ],
      }),
      cost(stressed ? 9.6 : 8.4, {
        baselines: target(7.9),
        thresholds: { onTrack: 7.9, atRisk: 8.3 },
        bands: [
          { label: "Ahead", to: 7.9 },
          { label: "Watch", to: 8.5 },
          { label: "Behind" },
        ],
      }),
    ],
    text: SOURCE,
    parts: cards(["revenue", "on-time", "cost"]),
  };
}

function multiBaseline(stressed) {
  return {
    title: "Compared to what?",
    form: "multi-baseline",
    period: PERIOD,
    data: weekly(["revenue", "score"]),
    measures: [
      revenue(stressed ? 2180000 : 2885870, {
        baselines: three(3032609, 2650000, 2965217),
      }),
      score(stressed ? 29 : 42, { baselines: three(50, 38, 45) }),
    ],
    text: SOURCE,
    parts: cards(["revenue", "score"], { width: "half" }),
  };
}

function pace(stressed) {
  return {
    title: "Will we make it by the end of the quarter?",
    form: "pace",
    period: PERIOD,
    data: weekly(["on_time", "orders", "revenue"]),
    measures: [
      onTime(stressed ? 78 : 91.4, {
        baselines: target(95),
        thresholds: { onTrack: 95, atRisk: 90 },
      }),
      orders(stressed ? 4800 : 6300, {
        baselines: target(9200, "Quarter target"),
      }),
      revenue(stressed ? 2180000 : 2885870, {
        baselines: target(4500000, "Quarter target"),
      }),
    ],
    options: { atRiskDays: 5 },
    text: SOURCE,
    parts: cards(["on-time", "orders", "revenue"]),
  };
}

function statusThreshold(stressed) {
  return {
    title: "Should we act?",
    form: "status-threshold",
    period: PERIOD,
    data: weekly(stressed ? ["hours"] : ["on_time"]),
    measures: [
      stressed
        ? hours(36.2, {
            baselines: target(32),
            thresholds: { onTrack: 32, atRisk: 33.6 },
          })
        : onTime(91.4, {
            baselines: target(95),
            thresholds: { onTrack: 95, atRisk: 90 },
          }),
    ],
    text: SOURCE,
    parts: cards([stressed ? "delivery-time" : "on-time"], { width: "half" }),
  };
}

function streak(stressed) {
  const days = 30;
  const missed = (index, own) =>
    own.includes(index) || (stressed && index % 4 === 0);
  const rows = [];
  for (let index = 0; index < days; index += 1) {
    const onTimeDay = (hit) =>
      hit ? 95 + ((index * 7) % 5) * 0.6 : 91 + (index % 3);
    rows.push([
      `2026-08-${String(index + 2).padStart(2, "0")}`,
      onTimeDay(!missed(index, [8, 17, 23])),
      onTimeDay(![2, 9, 15, 21, 26].includes(index)),
      missed(index, [3, 11]) ? 1 : 0,
      [6, 14, 22].includes(index) ? 1 : 0,
    ]);
  }
  return {
    title: "How reliable is it?",
    form: "streak",
    period: { label: "Last 30 days", asOf: "2026-08-31T09:40Z" },
    data: table(
      [
        ["day", "Day", "date"],
        ["on_time", "On-time delivery", "number"],
        ["on_time_before", "On-time delivery, 30 days before", "number"],
        ["incidents", "Incidents", "number"],
        ["incidents_before", "Incidents, 30 days before", "number"],
      ],
      rows,
    ),
    measures: [
      {
        id: "on-time-days",
        label: "On-time days",
        unit: "percent",
        series: "on_time",
        labels: "day",
        noun: "days",
        baselines: [
          { id: "before", label: "30 days before", series: "on_time_before" },
        ],
        thresholds: { onTrack: 95 },
      },
      {
        id: "incident-free",
        label: "Incident-free days",
        unit: "count",
        direction: "lower-better",
        series: "incidents",
        labels: "day",
        noun: "days",
        baselines: [
          { id: "before", label: "30 days before", series: "incidents_before" },
        ],
        thresholds: { onTrack: 0 },
      },
    ],
    text: SOURCE,
    parts: [
      {
        id: "on-time-days-card",
        kind: "card",
        measure: "on-time-days",
        width: "half",
      },
      {
        id: "incident-free-card",
        kind: "card",
        measure: "incident-free",
        sentence:
          "{current} {noun} in a row without an incident; {hits} of {count} overall, against {prior-hits} in the {before.label}.",
        width: "half",
      },
    ],
  };
}

function forecast(stressed) {
  const tail = (key, values) => ({
    [key]: [...WEEKLY[key].slice(0, 5), ...values, ...WEEKLY[key].slice(9)],
  });
  return {
    title: "Where will we land?",
    form: "forecast",
    period: PERIOD,
    data: weekly(["revenue", "orders"], {
      weeks: 9,
      change: stressed
        ? {
            ...tail("revenue", [300000, 290000, 275000, 260000]),
            ...tail("orders", [640, 610, 590, 560]),
          }
        : {},
    }),
    measures: [
      revenue(undefined, {
        baselines: target(4500000, "Quarter target"),
        thresholds: { onTrack: 4500000, atRisk: 4275000 },
      }),
      orders(undefined, {
        baselines: target(9200, "Quarter target"),
        thresholds: { onTrack: 9200, atRisk: 8740 },
      }),
    ],
    options: { periods: 13, window: 4, minBand: 8 },
    text: SOURCE,
    parts: cards(["revenue", "orders"], { width: "half" }),
  };
}

function trendReference(stressed) {
  const lastYear = (key) => [
    {
      id: "last-year",
      label: "the same week last year",
      series: `${key}_last_year`,
    },
  ];
  return {
    title: "Better or worse than normal?",
    form: "trend-reference",
    period: PERIOD,
    data: weekly(
      [
        "orders",
        "orders_last_year",
        "hours",
        "hours_last_year",
        "score",
        "score_last_year",
      ],
      {
        change: stressed
          ? {
              ...lastOf("orders", 520),
              ...lastOf("hours", 41.8),
              ...lastOf("score", 24),
            }
          : {},
      },
    ),
    measures: [
      orders(undefined, {
        label: "Orders shipped per week",
        accumulates: undefined,
        baselines: lastYear("orders"),
        normal: { low: 665, high: 705 },
      }),
      hours(undefined, {
        baselines: lastYear("hours"),
        normal: { low: 33, high: 35 },
      }),
      score(undefined, {
        baselines: lastYear("score"),
        normal: { low: 38, high: 44 },
      }),
    ],
    text: SOURCE,
    parts: cards(["orders", "delivery-time", "score"]),
  };
}

function composition(stressed) {
  const regions = stressed
    ? [
        ["North", 4800, 4200],
        ["South", 1100, 1300],
        ["East", 180, 190],
        ["West", 150, 180],
        ["Central", 70, 110],
      ]
    : [
        ["North", 2600, 2450],
        ["South", 1700, 1650],
        ["East", 1100, 1020],
        ["West", 750, 700],
        ["Central", 150, 160],
      ];
  return {
    title: "What is it made of?",
    form: "composition",
    period: PERIOD,
    data: table(
      [
        ["part", "Part", "text"],
        ["revenue", "Revenue", "number"],
        ["revenue_last_year", "Revenue last year", "number"],
        ["shipments", "Shipments", "number"],
        ["shipments_last_year", "Shipments last year", "number"],
      ],
      [
        ["Direct", 1326500, 1166000, null, null],
        ["Partners", 980000, 900000, null, null],
        ["Marketplace", 460000, 424000, null, null],
        ["Other", 119370, 160000, null, null],
        ...regions.map(([region, now, before]) => [
          region,
          null,
          null,
          now,
          before,
        ]),
      ],
    ),
    measures: [
      {
        id: "revenue",
        label: "Revenue by channel",
        ...EUR,
        series: "revenue",
        labels: "part",
        noun: "channels",
        baselines: [
          { id: "last-year", label: "Last year", series: "revenue_last_year" },
        ],
      },
      {
        id: "shipments",
        label: "Shipments by region",
        unit: "count",
        series: "shipments",
        labels: "part",
        noun: "regions",
        baselines: [
          {
            id: "last-year",
            label: "Last year",
            series: "shipments_last_year",
          },
        ],
      },
    ],
    options: { mergeBelow: 3 },
    text: SOURCE,
    parts: cards(["revenue", "shipments"], { width: "half" }),
  };
}

function distribution(stressed) {
  // 400 sample records, most of them quick and a long tail of slow ones.
  const factor = stressed ? 1.45 : 1;
  const sample = (index, seed, low, spread) => {
    const u = ((index * 37 + seed * 11) % 100) / 100;
    return Math.round((low + spread * u * u) * factor * 10) / 10;
  };
  const rows = [];
  for (let index = 0; index < 400; index += 1)
    rows.push([sample(index, 1, 26.55, 28.95), sample(index, 2, 6, 14)]);
  return {
    title: "Is it consistent?",
    form: "distribution",
    period: PERIOD,
    data: table(
      [
        ["delivery_hours", "Delivery time", "number"],
        ["pick_minutes", "Pick time", "number"],
      ],
      rows,
    ),
    measures: [
      {
        id: "delivery-time",
        label: "Delivery time",
        unit: "duration",
        duration: "hours",
        direction: "lower-better",
        records: "delivery_hours",
        noun: "deliveries",
        baselines: [{ id: "last-quarter", label: "Last quarter", value: 41.8 }],
        thresholds: { onTrack: 43.2, atRisk: 48 },
        limit: { value: 48, label: "the 48 h promise" },
      },
      {
        id: "pick-time",
        label: "Pick time",
        unit: "duration",
        duration: "minutes",
        direction: "lower-better",
        records: "pick_minutes",
        noun: "picks",
        baselines: [{ id: "last-quarter", label: "Last quarter", value: 15.2 }],
        thresholds: { onTrack: 18, atRisk: 20 },
        limit: { value: 20, label: "the 20 min promise" },
      },
    ],
    options: { percentile: 90 },
    text: SOURCE,
    parts: cards(["delivery-time", "pick-time"], { width: "half" }),
  };
}

function movers(stressed) {
  const depots = [
    "Harbour",
    "Hilltop",
    "Riverside",
    "Lakeside",
    "Midtown",
    "Old Mill",
    "Station",
    "Airfield",
    "Market",
    "Garden",
  ];
  const onTimeNow = stressed
    ? [92.4, 92.1, 91.9, 91.7, 91.5, 91.3, 91.1, 90.9, 90.7, 90.5]
    : [97.3, 95.8, 94.3, 93.3, 92.6, 91.8, 90.3, 88.3, 86.5, 83.8];
  const onTimeBefore = stressed
    ? [91.6, 91.5, 91.4, 91.5, 91.4, 91.4, 91.5, 91.4, 91.5, 91.6]
    : [92.4, 90.1, 90.9, 94.1, 91.4, 89.3, 93.6, 95.6, 89.9, 92.0];
  const revenueNow = [
    520000, 460000, 410000, 320000, 300000, 270000, 230000, 160000, 120000,
    95870,
  ];
  const revenueBefore = [
    504854, 567901, 390476, 313725, 260870, 321429, 188525, 135593, 139535,
    94921,
  ];
  const lastQuarter = (series) => [
    { id: "last-quarter", label: "last quarter", series },
  ];
  return {
    title: "What changed most?",
    form: "movers",
    period: PERIOD,
    data: table(
      [
        ["depot", "Depot", "text"],
        ["on_time", "On-time delivery", "number"],
        ["on_time_before", "On-time delivery last quarter", "number"],
        ["revenue", "Revenue", "number"],
        ["revenue_before", "Revenue last quarter", "number"],
      ],
      depots.map((depot, index) => [
        depot,
        onTimeNow[index],
        onTimeBefore[index],
        revenueNow[index],
        revenueBefore[index],
      ]),
    ),
    measures: [
      {
        id: "on-time",
        label: "On-time delivery by depot",
        unit: "percent",
        series: "on_time",
        labels: "depot",
        noun: "depots",
        baselines: lastQuarter("on_time_before"),
      },
      {
        id: "revenue",
        label: "Revenue by depot",
        ...EUR,
        series: "revenue",
        labels: "depot",
        noun: "depots",
        baselines: lastQuarter("revenue_before"),
      },
    ],
    options: { top: 3, scaleStep: 5 },
    text: SOURCE,
    parts: cards(["on-time", "revenue"], { width: "half" }),
  };
}

function ratioUnit(stressed) {
  return {
    title: "How big is it in human terms?",
    form: "ratio-unit",
    period: PERIOD,
    data: table(
      [
        ["answer", "Answer", "text"],
        ["share", "Share of answers", "number"],
        ["share_last_year", "Share of answers last year", "number"],
      ],
      stressed
        ? [
            ["promoters", 44, 50],
            ["passives", 40, 42],
            ["detractors", 16, 8],
          ]
        : [
            ["promoters", 50, 48],
            ["passives", 42, 42],
            ["detractors", 8, 10],
          ],
    ),
    measures: [
      {
        id: "late",
        label: "Late deliveries",
        unit: "percent",
        direction: "lower-better",
        value: stressed ? 19 : 8.6,
        noun: "deliveries",
        baselines: [
          { id: "last-year", label: "last year", value: stressed ? 8.6 : 6.9 },
        ],
      },
      {
        id: "answers",
        label: "Would recommend us",
        unit: "percent",
        series: "share",
        labels: "answer",
        noun: "customers",
        baselines: [
          { id: "last-year", label: "last year", series: "share_last_year" },
        ],
      },
    ],
    options: { outOf: 10 },
    text: SOURCE,
    parts: cards(["late", "answers"], { width: "half" }),
  };
}

function heroSatellites(stressed) {
  return {
    title: "What is the headline?",
    form: "hero-satellites",
    period: PERIOD,
    data: weekly(["revenue", "orders", "on_time", "score"]),
    measures: [
      revenue(stressed ? 2180000 : 2885870, {
        baselines: three(3032609, 2650000, 2965217),
        thresholds: { onTrack: 3032609, atRisk: 2880000 },
      }),
      orders(stressed ? 4900 : 6300, {
        baselines: target(6200),
        thresholds: { onTrack: 6200, atRisk: 5890 },
      }),
      onTime(stressed ? 82 : 91.4, {
        baselines: target(95),
        thresholds: { onTrack: 95, atRisk: 90 },
      }),
      score(stressed ? 24 : 42, {
        baselines: target(50),
        thresholds: { onTrack: 50, atRisk: 45 },
      }),
    ],
    options: { satellites: ["orders", "on-time", "score"] },
    text: SOURCE,
    parts: cards(["revenue"], { width: "full" }),
  };
}

const BUILDERS = {
  "target-bullet": targetBullet,
  "multi-baseline": multiBaseline,
  pace,
  "status-threshold": statusThreshold,
  streak,
  forecast,
  "trend-reference": trendReference,
  composition,
  movers,
  distribution,
  "ratio-unit": ratioUnit,
  "hero-satellites": heroSatellites,
};
/** What the stressed starter of each form is called. */
const STRESSED = {
  "target-bullet": "off target",
  "multi-baseline": "off target",
  pace: "off target",
  "status-threshold": "critical",
  streak: "off target",
  forecast: "off target",
  "trend-reference": "off target",
  composition: "concentrated",
  movers: "a tight race",
  distribution: "off target",
  "ratio-unit": "declining",
  "hero-satellites": "off target",
};

/** A starter as text: one row, one column, one baseline and one band per line. */
function write(source) {
  const document = new Document(
    { chart: 1, ...JSON.parse(JSON.stringify(source)) },
    { aliasDuplicateObjects: false },
  );
  const flow = (node) => {
    if (isSeq(node)) for (const item of node.items) item.flow = true;
  };
  flow(document.getIn(["data", "columns"]));
  flow(document.getIn(["data", "rows"]));
  flow(document.get("parts"));
  const measures = document.get("measures");
  for (const measure of measures.items) {
    flow(measure.get("baselines"));
    flow(measure.get("bands"));
    for (const key of ["thresholds", "limit", "normal"])
      if (measure.get(key)) measure.get(key).flow = true;
  }
  return document.toString({ lineWidth: 0, flowCollectionPadding: true });
}

const starters = {};
const labels = {};
for (const form of CHART_CARD_FORMS) {
  starters[form.id] = write(BUILDERS[form.id](false));
  labels[form.id] = form.label;
  starters[`${form.id}-stressed`] = write(BUILDERS[form.id](true));
  labels[`${form.id}-stressed`] = `${form.label}, ${STRESSED[form.id]}`;
}

/** Each card starter as chart source text: `<form>` and `<form>-stressed`. */
export const CHART_CARD_STARTERS = Object.freeze(starters);
/** What each card starter is called where it is offered. */
export const CHART_CARD_STARTER_LABELS = Object.freeze(labels);
