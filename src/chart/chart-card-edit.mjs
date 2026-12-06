/**
 * DG-562: the edits the chart editor makes on a key-figure card chart, as pure functions of a
 * normalized card chart (docs/chart-format.md, "Key-figure card forms"). React free, no DOM.
 * They follow the rules of chart-edit.mjs, which exports them too: each returns
 * `{ chart, diagnostics }`, the edited chart or the diagnostics of the format's validator and
 * no chart; the chart given is never changed, and an edit that would leave an invalid chart
 * changes nothing.
 *
 * A normalized card chart is not what an author writes (it carries an empty encoding and every
 * default), so an edit is checked as the source `serializeChart` would write
 * (`finishCardChart`): the validator that reads a typed source reads the edited chart.
 *
 * The edits change only what the format defines: the period, the fields of a measure that are
 * one value (label, unit, currency, duration, decimals, direction, value, noun), its baselines,
 * thresholds, limit and target, the options of the form, and the card parts (through
 * `addPart`, `removePart`, `movePart` and `setPart` of chart-edit.mjs). The columns a measure
 * reads (`series`, `labels`, `records`), `accumulates`, `bands` and `normal` are edited in the
 * source.
 *
 * Exports: `finishCardChart`, `setPeriod`, `setMeasure`, `addBaseline`, `setBaseline`,
 * `removeBaseline`, `setThresholds`, `setLimit`, `setTarget`, `setCardOption`, `setCardForm`,
 * `addCardPart`, `cardSettings` (what a form reads of a measure, for a panel that hides the
 * rest).
 */
import {
  CARD_DEFAULT_WIDTH,
  CARD_OPTIONS,
  RESERVED_IDS,
} from "../spec/chart-card-schema.mjs";
import {
  cardChartSource,
  cardRole,
  isCardChart,
} from "../spec/chart-card-source.mjs";
import { computeCardValues } from "../spec/chart-card-values.mjs";
import { PART_DEFAULT_WIDTH, chartForm } from "../spec/chart-schema.mjs";
import { normalizeChart, validateChart } from "../spec/chart-source.mjs";

const clone = (value) => structuredClone(value);
const isMissing = (value) => value === undefined || value === null;
/** A cleared optional field: nothing typed is the same as left out. */
const optional = (value) => (isMissing(value) || value === "" ? null : value);

function refuse(path, message, code = "unknown-reference") {
  return {
    chart: null,
    diagnostics: [{ code, severity: "error", path, message }],
  };
}

/** The result of an edit of a card chart: checked as the source it would be written as. */
export function finishCardChart(next) {
  const source = cardChartSource(next, {
    columns: next.data.columns.map((column) => ({
      key: column.key,
      label: column.label,
      type: column.type,
      ...(column.unit === null ? {} : { unit: column.unit }),
    })),
    rows: next.data.rows,
  });
  const diagnostics = validateChart(source);
  return diagnostics.length > 0
    ? { chart: null, diagnostics }
    : { chart: normalizeChart(source), diagnostics: [] };
}

const notCards = (chart) =>
  isCardChart(chart)
    ? null
    : refuse(
        "form",
        "This chart draws columns and has no measures: it is not a key-figure card chart.",
        "bad-cards",
      );

/** Sets the fields `patch` names on `target`, or refuses a field that is not in `fields`. */
function assign(target, patch, fields, path, what) {
  for (const [key, value] of Object.entries(patch)) {
    if (!fields.includes(key))
      return refuse(
        `${path}.${key}`,
        `${what} has no field ${key}.`,
        "unknown-prop",
      );
    target[key] = value;
  }
  return null;
}

/** One edit of the measure `id`: `change` returns a refusal, or nothing. */
function withMeasure(chart, id, change) {
  const wrong = notCards(chart);
  if (wrong) return wrong;
  const index = chart.measures.findIndex((measure) => measure.id === id);
  if (index < 0)
    return refuse(
      "measures",
      `The chart has no measure \`${id}\`.`,
      "unknown-measure",
    );
  const next = clone(chart);
  const refused = change(next.measures[index], `measures[${index}]`, next);
  return refused ?? finishCardChart(next);
}

// ---------------------------------------------------------------- what a form reads

const hasOption = (form, name) =>
  (CARD_OPTIONS[form] ?? []).some((option) => option.name === name);
/** Forms whose card states the measure's own value (an authored `value` is read). */
const STATES_VALUE = [
  "target-bullet",
  "multi-baseline",
  "pace",
  "status-threshold",
  "ratio-unit",
  "hero-satellites",
];
/** Forms that compare row by row: their baselines are columns of the data. */
const ROW_WISE = ["streak", "trend-reference", "composition", "movers"];
/** Forms that give no status, so thresholds say nothing. */
const NO_STATUS = ["composition", "movers"];

/**
 * What a card of `form` reads of its measure, so a panel shows these and hides the rest:
 * `value` (an authored value), `target` (a target baseline), `baselines` (`values`: baselines
 * that are one value, which can be added; `columns`: baselines read from the data),
 * `thresholds` (`both`, `on-track` for a form that only counts hits, or `none`), `limit`, and
 * `options`: the options of the form that are one number, one text or one of a few words.
 */
export function cardSettings(form) {
  return {
    value: STATES_VALUE.includes(form),
    target: hasOption(form, "target"),
    baselines: ROW_WISE.includes(form) ? "columns" : "values",
    thresholds: NO_STATUS.includes(form)
      ? "none"
      : form === "streak"
        ? "on-track"
        : "both",
    limit: form === "distribution",
    options: (CARD_OPTIONS[form] ?? []).filter(
      (option) => option.type !== "baseline" && option.type !== "measures",
    ),
  };
}

// ---------------------------------------------------------------- period and form

const PERIOD_FIELDS = ["label", "asOf", "day", "days"];

/**
 * Fields of the period: `label`, `asOf` (a day, or a day and a time), `day` and `days` (the
 * position: day 62 of 92). An empty text or null clears a field.
 */
export function setPeriod(chart, patch) {
  const wrong = notCards(chart);
  if (wrong) return wrong;
  const next = clone(chart);
  const cleaned = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [
      key,
      key === "label" ? String(value ?? "") : optional(value),
    ]),
  );
  return (
    assign(next.period, cleaned, PERIOD_FIELDS, "period", "A period") ??
    finishCardChart(next)
  );
}

/**
 * The card form the chart is in. The measures, the cards and the options both forms have are
 * kept; the format refuses the change when the measures do not give what the new form needs
 * (`missing-role` and its like), or when a text names a value the new form does not compute.
 */
export function setCardForm(chart, form) {
  const wrong = notCards(chart);
  if (wrong) return wrong;
  if (!chartForm(form)?.card)
    return refuse(
      "form",
      chartForm(form)
        ? `A key-figure card chart states measures; the form \`${form}\` draws columns. Start a new chart for it.`
        : `\`${form}\` is no form of a chart.`,
      chartForm(form) ? "bad-cards" : "not-in-enum",
    );
  const next = { ...clone(chart), form };
  // The options of the new form: what the chart already says by that name, else the default.
  next.options = { statusLabels: next.options.statusLabels };
  for (const option of CARD_OPTIONS[form])
    next.options[option.name] = chart.options[option.name] ?? option.default;
  return finishCardChart(next);
}

/**
 * One option of the chart's form (`CARD_OPTIONS`): `atRiskDays`, `periods`, `top` and so on.
 * Null gives the option its default again.
 */
export function setCardOption(chart, name, value) {
  const wrong = notCards(chart);
  if (wrong) return wrong;
  const option = CARD_OPTIONS[chart.form].find((item) => item.name === name);
  if (!option)
    return refuse(
      `options.${name}`,
      `The form \`${chart.form}\` has no option ${name}.`,
      "unknown-prop",
    );
  const next = clone(chart);
  next.options[name] = isMissing(value) ? option.default : value;
  return finishCardChart(next);
}

// ---------------------------------------------------------------- parts

function freePartId(chart, base) {
  const used = new Set([...chart.parts, ...chart.steps].map((item) => item.id));
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1)
    if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * A new part, last in reading order. A card states `measure`, or the first measure that has
 * no card yet; a text starts with a sentence to overwrite.
 */
export function addCardPart(chart, kind, options = {}) {
  const wrong = notCards(chart);
  if (wrong) return wrong;
  const next = clone(chart);
  if (kind === "card") {
    const shown = new Set(
      chart.parts.filter((part) => part.kind === "card").map((p) => p.measure),
    );
    const measure =
      options.measure ??
      (chart.measures.find((item) => !shown.has(item.id)) ?? chart.measures[0])
        .id;
    next.parts.push({
      id: freePartId(chart, `${measure}-card`),
      kind,
      measure,
      title: "",
      sentence: "",
      width: CARD_DEFAULT_WIDTH,
      phone: "show",
    });
  } else if (kind === "text")
    next.parts.push({
      id: freePartId(chart, "text"),
      kind,
      text: "A short text beside the cards.",
      width: PART_DEFAULT_WIDTH.text,
      phone: "show",
    });
  else
    return refuse(
      "parts",
      `A card chart has parts of kind card and text, not ${kind}.`,
      "bad-cards",
    );
  return finishCardChart(next);
}

// ---------------------------------------------------------------- one measure

const MEASURE_FIELDS = [
  "label",
  "unit",
  "currency",
  "duration",
  "decimals",
  "direction",
  "value",
  "noun",
];

/**
 * Fields of one measure: `label`, `unit`, `currency`, `duration`, `decimals`, `direction`,
 * `value`, `noun`. An empty text or null clears a field that may be left out. A unit that is
 * no longer a currency or a duration drops the code or the time unit that belonged to it.
 */
export function setMeasure(chart, id, patch) {
  return withMeasure(chart, id, (measure, path) => {
    const cleaned = Object.fromEntries(
      Object.entries(patch).map(([key, value]) => [
        key,
        key === "label"
          ? String(value ?? "")
          : key === "direction"
            ? value
            : optional(value),
      ]),
    );
    const refused = assign(measure, cleaned, MEASURE_FIELDS, path, "A measure");
    if (refused) return refused;
    if (measure.unit !== "currency" && !Object.hasOwn(patch, "currency"))
      measure.currency = null;
    if (measure.unit !== "duration" && !Object.hasOwn(patch, "duration"))
      measure.duration = null;
    return null;
  });
}

/** The ID of the baseline that is the target in this form; null for a form without one. */
function targetId(chart) {
  const option = CARD_OPTIONS[chart.form].find(
    (item) => item.name === "target",
  );
  return option ? (chart.options.target ?? option.default) : null;
}

/** The value a new baseline starts at: the value the measure's card states now. */
function startValue(chart, measure) {
  try {
    const value = computeCardValues(chart).measures[measure.id]?.value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
  } catch {
    // A measure the form cannot compute yet: the authored value is the start.
  }
  return measure.value ?? 0;
}

/**
 * A new baseline of one value, last in the list. Without `fields` it is the form's target
 * when the measure has none yet, otherwise "Baseline"; it starts at the measure's value.
 */
export function addBaseline(chart, measureId, fields = {}) {
  return withMeasure(chart, measureId, (measure) => {
    const used = new Set(measure.baselines.map((baseline) => baseline.id));
    const target = targetId(chart);
    let id = "baseline";
    let label = "Baseline";
    if (target !== null && !used.has(target)) {
      id = target;
      label = "Target";
    } else
      for (let n = 2; used.has(id) || RESERVED_IDS.includes(id); n += 1)
        id = `baseline-${n}`;
    measure.baselines.push({
      id,
      label,
      value: startValue(chart, measure),
      series: null,
      ...fields,
    });
    return null;
  });
}

function withBaseline(chart, measureId, baselineId, change) {
  return withMeasure(chart, measureId, (measure, path) => {
    const index = measure.baselines.findIndex(
      (baseline) => baseline.id === baselineId,
    );
    if (index < 0)
      return refuse(
        `${path}.baselines`,
        `The measure \`${measureId}\` has no baseline \`${baselineId}\`.`,
      );
    return change(measure, index, `${path}.baselines[${index}]`) ?? null;
  });
}

/** Fields of one baseline: `label` and `value`. Its column, if it reads one, stays. */
export function setBaseline(chart, measureId, baselineId, patch) {
  return withBaseline(chart, measureId, baselineId, (measure, index, path) =>
    assign(
      measure.baselines[index],
      patch,
      ["label", "value"],
      path,
      "A baseline",
    ),
  );
}

/** Without the baseline. One the form needs, or a text names, is refused by the format. */
export function removeBaseline(chart, measureId, baselineId) {
  return withBaseline(chart, measureId, baselineId, (measure, index) => {
    measure.baselines.splice(index, 1);
  });
}

/**
 * The thresholds of a measure: any of `onTrack` and `atRisk` (the other keeps its value; a null
 * `atRisk` clears it), or null for no thresholds.
 */
export function setThresholds(chart, measureId, thresholds) {
  return withMeasure(chart, measureId, (measure) => {
    measure.thresholds =
      thresholds === null
        ? null
        : {
            onTrack: measure.thresholds?.onTrack,
            atRisk: measure.thresholds?.atRisk ?? null,
            ...thresholds,
          };
    return null;
  });
}

/** The limit single records are held against: any of `value` and `label`, or null for none. */
export function setLimit(chart, measureId, limit) {
  return withMeasure(chart, measureId, (measure) => {
    if (limit === null) measure.limit = null;
    else {
      const merged = { ...(measure.limit ?? {}), ...limit };
      measure.limit = { value: merged.value, label: optional(merged.label) };
    }
    return null;
  });
}

/**
 * The value of the measure's target: of the baseline the form reads as the target, which is
 * added ("Target") when the measure has none. A form without a target refuses.
 */
export function setTarget(chart, measureId, value) {
  return withMeasure(chart, measureId, (measure, path) => {
    const id = targetId(chart);
    if (id === null)
      return refuse(
        `${path}.baselines`,
        `The form \`${chart.form}\` reads no target.`,
        "unknown-prop",
      );
    const baseline = cardRole(chart.form, chart.options, measure, "target");
    if (baseline)
      measure.baselines.find((item) => item.id === baseline.id).value = value;
    else measure.baselines.push({ id, label: "Target", value, series: null });
    return null;
  });
}
