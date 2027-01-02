/**
 * DG-555: what a chart sheet draws, worked out from a chart of the chart format, version 1
 * (docs/chart-format.md). Pure and React free: the same chart, step and width always give the
 * same model, so the layout, the scale, the side of a reference line's label and the text
 * alternatives are tested without a browser (scripts/tests/chart-sheet-model.test.mjs). The
 * component (chart-sheet.tsx, chart-sheet-plot.tsx) draws this model and decides nothing.
 *
 * Exports
 * - `chartSheetModel(chart, { step?, width?, heading?, highlight? })` the model (see
 *   `ChartSheetModel` in the types). `heading: false` leaves the headline and the subheader out,
 *   for a placement that hides them (DG-562); the sheet keeps the headline as its accessible
 *   name. `highlight` is the series a reader picked in a chart with linked colours
 *   (chart-linked.mjs): it is drawn as the emphasised one in every part.
 * - `partChart(chart, part)` the chart one chart part draws: its own form, its one series, and
 *   no panels when it is small or narrowed (DG-562).
 * - `SHEET_WIDTHS` the pixel width of each preview width; `PART_SPANS` the columns, of twelve,
 *   each named part width takes; `PANEL_MIN_WIDTH` the narrowest a panel is drawn;
 *   `heightScale(height)` how much taller than medium a row height draws (DG-562).
 * - `sheetDrawMode(form)` how a form is drawn: `line` (the sheet's own drawing), `auto` (the
 *   chart library's general drawing), `tiles`, `scale`, `table` (DG-564), `map` (DG-566), `tree`
 *   (DG-565), `card` or `none` (not drawable yet).
 * - `figureTiles(plot, panel)` the tiles of a key-figure chart, every text written (DG-557).
 * - `xLabelCount(width)`, `referenceLabelSide(side, y, height)`, `valueLabelRoom(plot, ticks,
 *   least)` where labels fit in a drawing.
 * - `niceScale(low, high)` the value axis that holds a span (chart-value-scale.mjs).
 * - Hover, for the tooltip and the markers the panels share: `nearestPointIndex(positions, at)`
 *   the point a pointer snaps to, `formatSheetX(x, type, writing?)` an x value as a reader reads
 *   it, `sheetXTexts(plot)` and `sheetXTicks(plot, count)` the dates of bars and of an axis (DG-559),
 *   `referenceDifference(value, line, decimals)` a value against a reference line, and
 *   `sheetHover(model, index, panelKey?)` every panel's values at one x and the sentence that
 *   says the tooltip. Shared by the parts (DG-562): `sheetFiguresAt(chart, model, x)` every key
 *   figure as it stands at that x, `sheetXIndex(plot, category)` the number of the x value a
 *   library chart names.
 *
 * The headline, the subheader, the text parts and the figures are filled from the chart as
 * authored (every mark, the authored emphasis), at every step: a step or a reader's highlight
 * changes what is drawn, never what the sheet claims.
 *
 * DG-558: a step may draw some of the series and one period. What stays is read from the whole
 * chart: the value axis (a library drawing's is set by the sheet, `range`), each series' field and
 * colour, and the room for the series' names.
 */
import {
  PART_COLUMNS,
  SMALL_CHART_WIDTHS,
  chartForm,
  drawsBaseline,
  drawsPanels,
  partRows,
  rowHeight,
} from "../spec/chart-schema.mjs";
import {
  designAxes,
  designColumnField,
  designSpec,
  linesFromZero,
} from "./chart-design-options.mjs";
import { libraryInput } from "./chart-encoding.mjs";
import {
  linkedSeries,
  partColouredBySeries,
  seriesNameRuns,
} from "./chart-linked.mjs";
import { fromMiddle, niceScale, stackDomain } from "./chart-value-scale.mjs";
import { scaleDrawing } from "./chart-scale.mjs";
import { tableDrawing } from "./chart-table-model.mjs";
import { mapDrawing } from "./chart-map-model.mjs";
import { treeDrawing } from "./chart-tree-model.mjs";
import { linkDrawing } from "./chart-links-model.mjs";
import { sizeLayout } from "./chart-sizes.mjs";
import {
  chartFigure,
  chartPanels,
  chartSeries,
  chartXValues,
  computeChartValues,
  panelChartValues,
  decimalsOf,
  distinctNames,
  figureSeriesKey,
  fillChartText,
  formatChartNumber,
  formatChartX,
  coveredXValues,
  periodXValues,
  readsAsZero,
  resolveChartState,
  seriesFormat,
  seriesUnit,
  stepShowsData,
  xRank,
  xWriting,
} from "../spec/chart-values.mjs";
import { chartWords, hasWriting, sayChart } from "../spec/chart-language.mjs";
import { sharesChart, standsFromMiddle } from "../spec/chart-shares.mjs";
import { isComputed } from "../spec/chart-formula.mjs";

export { niceScale };

/** The width of the sheet, in pixels, at each preview width. */
export const SHEET_WIDTHS = Object.freeze({
  full: 960,
  column: 620,
  phone: 390,
});
/** The sheet's side padding, in pixels, at each preview width. */
const SHEET_PADDING = Object.freeze({ full: 36, column: 36, phone: 16 });
/** The columns, of twelve, a named part width takes (the format's own, chart-schema.mjs). */
export const PART_SPANS = PART_COLUMNS;
/** The narrowest a panel is drawn, in pixels; at most three panels sit in a row. */
export const PANEL_MIN_WIDTH = 170;
const PANEL_MAX_COLUMNS = 3;
/** DG-562: a row a third lower or a third taller than medium, at every width of the sheet. */
const HEIGHT_SCALE = Object.freeze({ short: 2 / 3, medium: 1, tall: 4 / 3 });
export const heightScale = (height) => HEIGHT_SCALE[height] ?? 1;

/**
 * The types the chart library's general drawing takes (`ChartType` of the chart package,
 * 6.0.0). A key figure is drawn by the sheet itself; any other `draws` is not drawable yet.
 */
const AUTO_TYPES = Object.freeze([
  "line",
  "area",
  "bar",
  "pie",
  "scatter",
  "radar",
  "funnel",
  "candlestick",
  "heatmap",
  "calendar",
  "waterfall",
  "dumbbell",
  "unit",
  "treemap",
  "histogram",
  "box",
  "strip",
  "bump",
  "stream",
  "choropleth",
]);

/**
 * How a form is drawn: by the sheet itself, by the library's general drawing, as tiles with one
 * figure each (DG-557, `figureTiles`), as one bar of segments (chart-scale.mjs), as key-figure
 * cards (chart-card-model.mjs has their model), or not yet.
 */
export function sheetDrawMode(formId) {
  if (formId === "line") return "line";
  const form = chartForm(formId);
  if (form?.card && form.buildable) return "card";
  if (form?.draws === "kpi") return "tiles";
  if (form?.draws === "scale") return "scale";
  // DG-564: a table is drawn by the sheet, its small charts in its cells.
  if (form?.draws === "table") return "table";
  // DG-566: a filled map is drawn by the sheet on the border layer it names.
  if (form?.draws === "choropleth") return "map";
  // DG-565: a driver tree is drawn by the sheet, a card per item.
  // Part D: a plain tree draws the same cards; a flow and a network their links.
  if (form?.draws === "tree" || form?.draws === "hierarchy") return "tree";
  if (form?.draws === "sankey" || form?.draws === "network") return "links";
  return form?.draws && AUTO_TYPES.includes(form.draws) ? "auto" : "none";
}

/** How many labels the x axis of a drawing this wide asks for: they do not run into each other. */
export const xLabelCount = (width) =>
  Math.max(2, Math.min(6, Math.floor(width / 60) || 0));

/** A value of a series as the reader reads it: in the series' own format and unit. */
export const sheetValueText = (plot, series, value) =>
  withUnit(
    formatChartNumber(value, { ...plot, ...series.writing }),
    series.unit,
  );

/** A value of data row `index`; a share with its amount behind it, "25 % (20 GWh)" (DG-557). */
export const shareText = (plot, series, value, index) => {
  const text = sheetValueText(plot, series, value);
  const amount = series.amountTexts?.[index];
  return amount ? `${text} (${amount})` : text;
};

/** The most tiles a key-figure chart draws; a line says how many more the data holds. */
const TILE_LIMIT = 12;

/**
 * DG-557: the tiles of a key-figure chart, one per row: `name`, `value` (the first value column, a
 * dash for a gap) and `change`, how far it is from the second value column: in percent of it, as a
 * difference when that is zero. Null without a second value. `more` is the sentence for the rows
 * after the twelfth, null when every row has its tile.
 */
export function figureTiles(plot, panel) {
  const [figure, other] = panel.series;
  const words = chartWords(plot.language);
  const tiles = panel.data.slice(0, TILE_LIMIT).map((row, index) => {
    const value = row[figure?.dataKey] ?? null;
    const before = other ? (row[other.dataKey] ?? null) : null;
    return {
      key: `${index}`,
      name: formatSheetX(row.x, plot.x.type, plot.x.writing),
      value: value === null ? "–" : tileText(plot, figure, value),
      change:
        value === null || before === null
          ? null
          : tileChange(plot, figure, other, value - before, before),
    };
  });
  const left = panel.data.length - tiles.length;
  return {
    tiles,
    more: left > 0 ? sayChart(words.moreFigures, { count: `${left}` }) : null,
  };
}

/** A tile's value with its own decimals: the rows of a key-figure chart are different measures. */
const tileText = (plot, series, value) =>
  sheetValueText({ ...plot, decimals: decimalsOf(value) }, series, value);

/** "+12.3 % vs Last year": a tile's change, with its sign and its direction. */
function tileChange(plot, figure, other, difference, before) {
  const tenths =
    before === 0
      ? null
      : Math.round((difference / Math.abs(before)) * 1000) / 10;
  const size =
    tenths === null
      ? tileText(plot, figure, Math.abs(difference))
      : `${formatChartNumber(Math.abs(tenths), {
          decimals: Number.isInteger(tenths) ? 0 : 1,
          ...(plot.language ? { language: plot.language } : {}),
        })} %`;
  const way = Math.sign(tenths ?? difference);
  const direction = way > 0 ? "up" : way < 0 ? "down" : "flat";
  const sign = { up: "+", down: "−", flat: "±" }[direction];
  return {
    text: sayChart(chartWords(plot.language).comparedWith, {
      change: `${sign}${size}`,
      name: other.name,
    }),
    direction,
  };
}

/** Whether the series of a panel are written in more than one unit or number format. */
export const writesApart = (series) =>
  new Set(
    series.map((item) => JSON.stringify([item.unit, item.writing?.format])),
  ).size > 1;

/**
 * The room left of a drawing for its value axis' labels, in pixels: `least`, or what the longest
 * label takes, the last one with the unit (DG-559: a format can write every digit of a million).
 * Estimated from the number of characters; at most 132, so a phone keeps its drawing.
 */
export function valueLabelRoom(plot, ticks, least) {
  const longest = ticks.reduce((most, tick, index) => {
    const text = formatChartNumber(tick, {
      // Without a format the library shortens the numbers of an axis itself.
      format: { style: plot.format?.style ?? "short" },
      ...(plot.language ? { language: plot.language } : {}),
      decimals: plot.decimals && !Number.isInteger(tick) ? plot.decimals : 0,
    });
    const last = index === ticks.length - 1 && !plot.split;
    return Math.max(most, withUnit(text, last ? plot.unit : null).length);
  }, 0);
  return Math.min(132, Math.max(least, Math.ceil(longest * 7) + 14));
}

/**
 * The side of a reference line its label stands on, `y` from the top of a drawing `height` high:
 * the side the model chose, or the other one where the label would leave the drawing.
 */
export function referenceLabelSide(side, y, height) {
  const room = 16;
  if (side === "below" && y + room > height) return "above";
  if (side === "above" && y < room) return "below";
  return side;
}

/** Whether a data line, as points in pixels (null: a gap), runs through a box. */
export function runsThrough(points, box) {
  const within = (low, high) => high >= box.top && low <= box.bottom;
  return points.some((to, at) => {
    if (!to) return false;
    const from = points[at - 1] ?? to;
    const [left, right] = from[0] <= to[0] ? [from, to] : [to, from];
    if (right[0] < box.left || left[0] > box.right) return false;
    const yAt = (x) =>
      right[0] === left[0]
        ? left[1]
        : left[1] +
          ((x - left[0]) / (right[0] - left[0])) * (right[1] - left[1]);
    const ends = [
      yAt(Math.max(left[0], box.left)),
      yAt(Math.min(right[0], box.right)),
    ];
    return within(Math.min(...ends), Math.max(...ends));
  });
}

/**
 * Where a reference line's label stands: at the end of the line, else at its start, else along
 * it, on the side the model chose or the other one: the first place no data line runs through.
 * With none free it stands at the end. `lines` are the data lines as points in pixels.
 */
export function referenceLabelPlace(label, lines, width, height) {
  const { y, text } = label;
  // Estimated from the number of characters, as the value axis' room is.
  const wide = text.length * 6.5;
  const first = referenceLabelSide(label.side, y, height);
  const other = referenceLabelSide(
    first === "above" ? "below" : "above",
    y,
    height,
  );
  const sides = [...new Set([first, other])];
  const spots = [
    { x: width, anchor: "end", left: width - wide },
    { x: 0, anchor: "start", left: 0 },
    ...[0.75, 0.5, 0.25].map((share) => ({
      x: width * share,
      anchor: "middle",
      left: width * share - wide / 2,
    })),
  ];
  for (const { x, anchor, left } of spots)
    for (const side of sides) {
      const box = {
        left,
        right: left + wide,
        top: side === "above" ? y - 16 : y + 3,
        bottom: side === "above" ? y - 3 : y + 17,
      };
      if (!lines.some((points) => runsThrough(points, box)))
        return { x, anchor, side };
    }
  return { x: width, anchor: "end", side: first };
}

/** A shown text slot, filled; null when it is switched off, empty or not there. */
function textSlot(slot, values, fill) {
  if (!slot?.show || slot.text.trim() === "") return null;
  return fill
    ? fillChartText(slot.text, values)
    : { text: slot.text, unresolved: [] };
}

const withUnit = (text, unit) => (unit ? `${text} ${unit}` : text);

/**
 * How a series is drawn while `emphasisKeys` are the emphasised ones (`plain`: none is). DG-563:
 * a series that holds a value set apart is one of them.
 */
const toneOf = (key, emphasisKeys) =>
  emphasisKeys.length === 0
    ? "plain"
    : emphasisKeys.includes(key)
      ? "emphasis"
      : "context";

/**
 * DG-556: the series a text names, each with the colour and the tone it is drawn in, so the text
 * can stand for a legend. Only where the series are told apart by colour; else nothing.
 */
function nameRuns(text, chart, emphasisKeys, linked) {
  const part = chart.parts.find(
    (item) =>
      item.kind === "chart" &&
      !item.series &&
      sheetDrawMode(item.form ?? chart.form) !== "none" &&
      partColouredBySeries(chart, item),
  );
  const series = part ? chartSeries(chart) : [];
  if (series.length < 2) return {};
  // The sheet's own line drawing has one colour for every line until one is emphasised.
  const own = sheetDrawMode(part.form ?? chart.form) === "line";
  if (own && emphasisKeys.length === 0 && !linked) return {};
  const runs = seriesNameRuns(
    text,
    series.map((item) => item.name),
  );
  if (runs.every((run) => run.name === null)) return {};
  return {
    runs: runs.map((run) => {
      const index = series.findIndex((item) => item.name.trim() === run.name);
      const item = series[index];
      return {
        text: run.text,
        series: item
          ? {
              key: item.key,
              tone: toneOf(item.key, emphasisKeys),
              color:
                linked?.find((other) => other.key === item.key)?.color ??
                (own ? null : `var(--chart-${(index % LIBRARY_COLOURS) + 1})`),
            }
          : null,
      };
    }),
  };
}

/** The colour and the tone a key figure shows for its series; none when colours are not linked. */
function figureInk(linked, emphasisKeys, seriesKey) {
  const color = linked?.find((item) => item.key === seriesKey)?.color ?? null;
  return {
    color,
    tone: color === null ? "plain" : toneOf(seriesKey, emphasisKeys),
  };
}

const isSmallChart = (part) =>
  part.kind === "chart" && SMALL_CHART_WIDTHS.includes(part.width);

/** The small charts drawn low: those with no large chart beside them in the row as laid out. */
function lowCharts(arranged) {
  const rows = [];
  let used = 12;
  for (const { part, span, start } of arranged) {
    if (start || used + span > 12) {
      rows.push([]);
      used = 0;
    }
    rows.at(-1).push(part);
    used += span;
  }
  return new Set(
    rows
      .filter((row) =>
        row.every((part) => part.kind !== "chart" || isSmallChart(part)),
      )
      .flatMap((row) => row.filter(isSmallChart)),
  );
}

/**
 * The parts as laid out at a width (chart-sizes.mjs): which are drawn, in which order, how many
 * columns each takes, and (`start`) which begin a row that could run into the one before. Figures
 * and texts read `claim`, the values of the chart as authored; `emphasisKeys` are the series drawn
 * as the emphasised one now, `linked` the series with their shared colours (or null).
 */
function layoutParts(chart, claim, emphasisKeys, linked, width) {
  const authored =
    chart.parts.length > 0
      ? chart.parts
      : [{ id: "chart", kind: "chart", width: "full" }];
  // DG-562: a chart is drawn as tall as its row, in the rows of the wide layout at every width.
  const heights = new Map(
    partRows(authored).flatMap((row) =>
      row.map((part) => [part.id, rowHeight(row)]),
    ),
  );
  const parts = [];
  const arranged = sizeLayout({ ...chart, parts: authored }, width);
  const low = lowCharts(arranged);
  for (const { part, span, start } of arranged) {
    const small = isSmallChart(part);
    const row = start ? { start } : {};
    if (part.kind === "figure") {
      const about = { values: claim, series: part.series };
      const figure = chartFigure(chart, part.value, about);
      const seriesKey = figureSeriesKey(chart, part.value, about);
      parts.push({
        id: part.id,
        kind: "figure",
        span,
        ...row,
        figure: part.value,
        value: figure.value,
        label: figure.label,
        seriesKey,
        // The colour ties the figure to the series as it is drawn now.
        emphasised: seriesKey !== null && emphasisKeys.includes(seriesKey),
        ...figureInk(linked, emphasisKeys, seriesKey),
      });
    } else if (part.kind === "text")
      parts.push({
        id: part.id,
        kind: "text",
        span,
        ...row,
        ...fillChartText(part.text, claim),
      });
    else
      parts.push({
        id: part.id,
        kind: "chart",
        span,
        ...row,
        small,
        low: low.has(part),
        form: part.form ?? chart.form,
        series: part.series ?? null,
        height: heights.get(part.id),
      });
  }
  return parts;
}

/** The chart of the amounts behind a chart of shares, without the marks its percent axis holds. */
function amountsOf(chart) {
  const { amounts } = sharesChart(chart);
  return amounts
    ? {
        ...amounts,
        marks: amounts.marks.filter(
          (mark) =>
            mark.kind !== "reference-line" &&
            mark.kind !== "target" &&
            !(mark.kind === "range" && mark.axis === "y"),
        ),
      }
    : chart;
}

/**
 * The chart one chart part draws (DG-562). A part with its own form draws the chart's data in
 * that form, without the chart's `design` (it was written for the other form); a part with one
 * series draws that series alone, without emphasis and without the notes on other series; a
 * small part (a quarter or a third wide) and a narrowed one draw one chart, no panels, at every
 * step. The series a step shows (DG-558) are not for a part about one series. A part without any
 * of these draws the chart as it is. DG-557: a part with its own form beside a chart of shares
 * draws the amounts, without the marks on the percent axis.
 */
export function partChart(whole, part) {
  const small = SMALL_CHART_WIDTHS.includes(part.width);
  const form = part.form ?? whole.form;
  const own = form !== whole.form;
  const chart = own ? amountsOf(whole) : whole;
  const series = part.series ?? null;
  if (!small && !own && series === null) return chart;
  let { rows } = chart.data;
  let { encoding, marks, emphasis } = chart;
  if (series !== null) {
    if (chart.encoding.series !== null) {
      const at = chart.data.columns.findIndex(
        (column) => column.key === chart.encoding.series,
      );
      rows = rows.filter((row) => String(row[at]) === series);
    } else encoding = { ...encoding, y: [series] };
    marks = marks.filter(
      (mark) =>
        mark.kind !== "note" ||
        mark.at.series === null ||
        mark.at.series === series,
    );
    emphasis = { mode: "off", rule: null, pick: null };
  }
  // DG-556: one series may lack the ends of the window; the whole chart reads it.
  const { window: _window, ...rest } = chart;
  return {
    ...(series === null ? chart : rest),
    form,
    data: { columns: chart.data.columns, rows },
    encoding,
    panels: null,
    marks,
    emphasis,
    parts: [{ id: part.id, kind: "chart", width: part.width }],
    steps: chart.steps.map((step) => ({
      ...step,
      state: {
        ...step.state,
        marks:
          step.state.marks === null
            ? null
            : step.state.marks.filter((id) =>
                marks.some((mark) => mark.id === id),
              ),
        emphasis: series === null ? step.state.emphasis : null,
        panels: "off",
        series: series === null ? step.state.series : null,
      },
    })),
    design: own ? null : chart.design,
  };
}

/** How a last value stands to a reference line. */
const relationOf = (last, value) =>
  last < value ? "below" : last > value ? "above" : "on";

/** One sentence per series: its name, first and last value, and where it ends against the line. */
function describeSeries(series, values, lines, writeX) {
  const words = chartWords(values.language);
  const ends = {
    on: words.endsOn,
    below: words.endsBelow,
    above: words.endsAbove,
  };
  return series.map((item) => {
    if (item.first === null)
      return sayChart(words.noValues, { name: item.name });
    const number = (value) =>
      withUnit(
        formatChartNumber(value, { ...values, ...item.writing }),
        item.unit,
      );
    const span =
      item.count > 1
        ? sayChart(words.fromTo, {
            from: number(item.first.y),
            start: writeX(item.first.x),
            to: number(item.last.y),
            end: writeX(item.last.x),
          })
        : `${number(item.last.y)} (${writeX(item.last.x)})`;
    const against = lines
      .map((line) =>
        sayChart(ends[relationOf(item.last.y, line.value)], {
          line: line.label || words.referenceLine,
          value: number(line.value),
        }),
      )
      .join(", ");
    return `${item.name}: ${span}${against ? `, ${against}` : ""}${item.emphasised ? `; ${words.emphasised}` : ""}.`;
  });
}

/** The low and high of a list of numbers, or null when it is empty. */
function extent(numbers) {
  let low = Infinity;
  let high = -Infinity;
  for (const number of numbers) {
    if (number < low) low = number;
    if (number > high) high = number;
  }
  return low <= high ? [low, high] : null;
}

/** Whether a step of the chart leaves out data, so its drawings keep their axis and colours. */
const holdsStill = (chart) =>
  stepShowsData(chart.form) &&
  chart.steps.some(
    ({ state }) => Boolean(state.series) || Boolean(state.period),
  );

/** Whether the chart or one of its steps emphasises a series. */
const emphasises = (chart) =>
  [chart.emphasis, ...chart.steps.map((step) => step.state.emphasis)].some(
    (emphasis) => Boolean(emphasis) && emphasis.mode !== "off",
  );

/** How many colours the chart library gives to series by their number. */
const LIBRARY_COLOURS = 12;

/**
 * DG-558: the value range a library drawing keeps at every step: the whole data, the marks and the
 * compared column, from zero for bars and areas, stacked ones by their sums. Null where the
 * library chooses: no step leaves data out, or the scale is not a plain one. Stacked areas and bars
 * always have their range from here: the library makes that axis for the single values, not for
 * their sums, and cuts the stacks off at its top.
 */
function heldRange(chart, series, marks, covered, always = false) {
  const design = designSpec(chart);
  const stacked = chart.form.startsWith("stacked-");
  if (
    !stacked &&
    ((!always && !holdsStill(chart)) ||
      !["linear", undefined].includes(design.axes?.y?.scale))
  )
    return null;
  const compared = chart.data.columns.findIndex(
    (column) => designColumnField(column.key) === design.comparison?.key,
  );
  const xAt = chart.data.columns.findIndex(
    (column) => column.key === chart.encoding.x,
  );
  const others = [
    ...marks,
    // DG-557: shares fill the whole, also where a step or a part leaves series out.
    ...(chart.amounts ? [100] : []),
    ...(compared < 0
      ? []
      : chart.data.rows
          .filter((row) => !covered || covered.has(row[xAt]))
          .map((row) => row[compared])
          .filter((value) => typeof value === "number")),
  ];
  if (stacked) {
    const atX = new Map();
    series.forEach(({ points }, index) => {
      for (const { x, y } of points) {
        const stack = atX.get(x) ?? series.map(() => null);
        stack[index] = y;
        atX.set(x, stack);
      }
    });
    const stacks = [...atX.values()];
    return stackDomain(
      standsFromMiddle(chart) ? stacks.map(fromMiddle) : stacks,
      others,
    );
  }
  const span = extent([
    ...others,
    ...(chartForm(chart.form).draws === "scatter" ? [] : [0]),
    ...series.flatMap((item) => item.points.map(({ y }) => y)),
  ]);
  return span ? niceScale(span[0], span[1]).domain : null;
}

/** A period mark cut to the x values shown; null when none of it is. */
function shownRange(mark, period) {
  if (mark.axis !== "x" || period === null) return mark;
  const { shown, rank } = period;
  if (shown.has(mark.from) && shown.has(mark.to)) return mark;
  const [low, high] =
    rank(mark.from) <= rank(mark.to)
      ? [mark.from, mark.to]
      : [mark.to, mark.from];
  const inside = [...shown]
    .filter((x) => rank(x) >= rank(low) && rank(x) <= rank(high))
    .sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
  return inside.length > 0
    ? { ...mark, from: inside[0], to: inside.at(-1) }
    : null;
}

/** DG-557: the amounts behind the shares, written: by series, then x value. Null without shares. */
function writtenAmounts({ amounts }) {
  if (!amounts) return null;
  const values = computeChartValues(amounts);
  return new Map(
    chartSeries(amounts).map(({ key, points }) => {
      const series = {
        unit: seriesUnit(amounts, key),
        writing: seriesFormat(amounts, key),
      };
      return [
        key,
        new Map(
          points.map(({ x, y }) => [x, sheetValueText(values, series, y)]),
        ),
      ];
    }),
  );
}

/**
 * One drawing of the chart: the rows the sheet reads (`x` and one `s<n>` field per series),
 * its series and the marks drawn in it. Drawn by the library's general drawing (`library`),
 * also what the library reads (chart-encoding.mjs, `libraryInput`). `series` is all it could
 * draw; `show` (`series`, `period`, null for all) what this step draws of it, and `covered` the
 * x values its value axis covers (null for all).
 */
function buildPanel({
  chart,
  library,
  key,
  title,
  series,
  show,
  xValues,
  state,
  values,
  emphasisKeys,
  linked,
  first,
  split,
  order = null,
  baseline = null,
  titled = false,
  rows = null,
  rowAt = null,
}) {
  const held = holdsStill(chart);
  const amounts = writtenAmounts(chart);
  // DG-563: the baseline is drawn first, under the panel's own series, in the context grey.
  const own = series;
  series = baseline ? [baseline, ...own] : own;
  const onScale = show.covered
    ? series.map((item) => ({
        ...item,
        points: item.points.filter((point) => show.covered.has(point.x)),
      }))
    : series;
  // A library drawing numbers the colours of the series it is given. Each keeps its own number
  // when a step leaves some out, and when one is emphasised, so the others can be greyed.
  // DG-563: so do panels, where a series keeps the colour it has in every other panel (`order`).
  const numbered =
    library &&
    !linked &&
    designSpec(chart).colorBy === undefined &&
    (split || held || (stepShowsData(chart.form) && emphasises(chart)));
  const colourAt = (item, index) => {
    const at = order ? order.indexOf(item.key) : -1;
    return at < 0 ? index : at;
  };
  const itemOf = (item, index) => {
    const behind = item === baseline;
    const emphasised = !behind && emphasisKeys.includes(item.key);
    const points = show.period
      ? item.points.filter((point) => show.period.shown.has(point.x))
      : item.points;
    return {
      key: item.key,
      name: item.name,
      dataKey: `s${index}`,
      emphasised,
      // `plain`: nothing is emphasised, every series is drawn alike.
      tone: behind ? "context" : toneOf(item.key, emphasisKeys),
      ...(behind ? { baseline: true, showName: !split || first } : {}),
      color: numbered
        ? `var(--chart-${(colourAt(item, index) % LIBRARY_COLOURS) + 1})`
        : (linked?.find((other) => other.key === item.key)?.color ?? null),
      count: points.length,
      first: points[0] ?? null,
      last: points.at(-1) ?? null,
      unit: seriesUnit(chart, item.key),
      // DG-559: the number format of its own column, else the first value column's.
      ...(seriesFormat(chart, item.key).format
        ? { writing: seriesFormat(chart, item.key) }
        : {}),
      ...(amounts
        ? {
            amountTexts: xValues.map(
              (x) => amounts.get(item.key)?.get(x) ?? null,
            ),
          }
        : {}),
      points,
    };
  };
  const shows = (item) =>
    item === baseline || !show.series || show.series.includes(item.key);
  const drawn = series.flatMap((item, index) =>
    shows(item) ? itemOf(item, index) : [],
  );
  // DG-557: which side of a middle line a series is on depends on all of them, so one a step
  // leaves out is handed over without its values.
  const stacked = standsFromMiddle(chart)
    ? series.map((item, index) =>
        itemOf(shows(item) ? item : { ...item, points: [] }, index),
      )
    : drawn;
  const byX = drawn.map(
    (item) => new Map(item.points.map((point) => [point.x, point.y])),
  );
  const data = xValues.map((x) => {
    const row = { x };
    for (const [index, item] of drawn.entries())
      row[item.dataKey] = byX[index].get(x) ?? null;
    return row;
  });
  const drawnOwn = drawn.filter((item) => !item.baseline);
  const lasts = drawnOwn
    .filter((item) => item.last !== null)
    .map((item) => item.last.y);
  // The panel's last value: the mean of its series' last values, as `chartPanels` ranks it.
  const last =
    lasts.length > 0
      ? lasts.reduce((sum, value) => sum + value, 0) / lasts.length
      : null;
  const number = (value) =>
    withUnit(formatChartNumber(value, values), values.unit);
  // DG-557: a line that runs through 0 where a value is missing needs the 0 on its axis.
  const wholeX = show.covered ?? new Set(xValues);
  const fillsWithZero =
    chartForm(chart.form)?.draws === "line" &&
    designSpec(chart).nulls === "zero" &&
    onScale.some(
      (item) => new Set(item.points.map((point) => point.x)).size < wholeX.size,
    );

  const lines = state.marks.filter((mark) => mark.kind === "reference-line");
  // DG-563: the two colours of a `good-above` or `good-below` shade follow one line: the one
  // the panel draws, else its emphasised one. Between several lines they would say nothing.
  const emphasisedOwn = drawnOwn.filter((item) => item.emphasised);
  const followed =
    drawnOwn.length === 1
      ? drawnOwn[0]
      : emphasisedOwn.length === 1
        ? emphasisedOwn[0]
        : null;
  const referenceLines = lines.map((mark) => ({
    id: mark.id,
    value: mark.value,
    label: mark.label,
    text: [mark.label, number(mark.value)].filter(Boolean).join(" "),
    // The label sits at the end of the line, where the data ends: under the line when the
    // data ends on or above it, so the data line never runs through the label.
    labelSide: last !== null && last >= mark.value ? "below" : "above",
    // Split into panels, the label is written once, in the first panel.
    showLabel: !split || first,
    shade: mark.shade,
    follows: mark.shade.startsWith("good-")
      ? (followed?.dataKey ?? null)
      : null,
  }));
  const targets = panelTargets(chart, state.marks, {
    rows,
    rowAt,
    followed,
    show,
    number,
    split,
    first,
  });
  const ranges = state.marks
    .filter((mark) => mark.kind === "range")
    .flatMap((mark) => shownRange(mark, show.period) ?? [])
    .map((mark) => ({
      id: mark.id,
      axis: mark.axis,
      from: mark.from,
      to: mark.to,
      label: mark.label,
      showLabel: !split || first,
    }));
  const notes = [];
  for (const mark of state.marks) {
    if (mark.kind !== "note") continue;
    // A note on a series is drawn where that series is; one without, on the first drawing.
    const on = mark.at.series
      ? drawn.find((item) => item.key === mark.at.series)
      : first
        ? drawn.find((item) =>
            item.points.some((point) => point.x === mark.at.x),
          )
        : undefined;
    const point = on?.points.find((candidate) => candidate.x === mark.at.x);
    if (!on || !point) continue;
    notes.push({
      id: mark.id,
      x: mark.at.x,
      y: point.y,
      series: on.key,
      text: mark.text,
      // DG-556: where the author put the text; without it the drawing finds a place.
      ...(mark.textAt ? { textAt: mark.textAt } : {}),
    });
  }

  const single = drawnOwn.length === 1 ? drawnOwn[0] : null;
  // DG-559: a chart that says how it writes dates is read out that way too.
  const writing = xWriting(chart);
  const xType = chart.data.columns.find(
    (column) => column.key === chart.encoding.x,
  )?.type;
  const writeX = (x) =>
    hasWriting(writing) ? formatChartX(x, xType, writing) : x;
  const sentences = describeSeries(drawn, values, lines, writeX);
  // A step that hides a mark moves the axis, unless the chart is one that holds it still.
  const heldTargets = held
    ? panelTargets(chart, chart.marks, {
        rows,
        rowAt,
        followed,
        show: { ...show, period: null },
        number,
        split,
        first,
      })
    : targets;
  const onAxis = [
    ...(held ? chart.marks : state.marks).flatMap((mark) =>
      mark.kind === "reference-line"
        ? [mark.value]
        : mark.kind === "range" && mark.axis === "y"
          ? [mark.from, mark.to]
          : [],
    ),
    // DG-563: the axis holds every tick of a target.
    ...heldTargets.flatMap((target) =>
      target.points.map((point) => point.value),
    ),
  ];
  return {
    key,
    title,
    // DG-563: an authored panel title says what it wants to; the last value is not added to it.
    lastText:
      !titled && single?.last
        ? withUnit(
            formatChartNumber(single.last.y, { ...values, ...single.writing }),
            single.unit,
          )
        : null,
    emphasised: drawnOwn.some((item) => item.emphasised),
    series: drawn.map(({ points: _points, ...item }) => item),
    data,
    library: library ? libraryInput(chart, stacked, data) : null,
    // DG-563: panels of a library drawing are given their axis, so that it can be shared; a pie
    // has none.
    range:
      library && chartForm(chart.form)?.draws !== "pie"
        ? heldRange(chart, onScale, onAxis, show.covered, split)
        : null,
    named: own.length > 1,
    marks: { referenceLines, ranges, notes, targets },
    description: [
      ...sentences,
      ...notes.map((note) =>
        sayChart(chartWords(chart.language).noteAt, {
          x: writeX(note.x),
          text: note.text,
        }),
      ),
    ].join(" "),
    values: [
      ...onScale.flatMap((item) => item.points.map((point) => point.y)),
      ...onAxis,
      ...(fillsWithZero ? [0] : []),
    ],
  };
}

/**
 * DG-563: the targets a panel draws: each row's value in the target's column, at its x value.
 * Without a series column a row is one x value (the first row of it counts); with one, the
 * ticks follow the series the panel draws, else its one emphasised series, else none are drawn.
 * `rows`: the indexes of the panel's rows (all when null); `rowAt` turns them into rows of the
 * whole chart, so a dragged tick sets the right cell.
 */
function panelTargets(
  chart,
  marks,
  { rows, rowAt, followed, show, number, split, first },
) {
  const { columns } = chart.data;
  const indexOf = (key) => columns.findIndex((column) => column.key === key);
  const xAt = indexOf(chart.encoding.x);
  const seriesAt =
    chart.encoding.series === null ? -1 : indexOf(chart.encoding.series);
  const indexes = rows ?? chart.data.rows.map((_row, index) => index);
  const targets = [];
  for (const mark of marks) {
    if (mark.kind !== "target") continue;
    const at = indexOf(mark.column);
    if (at < 0) continue;
    const column = columns[at];
    const follows = seriesAt < 0 ? null : (followed?.key ?? null);
    const seen = new Set();
    const points = [];
    if (seriesAt < 0 || follows !== null)
      for (const index of indexes) {
        const row = chart.data.rows[index];
        const x = row[xAt];
        if (seen.has(x)) continue;
        if (seriesAt >= 0 && String(row[seriesAt]) !== String(follows))
          continue;
        if (show.period && !show.period.shown.has(x)) continue;
        seen.add(x);
        const value = row[at];
        if (typeof value !== "number") continue;
        const whole = rowAt ? rowAt(index) : index;
        points.push({ x, value, row: whole < 0 ? null : whole });
      }
    const label = mark.label || column.label || column.key;
    targets.push({
      id: mark.id,
      column: mark.column,
      label,
      text: label,
      showLabel: !split || first,
      // With a series column: the series the ticks follow, null when there is none to follow.
      follows: seriesAt < 0 ? null : (followed?.dataKey ?? null),
      waiting: seriesAt >= 0 && follows === null,
      computed: isComputed(column),
      points,
      texts: points.map((point) => number(point.value)),
    });
  }
  return targets;
}

/**
 * DG-562: the part a step puts in focus, or null when nothing is to be dimmed: the part is hidden
 * at this size, or it is the only one shown.
 */
export const sheetFocus = (focus, parts) =>
  parts.length > 1 && parts.some((part) => part.id === focus) ? focus : null;

/** The series at least one chart part draws at a step (DG-558), whatever part that is. */
function seriesShown(chart, state) {
  const all = chartSeries(chart).map((item) => item.key);
  const charts = chart.parts.filter((part) => part.kind === "chart");
  return new Set(
    (charts.length > 0 ? charts : [{}]).flatMap((part) =>
      part.series
        ? [part.series]
        : state.series && stepShowsData(part.form ?? chart.form)
          ? state.series
          : all,
    ),
  );
}

/** The model of a chart sheet: everything the component draws, at one step and one width. */
export function chartSheetModel(authoredChart, options = {}) {
  // DG-557: two rows of one name are both drawn; a chart of shares is drawn and read in percent.
  const chart = sharesChart(distinctNames(authoredChart));
  const width = Object.hasOwn(SHEET_WIDTHS, options.width ?? "")
    ? options.width
    : "full";
  const step = chart.steps.some((item) => item.id === options.step)
    ? options.step
    : null;
  const state = resolveChartState(chart, step);
  const values = computeChartValues(chart, { step });
  // What the sheet claims in words and figures is the chart as authored: every mark, the
  // authored emphasis. A step changes what is drawn, never what the headline says.
  const claim = step === null ? values : computeChartValues(chart);
  const form = chartForm(chart.form);
  const mode = sheetDrawMode(chart.form);
  // DG-562: one colour per series in every part. A part's own chart takes the whole chart's
  // colours and emphasis: it may hold one series only and cannot know either.
  const linked = options.part ? options.part.linked : linkedSeries(chart);
  // DG-558: a series the step hides is neither emphasised nor picked.
  const visible = seriesShown(chart, state);
  const highlight =
    linked?.find(
      (item) => item.key === options.highlight && visible.has(item.key),
    )?.key ?? null;
  // DG-563: every series the emphasis sets apart, wholly or by one of its values.
  const ruled = values.emphasis.keys.filter((key) => visible.has(key));
  const emphasisKeys =
    options.part && linked
      ? options.part.emphasisKeys
      : highlight !== null
        ? [highlight]
        : ruled;
  // The single values set apart; a reader's highlight sets apart its whole series instead.
  const emphasisMarks =
    options.part && linked
      ? options.part.emphasisMarks
      : highlight !== null
        ? []
        : values.emphasis.marks.filter(
            (mark) => mark.series === null || visible.has(mark.series),
          );
  const coloured =
    linked !== null && partColouredBySeries(chart, { form: chart.form });
  const drawn = {
    state,
    values,
    emphasisKeys,
    linked: coloured ? linked : null,
  };
  const title = options.part?.title ?? null;

  const filledHeadline = textSlot(chart.text.headline, claim, true);
  // A placement may hide the headline and the subheader there (DG-562, `heading=false`).
  const heading = options.heading !== false;
  const headline = heading ? filledHeadline : null;
  const subheader = heading
    ? textSlot(chart.text.subheader, claim, true)
    : null;
  const note = textSlot(chart.text.note, claim, true);
  // A source line and a byline hold no value placeholders (docs/chart-format.md, "text").
  const source = textSlot(chart.text.source, claim, false);
  const byline = textSlot(chart.text.byline, claim, false);
  // DG-561: for screen readers only, so there is nothing to switch off.
  const description = textSlot(
    { ...chart.text.description, show: true },
    claim,
    true,
  );
  const laid = layoutParts(chart, claim, emphasisKeys, linked, width);

  const xColumn = chart.data.columns.find(
    (column) => column.key === chart.encoding.x,
  );
  const allX = chartXValues(chart);
  // A part's own chart may lack the ends of the period: the whole chart reads it.
  const period = options.part
    ? options.part.period
    : state.period && {
        shown: new Set(periodXValues(chart, state.period)),
        rank: xRank(xColumn.type, allX),
      };
  const show = stepShowsData(chart.form)
    ? {
        series: state.series,
        period,
        covered: options.part ? options.part.covered : coveredXValues(chart),
      }
    : { series: null, period: null, covered: null };
  const xValues = show.period
    ? allX.filter((x) => show.period.shown.has(x))
    : allX;

  // Panels: the sheet's own lines, and the library's areas, bars and pies (DG-563).
  const names =
    mode === "line" || (mode === "auto" && drawsPanels(chart.form))
      ? chartPanels(chart, { step })
      : [];
  const everySeries = chartSeries(chart);
  const order = everySeries.map((item) => item.key);
  const split = names.length > 0;
  // DG-563: without `by`, one panel per series.
  const by = split
    ? chart.data.columns.findIndex((column) => column.key === state.panels.by)
    : -1;
  const baseline =
    split && drawsBaseline(chart.form)
      ? (everySeries.find((item) => item.key === state.panels.baseline) ?? null)
      : null;
  const groups = names.map((name) => {
    const series =
      by < 0
        ? everySeries.filter((item) => item.key === name)
        : chartSeries(
            chart,
            chart.data.rows.filter((row) => row[by] === name),
          );
    // DG-558: a panel without a series of this step is not drawn, but stays in the scale.
    const drawnHere = series.some(
      (item) => !show.series || show.series.includes(item.key),
    );
    // A series of wide data is named by its column's label.
    const named = String(by < 0 ? (series[0]?.name ?? name) : name);
    // DG-563: an authored title holds values of this panel's data alone; one that cannot be
    // filled now stays as written, as every chart text does.
    const filled = state.panels.title
      ? fillChartText(
          state.panels.title,
          panelChartValues(chart, name, { step, name: named }),
        )
      : { text: named, unresolved: [] };
    return {
      name,
      title: filled.text,
      unresolved: filled.unresolved,
      series,
      drawnHere,
      // DG-563: the rows of the panel, for its targets.
      rows:
        by < 0
          ? null
          : chart.data.rows.flatMap((row, index) =>
              row[by] === name ? [index] : [],
            ),
    };
  });
  const rowAt = options.part?.rowAt ?? null;
  const built = split
    ? groups.map(({ name, title: named, series, rows }, index) =>
        buildPanel({
          rows,
          rowAt,
          chart,
          library: mode === "auto",
          order,
          baseline,
          key: String(name),
          title: named,
          titled: state.panels.title !== null,
          series,
          show,
          xValues,
          ...drawn,
          first: index === groups.findIndex((item) => item.drawnHere),
          split,
        }),
      )
    : [
        buildPanel({
          chart,
          library: mode === "auto",
          key: "chart",
          rowAt,
          title: title ?? chart.title,
          series: chartSeries(chart),
          show,
          xValues,
          ...drawn,
          first: true,
          split,
        }),
      ];

  const shared = !split || state.panels.sharedScale;
  // DG-557: lines fit their axis to the values, unless the chart asks for 0 on it.
  const zero = linesFromZero(chart) ? [0] : [];
  const spanOf = (numbers) =>
    numbers.length > 0 ? extent([...numbers, ...zero]) : null;
  const all = spanOf(built.flatMap((panel) => panel.values));
  const sharedScale = all ? niceScale(all[0], all[1]) : niceScale(0, 1);
  const shownPanels = split
    ? built.filter((_panel, index) => groups[index].drawnHere)
    : built;
  // DG-563: library panels on one scale share the widest of their axes.
  const ranges = shownPanels.flatMap((panel) => panel.range ?? []);
  const libraryRange =
    split && shared && ranges.length > 0
      ? niceScale(Math.min(...ranges), Math.max(...ranges)).domain
      : null;
  const panels = shownPanels.map(({ values: own, ...panel }) => {
    const span = shared ? null : spanOf(own);
    const scale = span ? niceScale(span[0], span[1]) : sharedScale;
    return {
      ...panel,
      ...(panel.range && libraryRange ? { range: libraryRange } : {}),
      y: {
        domain: scale.domain,
        // A small panel names the two ends of its axis; one chart, every step.
        // DG-557: without any value to place, the axis writes no number of its own.
        ticks:
          span === null && all === null
            ? []
            : split
              ? [scale.domain[0], scale.domain.at(-1)]
              : scale.ticks,
      },
    };
  });

  const scale =
    mode === "scale" ? scaleDrawing(chart, panels[0].marks, values) : null;
  if (scale) panels[0].description = scale.description;
  const table =
    mode === "table" ? tableDrawing(chart, { size: width, step }) : null;
  if (table) panels[0].description = table.description;
  const map = mode === "map" ? mapDrawing(chart, { size: width, step }) : null;
  if (map) panels[0].description = map.description;
  const tree =
    mode === "tree" ? treeDrawing(chart, { size: width, step }) : null;
  if (tree) panels[0].description = tree.description;
  const links = mode === "links" ? linkDrawing(chart, { size: width }) : null;
  if (links) panels[0].description = links.description;

  // The part that draws the panels; a size may put a small chart first (DG-562).
  const charts = laid.filter((part) => part.kind === "chart");
  const chartPart =
    charts.find(
      (part) => !part.small && part.series === null && part.form === chart.form,
    ) ?? charts[0];
  const inner =
    ((SHEET_WIDTHS[width] - 2 * SHEET_PADDING[width]) *
      (chartPart?.span ?? 12)) /
    12;
  const columns = split
    ? Math.max(
        1,
        Math.min(
          // DG-563: the author's count is the most; a narrow width holds fewer.
          state.panels.columns ?? PANEL_MAX_COLUMNS,
          panels.length,
          Math.floor(inner / PANEL_MIN_WIDTH),
        ),
      )
    : 1;

  const unresolved = [
    ...new Set(
      [
        headline,
        subheader,
        note,
        description,
        ...laid.filter((part) => part.kind === "text"),
        // DG-563: a panel title, filled per panel.
        ...groups,
      ]
        .filter(Boolean)
        .flatMap((item) => item.unresolved),
    ),
  ];

  const drawing = {
    form: {
      id: chart.form,
      label: form?.label ?? chart.form,
      mode,
      draws: form?.draws ?? null,
      stacked: chart.form.startsWith("stacked-"),
      // DG-557: each stack fills 100 %.
      shares: Boolean(chart.amounts),
      // DG-557: the stacks grow from a middle line to both sides.
      middle: standsFromMiddle(chart),
      // `bars` lie; grouped and stacked bars and a waterfall do where the chart asks for it (DG-557).
      lying:
        chart.form === "bars" ||
        (["bar", "waterfall"].includes(form?.draws) &&
          designSpec(chart).orientation === "horizontal"),
      // The drawing options of `design` the form reads (chart-design-options.mjs).
      // DG-559: a format of the value column wins over the chart-wide number format.
      design: { ...designSpec(chart), ...columnFormats(chart) },
      // The axes with options of their own, which a selection can name (library drawings only).
      axes: mode === "none" ? [] : designAxes(chart),
    },
    plot: {
      split,
      columns,
      sharedScale: shared,
      // DG-562: a small chart part with no large chart beside it is drawn low.
      small: false,
      // DG-562: the one series a chart part draws, written above it.
      title,
      // DG-562: drawn in the colours the parts share, so it needs no colour key of its own.
      linked: coloured,
      x: {
        key: xColumn.key,
        label: xColumn.label,
        type: xColumn.type,
        values: xValues,
        ...(hasWriting(xWriting(chart)) ? { writing: xWriting(chart) } : {}),
      },
      unit: values.unit,
      decimals: values.decimals,
      // DG-557: how each column writes its values, for a comparison or a target beside the series.
      columnUnits: Object.fromEntries(
        chart.data.columns.map(({ key, unit, format }) => [
          key,
          {
            unit: unit ?? null,
            writing: {
              format:
                format ??
                ((unit ?? null) === values.unit ? values.format : undefined),
            },
          },
        ]),
      ),
      ...(values.format ? { format: values.format } : {}),
      ...(values.language ? { language: values.language } : {}),
      emphasis: {
        mode: values.emphasis.mode,
        key: emphasisKeys[0] ?? null,
        keys: emphasisKeys,
        marks: emphasisMarks.map(({ series, x }) => ({ series, x })),
      },
      panels,
      // DG-557: a scale is not drawn from the series: every row is a segment of its own.
      ...(scale ? { scale } : {}),
      // DG-564: a table draws its rows, not the series.
      ...(table ? { table } : {}),
      ...(map ? { map } : {}),
      ...(tree ? { tree } : {}),
      ...(links ? { links } : {}),
    },
  };
  // DG-562: what each chart part draws. A part that draws the chart as it is shares the
  // sheet's drawing; one with its own form, series or a small width draws its own chart.
  const authored = new Map(chart.parts.map((part) => [part.id, part]));
  const wholeRows = new Map(chart.data.rows.map((row, index) => [row, index]));
  const parts = laid.map((part) => {
    if (part.kind !== "chart") return part;
    const own = partChart(
      chart,
      authored.get(part.id) ?? { id: part.id, width: "full" },
    );
    // `options.part`: this model is already one part's own chart; it draws as it is.
    if (own === chart || options.part) return { ...part, view: drawing };
    const sub = chartSheetModel(own, {
      step,
      width,
      part: {
        linked,
        emphasisKeys,
        emphasisMarks,
        period,
        covered: coveredXValues(chart),
        // DG-563: a part's rows are rows of the whole chart; a target's tick sets the whole's.
        rowAt: (index) => wholeRows.get(own.data.rows[index]) ?? -1,
        title:
          part.series === null
            ? null
            : (chartSeries(chart).find((item) => item.key === part.series)
                ?.name ?? part.series),
      },
    });
    return {
      ...part,
      view: { form: sub.form, plot: { ...sub.plot, small: part.low } },
    };
  });

  return {
    width,
    pixelWidth: SHEET_WIDTHS[width],
    step,
    form: drawing.form,
    // The sheet's accessible name: the headline as the reader sees it, else the chart's title.
    name: filledHeadline?.text ?? chart.title,
    headline,
    subheader: subheader && {
      ...subheader,
      ...nameRuns(subheader.text, chart, emphasisKeys, linked),
    },
    note,
    source,
    byline,
    description,
    // DG-562: the data download and the logo, when switched on.
    download: chart.text.download?.show === true,
    logo: chart.text.logo?.show === true,
    unresolved,
    parts,
    focus: sheetFocus(state.focus, parts),
    linked:
      linked === null
        ? null
        : {
            series: linked.map((item) => ({
              ...item,
              tone: toneOf(item.key, emphasisKeys),
              shown: visible.has(item.key),
            })),
            highlight,
            // One colour key: the key figures are it when they name every series, else a line.
            keyLine: linked.some(
              (item) =>
                !parts.some(
                  (part) =>
                    part.kind === "figure" && part.seriesKey === item.key,
                ),
            ),
          },
    // Pointing at an x value in one part moves the others: there is another part to move.
    sharesHover: parts.filter((part) => part.kind !== "text").length > 1,
    plot: drawing.plot,
  };
}

// ---------------------------------------------------------------- hover

/**
 * The index of the position nearest to `at` (both in the same unit, pixels of a panel); the
 * earlier one when two are equally near; -1 when there is none.
 */
export function nearestPointIndex(positions, at) {
  let best = -1;
  let distance = Infinity;
  for (const [index, position] of positions.entries()) {
    if (!Number.isFinite(position)) continue;
    const away = Math.abs(position - at);
    if (away < distance) {
      best = index;
      distance = away;
    }
  }
  return best;
}

/** An x value as a reader reads it: `2026-06` is "Jun 2026", `2026-06-12` is "12 Jun 2026". */
export const formatSheetX = (x, type, writing) =>
  formatChartX(x, type, writing);

/**
 * DG-559: the categories of a bar chart with dates, as its dates are written; null where they
 * stay as they are: without dates. Two dates that would read the same
 * (bars by day, written by month) would be drawn as one bar, so all are then written whole.
 */
export function sheetXTexts(plot) {
  const { type, values, writing } = plot.x;
  if (type !== "date") return null;
  for (const way of [writing, { language: writing?.language }]) {
    const texts = values.map((x) => formatChartX(x, type, way));
    if (new Set(texts).size === values.length) return texts;
  }
  return null;
}

/**
 * DG-559: the dates a formatted date axis writes: at most `count`, each the first of its text
 * ("Q1 2026" once), evenly spread from the first. Also for months and years without a format, which
 * the library writes as days ("Jan 1"). A small panel of a split chart names the first and the last:
 * two closer ones would run into each other. Null for other dates without a format.
 */
export function sheetXTicks(plot, count) {
  const { type, values, writing } = plot.x;
  if (type !== "date") return null;
  if (!writing?.format && values.some((x) => String(x).split("-").length > 2))
    return null;
  const firsts = new Map();
  for (const x of [...values].sort()) {
    const text = formatChartX(x, type, writing);
    if (!firsts.has(text)) firsts.set(text, x);
  }
  const all = [...firsts.values()];
  if (plot.split) return all.length > 1 ? [all[0], all.at(-1)] : all;
  const every = Math.max(1, Math.ceil(all.length / Math.max(1, count)));
  return all.filter((_, index) => index % every === 0);
}

/** The least distance between two written dates, in pixels: "Jan 12" and a space. */
const DATE_LABEL_ROOM = 52;

/**
 * The dates written under an axis whose `count` evenly counted dates would touch: from the first
 * on, each with room for its text, and the last date always. Null when they all have room.
 * `at` gives a date's place in pixels.
 */
export function spacedDates(values, at, count) {
  const dates = [...new Set(values)].sort();
  const steps = Math.min(count, dates.length) - 1;
  if (steps < 1) return null;
  const counted = Array.from({ length: steps + 1 }, (_, index) =>
    Math.round((index / steps) * (dates.length - 1)),
  );
  const room = (from, to) => Math.abs(at(to) - at(from));
  const touches = (from, to) => room(from, to) < DATE_LABEL_ROOM;
  if (!counted.some((i, n) => n && touches(dates[counted[n - 1]], dates[i])))
    return null;
  const last = dates.at(-1);
  const least = Math.max(DATE_LABEL_ROOM, room(dates[0], last) / steps);
  const kept = [dates[0]];
  for (const date of dates)
    if (room(kept.at(-1), date) >= least && !touches(date, last))
      kept.push(date);
  if (!touches(kept.at(-1), last)) kept.push(last);
  return kept;
}

/** DG-559: the library's number and date settings for the formats of the drawn columns. */
function columnFormats(chart) {
  const formatOf = (key) =>
    chart.data.columns.find((column) => column.key === key)?.format;
  const number = formatOf(chart.encoding.y[0]);
  const date = formatOf(chart.encoding.x);
  return {
    ...(number
      ? {
          currency: undefined,
          valueFormat: {
            style: "number",
            ...(number.style === "short"
              ? { abbreviate: true }
              : { abbreviate: false, grouping: number.style === "grouped" }),
            ...(number.decimals === undefined
              ? {}
              : { decimals: number.decimals }),
            // DG-557: every label of the axis says that it is a share.
            ...(chart.amounts ? { suffix: " %" } : {}),
          },
        }
      : {}),
    // The library's own steps; it has none for quarters.
    ...(date?.style === "year" || date?.style === "month"
      ? { dateFormat: date.style }
      : {}),
  };
}

/**
 * The number of the x value a library chart names as `category`: the value itself, its text, or
 * (on a time axis) the date the library read it as. -1 when the data has no such value.
 */
export function sheetXIndex(plot, category) {
  if (category === null || category === undefined) return -1;
  const { values } = plot.x;
  return category instanceof Date
    ? values.findIndex(
        (value) => new Date(value).getTime() === category.getTime(),
      )
    : values.findIndex((value) => String(value) === String(category));
}

/**
 * DG-563: how a drawn mark stands while single values are set apart: `associated` for a mark
 * that is set apart, wholly or as the value at its x, `excluded` for every other one, which the
 * drawing greys. Undefined while no single value is set apart, so a series emphasis keeps its
 * colours alone. `index` is the mark's x value in `plot.x.values`, `seriesKey` its series or
 * null when the mark belongs to none.
 */
export function sheetMarkState(plot, index, seriesKey) {
  const { keys, marks } = plot.emphasis;
  if (marks.length === 0) return undefined;
  // A series no single value names is set apart as a whole.
  if (
    seriesKey !== null &&
    keys.includes(seriesKey) &&
    !marks.some((mark) => mark.series === seriesKey)
  )
    return "associated";
  const x = index < 0 ? undefined : plot.x.values[index];
  return x !== undefined &&
    marks.some(
      (mark) =>
        String(mark.x) === String(x) &&
        (mark.series === null || mark.series === seriesKey),
    )
    ? "associated"
    : "excluded";
}

/**
 * Every key figure of the sheet as it stands while the reader points at `x`, an x value of the
 * data: by the part's ID, the value, the label, and the colour of the series it is about there.
 */
export function sheetFiguresAt(authoredChart, model, x) {
  const chart = distinctNames(authoredChart);
  const claim = computeChartValues(chart);
  const authored = new Map(chart.parts.map((part) => [part.id, part]));
  const keys = model.plot.emphasis.keys;
  return new Map(
    model.parts
      .filter((part) => part.kind === "figure")
      .map((part) => {
        const about = {
          values: claim,
          series: authored.get(part.id)?.series,
          at: x,
        };
        const seriesKey = figureSeriesKey(chart, part.figure, about);
        return [
          part.id,
          {
            ...chartFigure(chart, part.figure, about),
            seriesKey,
            ...figureInk(model.linked?.series, keys, seriesKey),
          },
        ];
      }),
  );
}

/**
 * A value against a reference line: how far, on which side, and the words for it
 * ("2 below Target", "On Target"). The distance is compared as it is written, so a value that
 * reads the same as the line is on it.
 */
export function referenceDifference(value, line, decimals = 0, writing = {}) {
  const words = chartWords(writing.language);
  const name = line.label || words.referenceLine;
  const written = { ...writing, decimals };
  const away = Math.abs(value - line.value);
  const distance = formatChartNumber(away, written);
  const relation = readsAsZero(away, written)
    ? "on"
    : value < line.value
      ? "below"
      : "above";
  const said = {
    on: words.onLine,
    below: words.belowLine,
    above: words.aboveLine,
  };
  return {
    id: line.id,
    relation,
    delta: value - line.value,
    text: sayChart(said[relation], { line: name, distance }),
  };
}

/**
 * What a hover at the x value number `index` shows: for every panel its series' values there
 * (with the unit, and against each reference line the panel draws), and one sentence for the
 * panel `panelKey` (the first panel without one), which is the tooltip as a screen reader
 * hears it. Null when the index is outside the x values.
 */
export function sheetHover(model, index, panelKey = null) {
  const { plot } = model;
  if (!Number.isInteger(index) || index < 0 || index >= plot.x.values.length)
    return null;
  const x = plot.x.values[index];
  const xText = formatSheetX(x, plot.x.type, plot.x.writing);
  const words = chartWords(plot.language);
  const panels = plot.panels.map((panel) => {
    const row = panel.data[index] ?? {};
    const rows = panel.series.map((series) => {
      const value = row[series.dataKey];
      const has = typeof value === "number";
      const written = { ...plot, ...series.writing };
      return {
        key: series.key,
        name: series.name,
        tone: series.tone,
        value: has ? value : null,
        text: has ? shareText(plot, series, value, index) : null,
        differences: has
          ? panel.marks.referenceLines.map((line) =>
              referenceDifference(value, line, plot.decimals, {
                format: written.format,
                language: written.language,
              }),
            )
          : [],
      };
    });
    const single = rows.length === 1 ? rows[0] : null;
    return {
      key: panel.key,
      title: panel.title,
      rows,
      // What a small panel writes in place of its last value while the hover lasts.
      valueText: single ? (single.text ?? words.noValue) : null,
    };
  });
  const about =
    panels.find((panel) => panel.key === panelKey) ?? panels[0] ?? null;
  const said = (about?.rows ?? []).map((row) =>
    row.text === null
      ? sayChart(words.hasNoValue, { name: row.name })
      : [`${row.name} ${row.text}`, ...row.differences.map((d) => d.text)].join(
          ", ",
        ),
  );
  return {
    index,
    x,
    xText,
    panelKey: about?.key ?? null,
    panels,
    sentence: `${[xText, said.join("; ")].filter(Boolean).join(": ")}.`,
  };
}
