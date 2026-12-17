/**
 * DG-555: the drawing options a chart's `design` may set, and which forms read them.
 *
 * `design` holds plain option values handed to the chart library's general drawing
 * (docs/chart-format.md, "design"). This catalogue is the allow list: each entry names a field
 * of the library's chart spec (`ChartSpec` of @elabs-ai/components-charts), the library types
 * (`draws`) that read it, how the editor offers it, and whether it sits behind "More". The
 * sheet hands the drawing only the values an entry allows for the chart's form
 * (`designSpec`), so an option the form cannot honour, or a key this list does not hold,
 * stays in the text and draws nothing. The options the library has and this list leaves out
 * are listed, with the reason, in the DG-555 log (2026-12-06).
 *
 * A `column` option names a data column by its key (`colorBy: { key: region }`): the editor
 * offers the columns of the types it takes, and `designSpec` hands the library the field the
 * sheet puts that column's values under on every row (`designColumnField`), so the option
 * draws the column the author picked. The columns that draw the chart itself (category,
 * values, series) are the chart's `encoding`, set with `setEncoding`, not options here.
 *
 * React free, no DOM. Exports: `DESIGN_OPTIONS`, `designOptionsFor(chart)`, `designSpec(chart)`,
 * `designColumns(chart)`, `designColumnField(key)`, `designColumnChoices(chart, option)`,
 * `designValue(chart, option)`, `linesFromZero(chart)`, `scaleDesign(chart)`,
 * `designChoice(option, value)`, `checkDesignValue(option, value, chart?)`. The edit that
 * writes a value is `setDesign` in chart-edit.mjs.
 */
import { chartForm } from "../spec/chart-schema.mjs";
import { asksForShares } from "../spec/chart-shares.mjs";

/** Library types with a value axis and a category or time axis. */
const AXES = Object.freeze([
  "line",
  "area",
  "bar",
  "scatter",
  "candlestick",
  "waterfall",
  "dumbbell",
  "histogram",
  "box",
  "strip",
  "bump",
]);
/** Every type the general drawing takes (chart-sheet-model.mjs, AUTO_TYPES). */
const ALL = Object.freeze([
  ...AXES.filter((type) => type !== "line"),
  "pie",
  "radar",
  "funnel",
  "heatmap",
  "calendar",
  "unit",
  "treemap",
  "stream",
  "choropleth",
]);
/** Types that draw their own key in the drawing and never read `legend`. */
const OWN_KEY = new Set(["heatmap", "calendar", "choropleth", "unit"]);

/** "Automatic": the option is left out of `design`, and the library decides. */
const AUTO = Object.freeze({
  id: "auto",
  label: "Automatic",
  value: undefined,
});
const choice = (id, label, value = id) => ({ id, label, value });

/**
 * One option: `path` in `design` (and in the library's spec), `label` (the inspector's name, and
 * what the search finds), `kind` (`choice`, `switch`, `number`, `text`), `choices` for a
 * choice, `decimals` (a `number` that need not be whole), `draws` (the library types that read
 * it), `more` (behind the "More" disclosure), `except` (forms of those types that do not read it), `only` (the forms that read it, where
 * the type alone does not say), `time` (read only when the x column
 * holds dates), `help` (a line under the field). A
 * `column` option names the column types it takes (`columns`) and may add fields beside the
 * key from the column picked (`beside`); `needs` names an option path that must hold a value
 * before the option is read (a comparison's label needs a comparison). `axis` (`value` or
 * `category`) marks an option of one axis: selecting that axis shows it on its own.
 */
export const DESIGN_OPTIONS = Object.freeze(
  [
    {
      id: "value-format",
      path: ["valueFormat"],
      label: "Number format",
      kind: "choice",
      choices: [
        AUTO,
        choice("compact", "Short (1.2k)"),
        choice("number", "Every digit"),
        choice("percent", "Percent"),
        choice("currency", "Currency"),
      ],
      draws: ALL,
    },
    {
      id: "currency",
      path: ["currency"],
      label: "Currency code",
      kind: "text",
      help: "Three letters, like EUR or USD. Read with the Currency number format.",
      draws: ALL,
      more: true,
    },
    {
      id: "legend",
      path: ["legend"],
      label: "Legend",
      kind: "choice",
      choices: [
        AUTO,
        choice("show", "Show", true),
        choice("hide", "Hide", false),
      ],
      // A line has its name at its end, not in a key; the setting shows or hides it there.
      draws: ["line", ...ALL.filter((type) => !OWN_KEY.has(type))],
    },
    {
      id: "curve",
      path: ["curve"],
      label: "Line shape",
      kind: "choice",
      choices: [
        AUTO,
        choice("linear", "Straight"),
        choice("monotone", "Smooth"),
        choice("step", "Steps"),
      ],
      draws: ["line", "area", "stream"],
    },
    {
      id: "nulls",
      path: ["nulls"],
      label: "Missing values",
      kind: "choice",
      choices: [
        AUTO,
        choice("gap", "Leave a gap"),
        choice("zero", "Draw as zero"),
        choice("connect", "Join across"),
      ],
      draws: ["line", "area", "stream"],
      more: true,
    },
    {
      id: "series-labels",
      path: ["labels", "series"],
      label: "Series names",
      kind: "choice",
      choices: [
        AUTO,
        choice("end", "At the line ends"),
        choice("key", "In a key"),
        choice("none", "None"),
      ],
      draws: ["area", "stream", "bump"],
      more: true,
    },
    {
      id: "value-labels",
      path: ["labels", "values"],
      label: "Values on the chart",
      kind: "choice",
      choices: [
        AUTO,
        choice("last", "Last", { placement: "last" }),
        choice("peaks", "Peaks", { placement: "peaks" }),
        choice("first", "First", { placement: "first" }),
        choice("all", "Every value", { placement: "all" }),
      ],
      draws: ["bar", "area", "line"],
    },
    {
      id: "stack-shares",
      path: ["shares"],
      label: "Shares of 100 %",
      kind: "switch",
      help: "Every stack fills the height, so its parts can be compared. The data keeps the amounts.",
      draws: ["area", "bar"],
      only: ["stacked-area", "stacked-bars"],
    },
    {
      id: "stack-middle",
      path: ["diverging"],
      label: "From a middle line",
      kind: "switch",
      help: "The first half of the series grows to one side of the line and the rest to the other, as survey answers are drawn.",
      draws: ["bar"],
      only: ["stacked-bars"],
    },
    {
      id: "bar-direction",
      path: ["orientation"],
      label: "Direction",
      kind: "choice",
      choices: [
        AUTO,
        choice("vertical", "Standing"),
        choice("horizontal", "Lying"),
      ],
      // One series has a form for each direction: columns stand and bars lie.
      draws: ["bar", "waterfall"],
      only: ["grouped-bars", "stacked-bars", "waterfall"],
    },
    {
      id: "value-axis-title",
      axis: "value",
      path: ["axes", "y", "title"],
      label: "Value axis title",
      kind: "text",
      draws: AXES,
    },
    {
      id: "category-axis-title",
      axis: "category",
      path: ["axes", "x", "title"],
      label: "Category axis title",
      kind: "text",
      draws: AXES,
      more: true,
    },
    {
      id: "value-scale",
      axis: "value",
      path: ["axes", "y", "scale"],
      label: "Value scale",
      kind: "choice",
      choices: [
        AUTO,
        choice("linear", "Linear"),
        choice("log", "Logarithmic"),
        choice("sqrt", "Square root"),
      ],
      help: "A bar axis always starts at zero, so bars stay linear.",
      draws: ["area", "scatter", "candlestick", "box", "strip"],
      // A stack adds its values up, which only a linear axis can show.
      except: ["stacked-area"],
      more: true,
    },
    {
      id: "line-zero",
      axis: "value",
      path: ["axes", "y", "zero"],
      label: "Start at zero",
      kind: "switch",
      help: "The value axis holds 0, also where the lines stay far from it. Without it the axis fits the values.",
      // Bars and areas have 0 on their axis already.
      draws: ["line"],
    },
    {
      id: "grid",
      axis: "value",
      path: ["axes", "y", "gridMode"],
      label: "Grid lines",
      kind: "choice",
      choices: [
        AUTO,
        choice("lines", "Lines"),
        choice("ticks", "Ticks only"),
        choice("off", "None"),
      ],
      draws: AXES,
      more: true,
    },
    {
      id: "date-format",
      axis: "category",
      path: ["dateFormat"],
      label: "Date labels",
      kind: "choice",
      choices: [
        AUTO,
        choice("year", "Year"),
        choice("month", "Month"),
        choice("day", "Day"),
        choice("weekday", "Weekday"),
        choice("hour", "Hour"),
      ],
      // Not bars: a bar axis writes its x values as they are.
      draws: ["area", "stream", "candlestick", "bump", "scatter"],
      time: true,
      more: true,
    },
    {
      id: "bar-order",
      path: ["sort"],
      label: "Bar order",
      kind: "choice",
      choices: [
        AUTO,
        choice("none", "As in the data"),
        choice("desc", "Largest first"),
        choice("asc", "Smallest first"),
      ],
      draws: ["bar"],
    },
    {
      id: "slice-order",
      path: ["sort"],
      label: "Slice order",
      kind: "choice",
      choices: [
        AUTO,
        choice("none", "As in the data"),
        choice("desc", "Largest first"),
      ],
      draws: ["pie"],
    },
    {
      id: "half",
      path: ["half"],
      label: "Half circle",
      kind: "switch",
      draws: ["pie"],
      more: true,
    },
    {
      id: "slices-kept",
      path: ["groupSmall", "max"],
      label: "Slices before Other",
      kind: "number",
      help: "The largest slices kept; the rest are drawn as one slice, Other.",
      min: 1,
      max: 12,
      draws: ["pie"],
      more: true,
    },
    {
      id: "trend",
      path: ["trend"],
      label: "Trend line",
      kind: "choice",
      choices: [
        AUTO,
        choice("linear", "Straight"),
        choice("log", "Logarithmic"),
      ],
      draws: ["scatter"],
    },
    {
      id: "row-style",
      path: ["variant"],
      label: "Row style",
      kind: "choice",
      choices: [
        AUTO,
        choice("dumbbell", "Dumbbell"),
        choice("slope", "Slope"),
        choice("arrow", "Arrow"),
        choice("dots", "Dots"),
      ],
      draws: ["dumbbell"],
    },
    {
      id: "change-label",
      path: ["delta"],
      label: "Change label",
      kind: "choice",
      choices: [
        AUTO,
        choice("absolute", "Difference", { show: true, mode: "absolute" }),
        choice("percent", "Percent change", { show: true, mode: "percent" }),
      ],
      draws: ["dumbbell"],
    },
    {
      id: "row-order",
      path: ["sort"],
      label: "Row order",
      kind: "choice",
      choices: [
        AUTO,
        choice("data", "As in the data"),
        choice("delta", "Largest change first"),
        choice("end", "By the second value"),
        choice("start", "By the first value"),
        choice("label", "By name"),
      ],
      draws: ["dumbbell"],
      more: true,
    },
    {
      id: "waterfall-numbers",
      path: ["dataFormat"],
      label: "The numbers are",
      kind: "choice",
      choices: [
        AUTO,
        choice("differences", "Changes"),
        choice("runningTotals", "Running totals"),
      ],
      draws: ["waterfall"],
    },
    {
      id: "waterfall-order",
      path: ["sort"],
      label: "Order of the changes",
      kind: "choice",
      choices: [
        AUTO,
        choice("data", "As in the data"),
        choice("increasesFirst", "Increases first"),
        choice("decreasesFirst", "Decreases first"),
      ],
      help: "Within the changes between two totals.",
      draws: ["waterfall"],
      more: true,
    },
    {
      id: "waterfall-zoom",
      path: ["zoomToDifferences"],
      label: "Zoom to the changes",
      kind: "switch",
      draws: ["waterfall"],
      more: true,
    },
    {
      id: "funnel-direction",
      path: ["orientation"],
      label: "Direction",
      kind: "choice",
      choices: [
        AUTO,
        choice("vertical", "Top to bottom"),
        choice("horizontal", "Left to right"),
      ],
      draws: ["funnel"],
    },
    {
      id: "treemap-colours",
      path: ["palette"],
      label: "Colours",
      kind: "choice",
      choices: [
        AUTO,
        choice("mono", "One colour"),
        choice("sequential", "By size"),
        choice("categorical", "One per group"),
      ],
      draws: ["treemap"],
    },
    {
      id: "colour-by",
      path: ["colorBy", "key"],
      label: "Colour by column",
      kind: "column",
      columns: ["text", "number"],
      help: "Each bar or point takes the colour of its value in this column: one colour per name, or shades for numbers.",
      beside: (column) => ({
        scale: column.type === "number" ? "sequential" : "categorical",
      }),
      draws: ["bar", "scatter"],
    },
    {
      id: "group-by",
      path: ["groupBy"],
      label: "Group by column",
      kind: "column",
      columns: ["text"],
      help: "Rows that share a value in this column sit together; a waterfall closes each group with a subtotal.",
      draws: ["bar", "dumbbell", "waterfall"],
    },
    {
      id: "comparison",
      path: ["comparison", "key"],
      label: "Compare with column",
      kind: "column",
      columns: ["number"],
      help: "A muted bar behind each bar, such as last year's figure.",
      beside: (column) => ({ label: column.label }),
      draws: ["bar"],
      more: true,
    },
    {
      id: "comparison-label",
      path: ["labels", "comparison"],
      label: "Comparison label",
      kind: "choice",
      choices: [
        AUTO,
        choice("value", "Its value"),
        choice("difference", "The difference"),
        choice("none", "None"),
      ],
      needs: ["comparison", "key"],
      draws: ["bar"],
      more: true,
    },
    {
      id: "size-by",
      path: ["size", "key"],
      label: "Size by column",
      kind: "column",
      columns: ["number"],
      help: "A third number: the larger its value, the larger the point.",
      draws: ["scatter"],
    },
    {
      id: "point-labels",
      path: ["labels", "points", "key"],
      label: "Point labels from",
      kind: "column",
      columns: ["text"],
      help: "Names points with this column where they have room.",
      draws: ["scatter"],
    },
    {
      id: "shape-by",
      path: ["shapeBy", "key"],
      label: "Shape by column",
      kind: "column",
      columns: ["text"],
      help: "One point shape per value; reads in grey and beside colour. Four values at most read well.",
      draws: ["scatter"],
      more: true,
    },
    {
      id: "scale-tone",
      path: ["tone", "key"],
      label: "Tone by column",
      kind: "column",
      columns: ["text", "number"],
      help: "What each segment means: positive, warning, negative or neutral, or the number of a chart colour from 1 to 12.",
      draws: ["scale"],
    },
    {
      id: "scale-stripes",
      path: ["stripes", "key"],
      label: "Stripes by column",
      kind: "column",
      columns: ["text"],
      help: "A segment is striped where this column says hatch.",
      draws: ["scale"],
      more: true,
    },
    {
      id: "scale-limit",
      path: ["limit"],
      label: "Last line is the limit",
      kind: "switch",
      help: "The reference line with the highest value is drawn as a thick bar: here it stops.",
      draws: ["scale"],
    },
    {
      id: "scale-shorten",
      axis: "value",
      path: ["axes", "y", "shortenAfter"],
      label: "Shorten after",
      kind: "number",
      help: "What lies after this value takes less room, behind a drawn break.",
      min: -1e15,
      max: 1e15,
      decimals: true,
      draws: ["scale"],
    },
    {
      id: "scale-labels",
      axis: "value",
      path: ["axes", "y", "labels"],
      label: "Axis labels",
      kind: "text",
      help: "Values with their own words, apart by a semicolon: 0; 100 = full; 1000 = ten times. Without it every segment's ends are written.",
      draws: ["scale"],
    },
    {
      id: "emphasis",
      path: ["emphasis"],
      label: "Drawing style",
      kind: "choice",
      choices: [
        AUTO,
        choice("analytical", "Analytical"),
        choice("editorial", "Editorial"),
      ],
      draws: ALL,
      more: true,
    },
  ].map((option) =>
    Object.freeze({
      more: false,
      time: false,
      except: [],
      only: null,
      needs: null,
      axis: null,
      ...option,
    }),
  ),
);

/**
 * Options worked out before the drawing, so the library never gets them: the shares as values
 * (chart-shares.mjs), the start of a line's axis as its domain (chart-sheet-model.mjs), and a
 * scale's, which the sheet draws itself (chart-scale.mjs).
 */
const WORKED_OUT = new Set([
  "stack-shares",
  "line-zero",
  "scale-tone",
  "scale-stripes",
  "scale-limit",
  "scale-shorten",
  "scale-labels",
]);

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Whether the chart's x column holds dates. */
function timeX(chart) {
  const key = chart.encoding?.x;
  return (
    chart.data?.columns?.find((column) => column.key === key)?.type === "date"
  );
}

/**
 * DG-559: the options a column's own format decides instead: the number format and currency
 * when the first value column has one, the date labels when the x column is written by month
 * or year. Offering them too would be a second control that does nothing.
 */
function decidedByColumn(chart) {
  const formatOf = (key) =>
    chart.data?.columns?.find((column) => column.key === key)?.format;
  const date = formatOf(chart.encoding?.x)?.style;
  return [
    ...(formatOf(chart.encoding?.y?.[0]) ? ["value-format", "currency"] : []),
    ...(date === "month" || date === "year" ? ["date-format"] : []),
  ];
}

/**
 * DG-557: what a chart of shares does not read: its values are percent, every stack is as high
 * as the next, and a period without amounts is a gap.
 */
const NOT_WITH_SHARES = Object.freeze([
  "stack-middle",
  "value-format",
  "currency",
  "nulls",
  "series-labels",
  "bar-order",
  "comparison",
  "comparison-label",
]);

/**
 * The options the chart's form reads, in catalogue order; none for a card chart. An option
 * that needs another one (`needs`) is read only while that one holds a value, and one a
 * column's format decides is not read.
 */
export function designOptionsFor(chart) {
  const draws = chartForm(chart.form)?.draws;
  if (!draws) return [];
  const time = timeX(chart);
  const decided = [
    ...decidedByColumn(chart),
    ...(asksForShares(chart) || chart.amounts ? NOT_WITH_SHARES : []),
  ];
  return DESIGN_OPTIONS.filter(
    (option) =>
      !decided.includes(option.id) &&
      option.draws.includes(draws) &&
      !option.except.includes(chart.form) &&
      (option.only === null || option.only.includes(chart.form)) &&
      (!option.time || time) &&
      // DG-556: the panels of a split line chart are too small for the axes' titles; each
      // writes its name and its last value over its lines already (DG-557).
      !(
        draws === "line" &&
        chart.panels &&
        (option.path.at(-1) === "title" ||
          ["value-labels", "legend"].includes(option.id))
      ) &&
      (option.needs === null ||
        designValue(chart, { path: option.needs }) !== undefined),
  );
}

/** The axes a selection can name, with the inspector's name for each. */
export const DESIGN_AXES = Object.freeze({
  value: "Value axis",
  category: "Category axis",
});

/** The axes of the chart that have options of their own, value axis first. */
export function designAxes(chart) {
  const options = designOptionsFor(chart);
  return Object.keys(DESIGN_AXES).filter((axis) =>
    options.some((option) => option.axis === axis),
  );
}

/** The options of one axis the chart's form reads (selecting the axis shows only these). */
export function designAxisOptions(chart, axis) {
  return designOptionsFor(chart).filter((option) => option.axis === axis);
}

/** The field a column's values are under on the rows the sheet hands the library. */
export const designColumnField = (key) => `col:${key}`;

/** The data columns a `column` option may name: those of the types it takes. */
export function designColumnChoices(chart, option) {
  if (option.kind !== "column") return [];
  return (chart.data?.columns ?? []).filter((column) =>
    option.columns.includes(column.type),
  );
}

/** The value `design` holds at an option's path; undefined when it holds none. */
export function designValue(chart, option) {
  let at = chart.design;
  for (const key of option.path) {
    if (!isRecord(at) || !Object.hasOwn(at, key)) return undefined;
    at = at[key];
  }
  return at;
}

/** The choice a value is; null for a value no choice holds (written by hand). */
export function designChoice(option, value) {
  return option.choices?.find((item) => same(item.value, value)) ?? null;
}

/**
 * Null when `value` is one the option takes, else why not, in words. A `column` option's value
 * is checked against the chart's columns when the chart is given.
 */
export function checkDesignValue(option, value, chart) {
  if (value === undefined) return null;
  if (option.kind === "column") {
    if (typeof value !== "string" || value === "") return "Pick a column.";
    if (!chart) return null;
    const column = chart.data?.columns?.find((item) => item.key === value);
    if (!column) return `The data has no column ${value}.`;
    return option.columns.includes(column.type)
      ? null
      : `Pick a column of ${option.columns.join(" or ")}s.`;
  }
  if (option.kind === "choice")
    return designChoice(option, value) ? null : "Pick one of the choices.";
  if (option.kind === "switch")
    return typeof value === "boolean" ? null : "Switch it on or off.";
  if (option.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value))
      return option.decimals ? "Type a number." : "Type a whole number.";
    if (!option.decimals && !Number.isInteger(value))
      return "Type a whole number.";
    if (value < option.min || value > option.max)
      return `Type a number from ${option.min} to ${option.max}.`;
    return null;
  }
  if (typeof value !== "string" || value.trim() === "") return "Type a text.";
  if (option.id === "currency" && !/^[A-Z]{3}$/.test(value))
    return "Type a three-letter currency code, like EUR.";
  if (option.id === "scale-labels" && axisLabels(value) === null)
    return "Write values apart by semicolons, like 0; 100 = full.";
  return value.length > 200 ? "Keep it to 200 characters." : null;
}

/** The options of `designOptionsFor` that hold a value the option takes, with that value. */
function readOptions(chart) {
  if (!isRecord(chart.design)) return [];
  return designOptionsFor(chart)
    .map((option) => ({ option, value: designValue(chart, option) }))
    .filter(
      ({ option, value }) =>
        value !== undefined && checkDesignValue(option, value, chart) === null,
    );
}

/**
 * The spec fields the chart's `design` sets for its form: only the options the form reads,
 * only values the option takes. A value written by hand that the editor would not write
 * (an unknown choice, a number out of range, a column the data has not got) draws nothing.
 * A `column` option names the field the sheet puts that column under (`designColumnField`),
 * with the fields it adds beside the key.
 */
export function designSpec(chart) {
  const out = {};
  for (const { option, value } of readOptions(chart)) {
    if (WORKED_OUT.has(option.id)) continue;
    let at = out;
    for (const key of option.path.slice(0, -1)) {
      if (!isRecord(at[key])) at[key] = {};
      at = at[key];
    }
    if (option.kind === "column") {
      const column = chart.data.columns.find((item) => item.key === value);
      at[option.path.at(-1)] = designColumnField(value);
      if (option.beside) Object.assign(at, option.beside(column));
    } else at[option.path.at(-1)] = structuredClone(value);
  }
  return out;
}

/** DG-557: whether the chart draws lines whose value axis has to hold 0 (`axes.y.zero: true`). */
export function linesFromZero(chart) {
  return readOptions(chart).some(
    ({ option, value }) => option.id === "line-zero" && value === true,
  );
}

/**
 * DG-557: the labels a scale's axis is given, "0; 100 = full", as `{ value, label }` (`label` null
 * where the number itself is written); null when one of them has no number.
 */
function axisLabels(text) {
  const labels = text
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [, number, label] =
        /^([+\-\u2212]?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*=\s*(.+))?$/.exec(item) ??
        [];
      return number === undefined
        ? null
        : {
            value: Number(number.replace("\u2212", "-")),
            label: label ?? null,
          };
    });
  return labels.length > 0 && labels.every(Boolean) ? labels : null;
}

/**
 * DG-557: what a scale reads of `design`: the columns of its tones and stripes, whether its last
 * reference line is the limit, the value its axis is shortened after and the axis' own labels.
 */
export function scaleDesign(chart) {
  const set = new Map(
    readOptions(chart).map(({ option, value }) => [option.id, value]),
  );
  return {
    tone: set.get("scale-tone") ?? null,
    stripes: set.get("scale-stripes") ?? null,
    limit: set.get("scale-limit") === true,
    shorten: set.get("scale-shorten") ?? null,
    labels: axisLabels(set.get("scale-labels") ?? "") ?? [],
  };
}

/** The keys of the columns the `column` options name, which the sheet puts on every row. */
export function designColumns(chart) {
  return [
    ...new Set(
      readOptions(chart)
        .filter(({ option }) => option.kind === "column")
        .map(({ value }) => value),
    ),
  ];
}
