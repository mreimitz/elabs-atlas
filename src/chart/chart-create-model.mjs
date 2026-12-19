/**
 * DG-555: what the chart Create step decides, without React. A form is found by its label or
 * by a common name ("bridge", "cascade" find the waterfall); pasted data is profiled, and each
 * form that can draw it is marked with the reason; the new chart's text is the chosen starting
 * arrangement (or a house template) in the chosen form, on the pasted data when there is any.
 *
 * Pure: the data is read with `parsePastedTable` and placed with the chart editor's own edits
 * (chart-edit.mjs), so a chart made here is one the editor would make by hand.
 */
import { CHART_FORMS, CHART_LIMITS, chartForm } from "../spec/chart-schema.mjs";
import { isTreeForm } from "../spec/chart-tree.mjs";
import { isLinkForm } from "../spec/chart-links.mjs";
import {
  loadChart,
  parseChart,
  serializeChart,
} from "../spec/chart-source.mjs";
import {
  CHART_CARD_STARTERS,
  CHART_FORM_STARTERS,
  CHART_STARTERS,
} from "../spec/chart-starters.mjs";
import {
  parsePastedTable,
  removeMark,
  removeStep,
  replaceData,
  setEmphasis,
  setForm,
  setPanels,
  setPart,
  setTextSlot,
  setTitle,
} from "./chart-edit.mjs";

/** The arrangement a new chart starts from when nothing else is chosen. */
export const CHART_DEFAULT_START = "chart-only";

/** Other names a form is known by; a search finds a form by any of them. */
export const FORM_NAMES = Object.freeze({
  line: ["line chart", "trend", "time series", "run chart"],
  area: ["area chart", "mountain"],
  "stacked-area": ["stacked area chart"],
  stream: ["streamgraph", "theme river"],
  columns: ["column chart", "vertical bars", "histogram over time"],
  slope: ["slopegraph", "slope chart"],
  "rank-over-time": ["bump chart", "ranking", "league table"],
  calendar: ["calendar heatmap", "contribution grid"],
  candlestick: ["candlestick", "ohlc", "stock chart"],
  bars: ["bar chart", "horizontal bars", "column"],
  "ranked-bars": ["sorted bars", "top list", "leaderboard"],
  "grouped-bars": ["clustered bars", "side by side bars", "multi-series bars"],
  "stacked-bars": ["stacked columns", "100 % bars", "segmented bars"],
  "dot-plot": ["cleveland dot plot", "dot chart"],
  radar: ["spider", "spider chart", "web chart", "star chart"],
  "parallel-lines": ["parallel coordinates"],
  "two-point-rows": ["dumbbell", "barbell", "connected dots"],
  "arrow-plot": ["arrow chart"],
  "target-bar": ["bullet chart", "bullet graph"],
  "bars-against-reference": ["target line", "benchmark", "threshold bars"],
  "area-against-threshold": ["threshold area", "limit chart"],
  "before-after": ["pre and post", "comparison"],
  scale: ["threshold scale", "overage", "number line", "zones", "limits"],
  pie: ["pie chart", "share"],
  donut: ["doughnut", "ring chart"],
  treemap: ["tree map", "mosaic"],
  "unit-chart": ["pictogram", "isotype", "waffle", "icon array"],
  waterfall: ["bridge", "cascade", "walk", "variance bridge", "flying bricks"],
  "bridge-subtotals": ["bridge", "cascade with subtotals"],
  "driver-tree": ["value driver tree", "kpi tree", "issue tree"],
  histogram: ["frequency", "distribution", "bins"],
  box: ["box plot", "box and whisker", "whiskers"],
  strip: ["strip plot", "jitter", "beeswarm"],
  scatter: ["scatter plot", "xy chart", "correlation"],
  bubble: ["bubble chart"],
  density: ["density plot", "kde", "ridgeline"],
  "heat-grid": ["heatmap", "heat map", "matrix", "table heatmap"],
  "cohort-grid": ["cohort", "retention", "triangle"],
  funnel: ["funnel chart", "pipeline", "conversion"],
  flow: ["sankey", "alluvial"],
  tree: ["hierarchy", "org chart", "dendrogram"],
  network: ["graph", "node link", "force"],
  "filled-map": ["choropleth", "region map"],
  "symbol-map": ["bubble map", "proportional symbols"],
  "key-figure": ["kpi", "big number", "number tile"],
  "figure-with-trend": ["sparkline", "kpi with trend"],
  gauge: ["speedometer", "dial", "meter"],
  "table-with-small-charts": ["sparkline table", "table"],
});

/** The forms whose label or other names hold the query, labels first; all forms when empty. */
export function searchForms(query) {
  const needle = String(query ?? "")
    .trim()
    .toLowerCase();
  if (needle === "") return [...CHART_FORMS];
  const byLabel = CHART_FORMS.filter((form) =>
    form.label.toLowerCase().includes(needle),
  );
  const byName = CHART_FORMS.filter(
    (form) =>
      !byLabel.includes(form) &&
      (form.id.replace(/-/g, " ").includes(needle) ||
        (FORM_NAMES[form.id] ?? []).some((name) => name.includes(needle))),
  );
  return [...byLabel, ...byName];
}

// ---------------------------------------------------------------- pasted data

const WORDS = [
  "no",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];
const count = (n, noun) =>
  `${n < WORDS.length ? WORDS[n] : n} ${noun}${n === 1 ? "" : "s"}`;
const list = (parts) =>
  parts.length <= 1
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

/**
 * What the pasted text holds, or why it cannot be read: `{ table, profile, error }`. The
 * profile counts the columns by type, the rows, and the series a chart would draw.
 */
export function readPasted(text) {
  if (String(text ?? "").trim() === "")
    return { table: null, profile: null, error: "" };
  const table = parsePastedTable(text);
  if (!table.columns || !table.rows)
    return {
      table: null,
      profile: null,
      error: table.diagnostics[0]?.message ?? "The pasted data cannot be read.",
    };
  return readTable(table);
}

/** A table as a chart's data, or why a chart cannot be made of it: `{ table, profile, error }`. */
export function readTable(table) {
  const refuse = (error) => ({ table: null, profile: null, error });
  if (!table.columns || table.columns.length < 2)
    return refuse(
      "A chart needs two columns or more: one that names each row, and the values.",
    );
  if (!table.rows || table.rows.length === 0)
    return refuse("The data has a header row but no rows of values.");
  return { table, profile: profileTable(table), error: "" };
}

/**
 * DG-580: the table of a CSV or Excel file, `{ table, error }`. A workbook gives its first sheet
 * that holds a table; the others are chosen in the chart's Data view.
 */
export async function readChartFile(file) {
  const refuse = (why) => ({ table: null, error: `“${file.name}”: ${why}` });
  try {
    const { buildTable, firstFilledSheet, readUploadFile } =
      await import("./chart-upload.mjs");
    const read = await readUploadFile(
      file.name,
      new Uint8Array(await file.arrayBuffer()),
    );
    if (read.error) return refuse(read.error);
    const errors = [];
    for (const sheet of read.sheets) {
      const { table, report } = buildTable(sheet.grid, {
        decimalComma: read.decimalComma,
        detectDecimal: read.detectDecimal,
      });
      const usable = table && readTable(table);
      if (usable?.table) return { table, error: "" };
      errors.push(usable?.error ?? report.error);
    }
    return refuse(
      errors[firstFilledSheet(read.sheets)] ?? "no table could be read.",
    );
  } catch {
    return refuse("the file could not be read.");
  }
}

/** Counts of a table that decide which forms fit it. */
export function profileTable(table) {
  const of = (type) => table.columns.filter((column) => column.type === type);
  const dates = of("date");
  const texts = of("text");
  const numbers = of("number");
  const rows = table.rows.length;
  // A long table (one text column besides the axis, one number) draws one series per value.
  const axis = dates[0] ?? texts[0] ?? null;
  const groups = texts.filter((column) => column !== axis);
  let series = numbers.length;
  if (numbers.length === 1 && groups.length > 0) {
    const index = table.columns.indexOf(groups[0]);
    series = new Set(table.rows.map((row) => row[index])).size;
  }
  const dayDates =
    dates.length > 0 &&
    table.rows.every((row) =>
      /^\d{4}-\d{2}-\d{2}/.test(String(row[table.columns.indexOf(dates[0])])),
    );
  return {
    dates: dates.length,
    texts: texts.length,
    numbers: numbers.length,
    rows,
    series,
    dayDates,
  };
}

/** The table in plain words: "one date column and three number columns, 12 rows". */
export function describeProfile(profile) {
  const columns = [];
  if (profile.dates) columns.push(count(profile.dates, "date column"));
  if (profile.texts) columns.push(count(profile.texts, "text column"));
  if (profile.numbers) columns.push(count(profile.numbers, "number column"));
  return `${list(columns) || "no columns"}, ${profile.rows} row${profile.rows === 1 ? "" : "s"}`;
}

const time = (series = 1) => ({
  need:
    series > 1
      ? "a date column and two or more series"
      : "a date column and a number column",
  test: (p) => p.dates > 0 && p.numbers > 0 && p.series >= series,
});
const category = (extra = {}) => ({
  need: extra.need ?? "a text column and a number column",
  test: (p) =>
    p.texts > 0 &&
    p.numbers >= (extra.numbers ?? 1) &&
    p.series >= (extra.series ?? 1) &&
    p.rows <= (extra.rows ?? Infinity),
});

/** What each buildable drawn form needs of the data. Card forms keep their own figures. */
const NEEDS = {
  line: time(),
  area: time(),
  columns: time(),
  "area-against-threshold": time(),
  "stacked-area": time(2),
  stream: time(2),
  "rank-over-time": time(2),
  calendar: {
    need: "a date column with days and a number column",
    test: (p) => p.dayDates && p.numbers > 0,
  },
  candlestick: {
    need: "a date column and four number columns (open, high, low, close)",
    test: (p) => p.dates > 0 && p.numbers >= 4,
  },
  bars: category(),
  "ranked-bars": category(),
  "bars-against-reference": category(),
  waterfall: category(),
  funnel: category(),
  treemap: category(),
  "unit-chart": category(),
  "filled-map": category({
    need: "a text column of regions and a number column",
  }),
  // DG-565: one row per item, a column naming each item's parent.
  "driver-tree": {
    need: "a text column of items, a text column naming each item's parent and a number column",
    test: (p) => p.texts >= 2 && p.numbers > 0,
  },
  // DG-565 part D: one row per item under its parent; one row per link between two names.
  tree: {
    need: "a text column of items, a text column naming each item's parent and a number column",
    test: (p) => p.texts >= 2 && p.numbers > 0,
  },
  flow: {
    need: "a text column of where each link starts, one of where it goes and a number column",
    test: (p) => p.texts >= 2 && p.numbers > 0,
  },
  network: {
    need: "two text columns naming the two ends of each link and a number column",
    test: (p) => p.texts >= 2 && p.numbers > 0,
  },
  pie: category({
    rows: 8,
    need: "a text column, a number column and at most 8 rows",
  }),
  donut: category({
    rows: 8,
    need: "a text column, a number column and at most 8 rows",
  }),
  "grouped-bars": category({
    series: 2,
    need: "a text column and two or more series",
  }),
  "stacked-bars": category({
    series: 2,
    need: "a text column and two or more series",
  }),
  radar: category({
    numbers: 3,
    need: "a text column and three or more number columns",
  }),
  "two-point-rows": category({
    numbers: 2,
    need: "a text column and two number columns",
  }),
  scale: category(),
  box: category({ need: "a text column of groups and a number column" }),
  strip: category({ need: "a text column of groups and a number column" }),
  histogram: { need: "a number column", test: (p) => p.numbers > 0 },
  scatter: { need: "two number columns", test: (p) => p.numbers >= 2 },
  "heat-grid": {
    need: "two text or date columns and a number column",
    test: (p) => p.texts + p.dates >= 2 && p.numbers > 0,
  },
  "key-figure": { need: "a number column", test: (p) => p.numbers > 0 },
};

/**
 * Whether a form fits the pasted data, and why: `{ fits, reason }`. `fits` is null for a form
 * the question does not apply to (not buildable, or a key-figure card, which keeps its example
 * figures).
 */
export function formFit(formId, profile) {
  const form = chartForm(formId);
  if (!form || !profile) return { fits: null, reason: "" };
  const has = `Your data has ${describeProfile(profile)}`;
  if (form.card)
    return {
      fits: null,
      reason: `${form.label} starts with example figures; your pasted data is not used. Put your figures in after creating it.`,
    };
  const need = NEEDS[form.id];
  if (!form.buildable || !need) return { fits: null, reason: "" };
  return need.test(profile)
    ? { fits: true, reason: `${has}: ${form.label.toLowerCase()} fits.` }
    : {
        fits: false,
        reason: `${form.label} may not fit: it needs ${need.need}. ${has}.`,
      };
}

// ---------------------------------------------------------------- the new chart

/**
 * The sample's own devices go when the data is the author's: panels, steps, marks and the
 * emphasis speak of the sample's regions and target, a note's words describe the sample, and
 * a figure that counts what is below the target has no target left to count against.
 */
function onTheirData(chart, table, name, source) {
  const steps = [
    (c) => replaceData(c, table),
    (c) => setPanels(c, null),
    ...(chart.steps ?? []).map((step) => (c) => removeStep(c, step.id)),
    ...(chart.marks ?? []).map((mark) => (c) => removeMark(c, mark.id)),
    (c) => setEmphasis(c, { mode: "off" }),
  ];
  let current = chart;
  for (const edit of steps) {
    const result = edit(current);
    if (!result.chart) return result;
    current = result.chart;
  }
  for (const part of current.parts) {
    let patch = null;
    if (part.kind === "figure" && /below|reference/.test(String(part.value)))
      patch = { value: "highest-last" };
    if (part.kind === "text")
      patch = { text: "Say here what the reader should see." };
    if (!patch) continue;
    const result = setPart(current, part.id, patch);
    if (!result.chart) return result;
    current = result.chart;
  }
  const byKey = new Map(current.data.columns.map((c) => [c.key, c.label]));
  const values = list(current.encoding.y.map((key) => byKey.get(key) ?? key));
  const axis = byKey.get(current.encoding.x) ?? current.encoding.x;
  for (const [slot, text] of [
    ["headline", name],
    ["subheader", `${values} by ${axis}.`],
    ["source", `Source: ${source}.`],
  ]) {
    const result = setTextSlot(current, slot, text);
    if (!result.chart) return result;
    current = result.chart;
  }
  return { chart: current, diagnostics: [] };
}

/**
 * The title line of a chart text set to `title`, the rest (comments too) unchanged; with
 * `headline` the headline's text too.
 */
function retitle(text, title, headline = false) {
  const document = parseChart(text).document;
  if (!document) return text;
  document.set("title", title);
  if (headline) document.setIn(["text", "headline", "text"], title);
  return document.toString({ lineWidth: 0 });
}

/**
 * The text of a new chart: `{ text, error }`. `start` is a starting arrangement
 * (`CHART_STARTERS`), `template` the text of a house template that replaces it; a key-figure
 * card form has its own starter. `pasted` is the author's data (text from a spreadsheet or
 * CSV), or `table` the same data already read, which wins; `source` is where it came from, for
 * the chart's source line. `name` is the chart's title, and the headline of a chart on the
 * author's data; `headline` makes it the sample's headline as well (a card has none). The text
 * is a valid chart, or `error` says why there is none.
 */
export function newChartText({
  form = "line",
  start = CHART_DEFAULT_START,
  template = null,
  pasted = "",
  table = null,
  source = "pasted data",
  name = "Untitled",
  headline = false,
}) {
  const title = String(name ?? "").trim() || "Untitled";
  const chosen = chartForm(form);
  if (!chosen?.valid)
    return {
      text: "",
      error: `${chosen?.label ?? form} cannot be created yet.`,
    };
  if (chosen.card) {
    const text = CHART_CARD_STARTERS[form];
    return text
      ? { text: retitle(text, title), error: "" }
      : { text: "", error: `${chosen.label} has no starter yet.` };
  }
  const drawn = CHART_STARTERS[start] ?? CHART_STARTERS[CHART_DEFAULT_START];
  // DG-557: a form with a sample of its own starts from it; the author's data replaces any.
  const own =
    table || String(pasted).trim() ? undefined : CHART_FORM_STARTERS[form];
  const base = template ?? own ?? drawn;
  const loaded = loadChart(base);
  if (!loaded.chart)
    return {
      text: "",
      error:
        loaded.diagnostics[0]?.message ?? "The starting chart cannot be read.",
    };
  const read = table ? readTable(table) : readPasted(pasted);
  if (read.error) return { text: "", error: read.error };
  // A name a headline refuses (an unknown `{a.b}` placeholder) leaves the sample's own.
  const heads =
    headline && setTextSlot(loaded.chart, "headline", title).chart !== null;
  // Without pasted data the starter's text is kept as written, comments too.
  if (!read.table && loaded.chart.form === form)
    return { text: retitle(base, title, heads), error: "" };
  let chart = loaded.chart;
  const theirData = read.table
    ? [(c) => onTheirData(c, read.table, title, source)]
    : [];
  // DG-565: a tree reads its tree from the data, and a flow or network its links, so their
  // data comes in first.
  const treeFirst = isTreeForm(form) || isLinkForm(form);
  for (const edit of [
    ...(treeFirst ? theirData : []),
    (c) => setForm(c, form),
    (c) => setTitle(c, title),
    ...(heads ? [(c) => setTextSlot(c, "headline", title)] : []),
    ...(treeFirst ? [] : theirData),
  ]) {
    const result = edit(chart);
    if (!result.chart)
      return {
        text: "",
        error:
          result.diagnostics[0]?.message ?? "This chart cannot be created.",
      };
    chart = result.chart;
  }
  const text = serializeChart(chart);
  if (new TextEncoder().encode(text).length > CHART_LIMITS.bytes)
    return {
      text: "",
      error: "This data is too large for one chart. Use fewer rows or columns.",
    };
  return { text, error: "" };
}

/**
 * DG-580: a chart from a house template as the template is: its own form, its arrangement and
 * its words, with the new title. A drawn form takes the person's `table`; a card keeps its
 * figures, which are put in after creating.
 */
export function houseChartText({ template, table = null, source, name }) {
  const loaded = loadChart(template);
  if (!loaded.chart)
    return {
      text: "",
      error: loaded.diagnostics[0]?.message ?? "The template cannot be read.",
    };
  const { form } = loaded.chart;
  if (chartForm(form)?.card)
    return {
      text: retitle(template, String(name ?? "").trim() || "Untitled"),
      error: "",
    };
  return newChartText({ form, template, table, source, name });
}
