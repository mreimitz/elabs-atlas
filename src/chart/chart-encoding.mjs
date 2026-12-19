/**
 * DG-555: the columns a chart draws, as the editor offers them and as the chart library reads
 * them. React free, no DOM.
 *
 * A chart's `encoding` (docs/chart-format.md) names the x column, the value columns and the
 * series column. Each form reads them in its own words: a scatter has a horizontal and a
 * vertical number, a bar chart categories and values, a heat grid columns and rows.
 * `encodingRoles(chart)` gives those words, which roles the form reads, and the columns each
 * role takes; the edit is `setEncoding` in chart-edit.mjs.
 *
 * The sheet hands the library rows (chart-sheet-model.mjs): by default one row per x value
 * with one field per series. Several library charts read another shape, and the role a column
 * plays is mapped into it here (`libraryInput`), so the encoding is what draws:
 * - a scatter takes every data row as a point, not one per x value;
 * - areas, bars and scatters name a series by its field to a reader (a scatter's key, what a
 *   screen reader says at a value), so there the field is the series' name;
 * - a heat grid and a ranking over time take one row per value, with the series' name as the
 *   grid's row or the ranked entity (the library's `y2`);
 * - a histogram, a box and a strip take one row per value, grouped by series (`group`);
 * - a treemap takes a tree: the series as groups, the x values as tiles (`hierarchy`);
 * - two-point rows drawn as dots take every series (`valueKeys`);
 * - price candles read the four value columns in order as open, high, low and close.
 * The columns the `column` drawing options name (chart-design-options.mjs) are put on every
 * row under `designColumnField(key)`.
 *
 * DG-559: the same roles seen from a column (`columnRoles`): what the data view offers in each
 * column's head, the columns of the encoding and the `column` drawing options in one list; the
 * edit is `setColumnRole` in chart-edit.mjs.
 *
 * Exports: `encodingRoles(chart)`, `columnRoles(chart)`, `libraryInput(chart, drawn, data)`,
 * `LIBRARY_CONTEXT_VARIABLE`, `LIBRARY_EMPHASIS_VARIABLE`.
 */
import { chartForm } from "../spec/chart-schema.mjs";
import {
  designColumnChoices,
  designColumnField,
  designColumns,
  designOptionsFor,
  designValue,
} from "./chart-design-options.mjs";

const role = (label, help = null) => ({ label, help });

/**
 * The words for each role by the library type that draws the form: `x`, `y` and `series`
 * (null: the form does not read that column), and `many` (whether the form reads more than
 * one value column).
 */
const ROLES = Object.freeze({
  line: {
    x: role("Across"),
    y: role("Values"),
    series: role("Lines from", "One line per name in this column."),
    many: true,
  },
  area: {
    x: role("Across"),
    y: role("Values"),
    series: role("Areas from", "One area per name in this column."),
    many: true,
  },
  stream: {
    x: role("Across"),
    y: role("Values"),
    series: role("Streams from", "One stream per name in this column."),
    many: true,
  },
  bar: {
    x: role("Categories"),
    y: role("Values"),
    series: role("Bars from", "One bar per name in this column, side by side."),
    many: true,
  },
  scatter: {
    x: role("Horizontal"),
    y: role("Vertical"),
    series: role("Groups from", "One colour of points per name."),
    many: true,
  },
  pie: { x: role("Slices"), y: role("Size"), series: null, many: false },
  // DG-557: key figures: one tile per row.
  kpi: {
    x: role("Figures", "One figure per name in this column."),
    y: role(
      "Value",
      "The first is the figure; a second is the value it is compared with.",
    ),
    series: null,
    many: true,
  },
  funnel: { x: role("Stages"), y: role("Value"), series: null, many: false },
  // DG-565: a driver tree: one card per item, one value per period, the latest shown.
  tree: {
    x: role("Items", "One card per name in this column."),
    y: role("Periods", "One value per period, first to latest."),
    series: null,
    many: true,
  },
  // DG-565 part D: a plain tree, one card per item with its own value; a flow and a network,
  // one row per link from the name on x to the name in the series column.
  hierarchy: {
    x: role("Items", "One card per name in this column."),
    y: role("Size"),
    series: null,
    many: false,
  },
  sankey: {
    x: role("From"),
    y: role("Amount"),
    series: role("To", "One flow per pair of names."),
    many: false,
  },
  network: {
    x: role("From"),
    y: role("Weight"),
    series: role("To", "One link per pair of names."),
    many: false,
  },
  unit: { x: role("Parts"), y: role("Count"), series: null, many: false },
  waterfall: {
    x: role("Steps"),
    y: role("Change"),
    series: null,
    many: false,
  },
  treemap: {
    x: role("Tiles"),
    y: role("Size"),
    series: role("Groups from", "Tiles that share a name sit in one group."),
    many: true,
  },
  heatmap: {
    x: role("Columns"),
    y: role("Value"),
    series: role("Rows from", "One row of cells per name in this column."),
    many: true,
  },
  calendar: { x: role("Days"), y: role("Value"), series: null, many: false },
  histogram: {
    x: null,
    y: role("Values"),
    series: role("Groups from", "One distribution per name."),
    many: true,
  },
  box: {
    x: null,
    y: role("Values"),
    series: role("Groups from", "One box per name."),
    many: true,
  },
  strip: {
    x: null,
    y: role("Values"),
    series: role("Groups from", "One strip per name."),
    many: true,
  },
  bump: {
    x: role("Periods"),
    y: role("Ranked by", "A column named rank is read as the rank itself."),
    series: role("Ranked names from", "One line per name in this column."),
    many: true,
  },
  dumbbell: {
    x: role("Rows"),
    y: role(
      "Values",
      "The first two are the start and the end; drawn as dots, every value.",
    ),
    series: role("Start and end from", "The first two names in this column."),
    many: true,
  },
  radar: {
    x: role("Spokes"),
    y: role("Values"),
    series: role("Shapes from", "One shape per name in this column."),
    many: true,
  },
  // DG-557: one bar of segments.
  scale: {
    x: role("Segments", "One segment per row."),
    y: role(
      "From and to",
      "Where a segment starts and where it ends; with one column, a segment starts where the one before it ends.",
    ),
    series: null,
    many: true,
  },
  candlestick: {
    x: role("Dates"),
    y: role(
      "Open, high, low, close",
      "Four value columns, in this order: open, high, low, close.",
    ),
    series: null,
    many: true,
  },
  // DG-564: one row per name; a series column makes one column per series.
  table: {
    x: role("Rows", "One row per name in this column."),
    y: role(
      "Values",
      "Each is a number column of the table; the table's own columns say how it is shown.",
    ),
    series: role(
      "Columns from",
      "One number column per name in this column, in place of the table's own columns.",
    ),
    many: true,
  },
  choropleth: {
    x: role("Places"),
    y: role("Value"),
    series: null,
    many: false,
  },
});

/**
 * The roles the chart's form reads, in its words, with the columns each takes: `x` any
 * column, `y` number columns, `series` text columns other than x. Null for a card chart or a
 * form nothing draws. A role the form does not read is null, except a series column that is
 * set: it is offered so it can be cleared.
 */
export function encodingRoles(chart) {
  const roles = ROLES[chartForm(chart.form)?.draws ?? ""];
  if (!roles || !chart.encoding) return null;
  const columns = chart.data.columns;
  const x = chart.encoding.x;
  const series =
    roles.series ??
    (chart.encoding.series === null
      ? null
      : role("Series from", "This form reads one value per row: clear it."));
  return {
    x: roles.x && { ...roles.x, columns },
    y: {
      ...roles.y,
      many: roles.many && chart.encoding.series === null,
      columns: columns.filter(
        (column) => column.type === "number" && column.key !== x,
      ),
    },
    series: series && {
      ...series,
      columns: columns.filter(
        (column) => column.type === "text" && column.key !== x,
      ),
    },
  };
}

/** What a column does for a `column` drawing option, as a role of the column. */
const OPTION_ROLES = Object.freeze({
  "colour-by": "Colour",
  "group-by": "Grouping",
  comparison: "Comparison",
  "size-by": "Size",
  "point-labels": "Point labels",
  "shape-by": "Shape",
  "scale-tone": "Tone",
  "scale-stripes": "Stripes",
});
/** The role's name on one column: "Lines from" a column is the column's role "Lines". */
const roleName = (label) =>
  label === "Open, high, low, close" ? "Prices" : label.replace(/ from$/, "");

/**
 * DG-559: per data column, in their order, the roles it can play in the chart's form:
 * `{ key, roles: [{ id, label, on, fixed }] }`. `id` is `x`, `y`, `series` or the id of a
 * `column` drawing option; `on` whether the column plays it; `fixed` whether it cannot be taken
 * away here, because the chart always has an x column and a value column (another column takes
 * the role over instead). Null for a key figure, a card chart or a form nothing draws.
 */
export function columnRoles(chart) {
  const roles = encodingRoles(chart);
  if (!roles) return null;
  const { encoding } = chart;
  const read = roles.y.many ? encoding.y : encoding.y.slice(0, 1);
  const options = designOptionsFor(chart)
    .filter((option) => option.kind === "column")
    .map((option) => ({
      id: option.id,
      label: OPTION_ROLES[option.id] ?? option.label,
      keys: designColumnChoices(chart, option).map((column) => column.key),
      value: designValue(chart, option),
    }));
  const takes = (item, key) =>
    item?.columns.some((column) => column.key === key) ?? false;
  return chart.data.columns.map(({ key }) => {
    const list = [];
    const add = (id, label, on, fixed) =>
      list.push({ id, label: roleName(label), on, fixed: on && fixed });
    if (takes(roles.x, key)) add("x", roles.x.label, encoding.x === key, true);
    if (takes(roles.y, key))
      add("y", roles.y.label, read.includes(key), read.length === 1);
    if (takes(roles.series, key))
      add("series", roles.series.label, encoding.series === key, false);
    for (const option of options)
      if (option.keys.includes(key))
        add(option.id, option.label, option.value === key, false);
    return { key, roles: list };
  });
}

/**
 * DG-562: the colours of a greyed and of an emphasised series in a library drawing. The library
 * takes only a chart colour by its number, so the sheet sets these unused numbers to the context
 * grey and the emphasis colour around it.
 */
export const LIBRARY_CONTEXT_VARIABLE = "--chart-900";
export const LIBRARY_EMPHASIS_VARIABLE = "--chart-901";
const libraryColour = ({ tone, color }) =>
  tone === "context"
    ? `var(${LIBRARY_CONTEXT_VARIABLE})`
    : tone === "emphasis"
      ? `var(${LIBRARY_EMPHASIS_VARIABLE})`
      : color;

const RANK = /^(rank|position|place)$/i;

/** The first data row of each x value, by the x value. */
function firstRows(chart) {
  const xIndex = chart.data.columns.findIndex(
    (column) => column.key === chart.encoding.x,
  );
  const rows = new Map();
  for (const row of chart.data.rows)
    if (!rows.has(row[xIndex])) rows.set(row[xIndex], row);
  return rows;
}

/** The fields of the columns the drawing options name, read from one data row. */
function attach(chart, keys, row) {
  const out = {};
  for (const key of keys) {
    const index = chart.data.columns.findIndex((column) => column.key === key);
    out[designColumnField(key)] = row?.[index] ?? null;
  }
  return out;
}

/** The drawings that name a series to a reader by its field, not by its label. */
const NAMED_FIELDS = new Set(["area", "bar", "scatter"]);

/** The field of each series: its name where a reader meets it and a row can hold it. */
function seriesFields(draws, drawn) {
  const fits = ({ name }) =>
    name &&
    name !== "x" &&
    !(name in {}) &&
    !name.startsWith(designColumnField("")) &&
    drawn.filter((item) => item.name === name).length === 1;
  return drawn.map((item) =>
    NAMED_FIELDS.has(draws) && fits(item) ? item.name : item.dataKey,
  );
}

/** One row per value of every series: `x`, the series' name under `group`, the value. */
function melt(drawn, valueKey) {
  return drawn.flatMap((item) =>
    item.points.map((point) => ({
      x: point.x,
      group: item.name,
      [valueKey]: point.y,
    })),
  );
}

/**
 * A tree of the values: the series as groups, the x values as tiles. One series is a group too:
 * the library draws the tiles of groups only, and the band above them names the values.
 */
function hierarchy(chart, drawn) {
  const tiles = (points) => {
    const sums = new Map();
    for (const point of points)
      if (typeof point.y === "number")
        sums.set(String(point.x), (sums.get(String(point.x)) ?? 0) + point.y);
    return [...sums]
      .filter(([, value]) => value > 0)
      .map(([name, value]) => ({ name, value }));
  };
  const children = drawn
    .map((item) => ({ name: item.name, children: tiles(item.points) }))
    .filter((group) => group.children.length > 0);
  return { name: chart.title, children };
}

/**
 * What the library's general drawing reads for the chart: `data` (its rows), `series` (the
 * value fields, with the names a reader sees) and `fields` (spec fields the encoding sets:
 * `y2`, `group`, `hierarchy`, `valueKeys`). `drawn` is the panel's series (`key`, `name`,
 * `dataKey`, `points`); `data` the panel's rows, one per x value.
 */
export function libraryInput(chart, drawn, data) {
  const draws = chartForm(chart.form)?.draws ?? null;
  const keys = designColumns(chart);
  // DG-562: with linked colours each series names its own, or that of its emphasis.
  const names = seriesFields(draws, drawn);
  const series = drawn.map((item, at) => ({
    key: names[at],
    label: item.name,
    ...(item.color ? { color: libraryColour(item) } : {}),
  }));
  const yColumn = chart.data.columns.find(
    (column) => column.key === chart.encoding.y[0],
  );
  const valueLabel = yColumn?.label ?? "Value";

  if (draws === "scatter") {
    // Every data row is a point; a series column puts each on its series' field.
    const index = (key) =>
      chart.data.columns.findIndex((column) => column.key === key);
    const x = index(chart.encoding.x);
    const by =
      chart.encoding.series === null ? -1 : index(chart.encoding.series);
    const fieldOf = new Map(drawn.map((item, at) => [item.key, names[at]]));
    // DG-558: the rows of the period drawn. A series left out keeps its rows, without values,
    // so the x axis does not move.
    const shown = new Set(data.map((row) => row.x));
    const rows = chart.data.rows
      .filter((row) => shown.has(row[x]))
      .map((row) => {
        const out = { x: row[x], ...attach(chart, keys, row) };
        if (by >= 0) {
          const field = fieldOf.get(row[by]);
          if (field) out[field] = row[index(chart.encoding.y[0])];
        } else
          for (const key of chart.encoding.y) {
            const field = fieldOf.get(key);
            if (field) out[field] = row[index(key)];
          }
        return out;
      });
    return { data: rows, series, fields: {} };
  }
  if (draws === "heatmap" || draws === "bump") {
    const valueKey =
      draws === "bump" && drawn.length > 0 && RANK.test(chart.encoding.y[0])
        ? "rank"
        : "value";
    return {
      data: melt(drawn, valueKey),
      series: [{ key: valueKey, label: valueLabel }],
      fields: { y2: "group" },
    };
  }
  if (draws === "histogram" || draws === "box" || draws === "strip") {
    const label = drawn.length === 1 ? drawn[0].name : valueLabel;
    return {
      data: melt(drawn, "value"),
      series: [{ key: "value", label }],
      fields: drawn.length > 1 ? { group: "group" } : {},
    };
  }
  const rows = firstRows(chart);
  const withColumns = data.map((row) => {
    const out = { x: row.x };
    for (const [at, item] of drawn.entries())
      out[names[at]] = row[item.dataKey] ?? null;
    return { ...out, ...attach(chart, keys, rows.get(row.x)) };
  });
  if (draws === "treemap")
    return {
      data: withColumns,
      series,
      fields: { hierarchy: hierarchy(chart, drawn) },
    };
  if (draws === "dumbbell")
    return {
      data: withColumns,
      series,
      fields: { valueKeys: drawn.map((item) => item.dataKey) },
    };
  if (draws === "candlestick" && drawn.length === 4) {
    const prices = ["open", "high", "low", "close"];
    return {
      data: data.map((row) => {
        const out = { x: row.x };
        for (const [at, item] of drawn.entries())
          out[prices[at]] = row[item.dataKey];
        return out;
      }),
      series: drawn.map((item, at) => ({ key: prices[at], label: item.name })),
      fields: {},
    };
  }
  return { data: withColumns, series, fields: {} };
}
