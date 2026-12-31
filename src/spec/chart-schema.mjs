/**
 * The chart format, version 1 (DG-554; RS-42 Chart Studio concept): its constants, the catalogue
 * of chart forms and its limits. Pure data, React free, no Node APIs: the reader and validator
 * (chart-source.mjs), the computed values (chart-values.mjs) and the starters
 * (chart-starters.mjs) all read from here, and so can a server, MCP or a browser.
 *
 * A form answers a reader's question (`CHART_QUESTIONS`). A form is `buildable` when it is
 * drawn today: the chart block of a document has a chart type that draws it (`draws` names that
 * type), or it is a key-figure card form. A form that is not buildable is in the catalogue so
 * it can be shown as coming, and a chart source naming it is refused (`form-not-buildable`).
 *
 * The twelve key-figure card forms (DG-562) are marked `card: true`: they have measures and
 * card parts instead of an encoding, and the chart sheet draws them itself, as cards
 * (`draws: "card"`, src/chart/chart-card-sheet.tsx), not through a chart type of the chart
 * block. `asks` is the reader's question the card pattern states. Their own constants are in
 * chart-card-schema.mjs.
 */

export const CHART_VERSION = 1;

/** Capacity limits. `bytes` stays under the server's limit for one asset source (2,000,000). */
export const CHART_LIMITS = Object.freeze({
  /** UTF-8 bytes of the whole source. */
  bytes: 1_000_000,
  rows: 5000,
  columns: 50,
  /** Characters of one text or date cell. */
  cell: 200,
  /** Columns worked out from a formula (DG-559). */
  computed: 10,
  /** Characters of a formula. */
  formula: 1000,
  /** Series drawn (values of the series column, or number columns on y). */
  series: 50,
  marks: 30,
  /** Series, x values and points chosen for the emphasis in `picks` (DG-563). */
  picks: 20,
  parts: 6,
  /** Rows the parts fill (`partRows`); beyond that the work is a document (DG-562). */
  partRows: 3,
  steps: 30,
  /**
   * DG-564: columns of a table besides the row name, and the cells one small line runs through
   * (24: two years of months, about three pixels apart in a narrow column).
   */
  tableColumns: 12,
  lineValues: 24,
  /** Characters of a title, a label, a unit or a series name picked for emphasis. */
  label: 200,
  /** Characters of a headline, subheader, source line, note or text part. */
  text: 600,
  /** Characters of a step's narration. */
  narration: 2000,
  /** UTF-8 bytes of `design` written as JSON. */
  design: 16_000,
  /** Levels of nesting inside `design`. */
  designDepth: 8,
});

/** Every code a diagnostic can carry. */
export const CHART_DIAGNOSTIC_CODES = Object.freeze([
  "yaml-syntax",
  "yaml-duplicate-key",
  "yaml-unsupported",
  "not-a-chart",
  "unsupported-version",
  "unknown-prop",
  "missing-prop",
  "wrong-type",
  "not-in-enum",
  "out-of-range",
  "bad-id",
  "duplicate-id",
  "unknown-form",
  "form-not-buildable",
  "duplicate-column",
  "bad-tree",
  "bad-row",
  "bad-cell",
  "bad-formula",
  "unknown-column",
  "unknown-column-kind",
  "bad-column-type",
  "bad-encoding",
  "bad-parts",
  "unknown-reference",
  "rule-needs-reference",
  "rule-needs-tree",
  "unknown-placeholder",
  "unsafe-design",
  "capacity-exceeded",
  "rows-not-loaded",
]);
/**
 * DG-593: the codes only the reading of table rows gives (chart-table-rows.mjs), beside
 * `CHART_DIAGNOSTIC_CODES`.
 */
export const CHART_ROWS_DIAGNOSTIC_CODES = Object.freeze([
  "column-not-readable",
  "table-not-possible",
]);

/** IDs of marks, parts and steps: one ID space in a chart. */
export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** A column key. */
export const COLUMN_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** DG-593: the table asset a chart reads its rows from (`data.table.ref`). */
export const TABLE_REF_PATTERN = /^ws\/[0-9a-f-]{36}$/;

export const COLUMN_TYPES = Object.freeze(["date", "number", "text"]);
/** How a number column is written (DG-559): `1234`, `1,234` or `1.2K`. */
export const NUMBER_FORMATS = Object.freeze(["plain", "grouped", "short"]);
/** How much of a date a date column writes (DG-559). */
export const DATE_FORMATS = Object.freeze(["day", "month", "quarter", "year"]);
/** The most decimals a number format can ask for. */
export const FORMAT_DECIMALS = 3;
/** The languages a chart can be written in (DG-559; the words: chart-language.mjs). */
export const CHART_LANGUAGES = Object.freeze([
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
  "nl",
]);
/** DG-563: the most panels `panels.columns` sets side by side; the width may allow fewer. */
export const PANEL_COLUMNS_MAX = 6;
export const PANEL_ORDERS = Object.freeze([
  "data",
  "lowest-last-first",
  "highest-last-first",
]);
// DG-563: `target` draws one column of the data as a tick at every x value: a target per row.
export const MARK_KINDS = Object.freeze([
  "reference-line",
  "range",
  "note",
  "target",
]);
export const RANGE_AXES = Object.freeze(["x", "y"]);
// DG-563: `good-above` and `good-below` fill between the data line and the reference line, in
// the story colour on the good side and in red on the other.
export const MARK_SHADES = Object.freeze([
  "off",
  "below",
  "above",
  "good-above",
  "good-below",
]);
export const EMPHASIS_MODES = Object.freeze(["rule", "pick", "off"]);
export const EMPHASIS_RULES = Object.freeze([
  "furthest-below-reference",
  "highest-last",
  "largest-change",
  // DG-563: one point that follows the data: the largest and the smallest value drawn, and
  // the last x value (every series' point there).
  "largest",
  "smallest",
  "latest",
  // DG-565: the item of a driver tree whose own change moves the top item most.
  "largest-driver",
]);
/** DG-563: the rules that set points apart, not whole series. */
export const POINT_RULES = Object.freeze([
  "largest",
  "smallest",
  "latest",
  "largest-driver",
]);
/** DG-565: the rules that read a tree; only the form `driver-tree` has one. */
export const TREE_RULES = Object.freeze(["largest-driver"]);
/**
 * DG-563: the drawings (a form's `draws`) that set one value apart: the sheet's own lines, and the
 * library drawings that wrap each mark in a selection state (every bar form, pie and donut,
 * treemap, unit chart; `chart-emphasis-drawing.test.mjs`), and (DG-564) the table, which tints a
 * row, a column or one cell. DG-566: a filled map stripes the regions it sets apart. The heat
 * grid greys every cell but the ones set apart, and so does the waterfall every step (a patch hands
 * it the selection states, `docs/brand-ui-updates.md`). DG-565: the driver tree sets one card
 * apart and greys the small lines of the others. Every other drawing sets apart whole series
 * only, and a check says so when single values are chosen.
 */
export const VALUE_DRAWS = Object.freeze([
  "bar",
  "line",
  "pie",
  "treemap",
  "unit",
  "table",
  "choropleth",
  "heatmap",
  "waterfall",
  "tree",
]);
export const PART_KINDS = Object.freeze(["figure", "chart", "text"]);
export const PART_WIDTHS = Object.freeze({
  figure: Object.freeze(["quarter", "third", "half"]),
  // DG-562: a chart part a quarter or a third wide is a small chart, drawn low.
  // Three quarters is the width beside a quarter, so every split of a full row has a name.
  chart: Object.freeze([
    "quarter",
    "third",
    "half",
    "two-thirds",
    "three-quarters",
    "full",
  ]),
  text: Object.freeze(["third", "half", "full"]),
});
/**
 * The columns, of twelve, a named part width takes. Parts fill a row in reading order; a part
 * that does not fit what is left of the row starts the next one (`partRows`).
 */
export const PART_COLUMNS = Object.freeze({
  quarter: 3,
  third: 4,
  half: 6,
  "two-thirds": 8,
  "three-quarters": 9,
  full: 12,
});
/**
 * At most this many parts sit in one row (DG-562). It follows from the widths: the narrowest,
 * a quarter, fits four times in a row of twelve columns.
 */
export const PARTS_PER_ROW = 4;
/** The chart part widths drawn as a small chart: low, one chart, no panels (DG-562). */
export const SMALL_CHART_WIDTHS = Object.freeze(["quarter", "third"]);
/**
 * The forms a chart part may draw instead of the chart's own (DG-562): a line, or bars
 * standing (`columns`) or lying (`bars`), or (DG-564) a table of the rows. Absent, a chart part
 * draws the chart's form.
 */
export const PART_CHART_FORMS = Object.freeze([
  "line",
  "columns",
  "bars",
  "table-with-small-charts",
]);
/** The width a part has when its source names none. */
export const PART_DEFAULT_WIDTH = Object.freeze({
  figure: "quarter",
  chart: "full",
  text: "full",
});
/**
 * How tall a chart part is drawn (DG-562), lowest first. Absent: medium, the height every chart
 * had before. A row is as tall as its tallest chart part (`rowHeight`).
 */
export const PART_HEIGHTS = Object.freeze(["short", "medium", "tall"]);
export const PHONE_MODES = Object.freeze(["show", "hide"]);
/**
 * The narrow sizes a chart has settings for (DG-562): a text column and a phone. A part is left
 * out at one with `column: hide` or `phone: hide`; the chart's `sizes` holds the rest, as lists
 * of part IDs (`SIZE_LISTS`): the order of the rows, the rows kept side by side and the stacked
 * ones. Absent, the arrangement is automatic (chart-sizes.mjs).
 */
export const CHART_SIZES = Object.freeze(["column", "phone"]);
export const SIZE_LISTS = Object.freeze(["order", "beside", "stacked"]);
/**
 * The written frame texts, in the order they are drawn (DG-562 adds the note under the parts
 * and the byline after the source line). Each is `{ text, show }`, shown by default.
 */
export const TEXT_SLOTS = Object.freeze([
  "headline",
  "subheader",
  "note",
  "source",
  "byline",
]);
/** The frame texts with nothing to write: a link to the data, and the logo. Off by default. */
export const FRAME_SWITCHES = Object.freeze(["download", "logo"]);
/** Every frame text, in the order the settings list them. */
export const FRAME_TEXTS = Object.freeze([...TEXT_SLOTS, ...FRAME_SWITCHES]);
/** The written frame texts every chart writes back, set or not (the three of DG-554). */
const ALWAYS_WRITTEN = new Set(["headline", "subheader", "source"]);

/**
 * The parts in rows, as they fill a row of twelve columns in reading order: a part that does
 * not fit what is left of the row starts the next one. A part without a width (or with one the
 * format does not know) counts at the default width of its kind.
 */
export function partRows(parts) {
  const rows = [];
  let used = 12;
  for (const part of Array.isArray(parts) ? parts : []) {
    const kind = part && typeof part === "object" ? part.kind : undefined;
    const width =
      part && Object.hasOwn(PART_COLUMNS, part.width)
        ? part.width
        : (PART_DEFAULT_WIDTH[kind] ?? "full");
    const span = PART_COLUMNS[width];
    if (used + span > 12) {
      rows.push([]);
      used = 0;
    }
    rows.at(-1).push(part);
    used += span;
  }
  return rows;
}

/**
 * The height of one row of `partRows`: the tallest of its chart parts (one without a height is
 * medium). Null for a row without a chart part, which is as tall as its texts.
 */
export function rowHeight(row) {
  const heights = row
    .filter((part) => part?.kind === "chart")
    .map((part) => Math.max(PART_HEIGHTS.indexOf(part.height ?? "medium"), 0));
  return heights.length > 0 ? PART_HEIGHTS[Math.max(...heights)] : null;
}

/**
 * The frame texts with defaults filled in, from `text` as authored (a missing slot is shown,
 * empty; a missing switch is off). The description for screen readers (DG-561) is a text of the
 * frame that is never drawn, so it has no `show`.
 */
export function normalFrameText(text) {
  const out = {};
  for (const slot of TEXT_SLOTS)
    out[slot] = {
      text: text?.[slot]?.text ?? "",
      show: text?.[slot]?.show ?? true,
    };
  for (const name of FRAME_SWITCHES)
    out[name] = { show: text?.[name]?.show ?? false };
  out.description = { text: text?.description?.text ?? "" };
  return out;
}

/**
 * The frame texts as written back: the headline, the subheader and the source line always (as
 * before DG-562); the note and the byline when they hold a text or are switched off; the data
 * download and the logo when switched on; the description when it holds a text. Loading the
 * result gives the same frame texts.
 */
export function frameTextSource(text) {
  const out = {};
  for (const slot of TEXT_SLOTS) {
    const value = text[slot];
    if (ALWAYS_WRITTEN.has(slot) || value.text !== "" || value.show === false)
      out[slot] = { text: value.text, show: value.show };
  }
  for (const name of FRAME_SWITCHES)
    if (text[name].show) out[name] = { show: true };
  if (text.description.text !== "")
    out.description = { text: text.description.text };
  return out;
}

/** The values a figure part can show; each is computed from the data (chart-values.mjs). */
export const FIGURE_VALUES = Object.freeze([
  "below-count",
  "lowest-last",
  "highest-last",
  "average-last",
  "largest-gain",
  "latest",
  "change",
  "peak",
  "total",
  "low",
  "gap",
  "contributor",
]);
/**
 * The figure values about one series (DG-562): the figure names it in `series`; without one it
 * is about the first series of the data. Every other value finds its own series.
 */
export const SERIES_FIGURE_VALUES = Object.freeze([
  "latest",
  "change",
  "peak",
  "total",
  "low",
  "gap",
]);

/**
 * The value placeholders a headline, a subheader or a text part may hold, written `{name}`.
 * Only a dotted lower-case name in braces is a placeholder; any other brace is plain text.
 */
export const CHART_PLACEHOLDERS = Object.freeze([
  "series.count",
  "reference.value",
  "reference.label",
  "below.count",
  "lowest.name",
  "lowest.value",
  "highest.name",
  "highest.value",
  "average.last",
  "gain.name",
  "gain.value",
  "emphasis.name",
  // DG-563: the one point an emphasis sets apart.
  "emphasis.value",
  "emphasis.at",
  // DG-563: single values, the last value of one series, and what makes up the whole.
  "largest.name",
  "largest.value",
  "largest.at",
  "smallest.name",
  "smallest.value",
  "smallest.at",
  "latest.name",
  "latest.value",
  "latest.at",
  "change.text",
  "change.value",
  "change.percent",
  "change.from",
  "gap.text",
  "gap.value",
  "contributor.name",
  "contributor.value",
  "contributor.share",
  "values.count",
  "values.below",
  // DG-565: the largest driver of a driver tree, how far it moved the top item, and that item.
  "driver.name",
  "driver.effect",
  "driver.top",
]);
/**
 * DG-563: what a panel title may hold: every value placeholder, computed from that panel's data
 * alone, and the name of the panel.
 */
export const PANEL_PLACEHOLDERS = Object.freeze([
  ...CHART_PLACEHOLDERS,
  "panel.name",
]);
export const PLACEHOLDER_PATTERN = /\{([a-z][a-z-]*\.[a-z][a-z-]*)\}/g;

/** The placeholder names in a text, in order, repeated as written. */
export function placeholdersIn(text) {
  return typeof text === "string"
    ? [...text.matchAll(PLACEHOLDER_PATTERN)].map((match) => match[1])
    : [];
}

/** The ten questions a reader might ask (RS-42, "Grouping of forms"), in catalogue order. */
export const CHART_QUESTIONS = Object.freeze(
  [
    ["change", "How did it change?"],
    ["compare", "Which is bigger?"],
    ["goal", "How far from the goal?"],
    ["whole", "What makes up the whole?"],
    ["drivers", "What drove the change?"],
    ["spread", "How is it spread?"],
    ["pattern", "Where is the pattern?"],
    ["flow", "How does it flow or connect?"],
    ["place", "Where does it happen?"],
    ["number", "What is the number?"],
  ].map(([id, label]) => Object.freeze({ id, label })),
);

// [id, label, questions, draws, asks?]: `draws` is the document chart block's type that draws
// the form today (BLOCK_CHART_TYPES in server/managed/document-references.mjs), null when none
// does. A fifth entry marks a key-figure card form: the question its pattern states; such a
// form draws `CARD_DRAWS`, the card sheet, which is not a chart type of the chart block. The
// table form draws `TABLE_DRAWS`, the chart sheet's own table (DG-564), not one either, and the
// driver tree `TREE_DRAWS`, the chart sheet's own tree of cards (DG-565). DG-565 part D: the plain
// tree draws `HIERARCHY_DRAWS` (the same tree of cards, nothing worked out), the flow
// `FLOW_DRAWS` and the network `NETWORK_DRAWS`, both drawn by the sheet from one row per link.
/** What a key-figure card form `draws`: the chart sheet's own cards. */
export const CARD_DRAWS = "card";
/** What the table form `draws`: the chart sheet's own table, one row per name (DG-564). */
export const TABLE_DRAWS = "table";
/** What the driver tree form `draws`: the chart sheet's own tree of cards (DG-565). */
export const TREE_DRAWS = "tree";
/** What the plain tree form `draws`: the sheet's tree of cards without arithmetic (DG-565 D). */
export const HIERARCHY_DRAWS = "hierarchy";
/** What the flow form `draws`: bands between stages, one row per link (DG-565 part D). */
export const FLOW_DRAWS = "sankey";
/** What the network form `draws`: names joined by links, one row per link (DG-565 part D). */
export const NETWORK_DRAWS = "network";
const FORMS = [
  ["line", "Line", ["change"], "line"],
  ["area", "Area", ["change"], "area"],
  ["stacked-area", "Stacked area", ["change"], "area"],
  ["stream", "Stream", ["change"], "stream"],
  ["columns", "Columns over time", ["change"], "bar"],
  ["slope", "Slope", ["change"], null],
  ["rank-over-time", "Ranking over time", ["change"], "bump"],
  ["calendar", "Calendar", ["change", "pattern"], "calendar"],
  ["candlestick", "Price candles", ["change"], "candlestick"],
  ["bars", "Bars", ["compare"], "bar"],
  ["ranked-bars", "Ranked bars", ["compare"], "bar"],
  ["grouped-bars", "Grouped bars", ["compare"], "bar"],
  ["stacked-bars", "Stacked bars", ["compare", "whole"], "bar"],
  ["dot-plot", "Dot plot", ["compare"], null],
  ["radar", "Radar", ["compare"], "radar"],
  ["parallel-lines", "Parallel lines", ["compare"], null],
  ["two-point-rows", "Two-point rows", ["goal"], "dumbbell"],
  ["arrow-plot", "Arrow plot", ["goal"], null],
  ["target-bar", "Target bar", ["goal"], null],
  ["bars-against-reference", "Bars against a reference line", ["goal"], "bar"],
  ["area-against-threshold", "Area against a threshold", ["goal"], "area"],
  ["before-after", "Before and after", ["goal"], null],
  // DG-557: one bar cut into segments from one value to another, drawn by the sheet itself.
  ["scale", "Scale", ["goal"], "scale"],
  ["pie", "Pie", ["whole"], "pie"],
  // DG-557: the pie type with a hole, so the pie's settings, roles and checks hold for it.
  ["donut", "Donut with total", ["whole"], "pie"],
  ["treemap", "Treemap", ["whole"], "treemap"],
  ["unit-chart", "Unit chart", ["whole"], "unit"],
  ["waterfall", "Waterfall", ["drivers"], "waterfall"],
  ["bridge-subtotals", "Bridge with subtotals", ["drivers"], null],
  ["driver-tree", "Driver tree", ["drivers"], TREE_DRAWS],
  ["histogram", "Histogram", ["spread"], "histogram"],
  ["box", "Box", ["spread"], "box"],
  ["strip", "Strip", ["spread"], "strip"],
  ["scatter", "Scatter", ["spread"], "scatter"],
  ["bubble", "Bubble", ["spread"], null],
  ["density", "Density", ["spread"], null],
  ["heat-grid", "Heat grid", ["pattern"], "heatmap"],
  ["cohort-grid", "Cohort grid", ["pattern"], null],
  ["funnel", "Funnel", ["flow"], "funnel"],
  ["flow", "Flow between stages", ["flow"], FLOW_DRAWS],
  ["tree", "Tree", ["flow"], HIERARCHY_DRAWS],
  ["network", "Network", ["flow"], NETWORK_DRAWS],
  ["filled-map", "Filled map", ["place"], "choropleth"],
  ["symbol-map", "Map with sized symbols", ["place"], null],
  ["key-figure", "Key figure", ["number"], "kpi"],
  ["figure-with-trend", "Figure with trend", ["number"], null],
  ["gauge", "Gauge", ["number"], null],
  // DG-564: rows of numbers, each with its own small drawings, drawn by the sheet itself.
  [
    "table-with-small-charts",
    "Table with small charts",
    ["number"],
    TABLE_DRAWS,
  ],
  ["target-bullet", "Target card", ["goal"], CARD_DRAWS, "Am I on target?"],
  [
    "multi-baseline",
    "Baselines card",
    ["goal"],
    CARD_DRAWS,
    "Compared to what?",
  ],
  ["pace", "Pace card", ["goal"], CARD_DRAWS, "Will I make it by period end?"],
  ["status-threshold", "Status card", ["goal"], CARD_DRAWS, "Should I act?"],
  ["streak", "Streak card", ["goal"], CARD_DRAWS, "How reliable is it?"],
  ["forecast", "Forecast card", ["change"], CARD_DRAWS, "Where will I land?"],
  [
    "trend-reference",
    "Trend card",
    ["change"],
    CARD_DRAWS,
    "Better or worse than normal?",
  ],
  [
    "composition",
    "Composition card",
    ["whole"],
    CARD_DRAWS,
    "What is it made of?",
  ],
  ["movers", "Movers card", ["drivers"], CARD_DRAWS, "What changed most?"],
  [
    "distribution",
    "Distribution card",
    ["spread"],
    CARD_DRAWS,
    "Is it consistent?",
  ],
  [
    "ratio-unit",
    "Ratio card",
    ["number"],
    CARD_DRAWS,
    "How big is it in human terms?",
  ],
  [
    "hero-satellites",
    "Headline card",
    ["number"],
    CARD_DRAWS,
    "What is the headline?",
  ],
];

/** The form catalogue, in the order of the questions. */
export const CHART_FORMS = Object.freeze(
  FORMS.map(([id, label, questions, draws, asks = null]) =>
    Object.freeze({
      id,
      label,
      questions: Object.freeze(questions),
      buildable: draws !== null,
      draws,
      /** A key-figure card form (DG-562): measures and cards instead of an encoding. */
      card: asks !== null,
      /** A source naming this form is accepted: the form is drawn. */
      valid: draws !== null || asks !== null,
      /** The reader's question a card form states; null for the other forms. */
      asks,
    }),
  ),
);

const FORMS_BY_ID = new Map(CHART_FORMS.map((form) => [form.id, form]));

/** The catalogue entry of a form, or null. */
export function chartForm(id) {
  return FORMS_BY_ID.get(id) ?? null;
}

/**
 * DG-563: the drawings that split into panels, one small chart per name. Every other drawing is
 * one chart, and its `panels` split nothing (a check says so).
 */
export const PANEL_DRAWS = Object.freeze(["line", "area", "bar", "pie"]);

/** DG-563: whether a form draws its panels. */
export function drawsPanels(id) {
  const draws = chartForm(id)?.draws;
  return typeof draws === "string" && PANEL_DRAWS.includes(draws);
}

/**
 * DG-563: whether a form draws the baseline of its panels, the series behind every panel: lines,
 * areas and bars that stand side by side. A stack would add the baseline up with the panel's own
 * series, and a pie has no place for a second series.
 */
export function drawsBaseline(id) {
  return (
    ["line", "area", "bar"].includes(chartForm(id)?.draws) &&
    !String(id).startsWith("stacked-")
  );
}

/** DG-563: whether a form's drawing sets one value apart, not only whole series. */
export function setsValuesApart(id) {
  const draws = chartForm(id)?.draws;
  return typeof draws === "string" && VALUE_DRAWS.includes(draws);
}

/** The forms that answer one question, in catalogue order. */
export function formsForQuestion(questionId) {
  return CHART_FORMS.filter((form) => form.questions.includes(questionId));
}

/** The key-figure card forms, in catalogue order. */
export const CHART_CARD_FORMS = Object.freeze(
  CHART_FORMS.filter((form) => form.card),
);
