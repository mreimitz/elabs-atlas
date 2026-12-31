/**
 * DG-557 milestone 1: the inventory of the charts a document stores in the older forms, and what
 * converting each into a chart asset (kind `chart`, docs/chart-format.md) would write. Pure: it
 * reads one document's stored text and the definitions of its chart blocks, and returns data;
 * it writes nothing and calls nothing outside this process.
 *
 * The older forms:
 *
 * - `inline`: a `:::chart{type=…}` container in a Markdown document (DG-162, DG-176): an
 *   optional YAML design head, a line that is exactly `---`, then CSV.
 * - `block`: a chart in the document's Blocks folder (DG-165), placed with
 *   `::block{ref="blk/<id>"}`; its definition is checked as the inline form it stands for
 *   (block-kinds.mjs `blockMarkdown`), and converted from that form.
 * - `story`: a `:::chart{type=…}` container on a story slide. A `---` line there starts the next
 *   slide, so a story chart is CSV only.
 *
 * For each chart the inventory gives its form, its lines, its old type, the keys the chart
 * asset would not carry (`unknownKeys`), the chart asset source it would become (or why it
 * cannot convert), and the `::chart-asset` placement that would replace it, with a placeholder
 * chart id (`placeholderChartId`). The conversion itself (milestone 3) gives each chart a real
 * id; nothing here allocates one. `source` says which chart of the text it was, so the charts of
 * a private copy and of its original find each other after both were converted.
 */
import { createHash } from "node:crypto";
import {
  BLOCK_CHART_TYPES,
  csvNumber,
  decodeDirectiveValue,
  documentBodyStart,
  parseBlockCsv,
  parseDocumentBody,
  splitChartBody,
} from "./document-references.mjs";
import {
  CHART_DIRECTIONS,
  CHART_HEAD_KEYS,
  CHART_KINDS,
  CHART_SERIES_LABELS,
  chartHeadDiagnostics,
  parseChartHead,
} from "./chart-head.mjs";
import { parsePresentation, walkSlide } from "./story-source.mjs";
import { safeYaml } from "./safe-yaml.mjs";
import { validateBlockDefinition } from "./block-kinds.mjs";
import {
  CHART_LIMITS,
  COLUMN_KEY_PATTERN,
  placeholdersIn,
} from "../../src/spec/chart-schema.mjs";
import { drawsNamesAgain, markKinds } from "../../src/spec/chart-values.mjs";
import {
  loadChart,
  normalizeChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";
import {
  checkDesignValue,
  designOptionsFor,
} from "../../src/chart/chart-design-options.mjs";

/** The document kinds whose text can hold an old chart. */
export const CONVERSION_KINDS = Object.freeze(["doc", "story"]);

/** The forms an old chart is stored in. */
export const OLD_CHART_FORMS = Object.freeze(["inline", "block", "story"]);

/**
 * The chart format form each old type becomes when nothing in its design head changes the
 * choice (the direction, stacking and series of bars, a stacked area, a donut pie). Null: no
 * form of the new format draws it.
 */
export const TYPE_FORMS = Object.freeze({
  bar: "columns",
  line: "line",
  area: "area",
  pie: "pie",
  donut: "donut",
  scatter: "scatter",
  kpi: "key-figure",
  radar: "radar",
  funnel: "funnel",
  candlestick: "candlestick",
  heatmap: "heat-grid",
  calendar: "calendar",
  waterfall: "waterfall",
  dumbbell: "two-point-rows",
  unit: "unit-chart",
  treemap: "treemap",
  histogram: "histogram",
  box: "box",
  strip: "strip",
  bump: "rank-over-time",
  stream: "stream",
  "diverging-bar": "columns",
  // The measures above each other, each with a value axis of its own (`measureParts`).
  "dual-axis": "line",
  scale: "scale",
  // The chart format knows the form, and nothing draws it before DG-566 brings the borders.
  choropleth: null,
});

/** The old types whose new form draws every row, also when two have the same name. */
const EVERY_ROW = new Set([
  "scatter",
  "histogram",
  "box",
  "strip",
  "heatmap",
  "treemap",
  "scale",
]);

/** The old types whose key named the values also when there was only one series of them. */
const ONE_NAMED = new Set([
  "line",
  "area",
  "bar",
  "diverging-bar",
  "scatter",
  "funnel",
  "waterfall",
  "histogram",
  "radar",
  "stream",
  "dual-axis",
]);

/** The old types that drew lines, on an axis from 0 unless a value was below it. */
const OLD_LINES = new Set(["line", "dual-axis"]);

/**
 * Why a chart does not convert. The sentences hold no word of the document: the report counts them
 * (`summarizeInventories`), and only those numbers are passed on. Which column, row or setting it
 * is about stands in a refusal's `detail`.
 */
export const REFUSALS = Object.freeze({
  grammar: "The chart directive has errors in the document grammar.",
  block: "The block's definition is not a valid chart block.",
  storyAttributes: "The chart's attributes cannot be read.",
  storyOpen: "The chart is not closed with a ::: line before its slide ends.",
  noType: "The chart names no type.",
  badType: "The chart's type is no chart type.",
  measures:
    "A chart with two value axes has more measures than a chart asset has drawings.",
  choropleth: "Atlas cannot draw a filled map from a chart asset yet.",
  pastStop:
    "The scale has a marker beyond the value where it stops; the new chart calls the highest of its lines the limit.",
  axisLabels:
    "The scale's own axis labels hold a semicolon, or are longer together than the chart format takes.",
  head: "The chart's design head is not a readable YAML mapping.",
  csv: "The chart's CSV cannot be read.",
  noRows: "The chart's CSV has no row with every field.",
  raggedRows:
    "Rows of the chart's CSV have a different number of fields than its header; the old chart left them out, and the new one cannot hold them.",
  duplicateColumn: "Two columns of the chart's CSV have the same name.",
  repeatedNames:
    "Two rows of the chart have the same date, region or ranked name; the old chart drew both, and the new one draws one value there.",
  noNumbers:
    "The chart's CSV has no column of numbers after its first column, so nothing would be drawn.",
  mixedColumn:
    "A column the chart draws holds both numbers and other text; the new chart cannot hold the text.",
  firstMeasure: "The column the chart draws holds no numbers.",
  secondValue:
    "The chart compares two values in a row, and its data does not have the second one.",
  scatterX:
    "The first column of a scatter chart is neither all numbers nor all dates.",
  clock:
    "The first column holds times of day that are not evenly spaced, or cannot be read; the chart format has no axis for them.",
  candlestick:
    "A candlestick chart needs a first column of dates and the columns open, high, low and close.",
  heatColumns: "A heatmap needs a row name, a column name and a value.",
  kpiText: "A key figure holds text where the new chart needs a number.",
  negativeShares:
    "The parts of a 100 % chart hold a negative amount, so there are no shares to draw.",
  negativeMiddle:
    "Bars that grow both ways from a middle line hold a negative amount; there the side says which answer it is, so an amount has no sign.",
  tooLong: "A text of the chart is longer than the chart format takes.",
  tooLarge: "The chart has more data than the chart format takes.",
  placeholder:
    "A text of the chart holds braces the chart format would read as a computed value.",
  markOnForm:
    "The old chart draws reference lines or notes on a type the new chart draws none on.",
  shareLine: "A reference line of a 100 % chart lies outside the chart.",
  hero: "The chart sets one bar apart from the others by name, which the chart format cannot ask for.",
  facets: "The chart is split into small multiples.",
  annotations: "The chart holds hand-written annotations.",
  analytics: "The chart holds hand-written analytics.",
  format: "The converted chart is not a valid chart source.",
  readBack: "The written chart source does not read back.",
});
const REFUSAL_CODES = new Map(
  Object.entries(REFUSALS).map(([code, sentence]) => [sentence, code]),
);
/** The key of `REFUSALS` a refusal's `reason` is the sentence of: short enough for a job log. */
export const refusalCode = (reason) => REFUSAL_CODES.get(reason) ?? "other";

// Types that draw their first measure only, whatever other columns of numbers the data has.
const FIRST_MEASURE = new Set([
  "pie",
  "donut",
  "funnel",
  "unit",
  "calendar",
  "waterfall",
  "histogram",
  "box",
  "strip",
  "choropleth",
]);
// The settings only the old scale drew: its markers, bracket, stop, break and axis labels.
const SCALE_KEYS = ["markers", "bracket", "stop", "break", "ticks"];
// Types whose old drawing painted reference lines, notes and annotations.
const OLD_MARKS = new Set([
  "line",
  "area",
  "stream",
  "bar",
  "waterfall",
  "dumbbell",
  "choropleth",
]);
// Types the old drawing split into small multiples.
const OLD_FACETS = new Set(["line", "area", "bar", "pie", "donut"]);
const CANDLE = ["open", "high", "low", "close"];
// The directive attributes a placement keeps (in a Markdown document).
const PLACEMENT_KEYS = ["caption", "width", "align"];
// The story attributes the chart itself takes; every other attribute stays on the placement.
const STORY_CHART_KEYS = new Set(["type", "title"]);
const DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const DAY = /^\d{4}-\d{2}-\d{2}/;

/**
 * The placeholder chart id of the `n`th chart (from 1) converted in one document: shaped like
 * a real id (a version 4 UUID), so the placement passes the document grammar, and never one
 * a real chart gets.
 */
export function placeholderChartId(n) {
  if (!Number.isInteger(n) || n < 1 || n > 0xffffffffffff)
    throw new RangeError("n is a whole number from 1.");
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}
/** Whether `id` has the form of `placeholderChartId`: no chart has such an id. */
export const isPlaceholderChartId = (id) =>
  typeof id === "string" && /^00000000-0000-4000-8000-[0-9a-f]{12}$/i.test(id);

/** The most characters of a chart's name or title `source` keeps (migration 148). */
const SOURCE_TEXT_LIMIT = 200;

/**
 * Which chart of its document this was: `name`, the hidden name the text gives it; `title`, its
 * own title; `hash`, its content without that name, because a comment writes the name into one of
 * two documents that otherwise hold the same chart. A name or title that is empty or longer than
 * the record takes is null. `numberSources` adds `occurrence`.
 */
function sourceOf({ name = null, title = null, content }) {
  const kept = (value) =>
    typeof value === "string" &&
    value.trim() !== "" &&
    value.length <= SOURCE_TEXT_LIMIT
      ? value
      : null;
  return {
    name: kept(name),
    title: kept(title),
    hash: `sha256:${createHash("sha256").update(JSON.stringify(content)).digest("hex")}`,
  };
}

/** The attributes and body of a chart written in the text, as `sourceOf` hashes them. */
function writtenContent(attributes, body) {
  return [
    Object.entries(attributes)
      .filter(([key]) => key !== "id")
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    body,
  ];
}

/** Numbers the charts of equal content from 0, in document order. */
function numberSources(charts) {
  const seen = new Map();
  for (const { source } of charts) {
    if (!source) continue;
    source.occurrence = seen.get(source.hash) ?? 0;
    seen.set(source.hash, source.occurrence + 1);
  }
  return charts;
}

/** The line numbers (from 1) of offsets in `text`. */
function lineIndex(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
    starts.push(i + 1);
  const lineOf = (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  return { starts, lineOf };
}

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A directive value written in double quotes: `"` and `&` as character references, one line. */
function quoteValue(value) {
  const line = String(value).replace(/\s*[\r\n]+\s*/g, " ");
  return `"${line.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`;
}

/** Column keys for a CSV header: letters, digits and `_`, starting with a letter, unique. */
function columnKeys(header) {
  const taken = new Set();
  return header.map((name, index) => {
    let key = name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!/^[a-z]/.test(key)) key = key ? `c_${key}` : `column_${index + 1}`;
    key = key.slice(0, 60);
    let unique = key;
    for (let n = 2; taken.has(unique); n++) unique = `${key}_${n}`;
    taken.add(unique);
    return COLUMN_KEY_PATTERN.test(unique) ? unique : `column_${index + 1}`;
  });
}

/** Whether a cell is a calendar date the chart format takes (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`). */
function isDate(cell) {
  const match = DATE.exec(cell);
  if (!match) return false;
  const [, year, month, day] = match;
  if (month === undefined) return true;
  const m = Number(month);
  if (m < 1 || m > 12) return false;
  if (day === undefined) return true;
  const d = Number(day);
  const last = new Date(Date.UTC(Number(year), m, 0)).getUTCDate();
  return d >= 1 && d <= last;
}

const DAY_MS = 86_400_000;
const MOMENT =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * When a first column of whole dates or of times stands at, in milliseconds (a time without a
 * zone as if it were UTC), or null when a cell is neither, or only some times name a zone.
 */
function momentsOf(cells) {
  const zones = new Set();
  const moments = cells.map((cell) => {
    const [, day, hour, minute, second = "00", zone] = MOMENT.exec(cell) ?? [];
    if (!day || !isDate(day)) return null;
    if (hour === undefined) return Date.parse(`${day}T00:00:00Z`);
    zones.add(zone !== undefined);
    const colon = zone?.replace(/^([+-]\d{2})(\d{2})$/, "$1:$2") ?? "Z";
    const at = Date.parse(`${day}T${hour}:${minute}:${second}${colon}`);
    return Number.isNaN(at) ? null : at;
  });
  return moments.includes(null) || zones.size > 1 ? null : moments;
}

/**
 * Whether moments stand at equal distances: the same time between each two, or the same day of
 * consecutive months, quarters or years (the last day of each month counts as the same day).
 * Only then does text, which stands evenly spaced, look as the time axis did.
 */
function evenlySpaced(moments) {
  const distinct = [...new Set(moments)].sort((a, b) => a - b);
  if (distinct.length < 3) return true;
  const steps = (values) =>
    new Set(values.slice(1).map((value, index) => value - values[index]));
  if (steps(distinct).size === 1) return true;
  const dates = distinct.map((moment) => new Date(moment));
  if (distinct.some((moment) => moment % DAY_MS !== 0)) return false;
  const lastDay = (date) =>
    new Date(date.getTime() + DAY_MS).getUTCDate() === 1;
  const sameDay =
    new Set(dates.map((date) => date.getUTCDate())).size === 1 ||
    dates.every(lastDay);
  const apart = [
    ...steps(
      dates.map((date) => date.getUTCFullYear() * 12 + date.getUTCMonth()),
    ),
  ];
  return sameDay && apart.length === 1 && [1, 3, 12].includes(apart[0]);
}

const textOf = (value) =>
  typeof value === "string" && value.trim() !== "" ? value : null;
const categoryOf = (value) =>
  typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : textOf(value);

/** What the old scale drew beside its segments; a part without its number was not drawn. */
function readOldScale(raw, leaveOut) {
  const at = (key) => (entry) => {
    if (isRecord(entry) && Number.isFinite(entry.at))
      return [
        {
          at: entry.at,
          label: textOf(entry.label),
          callout: textOf(entry.callout),
        },
      ];
    leaveOut(`head.${key}`);
    return [];
  };
  const listOf = (key) => {
    if (raw[key] === undefined) return [];
    if (Array.isArray(raw[key])) return raw[key].flatMap(at(key));
    leaveOut(`head.${key}`);
    return [];
  };
  const { bracket, stop } = raw;
  const spans =
    isRecord(bracket) &&
    Number.isFinite(bracket.from) &&
    Number.isFinite(bracket.to) &&
    bracket.from !== bracket.to;
  if (bracket !== undefined && !spans) leaveOut("head.bracket");
  const after = isRecord(raw.break) ? raw.break.after : undefined;
  if (raw.break !== undefined && !Number.isFinite(after))
    leaveOut("head.break");
  return {
    markers: listOf("markers"),
    ticks: listOf("ticks"),
    bracket: spans
      ? {
          from: Math.min(bracket.from, bracket.to),
          to: Math.max(bracket.from, bracket.to),
          label: textOf(bracket.label),
        }
      : null,
    stop: stop === undefined ? null : (at("stop")(stop)[0] ?? null),
    shortenAfter: Number.isFinite(after) ? after : null,
  };
}

/**
 * The design head as the old drawing read it (`readChartHead` in
 * src/document-editor/blocks/chart-head.ts): a value it did not take counts as not set. `leaveOut`
 * gets the name of every setting that changed nothing.
 */
function readOldHead(type, raw, leaveOut) {
  const out = {
    orientation: "vertical",
    stacking: "none",
    multiples: false,
    series: [],
    showLegend: true,
    xTitle: null,
    yTitle: null,
    references: [],
    notes: [],
    facetBy: null,
  };
  const mapping = (key, read) => {
    if (raw[key] === undefined) return;
    if (isRecord(raw[key])) read(raw[key]);
    else leaveOut(`head.${key}`);
  };
  /** Reads `value` with `read`; a value that reads to null is left out by its name. */
  const take = (name, value, read) => {
    if (value === undefined) return null;
    const got = read(value);
    if (got === null) leaveOut(name);
    return got;
  };
  const oneOf = (allowed) => (value) =>
    allowed.includes(value) ? value : null;
  const flag = (value) => (typeof value === "boolean" ? value : null);
  const list = (key) => {
    if (raw[key] === undefined) return [];
    if (Array.isArray(raw[key])) return raw[key];
    leaveOut(`head.${key}`);
    return [];
  };

  mapping("direction", (direction) => {
    out.orientation =
      take(
        "head.direction.orientation",
        direction.orientation,
        oneOf(CHART_DIRECTIONS.orientation),
      ) ?? "vertical";
    out.stacking =
      take(
        "head.direction.stacking",
        direction.stacking,
        oneOf(CHART_DIRECTIONS.stacking),
      ) ?? "none";
    out.multiples =
      take(
        "head.direction.layout",
        direction.layout,
        oneOf(CHART_DIRECTIONS.layout),
      ) === "multiples";
    for (const key of Object.keys(direction))
      if (!Object.hasOwn(CHART_DIRECTIONS, key)) leaveOut("head.direction");
  });
  for (const entry of list("series")) {
    if (!isRecord(entry) || typeof entry.key !== "string") {
      leaveOut("head.series");
      continue;
    }
    if (entry.color !== undefined) leaveOut("head.series.color");
    out.series.push({
      key: entry.key,
      label: take("head.series.label", entry.label, textOf),
      labels: take(
        "head.series.labels",
        entry.labels,
        oneOf(CHART_SERIES_LABELS),
      ),
    });
  }
  mapping("legend", (legend) => {
    out.showLegend = take("head.legend.show", legend.show, flag) ?? true;
    if (legend.position !== undefined && legend.position !== "top")
      leaveOut("head.legend.position");
    if (legend.layout !== undefined && legend.layout !== "row")
      leaveOut("head.legend.layout");
  });
  mapping("axes", (axes) => {
    for (const axis of Object.keys(axes)) {
      if (!["x", "y"].includes(axis) || !isRecord(axes[axis])) {
        leaveOut("head.axes");
        continue;
      }
      for (const key of Object.keys(axes[axis]))
        if (key !== "title") leaveOut(`head.axes.${axis}.${key}`);
    }
    if (isRecord(axes.x))
      out.xTitle = take("head.axes.x.title", axes.x.title, textOf);
    if (isRecord(axes.y))
      out.yTitle = take("head.axes.y.title", axes.y.title, textOf);
  });
  const references =
    raw.reference === undefined || Array.isArray(raw.reference)
      ? (raw.reference ?? [])
      : [raw.reference];
  for (const line of references) {
    if (!isRecord(line) || !Number.isFinite(line.value)) {
      leaveOut("head.reference");
      continue;
    }
    // Dashed is how both charts draw a line nobody styled.
    if (line.style !== undefined && line.style !== "dashed")
      leaveOut("head.reference.style");
    out.references.push({ value: line.value, label: textOf(line.label) });
  }
  for (const note of list("notes")) {
    const category = isRecord(note?.at) ? categoryOf(note.at.category) : null;
    if (typeof note?.text !== "string" || category === null) {
      leaveOut("head.notes");
      continue;
    }
    for (const key of ["offset", "arrow", "anchor"])
      if (note[key] !== undefined) leaveOut(`head.notes.${key}`);
    out.notes.push({
      category,
      series: textOf(note.at.series),
      text: note.text,
    });
  }
  for (const key of [
    "dek",
    "source",
    "method",
    "description",
    "variant",
    "curve",
    "nulls",
    "sort",
    "group",
    "y2",
    "unit",
  ])
    out[key] = take(`head.${key}`, raw[key], textOf);
  out.hero = take("head.hero", raw.hero, categoryOf);
  out.kind = take("head.kind", raw.kind, oneOf(CHART_KINDS));
  out.donut = take("head.donut", raw.donut, flag);
  out.half = take("head.half", raw.half, flag);
  mapping("facet", (facet) => {
    if (typeof facet.by === "string") out.facetBy = facet.by;
    else leaveOut("head.facet");
  });
  out.annotations = list("annotations");
  out.analytics = list("analytics");
  // Settings the old drawing of these types never read, or that only changed its look.
  for (const key of ["recipe", "patterns", "emphasis"])
    if (raw[key] !== undefined) leaveOut(`head.${key}`);
  if (type === "scale") out.scale = readOldScale(raw, leaveOut);
  else
    for (const key of SCALE_KEYS)
      if (raw[key] !== undefined) leaveOut(`head.${key}`);
  for (const key of Object.keys(raw))
    if (!CHART_HEAD_KEYS.includes(key)) leaveOut(`head.${key}`);
  return out;
}

const BEFORE_AFTER = [
  ["before", "after"],
  ["previous", "current"],
  ["prev", "current"],
  ["then", "now"],
  ["baseline", "target"],
  ["first", "last"],
  ["from", "to"],
];
const YEAR_NAME = /^(?:fy\s*)?(\d{4})$/;

/** Whether two column names read as after and before: the old dumbbell turned such a pair round. */
function readsBackwards(first, second) {
  const a = first.toLowerCase().trim();
  const b = second.toLowerCase().trim();
  if (BEFORE_AFTER.some(([before, after]) => a === after && b === before))
    return true;
  const years = [a, b].map((name) => Number(name.match(YEAR_NAME)?.[1]));
  return years[0] - years[1] === 1;
}

/**
 * The columns an old chart drew, by their places in the header: `{ y, series }`, `series` the
 * column that names the series, or `{ refuse, detail }`. `numeric[k]`: every filled cell of the
 * column is a number, and one is filled.
 */
function drawnColumns(type, head, header, numeric) {
  const no = (refuse, detail = null) => ({ refuse, detail });
  const places = header.map((_, k) => k).slice(1);
  if (type === "kpi") {
    const last = header.length - 1;
    if (!numeric[last]) return no("kpiText", header[last]);
    return { y: last > 1 && numeric[last - 1] ? [last, last - 1] : [last] };
  }
  if (type === "heatmap") {
    if (header.length < 3) return no("heatColumns");
    const value = header.length - 1;
    if (!numeric[value]) return no("firstMeasure", header[value]);
    return { y: [value], series: 1 };
  }
  if (type === "scale") {
    if (!numeric[1]) return no("firstMeasure", header[1]);
    return numeric[2] ? { y: [1, 2] } : no("secondValue", header[2] ?? null);
  }
  if (type === "candlestick") {
    const y = CANDLE.map((name) =>
      header.findIndex((label) => label.trim().toLowerCase() === name),
    );
    return y.some((k) => k < 1 || !numeric[k]) ? no("candlestick") : { y };
  }
  if (FIRST_MEASURE.has(type)) {
    if (!numeric[1]) return no("firstMeasure", header[1]);
    if (!["histogram", "box", "strip"].includes(type)) return { y: [1] };
    const group = head.group === null ? -1 : header.indexOf(head.group);
    return group < 0 ? { y: [1] } : { y: [1], series: group };
  }
  if (type === "dumbbell") {
    if (!numeric[1]) return no("firstMeasure", header[1]);
    if (head.y2 !== null) {
      const second = header.indexOf(head.y2);
      return second < 1 || !numeric[second]
        ? no("secondValue", head.y2)
        : { y: [1, second] };
    }
    if (!numeric[2]) return no("secondValue", header[2] ?? null);
    const named = (k) =>
      head.series.find((entry) => entry.key === header[k])?.label ?? header[k];
    return { y: readsBackwards(named(1), named(2)) ? [2, 1] : [1, 2] };
  }
  if (type === "bump") {
    const entity = places.find((k) => !numeric[k]);
    const value = places.find((k) => numeric[k]);
    if (value === undefined) return no("noNumbers");
    if (entity !== undefined) return { y: [value], series: entity };
  }
  const y = places.filter((k) => numeric[k]);
  return y.length ? { y } : no("noNumbers");
}

/**
 * The chart format's `data` and `encoding` for an old chart's CSV, as the old drawing read it
 * (chart-head.ts `chartSpecOf` and brand-ui's `AutoChart`). Returns `{ data, encoding, header,
 * yPlaces, warnings }`, or `{ refuse, detail }` with a key of `REFUSALS`.
 */
function tableOf(type, csv, head) {
  const no = (refuse, detail = null) => ({ refuse, detail });
  const table = parseBlockCsv(csv);
  const broken = table.problems.filter((p) => p.kind !== "ragged");
  if (broken.length)
    return no("csv", [...new Set(broken.map((p) => p.kind))].join(", "));
  const { header, rows } = table;
  const whole = rows.filter((row) => row.length === header.length);
  if (whole.length === 0) return no("noRows");
  if (whole.length < rows.length)
    return no("raggedRows", `${rows.length - whole.length} of ${rows.length}`);
  if (new Set(header).size < header.length) return no("duplicateColumn");
  if (header.length < 2) return no("noNumbers");
  if (
    header.length > CHART_LIMITS.columns ||
    rows.length > CHART_LIMITS.rows ||
    rows.some((row) => row.some((cell) => cell.length > CHART_LIMITS.cell))
  )
    return no("tooLarge");
  if (header.some((name) => name.length > CHART_LIMITS.label))
    return no("tooLong", "a column name");

  const filled = header.map((_, k) => rows.filter((row) => row[k] !== ""));
  const numbers = filled.map((cells, k) =>
    cells.filter((row) => csvNumber(row[k]) !== null),
  );
  const numeric = header.map(
    (_, k) => numbers[k].length > 0 && numbers[k].length === filled[k].length,
  );
  const drawn = drawnColumns(type, head, header, numeric);
  // A column of numbers with a word in it: the old chart drew the numbers and left a gap.
  const readsAll =
    !FIRST_MEASURE.has(type) && type !== "heatmap" && type !== "scale";
  const spoilt = header.findIndex(
    (_, k) =>
      k > 0 &&
      numbers[k].length > 0 &&
      !numeric[k] &&
      k !== drawn.series &&
      (readsAll || k === 1 || (type === "scale" && k === 2)),
  );
  if (spoilt > 0) return no("mixedColumn", header[spoilt]);
  if (drawn.refuse) return drawn;

  const first = rows.map((row) => row[0]);
  const warnings = [];
  // The rows as the drawing reads them, from left to right.
  let ordered = rows;
  let xType = "text";
  if (type === "scatter") {
    if (numeric[0] && filled[0].length === rows.length) xType = "number";
    else if (first.every((cell) => DAY.test(cell) && isDate(cell)))
      xType = "date";
    else return no("scatterX");
  } else if (
    ["line", "dual-axis", "area", "stream", "candlestick"].includes(type)
  ) {
    // Only a whole date put the old chart on a time axis; months and years stood side by side.
    if (first.every((cell) => DAY.test(cell))) {
      const dates = first.every(isDate);
      const again = new Set(first).size < first.length;
      const panels = head.facetBy !== null && head.multiples;
      if (dates && (!again || panels || type === "candlestick")) xType = "date";
      else {
        const moments = type === "candlestick" ? null : momentsOf(first);
        if (moments === null || !evenlySpaced(moments))
          return dates
            ? no(
                "repeatedNames",
                `${first.length - new Set(first).size} of ${first.length}`,
              )
            : no("clock");
        // As names, every row keeps a place of its own, in the order of time.
        ordered = rows
          .map((row, index) => ({ row, at: moments[index] }))
          .sort((a, b) => a.at - b.at)
          .map(({ row }) => row);
        warnings.push(
          dates
            ? "Two rows have the same date: the dates became evenly spaced text, so that both are drawn."
            : "The times of day became evenly spaced text.",
        );
      }
    } else if (type === "candlestick") return no("candlestick");
  } else if (type === "calendar" && first.every(isDate)) xType = "date";

  const undrawn = header.filter(
    (_, k) =>
      k > 0 &&
      !drawn.y.includes(k) &&
      k !== drawn.series &&
      // A scale's fourth and fifth column say how a segment looks.
      !(type === "scale" && k < 5),
  );
  if (undrawn.length)
    warnings.push(
      `Column${undrawn.length === 1 ? "" : "s"} ${undrawn.map((n) => `"${n}"`).join(", ")}: kept in the data, not drawn, as before.`,
    );
  const keys = columnKeys(header);
  const labelOf = new Map(
    head.series
      .filter((entry) => entry.label !== null)
      .map((entry) => [entry.key, entry.label]),
  );
  const columns = header.map((name, k) => ({
    key: keys[k],
    label: (k > 0 && labelOf.get(name)) || name,
    type:
      k === 0 ? xType : numeric[k] && k !== drawn.series ? "number" : "text",
    // The old chart wrote 1,234, a scale 1234, as a chart asset does until a column says otherwise.
    ...(type !== "scale" &&
    drawn.y.includes(k) &&
    numbers[k].some((row) => Math.abs(csvNumber(row[k])) >= 1000)
      ? { format: { style: "grouped" } }
      : {}),
  }));
  return {
    data: {
      columns,
      rows: ordered.map((row) =>
        row.map((cell, k) =>
          columns[k].type === "number"
            ? cell === ""
              ? null
              : csvNumber(cell)
            : cell,
        ),
      ),
    },
    encoding: {
      x: keys[0],
      y: drawn.y.length === 1 ? keys[drawn.y[0]] : drawn.y.map((k) => keys[k]),
      ...(drawn.series === undefined ? {} : { series: keys[drawn.series] }),
    },
    header,
    yPlaces: drawn.y,
    warnings,
  };
}

/** The new form of an old type and the settings that go with it, or `{ refuse }`. */
function formOf(type, head, table) {
  const several = table.yPlaces.length > 1;
  const lying = head.orientation === "horizontal";
  const { stacking } = head;
  const negative = () =>
    table.data.rows.some((row) => table.yPlaces.some((k) => row[k] < 0));
  if (type === "area") {
    if (stacking === "percent")
      return negative()
        ? { refuse: "negativeShares" }
        : { form: "stacked-area", shares: true };
    // The old area knew no middle line: it stacked whatever asked for a stack.
    return { form: stacking !== "none" && several ? "stacked-area" : "area" };
  }
  if (type === "bar" || type === "diverging-bar") {
    const middle = stacking === "diverging" && several;
    if (middle)
      return negative()
        ? { refuse: "negativeMiddle" }
        : {
            form: "stacked-bars",
            middle,
            // The old diverging bar always laid its stacks down.
            lying: lying || type === "diverging-bar",
          };
    if (type === "bar" && stacking === "percent")
      return negative()
        ? { refuse: "negativeShares" }
        : { form: "stacked-bars", shares: true, lying };
    // A column has a form for each direction.
    if (!several) return { form: lying ? "bars" : "columns" };
    const stacked = type === "bar" && stacking === "stacked";
    return { form: stacked ? "stacked-bars" : "grouped-bars", lying };
  }
  if (type === "waterfall") return { form: "waterfall", lying };
  if (type === "pie" && head.donut === true) return { form: "donut" };
  return { form: TYPE_FORMS[type] };
}

/** Columns beyond this many periods are too thin to read; a line is drawn instead. */
const MOST_COLUMNS = 30;

/**
 * The drawings of an old chart with two value axes (owner decision 2026-12-17): one per measure,
 * above each other, each with its own value axis; from four measures on two stand side by side.
 * The measure of the second axis (`y2`, else the last one) is a line and the others are columns.
 * Where the periods are many, or dates stand unevenly, columns would not stand over the points of
 * the line, so every measure is a line.
 */
function measureParts(head, table) {
  const named = table.yPlaces.find((k) => table.header[k] === head.y2);
  const line = named ?? table.yPlaces.at(-1);
  const { columns, rows } = table.data;
  const even =
    columns[0].type !== "date" ||
    evenlySpaced(momentsOf(rows.map((row) => row[0])));
  const asColumns = even && rows.length <= MOST_COLUMNS;
  const first = table.yPlaces.filter((k) => k !== line);
  const places = [...first, line];
  return {
    parts: places.map((k, index) => ({
      id: `measure-${index + 1}`,
      kind: "chart",
      width: places.length > 3 ? "half" : "full",
      height: "short",
      ...(asColumns && k !== line ? { form: "columns" } : {}),
      series: columns[k].key,
    })),
    first,
    lines: asColumns ? [line] : places,
  };
}

/**
 * What an old scale drew beside its segments, in the chart format's words: `marks` (a line per
 * marker, the bracket as a range, the stop as the last line), `design` as `[path, value]` pairs,
 * `refusals` as `[key, detail]` pairs and `left`, the settings that changed nothing.
 */
function scaleParts(head, table) {
  const { markers, ticks, bracket, stop, shortenAfter } = head.scale;
  const { columns, rows } = table.data;
  const refusals = [];
  const left = [];
  const bare = (text) => text.replace(/\s+/g, "").toLowerCase();
  /** A label without the number, which the new scale writes itself. */
  const words = ({ at, label }) =>
    label === null || bare(label) === bare(`${at}${head.unit ?? ""}`)
      ? null
      : label;
  const line = (id, value, label) => {
    if (label !== null && label.length > CHART_LIMITS.label)
      refusals.push(["tooLong", "the name of a marker"]);
    return {
      id,
      kind: "reference-line",
      value,
      ...(label === null ? {} : { label }),
    };
  };
  const marks = markers.map((marker, index) => {
    const said = [words(marker), marker.callout].filter(
      (part) => part !== null,
    );
    return line(`marker-${index + 1}`, marker.at, said.join(": ") || null);
  });
  if (bracket) {
    if (bracket.label !== null && bracket.label.length > CHART_LIMITS.label)
      refusals.push(["tooLong", "the name of the bracket"]);
    marks.push({
      id: "bracket",
      kind: "range",
      axis: "y",
      from: bracket.from,
      to: bracket.to,
      ...(bracket.label === null ? {} : { label: bracket.label }),
    });
  }
  const design = [];
  if (stop) {
    if (markers.some(({ at }) => at > stop.at)) refusals.push(["pastStop"]);
    if (stop.callout !== null) left.push("head.stop");
    marks.push(line("stop", stop.at, words(stop)));
    design.push(["limit", true]);
  }
  const high = Math.max(
    stop?.at ?? 0,
    ...rows.filter((row) => row[1] < row[2]).map((row) => row[2]),
  );
  if (shortenAfter !== null)
    if (shortenAfter > 0 && shortenAfter < high)
      design.push(["axes.y.shortenAfter", shortenAfter]);
    else left.push("head.break");
  if (ticks.length) {
    const labels = ticks.map((tick) => {
      const label = words(tick);
      return label === null ? `${tick.at}` : `${tick.at} = ${label}`;
    });
    if (ticks.some(({ label }) => label?.includes(";")))
      refusals.push(["axisLabels"]);
    else design.push(["axes.y.labels", labels.join("; ")]);
  }
  if (rows.some((row) => String(row[3] ?? "").trim() !== ""))
    design.push(["tone.key", columns[3].key]);
  if (rows.some((row) => String(row[4] ?? "").trim() === "hatch"))
    design.push(["stripes.key", columns[4].key]);
  return { marks, design, refusals, left };
}

/**
 * The chart asset an old chart would become. `input`: `{ type, title, fallbackTitle, body,
 * hasHead }` with `body` the chart's text (head and CSV). Returns `{ targetForm, asset, reason,
 * refusals, diagnostics, unknownKeys, warnings }`.
 *
 * A chart whose words, numbers or marks the new chart could not show does not convert: `asset` is
 * null, `refusals` holds every `{ reason, detail }` found (`reason` a sentence of `REFUSALS`) and
 * `reason` is the first. `unknownKeys` names the settings a converted chart leaves out: those that
 * only changed its look, and those the old drawing ignored.
 */
export function convertOldChart({
  type,
  title = null,
  fallbackTitle = "Chart",
  body,
  hasHead = true,
}) {
  // An empty title was drawn as none.
  if (title === "") title = null;
  const left = new Set();
  const warnings = [];
  const refusals = [];
  const refuse = (key, detail = null) => {
    const reason = REFUSALS[key];
    if (!refusals.some((r) => r.reason === reason && r.detail === detail))
      refusals.push({ reason, detail });
  };
  const result = (fields = {}) => ({
    targetForm: null,
    asset: null,
    reason: refusals[0]?.reason ?? null,
    refusals,
    diagnostics: [],
    ...fields,
    unknownKeys: [...left].sort(),
    warnings,
  });
  if (typeof type !== "string" || !BLOCK_CHART_TYPES.includes(type)) {
    if (type === undefined || type === null) refuse("noType");
    else refuse("badType", String(type));
    return result();
  }
  if (TYPE_FORMS[type] === null) {
    refuse(type);
    return result();
  }
  const split = hasHead
    ? splitChartBody(body)
    : { head: null, csv: body, headRange: null };
  const read = parseChartHead(split.head, { readYaml: safeYaml });
  if (read.head === null) {
    refuse("head");
    return result({ diagnostics: read.problems });
  }
  const head = readOldHead(type, read.head, (name) => left.add(name));
  const table = tableOf(type, split.csv, head);
  if (table.refuse) {
    refuse(table.refuse, table.detail);
    return result();
  }
  warnings.push(...table.warnings);
  const {
    form = null,
    shares = false,
    middle = false,
    lying = false,
    refuse: noForm,
  } = formOf(type, head, table);
  if (noForm) {
    refuse(noForm);
    return result();
  }

  const faceted =
    head.facetBy !== null && head.multiples && OLD_FACETS.has(type);
  // The panels of one chart repeat the same names.
  if (!EVERY_ROW.has(type) && !faceted) {
    const at = [table.encoding.x, table.encoding.series].map((key) =>
      table.data.columns.findIndex((column) => column.key === key),
    );
    const names = table.data.rows.map((row) =>
      JSON.stringify(at.map((index) => row[index] ?? null)),
    );
    const repeated = names.length - new Set(names).size;
    // Two rows of one name are two bars, slices or points; two of one date have one place.
    const named =
      table.data.columns[at[0]].type === "text" && drawsNamesAgain(form);
    if (repeated && !named)
      refuse("repeatedNames", `${repeated} of ${names.length}`);
  }

  // Settings that say what is drawn, and that the new form has no word for.
  if (head.hero !== null) {
    if (type === "bar" && table.data.rows.some((row) => row[0] === head.hero))
      refuse("hero", head.hero);
    else left.add("head.hero");
  }
  if (head.facetBy !== null) {
    if (faceted) refuse("facets", head.facetBy);
    else left.add("head.facet");
  }
  if (head.annotations.length) {
    if (OLD_MARKS.has(type)) refuse("annotations");
    else left.add("head.annotations");
  }
  if (head.analytics.length) refuse("analytics");
  // One measure needs one drawing; several of a chart with two value axes get one each.
  const measures =
    type === "dual-axis" && table.yPlaces.length > 1
      ? measureParts(head, table)
      : null;
  if (measures && measures.parts.length > CHART_LIMITS.parts)
    refuse("measures", String(measures.parts.length));
  const second =
    measures && table.yPlaces.some((k) => table.header[k] === head.y2);
  if (head.y2 !== null && type !== "dumbbell" && !second) left.add("head.y2");
  if (head.group !== null && !table.encoding.series) left.add("head.group");
  if (head.donut !== null && type !== "pie" && type !== "donut")
    left.add("head.donut");
  if (head.stacking !== "none" && type !== "bar" && type !== "area" && !middle)
    left.add("head.direction.stacking");
  if (
    head.orientation === "horizontal" &&
    !["bar", "diverging-bar", "funnel", "dumbbell", "waterfall"].includes(type)
  )
    left.add("head.direction.orientation");

  if (title !== null && title.length > CHART_LIMITS.label)
    refuse("tooLong", "the title");
  const chart = {
    chart: 1,
    title: (title ?? fallbackTitle).slice(0, CHART_LIMITS.label),
    form,
    data: table.data,
    encoding: table.encoding,
  };
  if (title === null)
    warnings.push(
      `The chart has no title; the asset is named "${chart.title}".`,
    );
  if (head.unit !== null) {
    if ((type === "area" && shares) || type === "scale") {
      if (head.unit.length > CHART_LIMITS.label) refuse("tooLong", "the unit");
      for (const k of table.yPlaces)
        table.data.columns[k].unit = head.unit.trim();
    } else left.add("head.unit");
  }

  // Text around the chart: the old figure drew its title, dek, source and method itself.
  const text = {};
  for (const [slot, value, name] of [
    ["headline", title, "the title"],
    ["subheader", head.dek, "the dek"],
    ["note", head.method, "the method"],
    ["source", head.source, "the source"],
    ["description", head.description, "the description"],
  ]) {
    if (textOf(value) === null) continue;
    if (value.length > CHART_LIMITS.text) refuse("tooLong", name);
    if (slot !== "source" && placeholdersIn(value).length)
      refuse("placeholder", name);
    text[slot] = { text: value };
  }
  if (Object.keys(text).length) chart.text = text;

  // Marks: reference lines and notes.
  const marks = [];
  const drawnMarks = markKinds(form);
  for (const [index, line] of head.references.entries()) {
    if (!OLD_MARKS.has(type)) {
      left.add("head.reference");
      continue;
    }
    if (!drawnMarks.includes("reference-line")) {
      refuse("markOnForm", "head.reference");
      continue;
    }
    // The old bars of 100 % ran from 0 to 1, the old areas were given in percent.
    const value =
      shares && type === "bar"
        ? Number((line.value * 100).toPrecision(12))
        : line.value;
    if (shares && (value < 0 || value > 100))
      refuse("shareLine", String(line.value));
    if (line.label !== null && line.label.length > CHART_LIMITS.label)
      refuse("tooLong", "the name of a reference line");
    marks.push({
      id: `reference-${index + 1}`,
      kind: "reference-line",
      value,
      ...(line.label === null ? {} : { label: line.label }),
    });
  }
  for (const [index, note] of head.notes.entries()) {
    const place = table.header.indexOf(note.series ?? table.header[1]);
    const row = table.data.rows.find((r) => String(r[0]) === note.category);
    if (
      !OLD_MARKS.has(type) ||
      row === undefined ||
      !table.yPlaces.includes(place) ||
      row[place] === null
    ) {
      left.add("head.notes");
      continue;
    }
    if (!drawnMarks.includes("note")) {
      refuse("markOnForm", "head.notes");
      continue;
    }
    if (note.text.length > CHART_LIMITS.text) refuse("tooLong", "a note");
    marks.push({
      id: `note-${index + 1}`,
      kind: "note",
      at: {
        x: row[0],
        ...(table.yPlaces.length > 1
          ? { series: table.data.columns[place].key }
          : {}),
      },
      text: note.text,
    });
  }
  const scale = head.scale ? scaleParts(head, table) : null;
  if (scale) {
    marks.push(...scale.marks);
    for (const [key, detail] of scale.refusals) refuse(key, detail);
    for (const name of scale.left) left.add(name);
  }
  if (marks.length > CHART_LIMITS.marks) refuse("tooLarge", "marks");
  if (marks.length) chart.marks = marks;
  chart.parts = measures?.parts ?? [{ id: "chart", kind: "chart" }];

  // Design: the settings a design option of the new form reads, with a value it takes.
  const options = designOptionsFor(chart);
  const optionAt = (path) =>
    options.find((item) => item.path.join(".") === path);
  const design = {};
  /** Sets one option; false when the form has none there or does not take the value. */
  const set = (path, value) => {
    const option = optionAt(path);
    if (!option || checkDesignValue(option, value) !== null) return false;
    const keys = path.split(".");
    let here = design;
    for (const key of keys.slice(0, -1)) here = here[key] ??= {};
    here[keys.at(-1)] = value;
    return true;
  };
  for (const [path, value] of scale?.design ?? [])
    if (!set(path, value))
      if (path === "axes.y.labels") refuse("axisLabels");
      else left.add(`head.${path}`);
  if (shares) set("shares", true);
  if (middle) set("diverging", true);
  if (lying) set("orientation", "horizontal");
  // The old line chart had its axis from 0, the new one fits it to the values (owner decision
  // 2026-12-17: a converted line keeps its start). A value below 0 gave the old axis its own start.
  const fromZero = (places) =>
    table.data.rows.some((row) => places.some((k) => row[k] !== null)) &&
    table.data.rows.every((row) =>
      places.every((k) => row[k] === null || row[k] >= 0),
    );
  if (
    OLD_LINES.has(type) &&
    (measures
      ? measures.lines.some((k) => fromZero([k]))
      : fromZero(table.yPlaces))
  )
    set("axes.y.zero", true);
  if (shares && type === "area") {
    // The old chart of 100 % always joined its values with straight lines.
    set("curve", "linear");
    if (head.curve !== null && head.curve !== "linear") left.add("head.curve");
  } else if (head.curve !== null && !set("curve", head.curve))
    left.add("head.curve");
  for (const [path, value] of [
    ["axes.x.title", head.xTitle],
    ["axes.y.title", head.yTitle],
  ]) {
    if (value === null) continue;
    if (measures && path === "axes.y.title") {
      // It names the first axis: each drawing of that axis carries it in its own name.
      for (const k of measures.first) {
        const column = table.data.columns[k];
        if (column.label === value) continue;
        column.label = `${column.label} (${value})`;
        if (column.label.length > CHART_LIMITS.label)
          refuse("tooLong", "an axis title");
      }
      continue;
    }
    if (set(path, value)) continue;
    if (optionAt(path)) refuse("tooLong", "an axis title");
    else left.add(`head.${path}`);
  }
  if (!head.showLegend && !set("legend", false)) left.add("head.legend.show");
  // The old key named an only series too; the new drawing does so on request.
  if (
    head.showLegend &&
    table.yPlaces.length === 1 &&
    ONE_NAMED.has(type) &&
    !set("legend", true)
  )
    left.add("head.legend.show");
  if (head.half !== null && !(head.half && set("half", true)))
    left.add("head.half");
  // A dumbbell of kind change was drawn as arrows.
  const arrows = type === "dumbbell" && head.kind === "change";
  if (head.kind !== null && !arrows) left.add("head.kind");
  const variant = head.variant ?? (arrows ? "arrow" : null);
  if (variant !== null && !set("variant", variant)) left.add("head.variant");
  if (head.sort !== null && !set("sort", head.sort)) left.add("head.sort");
  if (type === "funnel" && head.orientation === "horizontal")
    set("orientation", "horizontal");
  // The old chart with two value axes left its gaps open, whatever this setting said.
  if (head.nulls !== null && (shares || measures || !set("nulls", head.nulls)))
    left.add("head.nulls");
  // Value labels: the old bars wrote them per series, the new ones on every bar of the chart.
  const names = table.yPlaces.map((k) => table.header[k]);
  const labelled = head.series.filter(
    (entry) => (entry.labels ?? "none") !== "none" && names.includes(entry.key),
  );
  if (type === "diverging-bar" && !middle) {
    // The old chart wrote the value at every bar, whatever its settings said.
    set("labels.values", { placement: "all" });
    if (labelled.length) left.add("head.series.labels");
  } else if (labelled.length) {
    const bars = type === "bar";
    // The old chart with two value axes wrote no values, whatever its settings said.
    if (
      type === "dual-axis" ||
      !set("labels.values", { placement: bars ? "all" : "last" })
    )
      left.add("head.series.labels");
    else if (
      bars &&
      (labelled.length < names.length ||
        labelled.some((entry) => entry.labels === "inside"))
    )
      left.add("head.series.labels");
  }
  if (Object.keys(design).length) chart.design = design;

  if (refusals.length) return result({ targetForm: form });
  const diagnostics = validateChart(chart);
  if (diagnostics.length) {
    refuse(
      diagnostics.every((d) => d.code === "capacity-exceeded")
        ? "tooLarge"
        : "format",
    );
    return result({ targetForm: form, diagnostics });
  }
  const asset = serializeChart(normalizeChart(chart));
  const loaded = loadChart(asset);
  if (loaded.diagnostics.length) {
    refuse("readBack");
    return result({ targetForm: form, diagnostics: loaded.diagnostics });
  }
  return result({ targetForm: form, asset });
}

/** The result of a chart whose stored text cannot be read as a chart at all. */
const unreadable = (key, diagnostics) => ({
  targetForm: null,
  asset: null,
  reason: REFUSALS[key],
  refusals: [{ reason: REFUSALS[key], detail: null }],
  diagnostics,
  unknownKeys: [],
  warnings: [],
});

/** The attributes of a parsed Markdown directive, decoded. */
const decoded = (directive) =>
  Object.fromEntries(
    Object.entries(directive.attributes).map(([key, value]) => [
      key,
      decodeDirectiveValue(value),
    ]),
  );

/** An attribute as written in `text` (`key="value"`), from the grammar's ranges. */
function writtenAttribute(text, ranges) {
  const [from] = ranges.key;
  let end = ranges.value ? ranges.value[1] : ranges.key[1];
  if (ranges.value && ['"', "'"].includes(text[ranges.value[0] - 1])) end++;
  return text.slice(from, end);
}

function chartAssetPlacement(id, attributes) {
  return `::chart-asset{${[`ref="ws/${id}"`, ...attributes].join(" ")}}`;
}

/**
 * The charts of one Markdown document (`kind: doc`). `blocks`: the chart blocks of its Blocks
 * folder, `[{ id, title, definition }]` with `definition` the block revision's YAML text.
 */
function inventoryDocument(text, blocks, documentTitle, chartId, withDrawing) {
  const bodyStart = documentBodyStart(text);
  const parsed = parseDocumentBody(text, bodyStart);
  const lines = lineIndex(text);
  const fallback = (n) =>
    documentTitle ? `${documentTitle}, chart ${n}` : `Chart ${n}`;
  const charts = [];
  const replacements = [];
  const errorsIn = (range) =>
    parsed.diagnostics.filter(
      (d) =>
        d.severity === "error" &&
        d.range &&
        d.range[0] >= range[0] &&
        d.range[1] <= range[1],
    );
  const headErrors = chartHeadDiagnostics(text, parsed, {
    readYaml: safeYaml,
  }).filter((d) => d.severity === "error");

  for (const directive of parsed.directives) {
    if (directive.name !== "chart" || !directive.container) continue;
    const n = charts.length + 1;
    const id = chartId(n);
    const attributes = decoded(directive);
    const grammar = [
      ...errorsIn(directive.headRange),
      ...headErrors.filter(
        (d) =>
          d.range &&
          d.range[0] >= directive.range[0] &&
          d.range[1] <= directive.range[1],
      ),
    ];
    const entry = {
      index: n,
      form: "inline",
      startLine: lines.lineOf(directive.range[0]),
      endLine: lines.lineOf(
        Math.max(directive.range[0], directive.range[1] - 1),
      ),
      internal: directive.internal,
      type: attributes.type ?? null,
      // What the threads on this chart point at.
      commentAnchor: attributes.id ?? null,
      source: null,
    };
    let converted;
    if (grammar.length) converted = unreadable("grammar", grammar);
    else {
      const body = directive.bodyRange
        ? text.slice(directive.bodyRange[0], directive.bodyRange[1])
        : "";
      entry.source = sourceOf({
        name: attributes.id,
        title: attributes.title,
        content: writtenContent(attributes, body),
      });
      if (withDrawing) entry.drawing = { attributes, body };
      converted = convertOldChart({
        type: attributes.type,
        title: attributes.title ?? null,
        fallbackTitle: fallback(n),
        body,
      });
      for (const key of Object.keys(attributes))
        if (!["type", "title", "id", ...PLACEMENT_KEYS].includes(key))
          converted.unknownKeys.push(`attribute.${key}`);
      converted.unknownKeys.sort();
      // The body's own errors (a CSV value that is no number) do not stop the old drawing,
      // so they do not stop the conversion either; they are named.
      if (directive.bodyRange)
        for (const error of errorsIn(directive.bodyRange))
          converted.warnings.push(
            `Line ${lines.lineOf(error.range[0])} has an error in the stored document: ${error.message}`,
          );
      if (attributes.id !== undefined)
        converted.warnings.push(
          "Comments on this chart move to the placed chart when it converts.",
        );
    }
    const placement = converted.asset
      ? chartAssetPlacement(
          id,
          PLACEMENT_KEYS.filter((key) => directive.attributeRanges[key]).map(
            (key) => writtenAttribute(text, directive.attributeRanges[key]),
          ),
        )
      : null;
    if (placement)
      replacements.push({ index: n, range: directive.range, text: placement });
    charts.push({
      ...entry,
      ...converted,
      chartId: converted.asset ? id : null,
      placements: placement
        ? [
            {
              startLine: entry.startLine,
              endLine: entry.endLine,
              text: placement,
            },
          ]
        : [],
    });
  }

  // Chart blocks: one chart each, placed wherever the body references it.
  const uses = new Map();
  parsed.directives.forEach((directive) => {
    if (directive.name !== "block" || directive.ref?.form !== "blk") return;
    const list = uses.get(directive.ref.blockId) ?? [];
    list.push(directive);
    uses.set(directive.ref.blockId, list);
  });
  for (const block of blocks) {
    const n = charts.length + 1;
    const id = chartId(n);
    const references = uses.get(block.id) ?? [];
    const checked = validateBlockDefinition("chart", block.definition);
    let source = null;
    let converted;
    let type = null;
    let drawing = null;
    let placementAttributes = [];
    if (!checked.ok) converted = unreadable("block", checked.problems);
    else {
      const definition = checked.definition;
      type = definition.type;
      source = sourceOf({
        title: definition.title,
        content: ["block", block.definition],
      });
      const inline = parseDocumentBody(checked.markdown, 0).directives[0];
      const body = checked.markdown.slice(
        inline.bodyRange[0],
        inline.bodyRange[1],
      );
      if (withDrawing) drawing = { attributes: decoded(inline), body };
      converted = convertOldChart({
        type,
        title: definition.title ?? null,
        fallbackTitle: block.title || fallback(n),
        body,
      });
      const untitled = converted.warnings.findIndex((warning) =>
        warning.startsWith("The chart has no title"),
      );
      if (untitled !== -1)
        converted.warnings[untitled] =
          `The block's chart has no title; the asset is named after the block, "${block.title}".`;
      if (definition.height !== undefined)
        converted.unknownKeys.push("definition.height");
      converted.unknownKeys.sort();
      placementAttributes = PLACEMENT_KEYS.filter(
        (key) => definition[key] !== undefined,
      ).map((key) => `${key}=${quoteValue(definition[key])}`);
    }
    const placements = converted.asset
      ? references.map((directive) => {
          const internal = directive.attributeRanges.internal
            ? [writtenAttribute(text, directive.attributeRanges.internal)]
            : [];
          const textOf = chartAssetPlacement(id, [
            ...placementAttributes,
            ...internal,
          ]);
          replacements.push({ index: n, range: directive.range, text: textOf });
          return {
            startLine: lines.lineOf(directive.range[0]),
            endLine: lines.lineOf(
              Math.max(directive.range[0], directive.range[1] - 1),
            ),
            text: textOf,
          };
        })
      : [];
    if (references.length === 0)
      converted.warnings.push(
        "The document's current text does not place this block; the chart converts without a placement.",
      );
    charts.push({
      index: n,
      form: "block",
      startLine: references.length
        ? lines.lineOf(references[0].range[0])
        : null,
      endLine: references.length
        ? lines.lineOf(Math.max(0, references.at(-1).range[1] - 1))
        : null,
      internal: references.some((r) => r.internal),
      block: {
        id: block.id,
        title: block.title,
        references: references.length,
      },
      type,
      source,
      ...(drawing ? { drawing } : {}),
      ...converted,
      chartId: converted.asset ? id : null,
      placements,
    });
  }

  replacements.sort((a, b) => b.range[0] - a.range[0]);
  let rewritten = text;
  for (const { range, text: replacement } of replacements)
    rewritten =
      rewritten.slice(0, range[0]) + replacement + rewritten.slice(range[1]);
  const problems = [];
  if (replacements.length) {
    // The placements must leave the document as valid as it was.
    const after = parseDocumentBody(rewritten, documentBodyStart(rewritten));
    const count = (list) => {
      const counts = new Map();
      for (const d of list)
        if (d.severity === "error")
          counts.set(d.message, (counts.get(d.message) ?? 0) + 1);
      return counts;
    };
    const before = count(parsed.diagnostics);
    for (const [message, times] of count(after.diagnostics))
      if (times > (before.get(message) ?? 0))
        problems.push({
          code: "placement-check",
          message: `The text with the placements has a new error: ${message}`,
        });
  }
  return {
    charts: numberSources(charts),
    rewritten: replacements.length ? rewritten : null,
    changes: replacements.reverse(),
    problems,
  };
}

/** The charts of one story (`kind: story`): `:::chart` containers on its slides. */
function inventoryStory(text, documentTitle, chartId, withDrawing) {
  const story = parsePresentation(text);
  const lines = text.split("\n");
  const lineStart = [];
  for (let i = 0, offset = 0; i < lines.length; i++) {
    lineStart.push(offset);
    offset += lines[i].length + 1;
  }
  const charts = [];
  const replacements = [];
  for (const slide of story.slides)
    for (const node of walkSlide(slide)) {
      if (node.type !== "directive" || node.name !== "chart") continue;
      const n = charts.length + 1;
      const id = chartId(n);
      const attributes = Object.fromEntries(
        node.attributes.map((a) => [a.key, a.value]),
      );
      const bodyLines = node.children.flatMap((child) =>
        child.type === "text" ? child.lines : [],
      );
      // The closing `:::` is the first such line after the body (a chart holds only text).
      let endLine = bodyLines.length ? bodyLines.at(-1).line : node.line;
      if (node.closed) {
        for (let line = endLine + 1; line <= lines.length; line++)
          if (/^ {0,3}:::[ \t]*\r?$/.test(lines[line - 1])) {
            endLine = line;
            break;
          }
      }
      let source = null;
      let drawing = null;
      let converted;
      if (!node.closed || node.problems.length)
        converted = unreadable(
          node.closed ? "storyAttributes" : "storyOpen",
          node.problems,
        );
      else {
        const body = bodyLines.map((line) => line.text).join("\n");
        source = sourceOf({
          name: node.id,
          title: attributes.title,
          content: writtenContent(attributes, body),
        });
        if (withDrawing) drawing = { attributes, body };
        converted = convertOldChart({
          type: attributes.type,
          title: attributes.title ?? null,
          fallbackTitle: documentTitle
            ? `${documentTitle}, chart ${n}`
            : `Chart ${n}`,
          body,
          hasHead: false,
        });
      }
      let placement = null;
      if (converted.asset) {
        // Every attribute the chart itself does not take stays, as written.
        const kept = [];
        if (node.id !== null) kept.push(`#${node.id}`);
        for (const name of node.classes) kept.push(`.${name}`);
        for (const attribute of node.attributes) {
          if (STORY_CHART_KEYS.has(attribute.key)) continue;
          let end = attribute.valueRange
            ? attribute.valueRange[1]
            : attribute.at + attribute.key.length;
          if (
            attribute.valueRange &&
            ['"', "'"].includes(text[attribute.valueRange[0] - 1])
          )
            end++;
          kept.push(text.slice(attribute.at, end));
        }
        const indent = /^ */.exec(lines[node.line - 1])[0];
        const named = kept.filter((token) => /^[#.]/.test(token));
        const valued = kept.filter((token) => !/^[#.]/.test(token));
        placement = `${indent}::chart-asset{${[...named, `ref="ws/${id}"`, ...valued].join(" ")}}`;
        const from = lineStart[node.line - 1];
        const to =
          lineStart[endLine - 1] + lines[endLine - 1].replace(/\r$/, "").length;
        replacements.push({ index: n, range: [from, to], text: placement });
      }
      charts.push({
        index: n,
        form: "story",
        startLine: node.line,
        endLine,
        internal: false,
        type: attributes.type ?? null,
        source,
        ...(drawing ? { drawing } : {}),
        ...converted,
        chartId: converted.asset ? id : null,
        placements: placement
          ? [{ startLine: node.line, endLine, text: placement.trimStart() }]
          : [],
      });
    }
  replacements.sort((a, b) => b.range[0] - a.range[0]);
  let rewritten = text;
  for (const { range, text: replacement } of replacements)
    rewritten =
      rewritten.slice(0, range[0]) + replacement + rewritten.slice(range[1]);
  const problems = [];
  if (replacements.length) {
    const placed = parsePresentation(rewritten).slides.flatMap((slide) =>
      [...walkSlide(slide)].filter(
        (node) => node.type === "directive" && node.name === "chart-asset",
      ),
    );
    const expected = charts.filter((chart) => chart.asset).length;
    const before = parsePresentation(text).slides.flatMap((slide) =>
      [...walkSlide(slide)].filter(
        (node) => node.type === "directive" && node.name === "chart-asset",
      ),
    ).length;
    if (placed.length !== before + expected)
      problems.push({
        code: "placement-check",
        message: `The story with the placements has ${placed.length - before} chart placements, not ${expected}.`,
      });
  }
  return {
    charts: numberSources(charts),
    rewritten: replacements.length ? rewritten : null,
    changes: replacements.reverse(),
    problems,
  };
}

/**
 * Every old chart of one document. `input`: `{ kind, text, blocks?, documentTitle? }`; `kind`
 * `doc` or `story` (any other kind holds no old chart and gives none); `blocks` the chart
 * blocks of a `doc`'s Blocks folder, `[{ id, title, definition }]`. Returns `{ kind, charts,
 * rewritten, changes, problems }`: `rewritten` the text with every convertible chart replaced by
 * its placement (null when none converts), `changes` those replacements in the order of the text
 * (`[{ index, range, text }]`, positions in the old text, `index` the chart's), `problems` the
 * checks of the new text. `chartId` gives the `n`th chart (from 1) the id its placement names.
 *
 * A chart's `source` is null when its text cannot be read, else `{ name, title, hash,
 * occurrence }` (`sourceOf`); `occurrence` counts the charts of equal content before it.
 *
 * With `withDrawing`, every readable chart also carries `drawing: { attributes, body }`: its
 * decoded attributes and its text, as the old chart block of a document draws them. Only the
 * before-and-after comparison asks for it (`scripts/chart-conversion-compare.mjs`).
 */
export function inventoryCharts({
  kind,
  text,
  blocks = [],
  documentTitle = "",
  chartId = placeholderChartId,
  withDrawing = false,
}) {
  if (typeof text !== "string") throw new TypeError("text is a string.");
  if (!Array.isArray(blocks)) throw new TypeError("blocks is a list.");
  if (kind === "doc")
    return {
      kind,
      ...inventoryDocument(text, blocks, documentTitle, chartId, withDrawing),
    };
  if (kind === "story")
    return {
      kind,
      ...inventoryStory(text, documentTitle, chartId, withDrawing),
    };
  return { kind, charts: [], rewritten: null, changes: [], problems: [] };
}

/**
 * Which of `others` each of `charts` is, as a Map from the chart to the other one: the charts of
 * a private copy and of its original, or of one document at two times. Both lists hold
 * `{ source, blockId }` (`source` as in an inventory, or null: never matched); each other one is
 * taken once, the first of equal ones. In this order: the same block, the same name in the text,
 * the same content at the same place among equal charts, the same content anywhere, and the same
 * own title when each side has one such chart left.
 */
export function matchCharts(charts, others) {
  const found = new Map();
  let left = charts.filter((chart) => chart.source);
  let free = others.filter((other) => other.source);
  const take = (chart, other) => {
    found.set(chart, other);
    left = left.filter((item) => item !== chart);
    free = free.filter((item) => item !== other);
  };
  for (const same of [
    (a, b) => a.blockId !== null && a.blockId === b.blockId,
    (a, b) => a.source.name !== null && a.source.name === b.source.name,
    (a, b) =>
      a.source.hash === b.source.hash &&
      a.source.occurrence === b.source.occurrence,
    (a, b) => a.source.hash === b.source.hash,
  ])
    for (const chart of [...left]) {
      const other = free.find((item) => same(chart, item));
      if (other) take(chart, other);
    }
  const titled = (list, title) =>
    list.filter((item) => item.source.title === title);
  for (const chart of [...left]) {
    const { title } = chart.source;
    if (title === null || titled(left, title).length !== 1) continue;
    const same = titled(free, title);
    if (same.length === 1) take(chart, same[0]);
  }
  return found;
}

/**
 * The stored diagnostics of a text after `changes` (an inventory's): one inside a replaced chart
 * goes with it, one after a replacement moves by its change of length, one without a position
 * stays. Returns `{ diagnostics, valid }`; a revision that was not valid becomes valid only when
 * a replaced chart held its last error.
 */
export function diagnosticsAfter(diagnostics, valid, changes) {
  let droppedError = false;
  const kept = [];
  for (const diagnostic of diagnostics ?? []) {
    const range = diagnostic?.range;
    if (!Array.isArray(range) || range.length !== 2) {
      kept.push(diagnostic);
      continue;
    }
    if (changes.some((c) => range[0] >= c.range[0] && range[0] < c.range[1])) {
      droppedError ||= diagnostic.severity === "error";
      continue;
    }
    const moved = (offset) =>
      changes.reduce(
        (at, c) =>
          c.range[1] <= offset
            ? at + c.text.length - (c.range[1] - c.range[0])
            : at,
        offset,
      );
    const from = moved(range[0]);
    kept.push({
      ...diagnostic,
      range: [from, Math.max(from, moved(range[1]))],
    });
  }
  return {
    diagnostics: kept,
    valid:
      valid ||
      (droppedError && !kept.some((item) => item?.severity === "error")),
  };
}

/**
 * Totals over many documents' inventories (`[{ charts }]`): charts by form, by old type, by
 * new form, by unknown key (charts naming it), convertible or not, and by refusal (a chart
 * refused for two reasons counts under both).
 */
export function summarizeInventories(inventories) {
  const totals = {
    documents: 0,
    documentsWithCharts: 0,
    charts: 0,
    convertible: 0,
    notConvertible: 0,
    byForm: {},
    byType: {},
    byTargetForm: {},
    byUnknownKey: {},
    byReason: {},
    placementProblems: 0,
  };
  const bump = (map, key) => {
    map[key] = (map[key] ?? 0) + 1;
  };
  for (const inventory of inventories) {
    totals.documents++;
    if (inventory.charts.length) totals.documentsWithCharts++;
    totals.placementProblems += inventory.problems.length;
    for (const chart of inventory.charts) {
      totals.charts++;
      bump(totals.byForm, chart.form);
      bump(totals.byType, chart.type ?? "(none)");
      if (chart.asset) {
        totals.convertible++;
        bump(totals.byTargetForm, chart.targetForm);
      } else {
        totals.notConvertible++;
        for (const reason of new Set(chart.refusals.map((r) => r.reason)))
          bump(totals.byReason, reason);
      }
      for (const key of chart.unknownKeys) bump(totals.byUnknownKey, key);
    }
  }
  const sorted = (map) =>
    Object.fromEntries(
      Object.entries(map).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
    );
  for (const key of [
    "byForm",
    "byType",
    "byTargetForm",
    "byUnknownKey",
    "byReason",
  ])
    totals[key] = sorted(totals[key]);
  return totals;
}
