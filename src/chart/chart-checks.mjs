/**
 * DG-561 (milestone 1): the chart checks. A check reads a chart as a reader will meet it and says
 * in one plain sentence what to fix and why it matters to that reader: unreadable on a phone,
 * colours that cannot be told apart, no headline for a screen reader to announce, no source, a
 * bar axis that does not start at zero, too many series, a form that does not fit the data.
 * The contract (every check, its severity, its threshold and its fix route) is
 * docs/chart-checks.md.
 *
 * Pure and React free, no DOM and no Node APIs: the chart editor, the server and MCP import the
 * same module, so they never disagree about a chart. A check never changes the chart; it is
 * advice with a route to the fix, and a chart that fails a check is still a valid chart.
 *
 * Exports
 * - `CHART_CHECK_SEVERITIES`: `blocking`, `warning`, `hint`, the most severe first.
 * - `CHART_CHECK_LIMITS`: every threshold a check uses.
 * - `CHART_CHECKS`: the catalogue, one entry per check, in the order results are listed.
 * - `checkChart(chart, { palette? })`: `{ results, notRun }` for a normalized chart (the `chart`
 *   of `loadChart`). `palette` is the theme's categorical chart colours in drawing order
 *   (`--chart-1`, `--chart-2`, ...), resolved to colour values; without it the two colour checks
 *   are listed in `notRun` instead of guessed. `regions` (DG-566) is how a filled map's place
 *   column matched the regions of its border layer (`mapRegionFindings`); without it the map
 *   check is listed in `notRun`.
 * - `mapRegionFindings(matching, rows)`: the `regions` option from `matchMapRegions`' answer
 *   (src/geography/match-map-regions.ts) for the chart's rows.
 *
 * A combined chart (DG-562) may draw several charts: a part in a form of its own, a part of one
 * series, a small part without panels. The checks read each chart as its part draws it
 * (`partChart`), never a chart no part draws. A finding about a part's own form or series leads to
 * that part; one about the chart's form, data or texts leads to the chart's settings, once. When
 * its parts share one colour per series (chart-linked.mjs), the colours are checked once, for the
 * whole chart.
 */
import {
  chartForm,
  PANEL_DRAWS,
  POINT_RULES,
  VALUE_DRAWS,
} from "../spec/chart-schema.mjs";
import {
  chartSeries,
  computeChartValues,
  distinctNames,
  plainName,
  windowChart,
} from "../spec/chart-values.mjs";
import {
  asksForMiddle,
  asksForShares,
  sharesChart,
  standsFromMiddle,
} from "../spec/chart-shares.mjs";
import {
  DESIGN_OPTIONS,
  designSpec,
  designValue,
} from "./chart-design-options.mjs";
import { SIMULATED_VISIONS, colourDistance } from "./chart-colour-vision.mjs";
import { linkedSeries, partColouredBySeries } from "./chart-linked.mjs";
import { scaleRows } from "./chart-scale.mjs";
import { treeMismatches, treeOfChart } from "../spec/chart-tree.mjs";
import { LINK_LIMITS, linksOfChart } from "../spec/chart-links.mjs";
import { partChart } from "./chart-sheet-model.mjs";
import {
  TABLE_COLUMN_PX,
  TABLE_NAME_PX,
  tableDrawing,
} from "./chart-table-model.mjs";

/** The severities, the most severe first. */
export const CHART_CHECK_SEVERITIES = Object.freeze([
  "blocking",
  "warning",
  "hint",
]);

/** Every threshold a check uses (product calls, DG-561 log 2026-12-06). */
export const CHART_CHECK_LIMITS = Object.freeze({
  /** Categories on a category axis a phone-width chart (about 360 px of drawing) still reads. */
  phoneCategories: 12,
  /** Characters of a category label or series name a phone shows whole. */
  labelLength: 20,
  /** The smallest Oklab distance (times 100) at which two series colours are told apart. */
  colourDistance: 5,
  /** Series a reader can match to a key or to line-end names. */
  series: 6,
  /** Series of a line chart that emphasises one: the others are grey context. */
  seriesWithEmphasis: 12,
  /** Slices a reader can compare in a pie. */
  pieSlices: 6,
  /** Pixels of table a phone shows without scrolling sideways (DG-564). */
  phoneTableWidth: 360,
});

const LIMITS = CHART_CHECK_LIMITS;

/**
 * The catalogue. `group` gathers checks for a panel; `palette` marks a check that needs the
 * theme's colours; `applies` says, in words, which charts it reads.
 */
export const CHART_CHECKS = Object.freeze(
  [
    {
      id: "bars-from-zero",
      group: "axis",
      // A warning, not a block (DG-561 log 2026-12-19): the only bars off zero are a waterfall's
      // when its author switches on Zoom to the changes, an offered choice the library draws
      // honestly (each step keeps its true length, the totals become points), so it may publish.
      severity: "warning",
      label: "Bars start at zero",
      applies: "Bar-drawn forms and waterfalls.",
    },
    {
      id: "pie-negative",
      group: "form",
      severity: "blocking",
      label: "A pie has no negative slice",
      applies: "Pie and donut.",
    },
    {
      id: "shares-negative",
      group: "form",
      severity: "blocking",
      label: "Shares of 100 % have no negative amount",
      applies: "Stacked areas and stacked bars drawn as shares of 100 %.",
    },
    {
      id: "middle-negative",
      group: "form",
      severity: "blocking",
      label: "Bars from a middle line have no negative amount",
      applies: "Stacked bars drawn from a middle line.",
    },
    {
      id: "tree-adds-up",
      group: "form",
      // Blocking (RS-42, driver tree round, DG-565): a parent whose own value is not what its
      // items make tells the reader a sum that is false.
      severity: "blocking",
      label: "A driver tree adds up",
      applies: "Driver tree.",
    },
    {
      id: "links-drawn",
      group: "form",
      // A warning (RS-42, driver tree round, DG-565 part D): the rows left out are named, and
      // what is drawn of the others is true.
      severity: "warning",
      label: "Every row is a link",
      applies:
        "Flow and network: rows without both names, a name linked to itself, no or a negative amount, a flow that leads back, or past the most names.",
    },
    {
      id: "source-missing",
      group: "source",
      severity: "warning",
      label: "Source line",
      applies: "Every chart, key-figure cards included.",
    },
    {
      id: "screen-reader-description",
      group: "screen-reader",
      severity: "warning",
      label: "Description for screen readers",
      applies: "Every drawn form; not key-figure cards.",
    },
    {
      id: "colours-distinct",
      group: "colour",
      severity: "warning",
      label: "Colours told apart",
      applies:
        "Forms the chart library colours by series, slice or column, and combined charts whose parts share one colour per series.",
      palette: true,
    },
    {
      id: "colours-colour-blind",
      group: "colour",
      severity: "warning",
      label: "Colours told apart with colour blindness",
      applies:
        "Forms the chart library colours by series, slice or column, and combined charts whose parts share one colour per series.",
      palette: true,
    },
    {
      id: "too-many-series",
      group: "series",
      severity: "warning",
      label: "Number of series",
      applies:
        "Line, area, stream, bar, radar and scatter forms; not a line, area or bar chart in panels.",
    },
    {
      id: "pie-too-many-slices",
      group: "form",
      severity: "warning",
      label: "Number of slices",
      applies: "Pie and donut.",
    },
    {
      id: "scale-rows",
      group: "form",
      severity: "warning",
      label: "Every row is a segment",
      applies: "Scale.",
    },
    {
      id: "emphasis-whole-series",
      group: "form",
      severity: "warning",
      label: "Single values set apart",
      applies:
        "Every drawn form but lines, bars, pie, donut, treemap, unit chart, table, filled map, heat grid and waterfall, when the emphasis of the chart or of a step sets apart single values.",
    },
    {
      id: "line-unordered-categories",
      group: "form",
      severity: "warning",
      label: "A line runs over an order",
      applies: "Line, area and stream forms with a text column across.",
    },
    {
      id: "phone-categories",
      group: "phone",
      severity: "warning",
      label: "Categories on a phone",
      applies:
        "Forms with a category axis (bars, two-point rows, waterfall, funnel, radar, heat grid) and a text column across.",
    },
    {
      id: "table-too-wide",
      group: "phone",
      severity: "warning",
      label: "A table fits a phone",
      applies:
        "Table with small charts, unless a phone shows it as a card per row.",
    },
    {
      id: "map-rows-unmatched",
      group: "form",
      severity: "warning",
      label: "Every row is a region",
      applies:
        "Filled map, once its border layer is loaded: rows whose place names no region of the layer.",
    },
    {
      id: "phone-long-labels",
      group: "phone",
      severity: "hint",
      label: "Label length on a phone",
      applies: "Every drawn form but scale; not key-figure cards.",
    },
  ].map((check) => Object.freeze({ palette: false, ...check })),
);

const CHECKS_BY_ID = new Map(CHART_CHECKS.map((check) => [check.id, check]));

/** DG-563: an emphasis that sets apart single values: a point rule, or a pick with an x value. */
const setsSingleValues = (emphasis) =>
  (emphasis.mode === "rule" && POINT_RULES.includes(emphasis.rule)) ||
  (emphasis.mode === "pick" &&
    (emphasis.picks ?? []).some((pick) => pick.x !== null));

/** Library types the general drawing colours one colour per series, by palette order. */
const SERIES_COLOURED = new Set([
  "area",
  "stream",
  "bar",
  "radar",
  "scatter",
  "bump",
  "dumbbell",
  "box",
  "strip",
  "histogram",
]);
/** Library types whose slices are the categories of the x column. */
const SLICED = new Set(["pie"]);
/** Library types with a category axis that every category takes a share of. */
const CATEGORY_AXIS = new Set([
  "bar",
  "dumbbell",
  "waterfall",
  "funnel",
  "radar",
  "heatmap",
]);
/** Library types that join their points in the order of the x column. */
const JOINED = new Set(["line", "area", "stream"]);
/** Library types whose series a reader tells apart by colour or by name. */
const SERIES_READ = new Set([
  "line",
  "area",
  "stream",
  "bar",
  "radar",
  "scatter",
]);

const VISION_WORDS = Object.freeze({
  deuteranopia: "red-green colour blindness (deuteranopia)",
  protanopia: "red-green colour blindness (protanopia)",
  tritanopia: "blue-yellow colour blindness (tritanopia)",
});

const MONTHS = [
  ["jan", "january"],
  ["feb", "february"],
  ["mar", "march"],
  ["apr", "april"],
  ["may", "may"],
  ["jun", "june"],
  ["jul", "july"],
  ["aug", "august"],
  ["sep", "september", "sept"],
  ["oct", "october"],
  ["nov", "november"],
  ["dec", "december"],
].flat();
const WEEKDAYS = [
  ["mon", "monday"],
  ["tue", "tuesday", "tues"],
  ["wed", "wednesday"],
  ["thu", "thursday", "thurs"],
  ["fri", "friday"],
  ["sat", "saturday"],
  ["sun", "sunday"],
].flat();

const shown = (slot) => slot.show && slot.text.trim() !== "";
const quote = (text) => `“${text}”`;
const listed = (names) =>
  names.length > 3
    ? `${names.slice(0, 3).map(quote).join(", ")} and ${names.length - 3} more`
    : names.map(quote).join(", ");

/** The column of the chart named `key`, and its index. */
function column(chart, key) {
  const index = chart.data.columns.findIndex((item) => item.key === key);
  return { index, column: chart.data.columns[index] ?? null };
}

/** The distinct values of the x column, in row order, gaps left out. */
function xValues(chart) {
  const { index } = column(chart, chart.encoding.x);
  if (index === -1) return [];
  const seen = new Set();
  for (const row of chart.data.rows)
    if (row[index] !== null && row[index] !== undefined) seen.add(row[index]);
  return [...seen];
}

/** Whether text categories read as a sequence: they carry numbers, or are months or weekdays. */
function readsAsSequence(values) {
  const words = values.map((value) =>
    String(value).trim().toLowerCase().replace(/\.$/, ""),
  );
  return (
    words.every((word) => /\d/.test(word)) ||
    words.every((word) => MONTHS.includes(word)) ||
    words.every((word) => WEEKDAYS.includes(word))
  );
}

/** The route to a chart part, whose settings hold its own form and its one series. */
const partRoute = (part) => ({
  view: "chart",
  select: { kind: "part", id: part.id },
});

/** The things the drawing tells apart by colour, in palette order, and the route to each. */
function colouredThings(chart, draws, part) {
  const spec = designSpec(chart);
  const colourBy = DESIGN_OPTIONS.find((option) => option.id === "colour-by");
  const byKey = designValue(chart, colourBy);
  if (spec.colorBy && typeof byKey === "string") {
    const { index, column: picked } = column(chart, byKey);
    if (picked?.type === "text") {
      const names = [
        ...new Set(
          chart.data.rows.map((row) => row[index]).filter((v) => v !== null),
        ),
      ];
      return names.map((name) => ({
        name: String(name),
        fix: "colour by a column with fewer values, or by none",
        route: { view: "chart", setting: "colour-by" },
      }));
    }
    return [];
  }
  if (SLICED.has(draws))
    return drawnSlices(chart, spec).map((name) => ({
      name: String(name),
      fix: "group the small slices as Other, or draw bars",
      route: sliceRoute(draws),
    }));
  return SERIES_COLOURED.has(draws) ? seriesThings(chart, part) : [];
}

/**
 * The series as things told apart by colour. Taking a series off the chart would take it off
 * every part: a part picks its own. A series named by a column leaves the chart with its rows, so
 * its fix is in the data.
 */
function seriesThings(chart, part) {
  const named = chart.encoding.series;
  return chartSeries(chart).map((series) => ({
    name: String(series.name),
    fix: part
      ? "let this part draw one series"
      : named
        ? "keep fewer series in the data"
        : "show fewer series",
    route: part
      ? partRoute(part)
      : named
        ? { view: "data", column: named }
        : { view: "chart", select: { kind: "series", id: series.key } },
  }));
}

/**
 * The slices a pie draws, in drawing (and colour) order: one per row with a value (two rows of
 * one name are two slices), and past `groupSmall.max` the largest kept in data order with the
 * rest folded into Other, last. As the chart library's `groupSmallSlices` folds: smallest value
 * first, the earlier of two equal slices first, never every slice, and nothing at all when the
 * values add up to zero or less.
 */
function drawnSlices(chart, spec = designSpec(chart)) {
  const points = chartSeries(distinctNames(chart))[0]?.points ?? [];
  const slices = points.map((point) => ({
    name: plainName(String(point.x)),
    value: Number.isFinite(point.y) ? point.y : 0,
  }));
  const kept = spec.groupSmall?.max;
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (typeof kept !== "number" || slices.length <= kept || total <= 0)
    return slices.map((slice) => slice.name);
  const fold = new Set(
    slices
      .map((slice, at) => ({ value: slice.value, at }))
      .sort((a, b) => a.value - b.value)
      .slice(0, Math.min(slices.length - kept, slices.length - 1))
      .map((slice) => slice.at),
  );
  return [
    ...slices.filter((_, at) => !fold.has(at)).map((slice) => slice.name),
    "Other",
  ];
}

const sliceRoute = (draws) =>
  draws === "pie"
    ? { view: "chart", setting: "slices-kept" }
    : { view: "chart", section: "form" };

/** The closest pair of colours, for `vision`, among the pairs `keep` lets through. */
function closestPair(things, palette, vision, keep = () => true) {
  let worst = null;
  for (let i = 0; i < things.length; i += 1)
    for (let j = i + 1; j < things.length; j += 1) {
      const a = palette[i % palette.length];
      const b = palette[j % palette.length];
      if (!keep(a, b)) continue;
      const distance = colourDistance(a, b, vision);
      if (distance === null) continue;
      if (!worst || distance < worst.distance)
        worst = { i, j, distance, vision };
    }
  return worst;
}

function result(id, message, route, detail = {}) {
  const check = CHECKS_BY_ID.get(id);
  return {
    id,
    group: check.group,
    severity: check.severity,
    message,
    route,
    detail,
  };
}

/**
 * The charts a drawn chart draws: one for the parts that draw the chart as it is, then one for
 * each part that draws it differently. `part` is set when the part has a form of its own, so its
 * findings are fixed in that part; `small` when it draws the chart's form without its panels.
 */
function drawings(chart) {
  const out = [];
  for (const part of chart.parts.filter((item) => item.kind === "chart")) {
    const drawn = partChart(chart, part);
    if (drawn === chart) {
      if (out[0]?.chart !== chart)
        out.unshift({ chart, part: null, small: null });
    } else {
      const own = drawn.form !== chart.form;
      out.push({ chart: drawn, part: own ? part : null, small: part });
    }
  }
  return out.length > 0 ? out : [{ chart, part: null, small: null }];
}

/**
 * DG-566: `matchMapRegions`' answer for a filled map's rows as the check reads it. A row matched
 * to an unavailable region or to more than one region is unmatched too; its suggestions are the
 * names of the regions it might mean, the closest first.
 */
export function mapRegionFindings(matching) {
  const name = (feature) =>
    String(feature?.properties?.name ?? feature?.properties?.id ?? "");
  const rows = [
    ...matching.unmatched.map(({ rowIndex, value, suggestions }) => ({
      row: rowIndex,
      value: String(value ?? ""),
      suggestions: suggestions.map(name).filter(Boolean),
    })),
    ...matching.ambiguous.map(({ rowIndex, value, candidates }) => ({
      row: rowIndex,
      value: String(value ?? ""),
      suggestions: candidates
        .map((candidate) =>
          "feature" in candidate ? name(candidate.feature) : "",
        )
        .filter(Boolean),
    })),
    ...matching.unavailable.map(({ rowIndex, value }) => ({
      row: rowIndex,
      value: String(value ?? ""),
      suggestions: [],
    })),
  ].filter((item) => item.value.trim() !== "");
  return { unmatched: rows.sort((a, b) => a.row - b.row) };
}

/** DG-566: the rows of a filled map that name no region; one click renames the sure ones. */
/**
 * DG-565: a parent with a value of its own must equal what its items make, within half a
 * percent; an empty cell is worked out instead, so it never fails.
 */
function treeAddsUp(chart, results) {
  const found = treeMismatches(treeOfChart(chart));
  if (found.length === 0) return;
  const label = (key) =>
    chart.data.columns.find((item) => item.key === key)?.label ?? key;
  const number = (value) => String(Number(value.toFixed(2)));
  const named = found.map(
    (item) =>
      `${quote(item.name)} in ${label(item.period)} is ${number(item.own)}, its items make ${number(item.made)}`,
  );
  const shown =
    named.length > 3
      ? `${named.slice(0, 3).join("; ")}; and ${named.length - 3} more`
      : named.join("; ");
  results.push(
    result(
      "tree-adds-up",
      `The tree does not add up: ${shown}. Correct the numbers, or empty the parent's cell so the tree works it out.`,
      { view: "data", column: found[0].period },
      {
        rows: new Set(found.map((item) => item.row)).size,
        mismatches: found.map(({ row, name, period, own, made }) => ({
          row,
          name,
          period,
          own,
          made,
        })),
      },
    ),
  );
}

/** Why a row of a flow or a network is not drawn, as the check says it. */
const LEFT_OUT = {
  empty: "it lacks a name at one end",
  self: "it links a name to itself",
  "no-amount": "it has no amount",
  "not-positive": "its amount is not above zero",
  "over-limit": `it brings in a name past the ${LINK_LIMITS.names} a reader can follow`,
  loop: "it leads back to a name the flow already passed, and a flow runs one way",
};

/** DG-565 part D: the rows of a flow or a network that draw no link, each with its reason. */
function linksDrawn(chart, results) {
  const skipped = linksOfChart(chart)?.skipped ?? [];
  if (skipped.length === 0) return;
  const named = skipped.map(
    (item) => `row ${item.row + 1} (${LEFT_OUT[item.reason]})`,
  );
  const shown =
    named.length > 3
      ? `${named.slice(0, 3).join("; ")}; and ${named.length - 3} more`
      : named.join("; ");
  results.push(
    result(
      "links-drawn",
      `${skipped.length === 1 ? "One row is" : `${skipped.length} rows are`} not drawn: ${shown}. Correct the row or take it out.`,
      { view: "data", column: chart.encoding.x },
      {
        rows: skipped.length,
        skipped: skipped.map(({ row, reason }) => ({ row, reason })),
      },
    ),
  );
}

function mapRows(chart, options, results, notRun) {
  const regions = options.regions;
  if (!regions || !Array.isArray(regions.unmatched))
    return notRun.push({ id: "map-rows-unmatched", reason: "no-borders" });
  const rows = regions.unmatched;
  if (rows.length === 0) return;
  const fixes = rows
    .filter((item) => item.suggestions.length > 0)
    .map((item) => ({
      row: item.row,
      from: item.value,
      to: item.suggestions[0],
    }));
  const named = rows.map((item) =>
    item.suggestions.length > 0
      ? `${quote(item.value)} (perhaps ${quote(item.suggestions[0])})`
      : quote(item.value),
  );
  const shown =
    named.length > 3
      ? `${named.slice(0, 3).join(", ")} and ${named.length - 3} more`
      : named.join(", ");
  results.push(
    result(
      "map-rows-unmatched",
      `${rows.length === 1 ? "One row names" : `${rows.length} rows name`} no region of this map, so ${rows.length === 1 ? "it is" : "they are"} left off it: ${shown}. Write the region's name or code as the map knows it.`,
      { view: "data", column: chart.encoding.x },
      { rows: rows.length, column: chart.encoding.x, fixes },
    ),
  );
}

/** The two colour checks, for things drawn in the palette's colours in their order. */
function colourChecks(things, part, options, results, notRun) {
  if (things.length < 2) return;
  const palette = Array.isArray(options.palette) ? options.palette : [];
  const skip = (reason) =>
    notRun.push(
      { id: "colours-distinct", reason },
      { id: "colours-colour-blind", reason },
    );
  if (palette.length === 0) return skip("no-palette");
  const normal = closestPair(things, palette, "normal");
  if (!normal) return skip("palette-unread");
  if (normal.distance < LIMITS.colourDistance)
    results.push(colourResult("colours-distinct", things, normal, part));
  // Only pairs a reader with normal vision tells apart: the others are reported above.
  const apart = (a, b) =>
    (colourDistance(a, b, "normal") ?? 0) >= LIMITS.colourDistance;
  const blind = SIMULATED_VISIONS.map((vision) =>
    closestPair(things, palette, vision, apart),
  )
    .filter(Boolean)
    .sort((a, b) => a.distance - b.distance)[0];
  if (blind && blind.distance < LIMITS.colourDistance)
    results.push(colourResult("colours-colour-blind", things, blind, part));
}

/**
 * The checks of one chart as it is drawn (not a key-figure card form). `linked`: the parts of the
 * whole chart share one colour per series.
 */
function drawnChecks({ chart, part, small }, linked, options, results, notRun) {
  const form = chartForm(chart.form);
  const draws = form?.draws ?? null;
  const partName = part
    ? `The part drawn as ${(form?.label ?? chart.form).toLowerCase()}`
    : "A small chart of this sheet";
  const x = column(chart, chart.encoding.x).column;
  const categories = x?.type === "text" ? xValues(chart) : [];
  const series = chartSeries(chart);
  const spec = designSpec(chart);

  if (draws === "waterfall" && spec.zoomToDifferences === true)
    results.push(
      result(
        "bars-from-zero",
        "The value axis is zoomed to the changes, so it no longer starts at zero and a small change looks large next to the totals: switch off Zoom to the changes unless the changes are the story.",
        { view: "chart", setting: "waterfall-zoom" },
        { setting: "waterfall-zoom" },
      ),
    );

  if (SLICED.has(draws)) {
    const negatives = series.flatMap((item) =>
      item.points.filter((point) => point.y < 0).map((point) => point.x),
    );
    if (negatives.length > 0)
      results.push(
        result(
          "pie-negative",
          `A pie cannot show the negative value of ${listed(negatives.map(String))}: its slices only make a whole when every value is above zero, so draw these numbers as bars.`,
          { view: "chart", section: "form" },
          { categories: negatives.map(String) },
        ),
      );
    const slices = drawnSlices(chart, spec);
    if (slices.length > LIMITS.pieSlices)
      results.push(
        result(
          "pie-too-many-slices",
          `This pie has ${slices.length} slices, and past ${LIMITS.pieSlices} a reader can no longer compare their sizes: keep the largest and group the rest as Other, or draw bars.`,
          sliceRoute(draws),
          { slices: slices.length, limit: LIMITS.pieSlices },
        ),
      );
  }

  if (draws === "tree") treeAddsUp(chart, results);
  if (draws === "sankey" || draws === "network") linksDrawn(chart, results);

  // DG-566: a row whose place names no region of the border layer is left off the map.
  if (draws === "choropleth") mapRows(chart, options, results, notRun);

  if (draws === "scale") {
    const { left } = scaleRows(chart);
    if (left > 0)
      results.push(
        result(
          "scale-rows",
          `${left === 1 ? "One row is" : `${left} rows are`} not drawn: a segment needs a start and an end that is higher, so fill in both values or take the row out.`,
          { view: "data", column: chart.encoding.y.at(-1) },
          { rows: left },
        ),
      );
  }

  // DG-563: a drawing that colours whole series only cannot set one value apart.
  if (
    draws !== null &&
    !VALUE_DRAWS.includes(draws) &&
    [chart.emphasis, ...(chart.steps ?? []).map((step) => step.state.emphasis)]
      .filter((emphasis) => emphasis !== null && emphasis !== undefined)
      .some(setsSingleValues)
  ) {
    const cannot =
      "colours whole series only, so the single values the story sets apart do not stand out on their own";
    results.push(
      part
        ? result(
            "emphasis-whole-series",
            `${partName} ${cannot}: set apart whole series, or draw this part as lines or bars.`,
            partRoute(part),
            { part: part.id },
          )
        : result(
            "emphasis-whole-series",
            `Drawn as ${(form?.label ?? chart.form).toLowerCase()}, this chart ${cannot}: set apart whole series, or draw lines or bars.`,
            { view: "chart", section: "form" },
            {},
          ),
    );
  }

  // The parts' shared colours are checked once, for the whole chart (`checkChart`).
  if (!(linked && partColouredBySeries(chart, { form: chart.form })))
    colourChecks(
      colouredThings(chart, draws, part),
      part,
      options,
      results,
      notRun,
    );

  // Lines, areas, bars and pies draw their panels (DG-563): on another form they split nothing.
  const splits = PANEL_DRAWS.includes(draws);
  if (SERIES_READ.has(draws) && !(splits && chart.panels !== null)) {
    const limit =
      draws === "line" && chart.emphasis.mode !== "off"
        ? LIMITS.seriesWithEmphasis
        : LIMITS.series;
    const many = `draws ${series.length} series, more than a reader can match to their names (${limit} at most)`;
    if (series.length > limit)
      results.push(
        small
          ? result(
              "too-many-series",
              `${partName} ${many}: let it draw the one series the story is about.`,
              partRoute(small),
              { series: series.length, limit, part: small.id },
            )
          : splits
            ? result(
                "too-many-series",
                `This chart ${many}: split it into one small chart per series, or keep only the ones the story is about.`,
                { view: "chart", section: "panels" },
                { series: series.length, limit },
              )
            : result(
                "too-many-series",
                `This chart ${many}: keep only the ones the story is about, or draw lines, areas or bars, which can be split into one small chart per series.`,
                { view: "chart", section: "form" },
                { series: series.length, limit },
              ),
      );
  }

  if (
    JOINED.has(draws) &&
    categories.length >= 3 &&
    !readsAsSequence(categories)
  )
    results.push(
      result(
        "line-unordered-categories",
        part
          ? `${partName} joins its points in order, but ${listed(categories.map(String))} have no order of their own, so the line suggests a trend that is not there: draw this part as bars.`
          : `A line joins its points in order, but ${listed(categories.map(String))} have no order of their own, so the line suggests a trend that is not there: draw bars, or put a date or number column across.`,
        part ? partRoute(part) : { view: "chart", section: "form" },
        { column: x.key, ...(part ? { part: part.id } : {}) },
      ),
    );

  if (CATEGORY_AXIS.has(draws) && categories.length > LIMITS.phoneCategories)
    results.push(
      result(
        "phone-categories",
        `On a phone ${categories.length} categories share a width of about 360 pixels, too little to read each one (${LIMITS.phoneCategories} at most): group the small ones, or keep the ones the story is about.`,
        { view: "data", column: x.key },
        { categories: categories.length, limit: LIMITS.phoneCategories },
      ),
    );

  // DG-564: a table a phone must scroll sideways hides its last columns from the reader.
  if (draws === "table" && (chart.table?.narrow ?? "drop") !== "cards") {
    const phone = tableDrawing(chart, { size: "phone" });
    const width = phone.columns.reduce(
      (sum, item) => sum + TABLE_COLUMN_PX[item.width],
      TABLE_NAME_PX,
    );
    if (width > LIMITS.phoneTableWidth)
      results.push(
        result(
          "table-too-wide",
          `On a phone this table is ${width} pixels wide, wider than the ${LIMITS.phoneTableWidth} a phone shows, so a reader must scroll sideways to see its last columns: hide columns on a phone, or show a card per row.`,
          { view: "chart", section: "table" },
          { width, limit: LIMITS.phoneTableWidth },
        ),
      );
  }

  const labels = [
    ...categories.map((label) => ({ label: String(label), column: x.key })),
    ...(series.length > 1
      ? series.map((item) => ({
          label: String(item.name),
          column: chart.encoding.series ?? item.key,
        }))
      : []),
  ];
  // A scale cuts no name: one without room in its segment stands under the axis.
  const long =
    draws === "scale"
      ? undefined
      : labels.find((item) => item.label.length > LIMITS.labelLength);
  if (long)
    results.push(
      result(
        "phone-long-labels",
        `${quote(long.label)} has ${long.label.length} characters, and on a phone a label longer than ${LIMITS.labelLength} is cut off: shorten it in the data so a reader sees the whole name.`,
        { view: "data", column: long.column },
        { label: long.label, column: long.column, limit: LIMITS.labelLength },
      ),
    );
}

function colourResult(id, things, pair, part) {
  const a = things[pair.i].name;
  const b = things[pair.j].name;
  const who =
    pair.vision === "normal"
      ? "a reader"
      : `a reader with ${VISION_WORDS[pair.vision]}`;
  return result(
    id,
    `${quote(a)} and ${quote(b)} are drawn in colours ${who} cannot tell apart, so the key cannot say which is which: ${things[pair.j].fix}.`,
    things[pair.j].route,
    {
      things: [a, b],
      vision: pair.vision,
      distance: Math.round(pair.distance * 10) / 10,
      limit: LIMITS.colourDistance,
      ...(part ? { part: part.id } : {}),
    },
  );
}

const sourceResult = () =>
  result(
    "source-missing",
    "The chart shows no source line, so a reader cannot tell where the numbers come from or whether to trust them: name the source under the chart.",
    { view: "chart", select: { kind: "source" } },
  );

/**
 * A chart with a headline passes: the headline is the name a screen reader says, and the sheet
 * reads out the numbers itself. Without one, the authored description says what the chart shows.
 */
const descriptionResult = () =>
  result(
    "screen-reader-description",
    "This chart has no headline and no description, so a reader who cannot see it hears its title but not what it shows: describe it for screen readers, or write a headline.",
    { view: "chart", section: "screen-readers" },
  );

const rank = (severity) => CHART_CHECK_SEVERITIES.indexOf(severity);
const order = new Map(CHART_CHECKS.map((check, index) => [check.id, index]));

/**
 * DG-557: a negative amount has no share of a whole, so the chart draws its amounts. Read from all
 * of the data: one such value anywhere, also outside the window, keeps the amounts everywhere.
 */
function negativeShares(chart) {
  if (
    !asksForShares(chart) ||
    sharesChart(chart) !== chart ||
    !drawings(chart).some((drawing) => drawing.chart.form === chart.form)
  )
    return [];
  const below = chartSeries(chart).filter((item) =>
    item.points.some((point) => point.y < 0),
  );
  if (below.length === 0) return [];
  return [
    result(
      "shares-negative",
      `A share of 100 % cannot show the negative values of ${listed(below.map((item) => String(item.name)))}, so this chart still draws the amounts: switch off Shares of 100 %, or draw these numbers as bars beside each other.`,
      { view: "chart", setting: "stack-shares" },
      { series: below.map((item) => item.key) },
    ),
  ];
}

/**
 * DG-557: the side of a middle line says which series an amount belongs to, so a negative one has
 * no place on it and the chart draws ordinary stacks.
 */
function negativeFromMiddle(chart) {
  if (
    !asksForMiddle(chart) ||
    standsFromMiddle(chart) ||
    !drawings(chart).some((drawing) => drawing.chart.form === chart.form)
  )
    return [];
  const below = chartSeries(chart).filter((item) =>
    item.points.some((point) => point.y < 0),
  );
  if (below.length === 0) return [];
  return [
    result(
      "middle-negative",
      `Bars from a middle line cannot show the negative values of ${listed(below.map((item) => String(item.name)))}, so this chart still draws ordinary stacks: write these numbers without a minus sign, since the side says what they are, or switch off From a middle line.`,
      { view: "chart", setting: "stack-middle" },
      { series: below.map((item) => item.key) },
    ),
  ];
}

/**
 * Checks a normalized chart. `results` lists what to fix, the most severe first, then in
 * catalogue order; `notRun` lists the checks that apply but could not run, with the reason
 * (`no-palette`, `palette-unread`).
 */
export function checkChart(chart, options = {}) {
  const results = [];
  const notRun = [];
  if (!shown(chart.text.source)) results.push(sourceResult());
  if (!chartForm(chart.form)?.card) {
    if (
      !shown(chart.text.headline) &&
      chart.text.description.text.trim() === ""
    )
      results.push(descriptionResult());
    const found = [...negativeShares(chart), ...negativeFromMiddle(chart)];
    const skipped = [];
    const linked = linkedSeries(chart) !== null;
    // DG-556: a chart is judged by the part of its data it shows.
    for (const drawing of drawings(windowChart(chart)))
      drawnChecks(drawing, linked, options, found, skipped);
    // With one series emphasised the others are grey: there are no colours to mix up.
    if (linked && computeChartValues(chart).emphasis.key === null)
      colourChecks(
        seriesThings(windowChart(chart), null),
        null,
        options,
        found,
        skipped,
      );
    // Two parts that meet the same problem, fixed in the same place, say it once.
    const said = new Set();
    const once = (item) => {
      const key = JSON.stringify([item.id, item.route]);
      return said.has(key) ? false : Boolean(said.add(key));
    };
    results.push(...found.filter(once));
    notRun.push(...skipped.filter(once));
  }
  results.sort(
    (a, b) =>
      rank(a.severity) - rank(b.severity) ||
      (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );
  return { results, notRun };
}
