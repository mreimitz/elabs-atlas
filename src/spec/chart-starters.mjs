/**
 * DG-554: the chart starters a new chart of form `line` is created from. Arrangements of the
 * same sample (on-time delivery by region over one year): the chart alone, key figures above
 * it, and key figures with a short text beside it; DG-562 added two combined arrangements: two
 * charts side by side (the second draws one region as columns), and the chart with small charts
 * of three regions under it. Each is a valid chart source
 * (chart-source.mjs) in neutral words; the figures and the headline are computed from the data
 * (chart-values.mjs), so they stay right when an author changes the numbers or the target.
 */

const MONTHS = 12;
/** Share of orders delivered on time, in percent, per month of the sample year. */
const SAMPLE = {
  North: [91, 92, 91, 93, 92, 94, 93, 94, 95, 94, 95, 96],
  East: [88, 89, 90, 89, 91, 92, 91, 92, 93, 92, 93, 94],
  South: [90, 89, 89, 88, 87, 88, 86, 87, 85, 86, 85, 84],
  West: [86, 87, 88, 88, 89, 90, 90, 91, 91, 92, 92, 93],
  Central: [92, 91, 92, 92, 91, 92, 91, 92, 91, 92, 91, 92],
  Islands: [84, 85, 84, 86, 87, 86, 88, 87, 88, 89, 88, 89],
};

const rows = Object.entries(SAMPLE)
  .flatMap(([region, values]) =>
    values
      .slice(0, MONTHS)
      .map(
        (value, month) =>
          `    - [2026-${String(month + 1).padStart(2, "0")}, ${region}, ${value}]`,
      ),
  )
  .join("\n");

const HEAD = `chart: 1
title: On-time delivery 2026
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: region, label: Region, type: text }
    - { key: on_time, label: On-time delivery, type: number, unit: "%" }
  rows:
${rows}
encoding:
  x: month
  y: on_time
  series: region
panels: { by: region, order: data, sharedScale: true }
marks:
  - { id: target, kind: reference-line, value: 90, label: Target, shade: below }
emphasis: { mode: rule, rule: furthest-below-reference }
text:
  headline:
    text: "{below.count} of {series.count} regions ended the year below the {reference.value} % target"
  subheader:
    text: Share of orders delivered on time, by region and month.
  source:
    text: "On-time delivery, share of orders, monthly, 2026. Source: sample data."
`;

const STEPS = `steps:
  - id: step-overview
    title: Six regions, one year
    narration: Most lines rise.
    state: { marks: [], emphasis: { mode: off } }
  - id: step-target
    title: The target
    narration: A region is on target when December reaches the line.
    state: { marks: [target], emphasis: { mode: off } }
  - id: step-lowest
    title: The one going the wrong way
    narration: South started on target and lost ground.
    state: { marks: [target], emphasis: { mode: rule, rule: furthest-below-reference } }
`;

const FIGURES = `  - { id: figure-below, kind: figure, value: below-count, width: quarter }
  - { id: figure-lowest, kind: figure, value: lowest-last, width: quarter }
  - { id: figure-average, kind: figure, value: average-last, width: quarter, phone: hide }
  - { id: figure-gain, kind: figure, value: largest-gain, width: quarter, phone: hide }
`;

/** The sample without panels: the combined arrangements draw more than one chart instead. */
const HEAD_ONE = HEAD.replace(/^panels: .*\n/m, "");

/** The starters by ID, in the order they are offered. */
export const CHART_STARTERS = Object.freeze({
  "chart-only": `${HEAD}parts:
  - { id: chart, kind: chart, width: full }
${STEPS}`,
  "figures-above": `${HEAD}parts:
${FIGURES}  - { id: chart, kind: chart, width: full }
${STEPS}`,
  "figures-and-note": `${HEAD}parts:
${FIGURES}  - { id: chart, kind: chart, width: two-thirds }
  - id: note
    kind: text
    width: third
    text: South is the only region that ended the year lower than it began. The other five gained between zero and seven points.
${STEPS}`,
  "two-charts": `${HEAD_ONE}parts:
${FIGURES}  - { id: chart, kind: chart, width: half }
  - { id: chart-south, kind: chart, width: half, form: columns, series: South }
${STEPS}`,
  "small-charts": `${HEAD_ONE}parts:
  - { id: chart, kind: chart, width: full }
  - { id: chart-south, kind: chart, width: third, series: South }
  - { id: chart-north, kind: chart, width: third, series: North }
  - { id: chart-east, kind: chart, width: third, series: East }
${STEPS}`,
});

/** DG-557: a form the time series above says nothing in starts from a sample of its own. */
export const CHART_FORM_STARTERS = Object.freeze({
  scale: `chart: 1
title: Storage use and what happens above the plan
form: scale
data:
  columns:
    - { key: range, label: Range, type: text }
    - { key: from, label: From, type: number, unit: "%" }
    - { key: to, label: To, type: number, unit: "%" }
    - { key: tone, label: Tone, type: text }
  rows:
    - [Included in the plan, 0, 100, positive]
    - ["Extra use, billed at the end of the month", 100, 500, warning]
encoding:
  x: range
  y: [from, to]
marks:
  - { id: first-mail, kind: reference-line, value: 80, label: First e-mail }
  - { id: limit, kind: reference-line, value: 500, label: No more uploads }
  - { id: mails, kind: range, axis: y, from: 80, to: 100, label: The owner is told }
parts:
  - { id: chart, kind: chart }
text:
  headline:
    text: Nothing stops at 100 %, but every unit above it is billed
  subheader:
    text: Storage used, as a share of the plan.
  source:
    text: "Source: sample data."
design:
  tone: { key: tone }
  limit: true
  axes:
    y:
      shortenAfter: 100
      labels: "0; 100; 500 = 5 times the plan"
`,
  // DG-564: one row per region, its half year as a small line, June against its own target.
  "table-with-small-charts": `chart: 1
title: Regions against their on-time target
form: table-with-small-charts
data:
  columns:
    - { key: region, label: Region, type: text }
    - { key: jan, label: January, type: number, unit: "%" }
    - { key: feb, label: February, type: number, unit: "%" }
    - { key: mar, label: March, type: number, unit: "%" }
    - { key: apr, label: April, type: number, unit: "%" }
    - { key: may, label: May, type: number, unit: "%" }
    - { key: jun, label: June, type: number, unit: "%" }
    - { key: change, label: Since January, type: number, unit: points }
    - { key: target, label: Target, type: number, unit: "%" }
  rows:
    - [North, 91, 92, 91, 93, 92, 94, 3, 92]
    - [East, 88, 89, 90, 89, 91, 92, 4, 92]
    - [South, 90, 89, 89, 88, 87, 88, -2, 92]
    - [West, 86, 87, 88, 88, 89, 90, 4, 90]
    - [Central, 92, 91, 92, 92, 91, 92, 0, 92]
    - [Islands, 84, 85, 84, 86, 87, 86, 2, 88]
encoding:
  x: region
  y: [jun]
table:
  columns:
    - { kind: line, values: [jan, feb, mar, apr, may, jun], label: January to June, phone: hide }
    - { kind: number, key: jun }
    - { kind: change, key: change, good: up }
    - { kind: status, key: jun, target: target, near: 1 }
  sort: { key: jun }
emphasis:
  mode: pick
  picks:
    - { x: South }
parts:
  - { id: chart, kind: chart }
text:
  headline:
    text: South is the one region that fell since January
  subheader:
    text: Share of orders delivered on time, per region, January to June 2026.
  source:
    text: "Source: sample data."
`,
  // DG-566: one row per country, coloured in steps on the world's borders, one country set apart.
  "filled-map": `chart: 1
title: Orders delivered on time, by country
form: filled-map
data:
  columns:
    - { key: country, label: Country, type: text }
    - { key: onTime, label: On time, type: number, unit: "%" }
  rows:
    - [Portugal, 82]
    - [Spain, 88]
    - [France, 91]
    - [Belgium, 93]
    - [Netherlands, 95]
    - [Germany, 94]
    - [Denmark, 96]
    - [Sweden, 92]
    - [Poland, 89]
    - [Austria, 93]
    - [Italy, 86]
    - [Ireland, 90]
encoding:
  x: country
  y: [onTime]
map:
  layer: world
  edition: 1
  breaks: [85, 90, 95]
emphasis:
  mode: pick
  picks:
    - { x: Portugal }
parts:
  - { id: chart, kind: chart }
text:
  headline:
    text: Portugal is the one country below 85 % on time
  subheader:
    text: Share of orders delivered on time, per country, June 2026.
  source:
    text: "Source: sample data."
`,
  // DG-565: one row per item, its parent and operator beside it; the parents' cells are empty, so
  // the tree works them out.
  "driver-tree": `chart: 1
title: What profit is made of
form: driver-tree
data:
  columns:
    - { key: item, label: Item, type: text }
    - { key: parent, label: Parent, type: text }
    - { key: op, label: Operator, type: text }
    - { key: unit, label: Unit, type: text }
    - { key: y2024, label: "2024", type: number }
    - { key: y2025, label: "2025", type: number }
    - { key: y2026, label: "2026", type: number }
  rows:
    - [Profit, "", "", k€, null, null, null]
    - [Revenue, Profit, "+", k€, null, null, null]
    - [Costs, Profit, "−", k€, null, null, null]
    - [Orders, Revenue, "", k, 40, 44, 50]
    - [Average order, Revenue, "×", €, 52, 54, 55]
    - [Product costs, Costs, "+", k€, 1100, 1250, 1450]
    - [Shipping, Costs, "+", k€, 260, 300, 380]
    - [Marketing, Costs, "+", k€, 300, 320, 330]
encoding:
  x: item
  y: [y2024, y2025, y2026]
tree:
  parent: parent
  operator: op
  unit: unit
emphasis: { mode: rule, rule: largest-driver }
parts:
  - { id: chart, kind: chart }
text:
  headline:
    text: Profit rose 40 % since 2024, carried by more orders
  subheader:
    text: Profit and what makes it, per year, 2024 to 2026.
  source:
    text: "Source: sample data."
`,
  // DG-565 part D: the other forms of the flow group.
  flow: `chart: 1
title: Where the orders went
form: flow
data:
  columns:
    - { key: from, label: From, type: text }
    - { key: to, label: To, type: text }
    - { key: visits, label: Visits, type: number }
  rows:
    - [Website, Checkout, 620]
    - [App, Checkout, 380]
    - [Website, Left, 900]
    - [App, Left, 300]
    - [Checkout, Paid, 870]
    - [Checkout, Abandoned, 130]
    - [Paid, Delivered, 820]
    - [Paid, Returned, 50]
encoding:
  x: from
  y: [visits]
  series: to
parts:
  - { id: chart, kind: chart }
text:
  headline:
    text: Four in ten visits reached the checkout, and most of those were delivered
  subheader:
    text: Visits from the website and the app, and where they went, in one month.
  source:
    text: "Source: sample data."
`,
  tree: `chart: 1
title: How the company is organised
form: tree
data:
  columns:
    - { key: unit, label: Unit, type: text }
    - { key: parent, label: Part of, type: text }
    - { key: people, label: People, type: number }
  rows:
    - [Company, "", 120]
    - [Sales, Company, 40]
    - [Operations, Company, 50]
    - [Product, Company, 30]
    - [North, Sales, 22]
    - [South, Sales, 18]
    - [Warehouse, Operations, 35]
    - [Delivery, Operations, 15]
encoding:
  x: unit
  y: [people]
tree:
  parent: parent
parts:
  - { id: chart, kind: chart }
text:
  headline:
    text: Operations is the largest unit, with 50 of 120 people
  subheader:
    text: The company's units, what each is part of, and how many people work there.
  source:
    text: "Source: sample data."
`,
  network: `chart: 1
title: Which teams work together
form: network
data:
  columns:
    - { key: team, label: Team, type: text }
    - { key: with, label: With, type: text }
    - { key: projects, label: Shared projects, type: number }
  rows:
    - [Sales, Product, 6]
    - [Sales, Operations, 4]
    - [Product, Engineering, 9]
    - [Operations, Engineering, 3]
    - [Finance, Sales, 2]
    - [Finance, Operations, 5]
    - [Product, Design, 7]
    - [Design, Engineering, 4]
encoding:
  x: team
  y: [projects]
  series: with
parts:
  - { id: chart, kind: chart }
text:
  headline:
    text: Product and engineering share the most projects
  subheader:
    text: Pairs of teams and the projects they shared this year.
  source:
    text: "Source: sample data."
`,
});

/** What each starter is called where it is offered. */
export const CHART_STARTER_LABELS = Object.freeze({
  "chart-only": "Chart only",
  "figures-above": "Key figures above",
  "figures-and-note": "Key figures and a note",
  "two-charts": "Two charts side by side",
  "small-charts": "Chart and small charts",
});
export const CHART_FORM_STARTER_LABELS = Object.freeze({
  scale: "Scale",
  "table-with-small-charts": "Table with small charts",
  "filled-map": "Filled map",
  "driver-tree": "Driver tree",
  flow: "Flow between stages",
  tree: "Tree",
  network: "Network",
});

// The starters of the key-figure card forms (DG-562), two per form.
export {
  CHART_CARD_STARTERS,
  CHART_CARD_STARTER_LABELS,
} from "./chart-card-starters.mjs";
