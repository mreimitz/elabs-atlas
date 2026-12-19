/**
 * DG-555: every edit the chart editor makes, as a pure function of a chart of the chart format,
 * version 1 (docs/chart-format.md). React free, no DOM: the editor (chart-editor.tsx) calls
 * these and draws the result; a server or an MCP tool can call the same functions.
 *
 * Each edit takes a normalized chart (as `loadChart` returns it) and returns
 * `{ chart, diagnostics }`: the edited chart, normalized and valid, with no diagnostics; or
 * `chart: null` and the diagnostics of the format when the edit would leave an invalid chart.
 * The chart given is never changed. An edit that names a thing the chart does not have (an
 * unknown mark, part, step, row or column) returns one `unknown-reference` diagnostic.
 *
 * Edits that remove something also remove what pointed at it, so a plain removal stays valid:
 * - a removed mark leaves the steps that showed it;
 * - without a reference line, the rule that reads one is switched off (chart and steps);
 * - replaced data keeps the encoding where its columns still exist, and otherwise reads a new
 *   one from the columns; panels, a picked series, notes, the place of a note's text, periods,
 *   the window and a part's series that no longer match the data are dropped (`repairChart`).
 *
 * A drawn chart holds one chart part or more (DG-562): `addPart(chart, "chart", { width, series })`
 * adds a second chart, or a small chart of one series, beside the first. Arranging the parts on
 * the chart (chart-arrange.mjs) works out a new list of parts; `setParts` makes it the chart's,
 * and `newPart` gives the part a plus adds.
 *
 * The narrow sizes of a drawn chart (DG-562, chart-sizes.mjs) have edits of their own, none of
 * which changes the wide arrangement: `setPart` with `column` or `phone` (`hide` or `show`),
 * `moveSizeRow`, `setSizeRow` and `resetSize`. A part that is removed leaves them too, and the
 * charts are shown again at a size where none would be left.
 *
 * A key-figure card chart (DG-562) takes the same edits where it has the thing: its name and
 * texts, its parts (`addPart` with `card` or `text`, `removePart`, `movePart`, `setPart`), its
 * steps' titles and narrations, its data, and `setForm` among the card forms. Its measures,
 * period and options have edits of their own in chart-card-edit.mjs, exported from here too.
 *
 * Exports: the edits below and those of chart-card-edit.mjs; `parsePastedTable(text)` (pasted
 * cells to typed columns and rows); `setEncoding(chart, patch)` (which columns are drawn);
 * `setDesign(chart, path, value)` (one drawing option); `setColumnRole(chart, column, role, on)`
 * (what one column is used for, DG-559); `setWindow(chart, window)` (the part of the data shown,
 * DG-556); `setColumnFormat(chart, column, patch)` (how one column
 * is written, and its unit), `setColumnFormula(chart, column, formula)` (work it out from the
 * others) and `setLanguage(chart, language)`;
 * `shownState(chart, stepId)` (what a step, or the chart as authored, shows, as a step's
 * state); `editFailed(result)`.
 */
import {
  CHART_LIMITS,
  CHART_SIZES,
  COLUMN_KEY_PATTERN,
  FRAME_SWITCHES,
  FIGURE_VALUES,
  PART_DEFAULT_WIDTH,
  PART_WIDTHS,
  SERIES_FIGURE_VALUES,
  chartForm,
} from "../spec/chart-schema.mjs";
import { CARD_WIDTHS } from "../spec/chart-card-schema.mjs";
import {
  TABLE_LIMITS,
  keptTable,
  tableColumnKeys,
} from "../spec/chart-table.mjs";
import { MAP_FORM, keptMap, plainMap } from "../spec/chart-map.mjs";
import {
  TREE_FORM,
  PLAIN_TREE_FORM,
  isTreeForm,
  keptTree,
  operatorOf,
  plainTree,
} from "../spec/chart-tree.mjs";
import {
  formulaReads,
  isComputed,
  recomputed,
} from "../spec/chart-formula.mjs";
import {
  dataSource,
  isCardChart,
  normalizeChart,
  validateChart,
} from "../spec/chart-source.mjs";
import {
  chartFigure,
  chartSeries,
  chartXValues,
  periodXValues,
  resolveChartState,
  windowChart,
  xRank,
} from "../spec/chart-values.mjs";
import {
  addCardPart,
  finishCardChart,
  setCardForm,
} from "./chart-card-edit.mjs";
import { DESIGN_OPTIONS } from "./chart-design-options.mjs";
import { columnRoles, encodingRoles } from "./chart-encoding.mjs";
import { LINKED_SERIES_MAX } from "./chart-linked.mjs";
import { sizeRows } from "./chart-sizes.mjs";

export * from "./chart-card-edit.mjs";

const clone = (value) => structuredClone(value);

/**
 * The chart to change when the edit leaves the data alone: everything but the data is copied. A
 * large table would be most of the copy, and `finish` writes its rows anew in any case.
 */
const copied = (chart) => ({
  ...clone({ ...chart, data: null }),
  data: chart.data,
});

/**
 * The chart as the validator reads it: a filled-in chart holds "" where the author wrote no
 * label, title or narration, and the format refuses an empty text that is written out.
 */
function authoredShape(chart) {
  const filled = (entry, keys) => {
    const out = { ...entry };
    for (const key of keys) if (out[key] === "") delete out[key];
    return out;
  };
  return {
    ...chart,
    marks: Array.isArray(chart.marks)
      ? chart.marks.map((mark) => filled(mark, ["label"]))
      : chart.marks,
    steps: Array.isArray(chart.steps)
      ? chart.steps.map((step) => filled(step, ["title", "narration"]))
      : chart.steps,
  };
}

/** The result of an edit: the valid chart, or the diagnostics that refuse it. */
function finish(next) {
  if (isCardChart(next)) return finishCardChart(next);
  const source = { ...next, data: dataSource(next.data) };
  const diagnostics = validateChart(authoredShape(source));
  return diagnostics.length > 0
    ? { chart: null, diagnostics }
    : { chart: normalizeChart(source), diagnostics: [] };
}

/** A refusal that the format's validator would not word: the thing named does not exist. */
function refuse(path, message, code = "unknown-reference") {
  return {
    chart: null,
    diagnostics: [{ code, severity: "error", path, message }],
  };
}

/** Whether an edit was refused. */
export const editFailed = (result) => result.chart === null;

/** An ID of the chart's one ID space that is not in use: `base`, then `base-2`, `base-3`. */
function freeId(chart, base) {
  const used = new Set(
    [...chart.marks, ...chart.parts, ...chart.steps].map((item) => item.id),
  );
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1)
    if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

const NO_EMPHASIS = Object.freeze({ mode: "off", rule: null, pick: null });
const needsLine = (emphasis) =>
  emphasis?.mode === "rule" && emphasis.rule === "furthest-below-reference";
/** DG-565: an emphasis by a rule that reads a tree, which only a driver tree has. */
const readsTree = (emphasis) =>
  emphasis?.mode === "rule" && emphasis.rule === "largest-driver";

/**
 * Drops what points at something the chart no longer has, in a copy that is already cloned:
 * step marks that are gone, the reference rule without a line, panels on a column that is no
 * text column, a picked series, notes and periods that the data no longer holds, the one series
 * a part is about (DG-562: a chart part draws all series again, a figure the first), and the
 * series and the period a step shows (DG-558: with none of its series left, or an end of the
 * period gone, the step shows all of them again), and the window (DG-556, the same way). A step
 * opens only items the driver tree still has, and nothing on another form (DG-565 part C).
 */
function repair(next) {
  next.data = recomputed(next.data);
  const ids = new Set(next.marks.map((mark) => mark.id));
  const columns = new Map(next.data.columns.map((item) => [item.key, item]));
  // DG-563: panels without `by` split by series.
  const panelsOk = (panels) =>
    panels === null ||
    panels === "off" ||
    panels.by === null ||
    columns.get(panels.by)?.type === "text";
  if (!panelsOk(next.panels)) next.panels = null;
  // DG-564: a table column whose data column is gone or holds no numbers is let go.
  if (next.table)
    next.table = keptTable(
      next.table,
      columns,
      next.encoding.series !== null && next.encoding.series !== undefined,
    );
  // DG-566: a symbol column that is gone or holds no numbers is let go.
  if (next.map) next.map = keptMap(next.map, columns);
  // DG-565: an operator or unit column that is gone or holds no text is let go.
  if (next.tree) next.tree = keptTree(next.tree, columns);

  let series = [];
  let seriesRead = false;
  let xValues = new Set();
  let xOrder = (x) => x;
  let xType = null;
  const points = new Set();
  try {
    const drawn = chartSeries(next);
    series = drawn.map((item) => item.key);
    seriesRead = true;
    for (const item of drawn)
      for (const point of item.points)
        if (point.y !== null && point.y !== undefined)
          points.add(`${item.key}\u0000${point.x}`);
    const xIndex = next.data.columns.findIndex(
      (column) => column.key === next.encoding.x,
    );
    xValues = new Set(next.data.rows.map((row) => row[xIndex]));
    xType = next.data.columns[xIndex].type;
    xOrder = xRank(xType, xValues);
  } catch {
    // An encoding the data cannot draw: the validator reports it.
  }
  const known = new Set(series);
  if (seriesRead)
    for (const part of next.parts)
      if (part.series && !known.has(part.series)) delete part.series;
  // DG-563: a baseline is one series of panels split by series; else it is let go.
  const baselineOk = (panels) =>
    !panels ||
    panels === "off" ||
    panels.baseline === null ||
    ((!seriesRead || known.has(panels.baseline)) &&
      (panels.by === null || panels.by === next.encoding.series));
  for (const holder of [next, ...next.steps.map((step) => step.state)])
    if (!baselineOk(holder.panels)) holder.panels.baseline = null;
  next.marks = next.marks.filter((mark) => {
    if (mark.kind === "note")
      return mark.at.series === null
        ? xValues.has(mark.at.x)
        : points.has(`${mark.at.series}\u0000${mark.at.x}`);
    if (mark.kind === "range" && mark.axis === "x")
      return xValues.has(mark.from) && xValues.has(mark.to);
    // DG-563: a target whose column is gone, holds no numbers or is drawn is let go.
    if (mark.kind === "target")
      return targetColumns(next).some((column) => column.key === mark.column);
    return true;
  });
  // A text can stand anywhere on a date or number axis, and at a value of a text axis.
  const placeOk = ({ x }) =>
    xType === "text"
      ? xValues.has(x)
      : xType === "number"
        ? typeof x === "number"
        : DATE.test(x);
  for (const mark of next.marks)
    if (mark.textAt && xType !== null && !placeOk(mark.textAt))
      delete mark.textAt;
  const periodOk = ({ from, to }) =>
    (from === null || xValues.has(from)) &&
    (to === null || xValues.has(to)) &&
    (from === null || to === null || xOrder(from) <= xOrder(to));
  if (seriesRead && next.window && !periodOk(next.window)) delete next.window;
  const kept = new Set(next.marks.map((mark) => mark.id));
  const hasLine = next.marks.some((mark) => mark.kind === "reference-line");
  // DG-563: picks whose series, x value or point is gone are dropped; none left, no emphasis.
  const pickOk = ({ series: key, x }) =>
    key !== null && x !== null
      ? points.has(`${key}\u0000${x}`)
      : key !== null
        ? known.has(key)
        : xValues.has(x);
  const emphasisOk = (emphasis) => {
    if (needsLine(emphasis) && !hasLine) return false;
    if (emphasis?.mode !== "pick") return true;
    if (!emphasis.picks) return known.has(emphasis.pick);
    if (seriesRead) emphasis.picks = emphasis.picks.filter(pickOk);
    return emphasis.picks.length > 0;
  };
  if (!emphasisOk(next.emphasis)) next.emphasis = { ...NO_EMPHASIS };
  for (const step of next.steps) {
    if (step.state.marks !== null)
      step.state.marks = step.state.marks.filter(
        (id) => ids.has(id) && kept.has(id),
      );
    if (step.state.emphasis !== null && !emphasisOk(step.state.emphasis))
      step.state.emphasis = { ...NO_EMPHASIS };
    if (!panelsOk(step.state.panels)) step.state.panels = null;
    if (step.state.open && !isTreeForm(next.form)) step.state.open = null;
    if (step.state.open && seriesRead)
      step.state.open = step.state.open.filter((name) => xValues.has(name));
    if (!seriesRead) continue;
    if (step.state.series) {
      const left = step.state.series.filter((key) => known.has(key));
      step.state.series =
        left.length === 0 || left.length === known.size ? null : left;
    }
    if (step.state.period && !periodOk(step.state.period))
      step.state.period = null;
  }
  return next;
}

/** The chart with every dangling pointer dropped (see the file comment). */
export function repairChart(chart) {
  return finish(repair(copied(chart)));
}

// ---------------------------------------------------------------- title and texts

/** The chart's name. */
export function setTitle(chart, title) {
  return finish({ ...copied(chart), title: String(title) });
}

/**
 * The form the chart is drawn in; one the format cannot build yet is refused. A card chart
 * changes among the card forms (`setCardForm`), and a drawn chart among the drawn ones: the
 * two hold different things, so a change between them is refused.
 */
export function setForm(chart, form) {
  if (isCardChart(chart)) return setCardForm(chart, String(form));
  if (chartForm(String(form))?.card)
    return refuse(
      "form",
      `The form \`${form}\` is a key-figure card: it states measures, and this chart draws columns. Start a new chart for it.`,
      "bad-cards",
    );
  const next = { ...copied(chart), form: String(form) };
  // DG-565: a tree belongs to the driver tree. Leaving it lets the tree go (its columns stay in
  // the data); coming to it reads the tree from the data's columns, or says what is missing.
  // An emphasis by rule follows: a driver tree sets apart its largest driver, and leaving the
  // tree lets that rule go.
  const ruled = (emphasis) =>
    next.form === TREE_FORM
      ? emphasis?.mode === "rule" && !readsTree(emphasis)
        ? { ...emphasis, rule: "largest-driver" }
        : emphasis
      : readsTree(emphasis)
        ? { ...NO_EMPHASIS }
        : emphasis;
  next.emphasis = ruled(next.emphasis);
  for (const step of next.steps ?? []) {
    if (step.state?.emphasis) step.state.emphasis = ruled(step.state.emphasis);
    // Part C: only a tree has branches to open.
    if (step.state && !isTreeForm(next.form)) step.state.open = null;
  }
  // Part D: the plain tree reads the same rows without arithmetic, so it keeps no operator.
  if (!isTreeForm(next.form)) delete next.tree;
  else if (next.tree && next.form === PLAIN_TREE_FORM && next.tree.operator)
    next.tree = { ...next.tree, operator: null };
  else if (next.tree && next.form === TREE_FORM && !next.tree.operator) {
    // Back from the plain tree: the operator column the data holds is found again.
    const operator = guessedTree(next)?.operator;
    if (operator) next.tree = { ...next.tree, operator };
  } else if (!next.tree) {
    // A tree has no series: each row is one item.
    next.encoding = { ...next.encoding, series: null };
    const tree = guessedTree(next);
    if (!tree)
      return refuse(
        "tree",
        `${next.form === TREE_FORM ? "A driver tree" : "A tree"} reads one row per item, with a text column naming each item's parent (empty on the top item). This data has no such column.`,
        "missing-prop",
      );
    if (next.form === PLAIN_TREE_FORM) delete tree.operator;
    next.tree = tree;
  }
  // Part D: flow and network read one row per link: where it starts (x), where it goes (series).
  if (LINK_FORMS.includes(next.form) && !linkSeriesOk(next)) {
    const texts = next.data.columns
      .filter((column) => column.type === "text")
      .map((column) => column.key);
    // Where a link starts is a text column: x when it is one, else the first.
    const from = texts.includes(next.encoding.x) ? next.encoding.x : texts[0];
    const to = texts.find((key) => key !== from);
    if (!to)
      return refuse(
        "encoding.series",
        `${next.form === "flow" ? "A flow" : "A network"} reads one row per link: a text column of where it starts, one of where it goes and a number column.`,
        "bad-encoding",
      );
    next.encoding = { ...next.encoding, x: from, series: to };
  }
  return finish(next);
}

/** Part D: the forms that read one row per link, from x to series. */
const LINK_FORMS = ["flow", "network"];

/** Whether x and the series are two text columns, as a link form needs. */
function linkSeriesOk(chart) {
  const { series, x } = chart.encoding;
  if (!series || series === x) return false;
  const text = (key) =>
    chart.data.columns.find((column) => column.key === key)?.type === "text";
  return text(x) && text(series);
}

/**
 * DG-565: the tree a chart's data already holds: the first text column, other than the items,
 * whose filled cells all name an item and leave at least one item without a parent; then the
 * first other text column whose filled cells are all operators. Null when no column fits.
 */
function guessedTree(chart) {
  const { columns, rows } = chart.data;
  const x = columns.findIndex((column) => column.key === chart.encoding.x);
  if (x < 0 || columns[x].type !== "text") return null;
  const names = new Set(rows.map((row) => row[x]));
  const filled = (index) =>
    rows
      .map((row) => row[index])
      .filter((cell) => cell !== null && cell !== "");
  const texts = columns
    .map((column, index) => ({ column, index }))
    .filter(({ column, index }) => index !== x && column.type === "text");
  const parent = texts.find(({ index }) => {
    const cells = filled(index);
    return (
      cells.length > 0 &&
      cells.length < rows.length &&
      cells.every((cell) => names.has(cell))
    );
  });
  if (!parent) return null;
  const operator = texts.find(
    ({ index }) =>
      index !== parent.index &&
      filled(index).length > 0 &&
      filled(index).every((cell) => operatorOf(cell) !== null),
  );
  return {
    parent: parent.column.key,
    ...(operator ? { operator: operator.column.key } : {}),
  };
}

/** A written text of the frame: headline, subheader, note, source line, byline, description. */
export function setTextSlot(chart, slot, text) {
  if (!Object.hasOwn(chart.text, slot))
    return refuse(`text.${slot}`, `A chart has no text named ${slot}.`);
  if (FRAME_SWITCHES.includes(slot))
    return refuse(
      `text.${slot}`,
      `The ${slot === "logo" ? "logo" : "data download"} has no text; it is only switched on or off.`,
      "unknown-prop",
    );
  const next = copied(chart);
  next.text[slot].text = String(text);
  return finish(next);
}

/** Whether a frame text is shown: one of the written texts, the data download or the logo. */
export function setTextShown(chart, slot, show) {
  if (!Object.hasOwn(chart.text, slot))
    return refuse(`text.${slot}`, `A chart has no text named ${slot}.`);
  if (slot === "description")
    return refuse(
      "text.description",
      "The description is for screen readers and never drawn, so it is not switched on or off; an empty one is left out.",
      "unknown-prop",
    );
  const next = copied(chart);
  next.text[slot].show = Boolean(show);
  return finish(next);
}

// ---------------------------------------------------------------- marks

const MARK_FIELDS = Object.freeze({
  "reference-line": ["value", "label", "shade"],
  range: ["from", "to", "axis", "label"],
  note: ["text", "at", "textAt"],
  // DG-563: `row` and `value` together set one cell of the target's column: a tick dragged.
  target: ["column", "label", "row", "value"],
});

/** DG-563: the number columns a target can read: not drawn by the encoding. */
export function targetColumns(chart) {
  const { x, series, y } = chart.encoding;
  const drawn = new Set([x, series, ...(Array.isArray(y) ? y : [y])]);
  return chart.data.columns.filter(
    (column) => column.type === "number" && !drawn.has(column.key),
  );
}

/**
 * Fields of one mark: `value`, `label`, `shade` of a reference line; a range's or a note's own.
 * `textAt` null lets the drawing find the place of a note's text again (DG-556).
 */
export function setMark(chart, id, patch) {
  const index = chart.marks.findIndex((mark) => mark.id === id);
  if (index < 0) return refuse("marks", `The chart has no mark \`${id}\`.`);
  const next = copied(chart);
  const mark = next.marks[index];
  // DG-563: a tick of a target dragged is a cell of its column, typed in the data.
  if (mark.kind === "target" && ("row" in patch || "value" in patch)) {
    const { row, value, ...rest } = patch;
    if (
      Object.keys(rest).length > 0 ||
      row === undefined ||
      value === undefined
    )
      return refuse(
        `marks[${index}]`,
        "A target's tick is moved with `row` and `value` together, and nothing else.",
        "unknown-prop",
      );
    const column = chart.data.columns.findIndex(
      (item) => item.key === mark.column,
    );
    return setCell(chart, row, column, value);
  }
  for (const [key, value] of Object.entries(patch)) {
    if (!MARK_FIELDS[mark.kind].includes(key))
      return refuse(
        `marks[${index}].${key}`,
        `A mark of kind ${mark.kind} has no field ${key}.`,
        "unknown-prop",
      );
    if (key === "textAt" && value === null) delete mark.textAt;
    else mark[key] = key === "at" ? { ...mark.at, ...value } : value;
  }
  return finish(next);
}

/** The mean of the series' last values, as a whole number: where a new line starts. */
function middleValue(chart) {
  const lasts = chartSeries(windowChart(chart))
    .map((item) => item.points.at(-1)?.y)
    .filter((value) => typeof value === "number");
  if (lasts.length === 0) return 0;
  return Math.round(
    lasts.reduce((sum, value) => sum + value, 0) / lasts.length,
  );
}

/** Half the height of a new band: a tenth of the values shown, so its edges can be taken hold of. */
function bandReach(chart) {
  const values = chartSeries(windowChart(chart))
    .flatMap((item) => item.points.map((point) => point.y))
    .filter((value) => typeof value === "number");
  if (values.length === 0) return 1;
  let [low, high] = [values[0], values[0]];
  for (const value of values) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return Math.max(1, Math.round((high - low) / 10));
}

/**
 * A new mark, last in the list: a reference line at the middle of the last values, a band
 * around it, or a note at the first series' last point. A stream has no value axis: its range
 * starts over the last two x values. All of it in the chart's window, so the new mark is seen.
 * `fields` overrides the start values.
 */
export function addMark(chart, kind, fields = {}) {
  const next = copied(chart);
  const middle = middleValue(chart);
  let mark;
  if (kind === "reference-line")
    mark = {
      id: freeId(chart, "line"),
      kind,
      value: middle,
      label: "",
      shade: "off",
    };
  else if (kind === "range") {
    const ends =
      chartForm(chart.form)?.draws === "stream"
        ? chartSeries(windowChart(chart))
            .find((item) => item.points.length > 1)
            ?.points.slice(-2)
            .map((point) => point.x)
        : undefined;
    const reach = bandReach(chart);
    mark = {
      id: freeId(chart, "range"),
      kind,
      ...(ends
        ? { axis: "x", from: ends[0], to: ends[1] }
        : { axis: "y", from: middle - reach, to: middle + reach }),
      label: "",
    };
  } else if (kind === "note") {
    const first = chartSeries(windowChart(chart)).find(
      (item) => item.points.length > 0,
    );
    if (!first)
      return refuse(
        "marks",
        "A note needs a point, and the chart has no data.",
      );
    mark = {
      id: freeId(chart, "note"),
      kind,
      at: {
        x: first.points.at(-1).x,
        series: chart.encoding.series === null ? null : first.key,
      },
      text: "Note",
    };
  } else if (kind === "target") {
    // DG-563: the first number column the chart does not draw; without one, a new column
    // "Target" that starts at each row's first drawn value, so the ticks stand on the marks.
    let column = targetColumns(chart)[0]?.key;
    if (fields.column === undefined && column === undefined) {
      const used = new Set(chart.data.columns.map((item) => item.key));
      column = freeKey(used, "Target");
      const ys = Array.isArray(chart.encoding.y)
        ? chart.encoding.y
        : [chart.encoding.y];
      const from = chart.data.columns.findIndex((item) => item.key === ys[0]);
      next.data = clone(chart.data);
      next.data.columns.push({
        key: column,
        label: "Target",
        type: "number",
        unit: from < 0 ? null : chart.data.columns[from].unit,
      });
      for (const row of next.data.rows) {
        const value = from < 0 ? null : row[from];
        row.push(typeof value === "number" ? value : null);
      }
    }
    mark = { id: freeId(chart, "target"), kind, column, label: "" };
  } else
    return refuse(
      "marks",
      `A chart has no mark of kind ${kind}.`,
      "not-in-enum",
    );
  next.marks.push({ ...mark, ...fields });
  return finish(next);
}

/** Without the mark; the steps stop showing it, and a rule that read the last line goes off. */
export function removeMark(chart, id) {
  if (!chart.marks.some((mark) => mark.id === id))
    return refuse("marks", `The chart has no mark \`${id}\`.`);
  const next = copied(chart);
  next.marks = next.marks.filter((mark) => mark.id !== id);
  return finish(repair(next));
}

// ---------------------------------------------------------------- emphasis and panels

/**
 * An emphasis as the format stores it: only the field its mode reads is kept. DG-563: a pick
 * is `pick` (one series) or `picks` (series, x values or points); the one given replaces the
 * other.
 */
function emphasisOf(before, emphasis) {
  const mode = emphasis.mode ?? before.mode;
  const out = {
    mode,
    rule: mode === "rule" ? (emphasis.rule ?? before.rule ?? null) : null,
    pick: null,
  };
  if (mode !== "pick") return out;
  if (emphasis.picks) out.picks = clone(emphasis.picks);
  else if (emphasis.pick !== undefined && emphasis.pick !== null)
    out.pick = emphasis.pick;
  else if (before.picks) out.picks = clone(before.picks);
  else out.pick = before.pick ?? null;
  return out;
}

/**
 * The emphasis: `{ mode: "off" }`, `{ mode: "rule", rule }`, `{ mode: "pick", pick }` or
 * `{ mode: "pick", picks: [{ series?, x? }] }`.
 */
export function setEmphasis(chart, emphasis) {
  const next = copied(chart);
  next.emphasis = emphasisOf(chart.emphasis ?? NO_EMPHASIS, emphasis);
  return finish(next);
}

/**
 * The panels: `null` for one chart, or any of `by` (`null`: by series), `order`, `sharedScale`,
 * `columns`, `baseline` and `title` (the others keep their value, or take the format's default on a chart
 * that had no panels).
 */
export function setPanels(chart, panels) {
  const next = copied(chart);
  next.panels =
    panels === null
      ? null
      : {
          ...(chart.panels ?? {
            by: null,
            order: "data",
            sharedScale: true,
            columns: null,
            baseline: null,
            title: null,
          }),
          ...panels,
        };
  return finish(next);
}

// ---------------------------------------------------------------- encoding

/**
 * Which columns the chart draws: any of `x` (the category or x column), `y` (the value
 * columns) and `series` (the column whose values name the series, or `null`). The others keep
 * their value. Taken together they stay a drawable encoding: the x column leaves the values
 * and the series; with a series column only the first value column is read, so the others
 * go; no value column is refused. A column that is not in the data, or of a type the role
 * does not take, is refused by the format. What pointed at a series or an x value that is
 * gone (a picked series, a note) is dropped, as `repairChart` does.
 */
export function setEncoding(chart, patch = {}) {
  const has = (key) => chart.data.columns.some((column) => column.key === key);
  const x = patch.x === undefined ? chart.encoding.x : String(patch.x);
  if (!has(x)) return refuse("encoding.x", `The data has no column \`${x}\`.`);
  let series =
    patch.series === undefined
      ? chart.encoding.series
      : patch.series === null
        ? null
        : String(patch.series);
  if (series !== null && !has(series))
    return refuse("encoding.series", `The data has no column \`${series}\`.`);
  if (series === x) series = null;
  const wanted = patch.y === undefined ? chart.encoding.y : patch.y;
  if (!Array.isArray(wanted))
    return refuse("encoding.y", "Name the value columns as a list.");
  let y = [...new Set(wanted.map(String))].filter((key) => key !== x);
  // The only value column moved to x: the old x column takes its place when it holds numbers.
  const was = chart.data.columns.find((item) => item.key === chart.encoding.x);
  if (y.length === 0 && patch.y === undefined && was?.type === "number")
    y = [was.key];
  for (const key of y)
    if (!has(key))
      return refuse("encoding.y", `The data has no column \`${key}\`.`);
  if (series !== null) y = y.slice(0, 1);
  if (y.length === 0)
    return refuse(
      "encoding.y",
      "Keep at least one value column: the chart draws its numbers.",
      "bad-encoding",
    );
  const next = copied(chart);
  next.encoding = { ...next.encoding, x, y, series };
  return finish(repair(next));
}

// ---------------------------------------------------------------- design

/**
 * One drawing option in `design` (chart-design-options.mjs lists the ones the editor offers):
 * `path` names the field, `value` undefined leaves it out. Mappings the removal empties go
 * too, and an empty `design` is no `design`. The other options keep their value and place.
 */
export function setDesign(chart, path, value) {
  if (!Array.isArray(path) || path.length === 0)
    return refuse("design", "Name the option to set.");
  const next = copied(chart);
  const design =
    next.design !== null && typeof next.design === "object" ? next.design : {};
  const trail = [design];
  let at = design;
  for (const key of path.slice(0, -1)) {
    const inner = at[key];
    if (inner === null || typeof inner !== "object" || Array.isArray(inner)) {
      if (value === undefined) return finish(next);
      at[key] = {};
    }
    at = at[key];
    trail.push(at);
  }
  const last = path.at(-1);
  if (value === undefined) delete at[last];
  else at[last] = clone(value);
  for (let index = path.length - 2; index >= 0; index -= 1)
    if (Object.keys(trail[index + 1]).length === 0)
      delete trail[index][path[index]];
  next.design = Object.keys(design).length > 0 ? design : null;
  return finish(next);
}

/**
 * DG-559: gives the data column `column` (its place) the role `role` (`columnRoles`:
 * `x`, `y`, `series` or the id of a drawing option that names a column), or takes it away. It is
 * the edit the inspector makes for the same role (`setEncoding`, `setDesign`). A role only one
 * column plays moves from the column that had it; value columns stay in the data's order, so the
 * series keep their colours. The x column and the last value column cannot be taken away.
 */
export function setColumnRole(chart, column, role, on) {
  const all = columnRoles(chart);
  if (!all)
    return refuse(
      "encoding",
      "This form of chart does not set the use of its columns.",
    );
  const at = all[column];
  if (!at)
    return refuse(
      `data.columns[${column}]`,
      `The data has no column ${column + 1}.`,
    );
  const label = chart.data.columns[column].label || at.key;
  const now = at.roles.find((item) => item.id === role);
  if (!now)
    return refuse(
      "encoding",
      `${label} cannot be used as ${role} in this chart.`,
      "bad-encoding",
    );
  if (now.on === on) return finish(copied(chart));
  if (now.fixed)
    return refuse(
      role === "x" ? "encoding.x" : "encoding.y",
      `The chart needs ${now.label}: give another column this use first.`,
      "bad-encoding",
    );
  if (role === "x") return setEncoding(chart, { x: at.key });
  if (role === "series")
    return setEncoding(chart, { series: on ? at.key : null });
  if (role === "y") {
    const held = all
      .filter((item) => item.roles.some((one) => one.id === "y" && one.on))
      .map((item) => item.key);
    if (!on) return setEncoding(chart, { y: held.filter((k) => k !== at.key) });
    return setEncoding(chart, {
      y: encodingRoles(chart).y.many
        ? all
            .map((item) => item.key)
            .filter((key) => key === at.key || held.includes(key))
        : [at.key],
    });
  }
  const option = DESIGN_OPTIONS.find((item) => item.id === role);
  return setDesign(chart, option.path, on ? at.key : undefined);
}

// ---------------------------------------------------------------- parts

/**
 * A part of `kind` the chart does not have yet, not added to it (DG-562): a figure shows the
 * latest value of the first series that has no such figure yet; once each has one (or past
 * twelve series, where one of many says little), the first value no figure shows yet and the
 * chart can compute. A `small-chart` is a chart part that draws the first
 * series no chart part draws alone yet.
 */
export function newPart(chart, kind, width) {
  if (kind === "figure") {
    const id = freeId(chart, "figure");
    const figures = chart.parts.filter((part) => part.kind === "figure");
    const series = chartSeries(chart);
    const shown = new Set(
      figures
        .filter((part) => part.value === "latest")
        .map((part) => part.series ?? series[0]?.key),
    );
    const next =
      series.length <= LINKED_SERIES_MAX
        ? series.find((item) => !shown.has(item.key))
        : undefined;
    if (next)
      return {
        id,
        kind,
        value: "latest",
        ...(series.length > 1 ? { series: next.key } : {}),
        width,
        phone: "show",
      };
    const used = new Set(figures.map((part) => part.value));
    const value =
      FIGURE_VALUES.find(
        (name) => !used.has(name) && chartFigure(chart, name).value !== null,
      ) ?? "average-last";
    return { id, kind, value, width, phone: "show" };
  }
  if (kind === "text")
    return {
      id: freeId(chart, "text"),
      kind,
      text: "A short text beside the chart.",
      width,
      phone: "show",
    };
  const part = { id: freeId(chart, "chart"), kind: "chart", width };
  if (kind === "small-chart") {
    const series = smallChartSeries(chart);
    if (series !== undefined) part.series = series;
  }
  return part;
}

/** The first series no chart part draws alone yet; undefined when each has its own. */
export function smallChartSeries(chart) {
  const taken = new Set(
    chart.parts.flatMap((part) =>
      part.kind === "chart" && part.series ? [part.series] : [],
    ),
  );
  return chartSeries(chart).find((item) => !taken.has(item.key))?.key;
}

/** The chart with this list of parts (chart-arrange.mjs works it out). */
export const setParts = (chart, parts) =>
  finish(tidyParts({ ...copied(chart), parts: clone(parts) }));

/**
 * A new part. A figure (`newPart` picks its value) goes before the chart; a
 * text goes after the chart, which makes room beside it (two thirds and a third). A chart part
 * (DG-562) goes after the last chart part, `options.width` wide (half by default; a full-wide
 * chart then makes room beside it), drawing `options.series` alone when given. In a card chart
 * the part is a `card` or a `text` and goes last (`addCardPart`).
 */
export function addPart(chart, kind, options) {
  if (isCardChart(chart)) return addCardPart(chart, kind, options);
  const next = copied(chart);
  const at = next.parts.findIndex((part) => part.kind === "chart");
  if (kind === "figure") {
    next.parts.splice(
      Math.max(at, 0),
      0,
      newPart(chart, kind, PART_DEFAULT_WIDTH.figure),
    );
  } else if (kind === "text") {
    if (at >= 0 && next.parts[at].width === "full")
      next.parts[at].width = "two-thirds";
    next.parts.splice(at + 1, 0, newPart(chart, kind, "third"));
  } else if (kind === "chart") {
    const width = options?.width ?? "half";
    const last = next.parts.findLastIndex((part) => part.kind === "chart");
    if (width === "half" && last >= 0 && next.parts[last].width === "full")
      next.parts[last].width = "half";
    const part = newPart(chart, kind, width);
    if (options?.series) part.series = String(options.series);
    next.parts.splice(last + 1, 0, part);
  } else
    return refuse(
      "parts",
      `A chart has no part of kind ${kind}.`,
      "not-in-enum",
    );
  return finish(next);
}

/**
 * Without the part. With no text left and one chart part, the chart takes the full width again;
 * the last chart part is not removed (a chart draws at least one).
 */
export function removePart(chart, id) {
  if (!chart.parts.some((part) => part.id === id))
    return refuse("parts", `The chart has no part \`${id}\`.`);
  const next = copied(chart);
  next.parts = next.parts.filter((part) => part.id !== id);
  const charts = next.parts.filter((part) => part.kind === "chart");
  if (!next.parts.some((part) => part.kind === "text") && charts.length === 1)
    charts[0].width = "full";
  return finish(tidyParts(next));
}

/** The part moved `by` places in reading order (-1 earlier, 1 later), kept inside the list. */
export function movePart(chart, id, by) {
  const from = chart.parts.findIndex((part) => part.id === id);
  if (from < 0) return refuse("parts", `The chart has no part \`${id}\`.`);
  const next = copied(chart);
  const to = Math.max(0, Math.min(next.parts.length - 1, from + by));
  next.parts.splice(to, 0, ...next.parts.splice(from, 1));
  return finish(next);
}

const PART_FIELDS = Object.freeze({
  figure: ["value", "series", "width", "phone", "column"],
  chart: ["width", "form", "series", "phone", "column"],
  text: ["text", "width", "phone", "column"],
  card: ["measure", "title", "sentence", "width", "phone"],
});

/**
 * Fields of one part: `width`, `phone` and (not of a card) `column`, and `value` or `text` where
 * its kind has them; of a figure also `series` (null: the first), dropped with a new value that is
 * not about one; of a chart part `form` and `series` (null leaves it to the chart: its form, all
 * its series); of a card `measure`, `title` and `sentence` (an empty title or sentence gives the
 * default again).
 */
export function setPart(chart, id, patch) {
  const index = chart.parts.findIndex((part) => part.id === id);
  if (index < 0) return refuse("parts", `The chart has no part \`${id}\`.`);
  const next = copied(chart);
  const part = next.parts[index];
  for (const [key, value] of Object.entries(patch)) {
    if (!PART_FIELDS[part.kind].includes(key))
      return refuse(
        `parts[${index}].${key}`,
        `A ${part.kind} part has no field ${key}.`,
        "unknown-prop",
      );
    const optional =
      key === "series" || (part.kind === "chart" && key === "form");
    if (optional && (value ?? "") === "") delete part[key];
    else part[key] = value;
  }
  if (
    part.kind === "figure" &&
    patch.value !== undefined &&
    patch.series === undefined &&
    !SERIES_FIGURE_VALUES.includes(part.value)
  )
    delete part.series;
  return finish(next);
}

/** The widths a part of this kind can take, narrowest first. */
export const partWidths = (kind) =>
  kind === "card" ? CARD_WIDTHS : (PART_WIDTHS[kind] ?? []);

// ---------------------------------------------------------------- narrow sizes

/** The lists of a size as the chart keeps them: an empty one goes, then an empty size. */
function putSizeList(next, size, name, ids) {
  const sizes = { ...next.sizes };
  const own = { ...sizes[size] };
  if (ids.length > 0) own[name] = ids;
  else delete own[name];
  if (Object.keys(own).length > 0) sizes[size] = own;
  else delete sizes[size];
  if (Object.keys(sizes).length > 0) next.sizes = sizes;
  else delete next.sizes;
}

/**
 * After parts were removed or arranged, in a copy: no list and no step names a part that is
 * gone, and the charts are shown again at a size where every one of them would be hidden.
 */
function tidyParts(next) {
  const ids = new Set(next.parts.map((part) => part.id));
  for (const { state } of next.steps)
    if (!ids.has(state.focus)) state.focus = null;
  if (isCardChart(next)) return next;
  const charts = next.parts.filter((part) => part.kind === "chart");
  for (const size of CHART_SIZES) {
    for (const [name, list] of Object.entries(next.sizes?.[size] ?? {}))
      putSizeList(
        next,
        size,
        name,
        list.filter((id) => ids.has(id)),
      );
    if (charts.every((part) => part[size] === "hide"))
      for (const part of charts) delete part[size];
  }
  return next;
}

/** The rows at a narrow size and the one that holds a part, or the refusal. */
function rowAt(chart, size, id) {
  if (isCardChart(chart) || !CHART_SIZES.includes(size))
    return {
      refusal: refuse(
        "sizes",
        `This chart has no settings for the size ${size}.`,
        "not-in-enum",
      ),
    };
  const rows = sizeRows(chart, size);
  const index = rows.findIndex((row) => row.parts.some((p) => p.id === id));
  return index < 0
    ? { refusal: refuse("parts", `The chart has no part \`${id}\`.`) }
    : { rows, index };
}

/**
 * The row of a part moved one place up (-1) or down (1) at a narrow size, past the rows that are
 * hidden there; at the end it stays. The order is forgotten when it is the wide one again.
 */
export function moveSizeRow(chart, size, id, by) {
  const { refusal, rows, index } = rowAt(chart, size, id);
  if (refusal) return refusal;
  const step = by < 0 ? -1 : 1;
  let to = index + step;
  while (rows[to]?.hidden) to += step;
  const next = copied(chart);
  if (!rows[to]) return finish(next);
  rows.splice(to, 0, ...rows.splice(index, 1));
  const order = rows.flatMap((row) => row.parts.map((part) => part.id));
  const wide = chart.parts.every((part, at) => part.id === order[at]);
  putSizeList(next, size, "order", wide ? [] : order);
  return finish(next);
}

/** The row of a part `beside` (side by side), `stacked` or null (automatic) at a narrow size. */
export function setSizeRow(chart, size, id, fit) {
  const { refusal, rows, index } = rowAt(chart, size, id);
  if (refusal) return refusal;
  if (fit !== null && fit !== "beside" && fit !== "stacked")
    return refuse(
      `sizes.${size}`,
      `A row is \`beside\`, \`stacked\` or automatic; found ${String(fit)}.`,
      "not-in-enum",
    );
  const own = rows[index].parts.map((part) => part.id);
  const next = copied(chart);
  for (const name of ["beside", "stacked"]) {
    const others = (chart.sizes?.[size]?.[name] ?? []).filter(
      (item) => !own.includes(item),
    );
    putSizeList(next, size, name, name === fit ? [...others, own[0]] : others);
  }
  return finish(next);
}

/** A narrow size back to the automatic arrangement: its lists go, and every part is shown. */
export function resetSize(chart, size) {
  const { refusal } = rowAt(chart, size, chart.parts[0]?.id);
  if (refusal) return refusal;
  const next = copied(chart);
  for (const name of Object.keys(chart.sizes?.[size] ?? {}))
    putSizeList(next, size, name, []);
  for (const part of next.parts) if (part[size] === "hide") part[size] = "show";
  return finish(next);
}

// ---------------------------------------------------------------- steps

/**
 * What shows now, as a step's state: the marks, the emphasis, the panels, the part in focus, the
 * series and the period of a step, or of the chart as authored when `stepId` names none. `series`
 * and `period` are null when all of the data shows.
 */
export function shownState(chart, stepId = null) {
  const state = resolveChartState(chart, stepId);
  return {
    marks: state.marks.map((mark) => mark.id),
    emphasis: clone(state.emphasis),
    panels: state.panels === null ? "off" : clone(state.panels),
    focus: state.focus,
    series: clone(state.series),
    period: clone(state.period),
    open: clone(state.open),
  };
}

/** The series in the order of the data, null for all; a name the data lacks stays, to be refused. */
function storedSeries(chart, series) {
  if (!series?.length) return series ?? null;
  let all = [];
  try {
    all = chartSeries(chart).map((item) => item.key);
  } catch {
    // An encoding the data cannot draw: the validator reports it.
  }
  const unknown = series.filter((key) => !all.includes(key));
  const listed = all.filter((key) => series.includes(key));
  return unknown.length === 0 && listed.length === all.length
    ? null
    : [...listed, ...unknown];
}

/** A period with both ends named, an open one null; null when both are open. */
function namedPeriod(period) {
  const ends = { from: period?.from ?? null, to: period?.to ?? null };
  return ends.from === null && ends.to === null ? null : ends;
}

/**
 * A step's period as stored, null for what the chart shows. In a chart with a window (DG-556) a
 * step that shows all of the data says so: from the first value on.
 */
function storedPeriod(chart, period) {
  if (!period) return null;
  const ends = namedPeriod(period);
  if (!chart.window) return ends;
  if (ends === null) return { from: firstAndLast(chart).first, to: null };
  return ends.from === chart.window.from && ends.to === chart.window.to
    ? null
    : ends;
}

/** The first and the last x value, in the order of the axis. */
function firstAndLast(chart) {
  const values = chartXValues(chart);
  const type = chart.data.columns.find(
    (column) => column.key === chart.encoding.x,
  ).type;
  const rank = xRank(type, values);
  // Dates rank as their text, so they are compared, never subtracted.
  const sorted = values.toSorted((a, b) =>
    rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0,
  );
  return { first: sorted[0], last: sorted.at(-1) };
}

/**
 * The part of the data the chart shows (DG-556): `{ from, to }`, values of the x column, either
 * null for an open end; null for all of it. An end at the edge of the data is stored open, so
 * rows added there later show too.
 */
export function setWindow(chart, window) {
  const next = copied(chart);
  delete next.window;
  const ends = namedPeriod(window);
  const open = ends && namedPeriod(openAtEdges(chart, ends));
  if (open) next.window = open;
  return finish(next);
}

// ---------------------------------------------------------------- the tree (DG-565)

/**
 * DG-565: the tree of a driver tree, as the format writes it (`parent`, `operator?`, `unit?`,
 * `direction?`), replacing the one the chart has; checked whole. A driver tree always has one.
 */
export function setTree(chart, tree) {
  if (!isTreeForm(chart.form))
    return refuse(
      "tree",
      `Only a ${TREE_FORM} or ${PLAIN_TREE_FORM} chart has a tree; this one is drawn as ${chart.form}.`,
      "bad-encoding",
    );
  const next = copied(chart);
  delete next.tree;
  if (tree !== null && tree !== undefined) next.tree = clone(tree);
  return finish(next);
}

/** DG-565: the chart's tree with `patch` laid over it; a key set to `undefined` is taken away. */
export function patchTree(chart, patch) {
  const merged = { ...(chart.tree ? plainTree(chart.tree) : {}), ...patch };
  for (const key of Object.keys(merged))
    if (merged[key] === undefined || merged[key] === null) delete merged[key];
  return setTree(chart, merged);
}

// ---------------------------------------------------------------- the table (DG-564)

/**
 * The table: `null` takes it away (the table form then draws one number column per `y`
 * column); otherwise a table of the format (`columns?`, `sort?`, `narrow?`), checked whole.
 */
export function setTable(chart, table) {
  const next = copied(chart);
  delete next.table;
  if (table !== null && table !== undefined) next.table = clone(table);
  return finish(next);
}

/**
 * DG-566: the map of a filled map, as the format writes it, replacing the one the chart has;
 * checked whole. null takes it away: the map draws with the defaults.
 */
export function setMap(chart, map) {
  if (chart.form !== MAP_FORM)
    return refuse(
      "map",
      `Only a ${MAP_FORM} chart has a map; this one is drawn as ${chart.form}.`,
      "bad-encoding",
    );
  const next = copied(chart);
  delete next.map;
  if (map !== null && map !== undefined) next.map = clone(map);
  return finish(next);
}

/** DG-566: the chart's map with `patch` laid over it; a key set to `undefined` is taken away. */
export function patchMap(chart, patch) {
  const current = chart.map ? plainMap(chart.map) : {};
  const merged = { ...current, ...patch };
  for (const key of Object.keys(merged))
    if (merged[key] === undefined) delete merged[key];
  // A scale of another kind drops what only the other one takes.
  if (patch.scale === "continuous") {
    delete merged.steps;
    delete merged.breaks;
  }
  if (patch.breaks !== undefined) delete merged.steps;
  if (patch.steps !== undefined) delete merged.breaks;
  return setMap(chart, merged);
}

/**
 * DG-566: the renames `map-rows-unmatched` offers, in one edit: each row's place, in the column
 * the map reads its regions from, becomes the region the check suggested. A row that no longer
 * holds the name the check saw is left as it is.
 */
export function renameMapRows(chart, fixes) {
  const column = chart.data.columns.findIndex(
    (item) => item.key === chart.encoding.x,
  );
  if (column === -1)
    return refuse(
      "encoding.x",
      "The chart has no column of places to rename.",
      "bad-encoding",
    );
  const next = clone(chart);
  let renamed = 0;
  for (const { row, from, to } of fixes) {
    const cells = next.data.rows[row];
    if (!cells || String(cells[column] ?? "") !== from) continue;
    cells[column] = to;
    renamed += 1;
  }
  if (renamed === 0)
    return refuse(
      "data.rows",
      "The rows were changed since the check ran; nothing was renamed.",
      "bad-cell",
    );
  return finish(next);
}

/** The table's columns as listed, or the columns the table draws without a list. */
function listedColumns(chart) {
  if (chart.table?.columns) return chart.table.columns;
  return chart.encoding.y.map((key) => ({ kind: "number", key }));
}

/** The table with `columns` as its list, the rest kept. */
function withColumns(chart, columns) {
  const table = chart.table ?? { columns: null, sort: null, narrow: "drop" };
  return setTable(chart, {
    ...table,
    columns: columns.length > 0 ? columns : null,
  });
}

/** `list` with `count` items from `at` replaced by `items`; the list given is not changed. */
const spliced = (list, at, count, ...items) => {
  const out = [...list];
  out.splice(at, count, ...items);
  return out;
};

const tableColumnAt = (chart, index) =>
  Number.isInteger(index) && index >= 0 && index < listedColumns(chart).length
    ? null
    : refuse(
        `table.columns[${index}]`,
        `The table has no column ${index + 1}.`,
      );

/**
 * A new table column of `kind` after the column `after` (an index), or last: it shows the first
 * number column the table does not show yet, else the first one.
 */
export function addTableColumn(chart, kind, after) {
  const listed = listedColumns(chart);
  const numbers = chart.data.columns.filter(
    (column) => column.type === "number" && column.key !== chart.encoding.x,
  );
  const shown = new Set(
    listed.flatMap((column) =>
      column.kind === "line" ? column.values : [column.key],
    ),
  );
  const key = (numbers.find((column) => !shown.has(column.key)) ?? numbers[0])
    ?.key;
  if (kind !== "text" && key === undefined)
    return refuse(
      "table.columns",
      "The data has no number column for the table to show.",
    );
  const column =
    kind === "text"
      ? {
          kind,
          key:
            chart.data.columns.find(
              (item) => item.type === "text" && item.key !== chart.encoding.x,
            )?.key ?? chart.encoding.x,
        }
      : kind === "line"
        ? {
            kind,
            values: numbers
              .slice(0, TABLE_LIMITS.lineValues)
              .map((item) => item.key),
          }
        : kind === "target" || kind === "status"
          ? { kind, key, target: 0 }
          : { kind, key };
  const at = Number.isInteger(after) ? after + 1 : listed.length;
  return withColumns(chart, spliced(listed, at, 0, column));
}

/** One table column with `patch` laid over it; a key set to `undefined` is taken away. */
export function setTableColumn(chart, index, patch) {
  const missing = tableColumnAt(chart, index);
  if (missing) return missing;
  const listed = listedColumns(chart);
  const column = { ...listed[index], ...patch };
  for (const key of Object.keys(column))
    if (column[key] === undefined) delete column[key];
  return withColumns(chart, spliced(listed, index, 1, column));
}

/**
 * A table column made a column of `kind`: what it shows, its name and what a phone and the
 * column size show are kept; settings the new kind has no use for are taken away.
 */
export function setTableColumnKind(chart, index, kind) {
  const missing = tableColumnAt(chart, index);
  if (missing) return missing;
  const listed = listedColumns(chart);
  const old = listed[index];
  const key = old.kind === "line" ? old.values?.[0] : old.key;
  const column = { kind };
  // A small line runs through at least two cells: every number column, as a new one does.
  if (kind === "line")
    column.values = chart.data.columns
      .filter((item) => item.type === "number" && item.key !== chart.encoding.x)
      .slice(0, TABLE_LIMITS.lineValues)
      .map((item) => item.key);
  else column.key = key ?? chart.encoding.x;
  if (kind === "target" || kind === "status")
    column.target =
      old.target !== undefined && old.target !== null ? old.target : 0;
  for (const field of ["label", "phone", "column"])
    if (old[field] !== undefined && old[field] !== null)
      column[field] = old[field];
  return withColumns(chart, spliced(listed, index, 1, column));
}

/** A table column moved `by` places, as far as the ends. */
export function moveTableColumn(chart, index, by) {
  const missing = tableColumnAt(chart, index);
  if (missing) return missing;
  const listed = [...listedColumns(chart)];
  const to = Math.max(0, Math.min(listed.length - 1, index + by));
  const [column] = listed.splice(index, 1);
  listed.splice(to, 0, column);
  return withColumns(chart, listed);
}

/** A table column taken away; the last one taken away leaves the default columns. */
export function removeTableColumn(chart, index) {
  const missing = tableColumnAt(chart, index);
  if (missing) return missing;
  return withColumns(chart, spliced(listedColumns(chart), index, 1));
}

/** The sort of the table (`{ key, order? }`), or `null` for the order of the data. */
export function setTableSort(chart, sort) {
  const table = chart.table ?? { columns: null, sort: null, narrow: "drop" };
  return setTable(chart, { ...table, sort: sort ?? null });
}

/** What a phone shows: `drop` leaves out the columns marked so, `cards` draws a card per row. */
export function setTableNarrow(chart, narrow) {
  const table = chart.table ?? { columns: null, sort: null, narrow: "drop" };
  return setTable(chart, { ...table, narrow });
}

/** The two ends, open where they stand at the edge of the data. */
function openAtEdges(chart, ends) {
  const { first, last } = firstAndLast(chart);
  return {
    from: ends.from === first ? null : ends.from,
    to: ends.to === last ? null : ends.to,
  };
}

/** A step's state as stored: what equals the chart's own setting is left to the chart. */
function storedState(chart, state) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const all = chart.marks.map((mark) => mark.id);
  const marks = state.marks ?? null;
  const emphasis = state.emphasis
    ? emphasisOf(NO_EMPHASIS, state.emphasis)
    : null;
  const panels = state.panels ?? null;
  return {
    marks:
      marks === null || same([...marks].sort(), [...all].sort())
        ? null
        : all
            .filter((id) => marks.includes(id))
            .concat(marks.filter((id) => !all.includes(id))),
    emphasis:
      emphasis === null || same(emphasis, chart.emphasis) ? null : emphasis,
    panels:
      panels === null ||
      (panels === "off" ? chart.panels === null : same(panels, chart.panels))
        ? null
        : panels,
    focus: state.focus ?? null,
    series: storedSeries(chart, state.series),
    period: storedPeriod(chart, state.period),
    open: state.open ? [...state.open] : null,
  };
}

/**
 * A new step that shows `state` (from `shownState`: what shows now), after the step `after`, or
 * last. `title` names it; without one it is "Step n". `id` is its ID; without one it is a free one.
 */
export function addStep(chart, state, options = {}) {
  const next = copied(chart);
  const at = chart.steps.findIndex((step) => step.id === options.after);
  const step = {
    id: options.id ?? freeId(chart, "step"),
    title: options.title ?? `Step ${chart.steps.length + 1}`,
    narration: options.narration ?? "",
    state: storedState(chart, state),
  };
  next.steps.splice(at < 0 ? next.steps.length : at + 1, 0, step);
  return finish(next);
}

function withStep(chart, id, change) {
  const index = chart.steps.findIndex((step) => step.id === id);
  if (index < 0) return refuse("steps", `The chart has no step \`${id}\`.`);
  const next = copied(chart);
  change(next.steps[index], next, index);
  return finish(next);
}

/** The step's title. */
export const renameStep = (chart, id, title) =>
  withStep(chart, id, (step) => {
    step.title = String(title);
  });

/** What is said at the step. */
export const setStepNarration = (chart, id, narration) =>
  withStep(chart, id, (step) => {
    step.narration = String(narration);
  });

/** The step shows `state` (from `shownState`, or any of its fields; the others stay). */
export const setStepState = (chart, id, state) =>
  withStep(chart, id, (step) => {
    const shown = shownState(chart, id);
    step.state = storedState(chart, { ...shown, ...state });
  });

// DG-556: an edit made on the drawing changes what is seen: the step that is shown, or with no step
// the chart itself.

/** The emphasis of what is shown. */
export const showEmphasis = (chart, stepId, emphasis) =>
  stepId
    ? setStepState(chart, stepId, {
        emphasis: emphasisOf(
          shownState(chart, stepId).emphasis ?? NO_EMPHASIS,
          emphasis,
        ),
      })
    : setEmphasis(chart, emphasis);

/**
 * DG-565 part C: the driver tree's items whose children a step shows, by name; null shows the
 * whole tree. Without a step nothing is stored: the chart itself always shows the whole tree.
 */
export const showOpen = (chart, stepId, names) =>
  stepId
    ? setStepState(chart, stepId, { open: names ? [...names] : null })
    : finish(copied(chart));

/** The period of what is shown: `{ from, to }`, values of the x column; both at the edge: all. */
export const showPeriod = (chart, stepId, period) =>
  stepId
    ? setStepState(chart, stepId, { period: openAtEdges(chart, period) })
    : setWindow(chart, period);

/** The last point of a series inside what is shown, or null: where a new note on it points. */
export function lastShownPoint(chart, stepId, key) {
  const { period } = shownState(chart, stepId);
  const shown = period ? new Set(periodXValues(chart, period)) : null;
  return (
    chartSeries(chart)
      .find((item) => item.key === key)
      ?.points.filter((point) => !shown || shown.has(point.x))
      .at(-1) ?? null
  );
}

/** A new mark on what is shown: a step that lists its marks lists the new one too. */
export function showMark(chart, stepId, kind, fields = {}) {
  const added = addMark(chart, kind, fields);
  const step = chart.steps.find((item) => item.id === stepId);
  if (!added.chart || !step?.state.marks) return added;
  const id = added.chart.marks.at(-1).id;
  return setStepState(added.chart, stepId, {
    marks: [...step.state.marks, id],
  });
}

/** The step moved `by` places (-1 earlier, 1 later), kept inside the list. */
export const moveStep = (chart, id, by) =>
  withStep(chart, id, (_step, next, from) => {
    const to = Math.max(0, Math.min(next.steps.length - 1, from + by));
    next.steps.splice(to, 0, ...next.steps.splice(from, 1));
  });

/** Without the step. */
export const removeStep = (chart, id) =>
  withStep(chart, id, (_step, next, index) => {
    next.steps.splice(index, 1);
  });

// ---------------------------------------------------------------- data

const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

/** A typed cell from what was typed: a number, a date or text; empty is a gap in a number column. */
function cellOf(type, raw) {
  if (raw === null || raw === undefined) return type === "text" ? "" : null;
  if (typeof raw === "number") return type === "text" ? String(raw) : raw;
  const text = String(raw).trim();
  if (type === "number") {
    if (text === "") return null;
    const number = Number(text.replace(/\s*%$/, "").replace(",", "."));
    // Not a number: the text is kept, so the validator names the cell.
    return Number.isFinite(number) ? number : text;
  }
  return type === "text" ? String(raw) : text === "" ? null : text;
}

function at(chart, row, column) {
  if (!Number.isInteger(row) || row < 0 || row >= chart.data.rows.length)
    return refuse(`data.rows[${row}]`, `The data has no row ${row + 1}.`);
  if (
    !Number.isInteger(column) ||
    column < 0 ||
    column >= chart.data.columns.length
  )
    return refuse(
      `data.columns[${column}]`,
      `The data has no column ${column + 1}.`,
    );
  return null;
}

const named = (column) => `“${column.label || column.key}”`;

/**
 * Refuses to take away a column another one is worked out from (DG-559); `number`: only where
 * that one calculates with it, not where it groups by it.
 */
function usedByFormula(chart, column, number = false) {
  const { key } = chart.data.columns[column];
  const user = chart.data.columns.find(
    (other, index) =>
      index !== column &&
      isComputed(other) &&
      formulaReads(other.formula).some(
        (read) => read.key === key && (read.number || !number),
      ),
  );
  return user
    ? refuse(
        `data.columns[${column}]`,
        `${named(user)} is worked out from ${named(chart.data.columns[column])}. Change that formula first.`,
        "bad-formula",
      )
    : null;
}

/** One cell, from what was typed. Text that does not fit the column's type is refused. */
export function setCell(chart, row, column, raw) {
  const missing = at(chart, row, column);
  if (missing) return missing;
  if (isComputed(chart.data.columns[column]))
    return refuse(
      `data.columns[${column}].formula`,
      `${named(chart.data.columns[column])} is worked out from its formula. Change the formula, or make it a number column to type values.`,
      "bad-cell",
    );
  const next = clone(chart);
  next.data.rows[row][column] = cellOf(chart.data.columns[column].type, raw);
  return finish(next);
}

/**
 * A new row after row `after` (last when absent): the texts and dates of the row before it,
 * so it belongs to the same series, and gaps for its numbers.
 */
export function addRow(chart, after = chart.data.rows.length - 1) {
  const next = clone(chart);
  const model = chart.data.rows[after] ?? chart.data.rows.at(-1);
  const row = chart.data.columns.map((column, index) =>
    column.type === "number"
      ? null
      : (model?.[index] ?? (column.type === "date" ? "2000" : "")),
  );
  next.data.rows.splice(Math.min(after, next.data.rows.length - 1) + 1, 0, row);
  return finish(next);
}

/** Without the row; notes and periods that stood on its values are dropped with them. */
export function removeRow(chart, row) {
  const missing = at(chart, row, 0);
  if (missing) return missing;
  const next = clone(chart);
  next.data.rows.splice(row, 1);
  return finish(repair(next));
}

/** A key for a column made from its label: letters, digits and `_`, not yet in use. */
function freeKey(used, label) {
  let base = String(label)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase()
    .slice(0, 48);
  if (!/^[a-z]/.test(base)) base = base ? `c_${base}` : "column";
  if (!COLUMN_KEY_PATTERN.test(base)) base = "column";
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1)
    if (!used.has(`${base}_${n}`)) return `${base}_${n}`;
}

/** A new number column, last, with a gap in every row. `label` names it. */
export function addColumn(chart, label) {
  const next = clone(chart);
  const used = new Set(chart.data.columns.map((column) => column.key));
  const name = label ?? `Column ${chart.data.columns.length + 1}`;
  next.data.columns.push({
    key: freeKey(used, name),
    label: name,
    type: "number",
    unit: null,
  });
  for (const row of next.data.rows) row.push(null);
  return finish(next);
}

/** Without the column. A column the chart draws is refused by the format (`unknown-column`). */
export function removeColumn(chart, column) {
  const missing = at(chart, 0, column);
  if (missing && chart.data.rows.length > 0) return missing;
  if (column < 0 || column >= chart.data.columns.length)
    return refuse(
      `data.columns[${column}]`,
      `The data has no column ${column + 1}.`,
    );
  const used = usedByFormula(chart, column);
  if (used) return used;
  const next = clone(chart);
  next.data.columns.splice(column, 1);
  for (const row of next.data.rows) row.splice(column, 1);
  return finish(targetsLetGo(next, chart.data.columns[column].key));
}

/**
 * DG-563: a target that read the column is let go, and the steps stop showing it. DG-564: so is
 * what the table read from it: its column, its sort, or one point of a small line.
 */
const targetsLetGo = (next, key) =>
  next.marks.some((mark) => mark.kind === "target" && mark.column === key) ||
  next.table?.sort?.key === key ||
  // DG-566: the map's symbols.
  next.map?.symbols === key ||
  // DG-565: the tree's operator or unit column (its parent column cannot go: removing it is
  // refused by the format, as removing the item column is).
  next.tree?.operator === key ||
  next.tree?.unit === key ||
  (next.table?.columns ?? []).some((column) =>
    tableColumnKeys(column).includes(key),
  )
    ? repair(next)
    : next;

/** The name a column is shown with. Its key, which the chart points at, stays. */
export function renameColumn(chart, column, label) {
  if (!chart.data.columns[column])
    return refuse(
      `data.columns[${column}]`,
      `The data has no column ${column + 1}.`,
    );
  const next = clone(chart);
  next.data.columns[column].label = String(label);
  return finish(next);
}

/**
 * The column's type, with every cell read again as that type. A computed column becomes a plain
 * one that keeps its results (DG-559), also when the type is the number it had.
 */
export function setColumnType(chart, column, type) {
  if (!chart.data.columns[column])
    return refuse(
      `data.columns[${column}]`,
      `The data has no column ${column + 1}.`,
    );
  const used = type === "number" ? null : usedByFormula(chart, column, true);
  if (used) return used;
  const next = clone(chart);
  delete next.data.columns[column].formula;
  // A format belongs to its type: "grouped" says nothing about a date (DG-559).
  if (next.data.columns[column].type !== type)
    delete next.data.columns[column].format;
  next.data.columns[column].type = type;
  if (type !== "number") next.data.columns[column].unit = null;
  for (const row of next.data.rows)
    row[column] = cellOf(type, row[column] === null ? "" : row[column]);
  return finish(
    type === "number"
      ? next
      : targetsLetGo(next, chart.data.columns[column].key),
  );
}

/**
 * DG-559: how a column is written. `patch.format` is a number column's `{ style, decimals? }`
 * or a date column's `{ style }`, null for none; `patch.unit` a number column's unit, null or
 * empty for none. What the patch leaves out stays.
 */
export function setColumnFormat(chart, column, patch) {
  if (!chart.data.columns[column])
    return refuse(
      `data.columns[${column}]`,
      `The data has no column ${column + 1}.`,
    );
  const next = clone(chart);
  const target = next.data.columns[column];
  if (patch.format === null) delete target.format;
  else if (patch.format !== undefined) target.format = { ...patch.format };
  if (patch.unit !== undefined)
    target.unit = String(patch.unit ?? "").trim() || null;
  return finish(next);
}

/**
 * DG-559: the column worked out from the others, its own cells replaced by the results. `formula`
 * names columns by key (chart-formula.mjs; `formulaWithKeys` reads one typed with labels); null
 * or empty leaves a plain number column with the last results.
 */
export function setColumnFormula(chart, column, formula) {
  if (!chart.data.columns[column])
    return refuse(
      `data.columns[${column}]`,
      `The data has no column ${column + 1}.`,
    );
  const text = String(formula ?? "").trim();
  if (text === "") return setColumnType(chart, column, "number");
  const next = clone(chart);
  const target = next.data.columns[column];
  if (target.type !== "number") {
    delete target.format;
    target.unit = null;
  }
  target.type = "number";
  target.formula = text;
  return finish(repair(next));
}

/** DG-559: the language the chart is written in; null: as charts are without one, in English. */
export function setLanguage(chart, language) {
  const next = clone(chart);
  if (language === null) delete next.language;
  else next.language = language;
  return finish(next);
}

/** One line of comma separated text as cells; a quoted cell may hold commas and `""`. */
function csvCells(line) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === ",") {
      cells.push(cell);
      cell = "";
    } else cell += char;
  }
  cells.push(cell);
  return cells;
}

const NUMBER = /^[+-]?(\d+([.,]\d+)?|[.,]\d+)\s*%?$/;

/**
 * Pasted cells as a typed table. Tab separated when the first line holds a tab (a spreadsheet),
 * comma separated otherwise; the first row names the columns. A column is a number column when
 * every filled cell is a number (a `%` after each makes it the unit), a date column when every
 * cell is `YYYY-MM` or `YYYY-MM-DD`, and text otherwise. Returns `{ columns, rows }`, or
 * `{ diagnostics }` when there is no header row or no cell.
 */
export function parsePastedTable(text) {
  const lines = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim() !== "");
  const fail = (message) => ({
    columns: null,
    rows: null,
    diagnostics: [
      { code: "bad-row", severity: "error", path: "data", message },
    ],
  });
  if (lines.length === 0) return fail("Nothing was pasted.");
  const split = lines[0].includes("\t") ? (line) => line.split("\t") : csvCells;
  const grid = lines.map((line) => split(line).map((cell) => cell.trim()));
  const [header, ...body] = grid;
  const width = header.length;
  if (header.every((cell) => cell === ""))
    return fail("The first row names the columns, and it is empty.");
  const used = new Set();
  const columns = header.map((label, index) => {
    const cells = body.map((row) => row[index] ?? "");
    const filled = cells.filter((cell) => cell !== "");
    let type = "text";
    if (filled.length > 0 && filled.every((cell) => NUMBER.test(cell)))
      type = "number";
    else if (
      cells.length > 0 &&
      cells.every((cell) => DATE.test(cell) && cell.length > 4)
    )
      type = "date";
    const name = label || `Column ${index + 1}`;
    const key = freeKey(used, name);
    used.add(key);
    return {
      key,
      label: name,
      type,
      unit:
        type === "number" && filled.every((cell) => cell.endsWith("%"))
          ? "%"
          : null,
    };
  });
  const rows = body.map((row) =>
    columns.map((column, index) =>
      cellOf(column.type, index < width ? (row[index] ?? "") : ""),
    ),
  );
  return { columns, rows, diagnostics: [] };
}

/**
 * The encoding the columns suggest: a date or text column across, the numbers as values. Computed
 * columns only when there are no other numbers: a share beside its amounts needs its own scale.
 */
function inferEncoding(columns) {
  const all = columns.filter((column) => column.type === "number");
  const typed = all.filter((column) => !isComputed(column));
  const numbers = typed.length > 0 ? typed : all;
  const x =
    columns.find((column) => column.type === "date") ??
    columns.find((column) => column.type === "text") ??
    columns[0];
  const values = numbers.filter((column) => column !== x);
  const texts = columns.filter(
    (column) => column.type === "text" && column !== x,
  );
  const series = values.length === 1 && texts.length > 0 ? texts[0] : null;
  return {
    x: x?.key ?? "",
    y: (series ? values.slice(0, 1) : values).map((column) => column.key),
    series: series?.key ?? null,
  };
}

/** Whether the chart's encoding still fits these columns. */
function encodingFits(encoding, columns) {
  const byKey = new Map(columns.map((column) => [column.key, column]));
  return (
    byKey.has(encoding.x) &&
    encoding.y.length > 0 &&
    encoding.y.every((key) => byKey.get(key)?.type === "number") &&
    (encoding.series === null || byKey.get(encoding.series)?.type === "text")
  );
}

/**
 * The chart on a new table (`{ columns, rows }`, as `parsePastedTable` returns it). The
 * encoding is kept where its columns still exist with the same roles, and read from the new
 * columns otherwise; what no longer matches the data is dropped (`repairChart`).
 */
export function replaceData(chart, table) {
  if (!table?.columns || !table.rows)
    return {
      chart: null,
      diagnostics: table?.diagnostics ?? [
        {
          code: "bad-row",
          severity: "error",
          path: "data",
          message: "There is no table to read.",
        },
      ],
    };
  const next = copied(chart);
  next.data = clone({ columns: table.columns, rows: table.rows });
  if (!encodingFits(next.encoding, table.columns))
    next.encoding = inferEncoding(table.columns);
  return finish(repair(next));
}

/**
 * `replaceData` for a table whose columns kept their keys (DG-559: an uploaded file, a client's new
 * data): the encoding also keeps the parts whose columns remain when others went.
 */
export function replaceDataKept(chart, table) {
  const result = replaceData(chart, table);
  const old = chart.encoding;
  if (!result.chart || !old) return result;
  const byKey = new Map(table.columns.map((column) => [column.key, column]));
  const y = old.y.filter((key) => byKey.get(key)?.type === "number");
  const series =
    old.series !== null && byKey.get(old.series)?.type === "text"
      ? old.series
      : null;
  const now = result.chart.encoding;
  if (
    !byKey.has(old.x) ||
    y.length === 0 ||
    (now.x === old.x &&
      now.series === series &&
      now.y.join("\n") === y.join("\n"))
  )
    return result;
  const kept = setEncoding(result.chart, { x: old.x, y, series });
  return kept.chart ? kept : result;
}

/**
 * The new column with what the old one of the same type said about writing it: its format, and
 * its unit unless the new cells brought one (DG-559).
 */
export function keepWriting(column, was) {
  if (!was || was.type !== column.type) return column;
  return {
    ...column,
    unit: column.unit ?? was.unit,
    ...(was.format ? { format: was.format } : {}),
  };
}

/**
 * DG-559: the computed columns of `old` on a new table. One stays, in its old place, when the
 * columns it is worked out from are there, also when the new table has a column of its key;
 * otherwise it goes, and such a column of the new table is a plain one. Returns the table, the
 * labels of the columns worked out again (`kept`) and of those left out (`dropped`).
 */
export function keepFormulas(old, table) {
  const byKey = new Map(table.columns.map((column) => [column.key, column]));
  const staying = new Map(
    old.flatMap((column, index) =>
      isComputed(column) ? [[column.key, { column, index }]] : [],
    ),
  );
  const dropped = [];
  const fits = ({ key, number }) =>
    staying.has(key) ||
    (byKey.has(key) && (!number || byKey.get(key).type === "number"));
  for (let changed = true; changed;) {
    changed = false;
    for (const [key, { column }] of staying)
      if (!formulaReads(column.formula).every(fits)) {
        staying.delete(key);
        dropped.push(column.label);
        changed = true;
      }
  }
  if (staying.size === 0) return { table, kept: [], dropped };
  const own = table.columns.flatMap((column, index) =>
    staying.has(column.key) ? [] : [index],
  );
  const columns = own.map((index) => table.columns[index]);
  const rows = table.rows.map((row) => own.map((index) => row[index]));
  for (const { column, index } of staying.values()) {
    columns.splice(index, 0, { ...column });
    for (const row of rows) row.splice(index, 0, null);
  }
  return {
    table: { ...table, columns, rows },
    kept: [...staying.values()].map(({ column }) => column.label),
    dropped,
  };
}

/**
 * The chart on pasted cells: `parsePastedTable`, then `replaceData`. A column that comes back
 * with its key and type keeps its unit and format; a computed one is worked out again
 * (`keepFormulas`).
 */
export function replaceDataFromText(chart, text) {
  const table = parsePastedTable(text);
  if (!table.columns) return replaceData(chart, table);
  const old = new Map(chart.data.columns.map((column) => [column.key, column]));
  const written = {
    ...table,
    columns: table.columns.map((column) =>
      keepWriting(column, old.get(column.key)),
    ),
  };
  return replaceData(chart, keepFormulas(chart.data.columns, written).table);
}

/**
 * Rows and columns swapped: the column names become the first column, each row a column named
 * by its first cell. The types are read again from the cells, as for pasted data; the results of
 * a computed column become plain values, since its columns are rows now.
 */
export function swapRowsAndColumns(chart) {
  const grid = [
    chart.data.columns.map((column) => column.label),
    ...chart.data.rows.map((row) =>
      row.map((cell) => (cell === null ? "" : String(cell))),
    ),
  ];
  const width = chart.data.columns.length;
  if (grid.length - 1 > CHART_LIMITS.columns - 1)
    return refuse(
      "data.columns",
      `Swapped, the table would have ${grid.length} columns; a chart holds at most ${CHART_LIMITS.columns}.`,
      "capacity-exceeded",
    );
  const turned = Array.from({ length: width }, (_, column) =>
    grid.map((row) => row[column] ?? ""),
  );
  return replaceDataFromText(
    {
      ...chart,
      data: {
        ...chart.data,
        columns: chart.data.columns.map(
          ({ formula: _formula, ...column }) => column,
        ),
      },
    },
    turned
      .map((row) => row.map((cell) => cell.replace(/[\t\n]/g, " ")).join("\t"))
      .join("\n"),
  );
}
