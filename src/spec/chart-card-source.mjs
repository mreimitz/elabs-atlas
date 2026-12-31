/**
 * The key-figure card forms of the chart format (DG-562): what chart-source.mjs calls to
 * check, normalize and write a chart whose `form` is a card form. React free, no Node APIs, and
 * it never throws on a source: every problem is a diagnostic at a field.
 *
 *   chart: 1
 *   title: On-time delivery against target
 *   form: target-bullet             # one of the twelve card forms (`CHART_CARD_FORMS`)
 *   period:                         # optional; all four optional
 *     label: Q3 (Jul–Sep)
 *     asOf: 2026-08-31T09:40        # a day, or a day and a time, shown as written
 *     day: 62                       # position in the period: day 62 of 92
 *     days: 92
 *   data: { columns, rows }         # the table of a chart, as for every form
 *   measures:                       # required; what the cards state
 *     - id: on-time
 *       label: On-time delivery
 *       unit: percent               # percent | percentage-points | currency | count |
 *                                   # duration, or any other text written after the number
 *       currency: EUR               # with `unit: currency` only: there is no default
 *       duration: hours             # with `unit: duration` only
 *       decimals: 1                 # 0 to 3
 *       direction: higher-better    # or lower-better
 *       accumulates: false          # true: a total that builds up over the period
 *       value: 91.4                 # the value; without it: the series (sum of a total,
 *                                   # otherwise its last point) or the median of the records
 *       series: on_time             # a number column: one point per row
 *       labels: week                # a text or date column naming those rows
 *       records: hours              # a number column: one record per row (distribution)
 *       noun: weeks                 # what one row is called
 *       baselines:                  # what the value is compared with
 *         - { id: target, label: Target, value: 95 }
 *         - { id: last-year, label: Last year, series: on_time_last_year }
 *       thresholds: { onTrack: 95, atRisk: 90 }
 *       bands: [{ label: Behind, to: 80 }, { label: On track, to: 95 }, { label: Ahead }]
 *       limit: { value: 48, label: the 48 h promise }
 *       normal: { low: 92, high: 97, label: the normal range }
 *   options: { target: target }     # per form (`CARD_OPTIONS`), and `statusLabels`
 *   text: { headline, subheader, note, source, byline, download, logo, description }
 *                                   # the frame texts, and the description for screen readers
 *   parts:                          # required; at least one card
 *     - { id: on-time-card, kind: card, measure: on-time, title?, sentence?, width?, phone? }
 *     - { id: note, kind: text, text: "…", width?, phone? }
 *   steps: [{ id, title?, narration?, state?: { focus?: <part id> } }]
 *   design: {}
 *
 * A card form has no `encoding`, `panels`, `marks` or `emphasis`, and a step's `state` holds only
 * `focus`, the part that stands out while the others are dimmed.
 * The normalized chart still carries them empty (`encoding.y` is `[]`), so code written for a
 * drawn form finds no series instead of failing.
 *
 * Exports
 * - `checkCardChart(report, value, tools)` adds the diagnostics of a card chart.
 * - `normalizeCardChart(value, tools)` the chart with every default filled in.
 * - `cardChartSource(chart)` the plain value `serializeChart` writes.
 * - `isCardChart(chart)` whether a normalized chart is a card chart.
 * - `cardRole(form, options, measure, role)` the baseline of a measure that plays a role.
 * - `measureCells(chart, key)` the cells of one column, in row order.
 */
import {
  AS_OF_PATTERN,
  CARD_DEFAULT_WIDTH,
  CARD_OPTIONS,
  CARD_PART_KINDS,
  CARD_ROOT_KEYS,
  CARD_WIDTHS,
  CHART_CARD_LIMITS,
  CURRENCY_PATTERN,
  DRAWN_ONLY_KEYS,
  DURATION_UNITS,
  MAX_CARD_DECIMALS,
  MEASURE_DIRECTIONS,
  PERIOD_VALUES,
  RESERVED_IDS,
  STATUS_KEYS,
  cardPlaceholdersIn,
  isCardPlaceholder,
} from "./chart-card-schema.mjs";
import {
  CHART_LIMITS,
  CHART_VERSION,
  ID_PATTERN,
  PART_DEFAULT_WIDTH,
  PART_WIDTHS,
  PHONE_MODES,
  FRAME_TEXTS,
  TEXT_SLOTS,
  frameTextSource,
  chartForm,
} from "./chart-schema.mjs";

const MEASURE_KEYS = [
  "id",
  "label",
  "unit",
  "currency",
  "duration",
  "decimals",
  "direction",
  "accumulates",
  "value",
  "series",
  "labels",
  "records",
  "noun",
  "baselines",
  "thresholds",
  "bands",
  "limit",
  "normal",
];
/** Forms whose comparison baseline is read row by row, so it needs a `series`. */
const SERIES_ROLE_FORMS = [
  "streak",
  "trend-reference",
  "composition",
  "movers",
];

const isMissing = (value) => value === undefined || value === null;
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const count = (n) => n.toLocaleString("en-US");

/** Whether a normalized chart is a card chart. */
export function isCardChart(chart) {
  return Array.isArray(chart?.measures) && chartForm(chart.form)?.card === true;
}

/**
 * The baseline of `measure` that plays `role` (`target`, `compare` or `reference`) in a chart
 * of `form`, or null. An option names it; without one it is the baseline the form's default
 * names, or (no default) the first baseline that fits: one with a `series` where the form
 * compares row by row, otherwise the first.
 */
export function cardRole(form, options, measure, role) {
  const baselines = Array.isArray(measure?.baselines)
    ? measure.baselines.filter(isRecord)
    : [];
  const option = (CARD_OPTIONS[form] ?? []).find((item) => item.name === role);
  if (!option) return null;
  const named = isMissing(options?.[role]) ? option.default : options[role];
  if (named !== null)
    return baselines.find((baseline) => baseline.id === named) ?? null;
  const rowWise =
    SERIES_ROLE_FORMS.includes(form) ||
    (form === "ratio-unit" && !isMissing(measure?.labels));
  return (
    baselines.find((baseline) => !rowWise || !isMissing(baseline.series)) ??
    null
  );
}

/** The cells of the column `key` of a normalized chart, in row order; [] without the column. */
export function measureCells(chart, key) {
  const index = chart.data.columns.findIndex((column) => column.key === key);
  return index === -1 ? [] : chart.data.rows.map((row) => row[index]);
}

// ── Validate ───────────────────────────────────────────────────────────────

/** The numbers of one column of the checked table; null when the column or the rows are not there. */
function numbersOf(table, key) {
  const column = table?.columns.get(key);
  if (!column || column.type !== "number" || !table.rows) return null;
  return table.rows.map((row) => row[column.index]);
}

function checkCount(report, t, value, at, { min = 1, max = Infinity } = {}) {
  if (!Number.isInteger(value)) {
    report.add(
      typeof value === "number" ? "out-of-range" : "wrong-type",
      at,
      `A whole number is expected here; found ${t.describe(value)}.`,
    );
    return false;
  }
  if (value < min || value > max) {
    report.add(
      "out-of-range",
      at,
      `${value} is out of range here: ${min}${max === Infinity ? " or more" : ` to ${max}`}.`,
    );
    return false;
  }
  return true;
}

function checkPeriod(report, t, period) {
  const at = ["period"];
  if (!t.checkRecord(report, period, at, "`period`")) return;
  t.checkKeys(report, period, at, ["label", "asOf", "day", "days"]);
  if (!isMissing(period.label))
    t.checkText(report, period.label, [...at, "label"], { limit: "label" });
  if (!isMissing(period.asOf)) {
    const match =
      typeof period.asOf === "string" ? AS_OF_PATTERN.exec(period.asOf) : null;
    const real =
      match &&
      t.dateText(period.asOf.slice(0, 10)) !== null &&
      (match[4] === undefined ||
        (Number(match[4]) <= 23 && Number(match[5]) <= 59));
    if (!real)
      report.add(
        "bad-period",
        [...at, "asOf"],
        `\`asOf\` is a day (2026-08-31) or a day and a time (2026-08-31T09:40, with Z for UTC); found ${t.describe(period.asOf)}.`,
      );
  }
  const day =
    isMissing(period.day) ||
    checkCount(report, t, period.day, [...at, "day"], { min: 0 });
  const days =
    isMissing(period.days) ||
    checkCount(report, t, period.days, [...at, "days"]);
  if (!day || !days) return;
  if (isMissing(period.day) !== isMissing(period.days))
    report.add(
      "bad-period",
      [...at, isMissing(period.day) ? "day" : "days"],
      "A position in the period needs both `day` and `days` (day 62 of 92).",
    );
  else if (!isMissing(period.day) && period.day > period.days)
    report.add(
      "bad-period",
      [...at, "day"],
      `Day ${period.day} is after the last day of the period (${period.days}).`,
    );
}

function checkUnit(report, t, measure, at) {
  if (!isMissing(measure.unit))
    t.checkText(report, measure.unit, [...at, "unit"], { limit: "label" });
  for (const [key, kind, ok, what] of [
    [
      "currency",
      "currency",
      (value) => typeof value === "string" && CURRENCY_PATTERN.test(value),
      "a three-letter currency code (EUR, USD)",
    ],
    [
      "duration",
      "duration",
      (value) => Object.hasOwn(DURATION_UNITS, String(value)),
      `one of ${t.list(Object.keys(DURATION_UNITS))}`,
    ],
  ]) {
    if (measure.unit === kind) {
      if (isMissing(measure[key]))
        report.add(
          "bad-unit",
          [...at, key],
          `A measure with \`unit: ${kind}\` names its \`${key}\`: ${what}. There is no default.`,
        );
      else if (!ok(measure[key]))
        report.add(
          "bad-unit",
          [...at, key],
          `\`${key}\` is ${what}; found ${t.describe(measure[key])}.`,
        );
    } else if (!isMissing(measure[key]))
      report.add(
        "bad-unit",
        [...at, key],
        `\`${key}\` belongs to a measure with \`unit: ${kind}\`.`,
      );
  }
}

function checkThresholds(report, t, measure, at) {
  const value = measure.thresholds;
  if (!t.checkRecord(report, value, at, "`thresholds`")) return;
  t.checkKeys(report, value, at, ["onTrack", "atRisk"]);
  if (!t.requireKeys(report, value, at, ["onTrack"])) return;
  const onTrack = t.checkFinite(report, value.onTrack, [...at, "onTrack"]);
  if (isMissing(value.atRisk)) return;
  if (!t.checkFinite(report, value.atRisk, [...at, "atRisk"]) || !onTrack)
    return;
  const lower = measure.direction === "lower-better";
  if (lower ? value.atRisk <= value.onTrack : value.atRisk >= value.onTrack)
    report.add(
      "bad-thresholds",
      [...at, "atRisk"],
      lower
        ? `Lower is better for this measure, so \`atRisk\` (${value.atRisk}) must be above \`onTrack\` (${value.onTrack}).`
        : `Higher is better for this measure, so \`atRisk\` (${value.atRisk}) must be below \`onTrack\` (${value.onTrack}).`,
    );
}

function checkBands(report, t, bands, at) {
  if (!t.checkList(report, bands, at, "`bands`")) return;
  if (bands.length > CHART_CARD_LIMITS.bands)
    report.add(
      "capacity-exceeded",
      at,
      `The measure has ${bands.length} bands; the limit is ${CHART_CARD_LIMITS.bands}.`,
      { limit: "bands" },
    );
  let last = -Infinity;
  for (const [index, band] of bands
    .slice(0, CHART_CARD_LIMITS.bands)
    .entries()) {
    const bandAt = [...at, index];
    if (!t.checkRecord(report, band, bandAt, "A band")) continue;
    t.checkKeys(report, band, bandAt, ["label", "to"]);
    if (t.requireKeys(report, band, bandAt, ["label"]))
      t.checkText(report, band.label, [...bandAt, "label"], { limit: "label" });
    if (isMissing(band.to)) {
      if (index !== bands.length - 1)
        report.add(
          "bad-bands",
          bandAt,
          "Only the last band may leave out `to` (it is open at the top).",
        );
      continue;
    }
    if (!t.checkFinite(report, band.to, [...bandAt, "to"])) continue;
    if (band.to <= last)
      report.add(
        "bad-bands",
        [...bandAt, "to"],
        `Bands go from low to high: \`to\` ${band.to} is not above the band before it (${last}).`,
      );
    last = band.to;
  }
}

function checkBaselines(report, t, baselines, at, table) {
  if (!t.checkList(report, baselines, at, "`baselines`")) return;
  if (baselines.length > CHART_CARD_LIMITS.baselines)
    report.add(
      "capacity-exceeded",
      at,
      `The measure has ${baselines.length} baselines; the limit is ${CHART_CARD_LIMITS.baselines}.`,
      { limit: "baselines" },
    );
  const ids = new Set();
  for (const [index, baseline] of baselines
    .slice(0, CHART_CARD_LIMITS.baselines)
    .entries()) {
    const baselineAt = [...at, index];
    if (!t.checkRecord(report, baseline, baselineAt, "A baseline")) continue;
    t.checkKeys(report, baseline, baselineAt, [
      "id",
      "label",
      "value",
      "series",
    ]);
    if (t.requireKeys(report, baseline, baselineAt, ["id", "label"])) {
      checkOwnId(
        report,
        t,
        baseline.id,
        [...baselineAt, "id"],
        ids,
        "baseline",
      );
      t.checkText(report, baseline.label, [...baselineAt, "label"], {
        limit: "label",
      });
    }
    if (!isMissing(baseline.value))
      t.checkFinite(report, baseline.value, [...baselineAt, "value"]);
    if (!isMissing(baseline.series))
      t.checkColumn(
        report,
        table,
        baseline.series,
        [...baselineAt, "series"],
        ["number"],
        "A baseline's series",
      );
    if (isMissing(baseline.value) && isMissing(baseline.series))
      report.add(
        "missing-prop",
        [...baselineAt, "value"],
        "A baseline has a `value`, a `series` column, or both.",
      );
  }
}

/** An ID of a measure, or of a baseline within its measure. */
function checkOwnId(report, t, value, at, ids, what) {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    report.add(
      "bad-id",
      at,
      `${t.describe(value)} is no ID: start with a letter, then letters, digits, \`_\` or \`-\`, at most 64 characters.`,
    );
    return false;
  }
  if (RESERVED_IDS.includes(value)) {
    report.add(
      "bad-id",
      at,
      `\`${value}\` names a computed value and cannot be the ID of a ${what}. Reserved: ${t.list(RESERVED_IDS)}.`,
    );
    return false;
  }
  if (ids.has(value)) {
    report.add(
      "duplicate-id",
      at,
      `The ${what} ID \`${value}\` is used twice.`,
    );
    return false;
  }
  ids.add(value);
  return true;
}

/** Checks `measures`. Returns `Map<id, { measure, index }>` of the measures that have an ID. */
function checkMeasures(report, t, measures, table) {
  const known = new Map();
  if (!t.checkList(report, measures, ["measures"], "`measures`")) return known;
  if (measures.length === 0)
    report.add(
      "out-of-range",
      ["measures"],
      "A card chart needs at least one measure.",
    );
  if (measures.length > CHART_CARD_LIMITS.measures)
    report.add(
      "capacity-exceeded",
      ["measures"],
      `The chart has ${measures.length} measures; the limit is ${CHART_CARD_LIMITS.measures}.`,
      { limit: "measures" },
    );
  const ids = new Set();
  for (const [index, measure] of measures
    .slice(0, CHART_CARD_LIMITS.measures)
    .entries()) {
    const at = ["measures", index];
    if (!t.checkRecord(report, measure, at, "A measure")) continue;
    t.checkKeys(report, measure, at, MEASURE_KEYS);
    if (
      t.requireKeys(report, measure, at, ["id"]) &&
      checkOwnId(report, t, measure.id, [...at, "id"], ids, "measure")
    )
      known.set(measure.id, { measure, index });
    if (t.requireKeys(report, measure, at, ["label"]))
      t.checkText(report, measure.label, [...at, "label"], { limit: "label" });
    checkUnit(report, t, measure, at);
    if (!isMissing(measure.decimals))
      checkCount(report, t, measure.decimals, [...at, "decimals"], {
        min: 0,
        max: MAX_CARD_DECIMALS,
      });
    if (!isMissing(measure.direction))
      t.checkEnum(
        report,
        measure.direction,
        [...at, "direction"],
        MEASURE_DIRECTIONS,
      );
    if (!isMissing(measure.accumulates))
      t.checkBoolean(report, measure.accumulates, [...at, "accumulates"]);
    if (!isMissing(measure.value))
      t.checkFinite(report, measure.value, [...at, "value"]);
    for (const [key, types, role] of [
      ["series", ["number"], "A measure's series"],
      ["records", ["number"], "A measure's records"],
      ["labels", ["text", "date"], "A measure's labels"],
    ])
      if (!isMissing(measure[key]))
        t.checkColumn(report, table, measure[key], [...at, key], types, role);
    if (!isMissing(measure.noun))
      t.checkText(report, measure.noun, [...at, "noun"], { limit: "label" });
    if (!isMissing(measure.baselines))
      checkBaselines(report, t, measure.baselines, [...at, "baselines"], table);
    if (!isMissing(measure.thresholds))
      checkThresholds(report, t, measure, [...at, "thresholds"]);
    if (!isMissing(measure.bands))
      checkBands(report, t, measure.bands, [...at, "bands"]);
    if (!isMissing(measure.limit)) {
      const limitAt = [...at, "limit"];
      if (t.checkRecord(report, measure.limit, limitAt, "`limit`")) {
        t.checkKeys(report, measure.limit, limitAt, ["value", "label"]);
        if (t.requireKeys(report, measure.limit, limitAt, ["value"]))
          t.checkFinite(report, measure.limit.value, [...limitAt, "value"]);
        if (!isMissing(measure.limit.label))
          t.checkText(report, measure.limit.label, [...limitAt, "label"], {
            limit: "label",
          });
      }
    }
    if (!isMissing(measure.normal)) {
      const normalAt = [...at, "normal"];
      if (t.checkRecord(report, measure.normal, normalAt, "`normal`")) {
        const normal = measure.normal;
        t.checkKeys(report, normal, normalAt, ["low", "high", "label"]);
        if (
          t.requireKeys(report, normal, normalAt, ["low", "high"]) &&
          t.checkFinite(report, normal.low, [...normalAt, "low"]) &&
          t.checkFinite(report, normal.high, [...normalAt, "high"]) &&
          normal.low > normal.high
        )
          report.add(
            "bad-bands",
            [...normalAt, "low"],
            `The normal range goes from low to high: \`low\` ${normal.low} is above \`high\` ${normal.high}.`,
          );
        if (!isMissing(normal.label))
          t.checkText(report, normal.label, [...normalAt, "label"], {
            limit: "label",
          });
      }
    }
  }
  return known;
}

function checkOptions(report, t, form, options, known) {
  const at = ["options"];
  if (!t.checkRecord(report, options, at, "`options`")) return;
  const rows = CARD_OPTIONS[form];
  t.checkKeys(report, options, at, [
    ...rows.map((row) => row.name),
    "statusLabels",
  ]);
  for (const { name, type } of rows) {
    const value = options[name];
    if (isMissing(value)) continue;
    const optionAt = [...at, name];
    if (Array.isArray(type)) t.checkEnum(report, value, optionAt, type);
    else if (type === "number") {
      if (t.checkFinite(report, value, optionAt) && value < 0)
        report.add("out-of-range", optionAt, `\`${name}\` is 0 or more.`);
    } else if (type === "count") checkCount(report, t, value, optionAt);
    else if (type === "percent") {
      if (t.checkFinite(report, value, optionAt) && (value < 0 || value > 100))
        report.add("out-of-range", optionAt, `\`${name}\` is 0 to 100.`);
    } else if (type === "text")
      t.checkText(report, value, optionAt, { limit: "label" });
    else if (type === "baseline") {
      if (typeof value !== "string")
        report.add(
          "wrong-type",
          optionAt,
          `A baseline ID is expected here; found ${t.describe(value)}.`,
        );
    } else if (t.checkList(report, value, optionAt, `\`${name}\``)) {
      if (value.length > CHART_CARD_LIMITS.satellites)
        report.add(
          "capacity-exceeded",
          optionAt,
          `The chart has ${value.length} satellites; the limit is ${CHART_CARD_LIMITS.satellites}.`,
          { limit: "satellites" },
        );
      const seen = new Set();
      for (const [index, id] of value.entries()) {
        if (typeof id !== "string" || !known.has(id))
          report.add(
            "unknown-measure",
            [...optionAt, index],
            `The chart has no measure ${t.describe(id)}. Measures: ${t.list([...known.keys()])}.`,
          );
        else if (seen.has(id))
          report.add(
            "duplicate-id",
            [...optionAt, index],
            `The measure \`${id}\` is listed twice.`,
          );
        seen.add(id);
      }
    }
  }
  if (!isMissing(options.statusLabels)) {
    const labelsAt = [...at, "statusLabels"];
    if (
      t.checkRecord(report, options.statusLabels, labelsAt, "`statusLabels`")
    ) {
      t.checkKeys(report, options.statusLabels, labelsAt, STATUS_KEYS);
      for (const key of STATUS_KEYS)
        if (!isMissing(options.statusLabels[key]))
          t.checkText(report, options.statusLabels[key], [...labelsAt, key], {
            limit: "label",
          });
    }
  }
}

/** A text of a card: every `{name}` in it must be a value that card computes. */
function checkCardText(report, t, form, text, at, measure) {
  const baselines = baselineIds(measure);
  for (const name of new Set(cardPlaceholdersIn(text)))
    if (!isCardPlaceholder(form, name, baselines))
      report.add(
        "unknown-card-placeholder",
        at,
        `\`{${name}}\` is not a value this card can fill in. See the values of the form \`${form}\` in docs/chart-format.md.`,
      );
}

/** A text of the chart: `{period.label}` or `{<measure>.<value of its card>}`. */
function checkChartText(report, t, form, text, at, known) {
  for (const name of new Set(cardPlaceholdersIn(text))) {
    const dot = name.indexOf(".");
    // As in every chart, a brace with one bare word is plain text.
    if (dot === -1 || PERIOD_VALUES.includes(name)) continue;
    const owner = known.get(name.slice(0, dot));
    if (
      !owner ||
      !isCardPlaceholder(form, name.slice(dot + 1), baselineIds(owner.measure))
    )
      report.add(
        "unknown-card-placeholder",
        at,
        owner
          ? `\`{${name}}\` is not a value the measure \`${name.slice(0, dot)}\` computes in the form \`${form}\`.`
          : `\`{${name}}\` names no measure of this chart. Write \`{<measure>.<value>}\` or one of ${t.list(PERIOD_VALUES.map((value) => `{${value}}`))}.`,
      );
  }
}

const baselineIds = (measure) =>
  Array.isArray(measure?.baselines)
    ? measure.baselines
        .filter(
          (baseline) => isRecord(baseline) && typeof baseline.id === "string",
        )
        .map((baseline) => baseline.id)
    : [];

function checkTextSlots(report, t, form, text, known) {
  if (!t.checkRecord(report, text, ["text"], "`text`")) return;
  t.checkKeys(report, text, ["text"], [...FRAME_TEXTS, "description"]);
  for (const slot of FRAME_TEXTS) {
    const value = text[slot];
    if (isMissing(value)) continue;
    const at = ["text", slot];
    if (!t.checkRecord(report, value, at, `\`${slot}\``)) continue;
    // DG-562: the data download and the logo are switches only.
    const written = TEXT_SLOTS.includes(slot);
    t.checkKeys(report, value, at, written ? ["text", "show"] : ["show"]);
    if (
      written &&
      !isMissing(value.text) &&
      t.checkText(report, value.text, [...at, "text"], { empty: true })
    )
      checkChartText(report, t, form, value.text, [...at, "text"], known);
    if (!isMissing(value.show))
      t.checkBoolean(report, value.show, [...at, "show"]);
  }
  // DG-561: never drawn, so there is nothing to switch off.
  const { description } = text;
  const at = ["text", "description"];
  if (isMissing(description)) return;
  if (!t.checkRecord(report, description, at, "`description`")) return;
  t.checkKeys(report, description, at, ["text"]);
  if (
    !isMissing(description.text) &&
    t.checkText(report, description.text, [...at, "text"], { empty: true })
  )
    checkChartText(report, t, form, description.text, [...at, "text"], known);
}

/** Checks `parts`. Returns the card parts that name a known measure, with their index. */
function checkParts(report, t, form, parts, ids, known) {
  const cards = [];
  if (!t.checkList(report, parts, ["parts"], "`parts`")) return cards;
  if (parts.length > CHART_CARD_LIMITS.cards)
    report.add(
      "capacity-exceeded",
      ["parts"],
      `The chart has ${parts.length} parts; the limit is ${CHART_CARD_LIMITS.cards}.`,
      { limit: "cards" },
    );
  let found = 0;
  for (const [index, part] of parts
    .slice(0, CHART_CARD_LIMITS.cards)
    .entries()) {
    const at = ["parts", index];
    if (!t.checkRecord(report, part, at, "A part")) continue;
    if (!isMissing(part.id))
      t.claimId(report, ids, part.id, [...at, "id"], "a part");
    if (isMissing(part.kind)) {
      t.requireKeys(report, part, at, ["id", "kind"]);
      continue;
    }
    if (part.kind === "chart" || part.kind === "figure") {
      report.add(
        "bad-cards",
        [...at, "kind"],
        `A card form has parts of kind \`card\` and \`text\`; \`${part.kind}\` belongs to a drawn form.`,
      );
      continue;
    }
    if (!t.checkEnum(report, part.kind, [...at, "kind"], CARD_PART_KINDS))
      continue;
    const card = part.kind === "card";
    const required = card ? ["id", "kind", "measure"] : ["id", "kind", "text"];
    t.checkKeys(report, part, at, [
      ...required,
      ...(card ? ["title", "sentence"] : []),
      "width",
      "phone",
    ]);
    t.requireKeys(report, part, at, required);
    if (!isMissing(part.width))
      t.checkEnum(
        report,
        part.width,
        [...at, "width"],
        card ? CARD_WIDTHS : PART_WIDTHS.text,
      );
    if (!isMissing(part.phone))
      t.checkEnum(report, part.phone, [...at, "phone"], PHONE_MODES);
    if (!card) {
      if (
        !isMissing(part.text) &&
        t.checkText(report, part.text, [...at, "text"])
      )
        checkChartText(report, t, form, part.text, [...at, "text"], known);
      continue;
    }
    found += 1;
    if (!isMissing(part.title))
      t.checkText(report, part.title, [...at, "title"], { limit: "label" });
    const owner = known.get(part.measure);
    if (!isMissing(part.measure) && !owner)
      report.add(
        "unknown-measure",
        [...at, "measure"],
        `The chart has no measure ${t.describe(part.measure)}. Measures: ${t.list([...known.keys()])}.`,
      );
    if (
      !isMissing(part.sentence) &&
      t.checkText(report, part.sentence, [...at, "sentence"])
    )
      checkCardText(
        report,
        t,
        form,
        part.sentence,
        [...at, "sentence"],
        owner?.measure,
      );
    if (owner)
      cards.push({
        index,
        measure: owner.measure,
        at: ["measures", owner.index],
      });
  }
  if (found === 0)
    report.add(
      "bad-cards",
      ["parts"],
      "A card chart has at least one part of kind `card`.",
    );
  else if (form === "hero-satellites" && found !== 1)
    report.add(
      "bad-cards",
      ["parts"],
      `A \`hero-satellites\` chart has exactly one card, the hero's; found ${found}.`,
    );
  return cards;
}

function checkSteps(report, t, steps, ids, parts) {
  if (!t.checkList(report, steps, ["steps"], "`steps`")) return;
  if (steps.length > CHART_LIMITS.steps)
    report.add(
      "capacity-exceeded",
      ["steps"],
      `The chart has ${count(steps.length)} steps; the limit is ${count(CHART_LIMITS.steps)}.`,
      { limit: "steps" },
    );
  for (const [index, step] of steps.slice(0, CHART_LIMITS.steps).entries()) {
    const at = ["steps", index];
    if (!t.checkRecord(report, step, at, "A step")) continue;
    t.checkKeys(report, step, at, ["id", "title", "narration", "state"]);
    if (t.requireKeys(report, step, at, ["id"]))
      t.claimId(report, ids, step.id, [...at, "id"], "a step");
    if (!isMissing(step.title))
      t.checkText(report, step.title, [...at, "title"], { limit: "label" });
    if (!isMissing(step.narration))
      t.checkText(report, step.narration, [...at, "narration"], {
        limit: "narration",
      });
    const { state } = step;
    const stateAt = [...at, "state"];
    if (isMissing(state) || !t.checkRecord(report, state, stateAt, "`state`"))
      continue;
    t.checkKeys(report, state, stateAt, ["focus"]);
    t.checkFocus(report, state.focus, [...stateAt, "focus"], parts);
  }
}

/** What a form needs of one measure a card states. `at` is the measure's place. */
function checkRoles(report, t, form, measure, at, context) {
  const { table, options, period } = context;
  const missing = (key, message) =>
    report.add("missing-role", [...at, key], message);
  const series = isMissing(measure.series)
    ? null
    : numbersOf(table, measure.series);
  const points = series ? series.filter(isNumber) : null;
  const records = isMissing(measure.records)
    ? null
    : numbersOf(table, measure.records);
  const hasValue =
    isNumber(measure.value) ||
    (points !== null && points.length > 0) ||
    (records !== null && records.some(isNumber));
  const has = (key) => !isMissing(measure[key]);
  const needValue = () => {
    if (
      hasValue ||
      (has("series") && series === null) ||
      (has("records") && records === null)
    )
      return;
    // DG-593: a column that holds no number today is the rows' doing; no column at all is not.
    const add = has("series") || has("records") ? "rowsChanged" : "add";
    report[add](
      "missing-role",
      [...at, "value"],
      `The form \`${form}\` states this measure's value: give it a \`value\`, or a \`series\` column with at least one number.`,
    );
  };
  // An option that names a baseline must find it; a default name must find it when required.
  const role = (name, required, needsSeries = false) => {
    const baseline = cardRole(form, options, measure, name);
    const authored = !isMissing(options?.[name]);
    if (!baseline) {
      if (authored && typeof options[name] === "string")
        missing(
          "baselines",
          `This measure has no baseline \`${options[name]}\`, which \`options.${name}\` names.`,
        );
      else if (required)
        missing(
          "baselines",
          `The form \`${form}\` compares this measure with a ${name}: add a baseline${needsSeries ? " that has a `series` column" : ""}${name === "target" ? " with the ID `target`" : ""}, or name one in \`options.${name}\`.`,
        );
      return null;
    }
    if (needsSeries && isMissing(baseline.series)) {
      missing(
        "baselines",
        `The form \`${form}\` compares row by row: the baseline \`${baseline.id}\` needs a \`series\` column.`,
      );
      return null;
    }
    return baseline;
  };
  const needSeries = (minimum, why) => {
    if (!has("series")) {
      missing(
        "series",
        `The form \`${form}\` reads a \`series\` column: ${why}.`,
      );
      return false;
    }
    if (points === null) return false;
    if (points.length < minimum) {
      report.rowsChanged(
        "too-few-points",
        [...at, "series"],
        `The form \`${form}\` needs at least ${minimum} ${minimum === 1 ? "number" : "numbers"} in \`${measure.series}\` (${why}); found ${points.length}.`,
      );
      return false;
    }
    return true;
  };
  const needLabels = () => {
    if (!has("labels"))
      missing(
        "labels",
        `The form \`${form}\` names each row: add a \`labels\` column.`,
      );
  };
  const checkShares = () => {
    if (
      points.some((value) => value < 0) ||
      points.reduce((a, b) => a + b, 0) <= 0
    )
      report.rowsChanged(
        "bad-shares",
        [...at, "series"],
        `Shares of a whole are 0 or more and add up to more than 0; \`${measure.series}\` does not.`,
      );
    else if (points.length > CHART_CARD_LIMITS.segments)
      report.rowsChanged(
        "capacity-exceeded",
        [...at, "series"],
        `The measure reads ${count(points.length)} rows; the limit is ${CHART_CARD_LIMITS.segments}.`,
        { limit: "segments" },
      );
  };

  if (form === "target-bullet") {
    needValue();
    role("target", true);
  } else if (form === "multi-baseline") {
    needValue();
    role("target", false);
    if (!Array.isArray(measure.baselines) || measure.baselines.length < 2)
      missing(
        "baselines",
        "The form `multi-baseline` compares the value with at least two baselines.",
      );
  } else if (form === "pace") {
    needValue();
    role("target", true);
    if (
      measure.accumulates === true &&
      (isMissing(period?.day) || isMissing(period?.days))
    )
      report.add(
        "missing-role",
        ["period"],
        `The measure \`${measure.id}\` accumulates, so its pace needs the position in the period: \`period.day\` and \`period.days\`.`,
      );
  } else if (form === "status-threshold") {
    needValue();
    role("target", false);
    if (!has("thresholds"))
      missing(
        "thresholds",
        "The form `status-threshold` needs the measure's `thresholds`.",
      );
  } else if (form === "streak") {
    needSeries(1, "one point per day or period");
    role("compare", false, true);
    if (!has("thresholds"))
      missing(
        "thresholds",
        "The form `streak` counts the points that meet `thresholds.onTrack`.",
      );
  } else if (form === "forecast") {
    role("target", false);
    if (measure.accumulates !== true)
      missing(
        "accumulates",
        "The form `forecast` projects a total: set `accumulates: true`.",
      );
    if (isMissing(options?.periods))
      report.add(
        "missing-prop",
        ["options", "periods"],
        "The form `forecast` needs `options.periods`: how many points the whole period has.",
      );
    const window = Number.isInteger(options?.window) ? options.window : 4;
    if (
      needSeries(Math.max(2, window), "a projection from the last points") &&
      Number.isInteger(options?.periods) &&
      points.length > options.periods
    )
      report.rowsChanged(
        "out-of-range",
        ["options", "periods"],
        `The measure \`${measure.id}\` already has ${points.length} points; \`periods\` (${options.periods}) is the number in the whole period.`,
      );
  } else if (form === "trend-reference") {
    needSeries(2, "a trend");
    const reference = role("reference", false, true);
    if (!reference && !has("normal") && isMissing(options?.reference))
      missing(
        "baselines",
        "The form `trend-reference` compares the trend with something: a baseline that has a `series` column, or a `normal` range.",
      );
  } else if (form === "composition") {
    needLabels();
    if (needSeries(1, "one part of the whole per row")) checkShares();
    role("compare", false, true);
  } else if (form === "movers") {
    needLabels();
    const compare = role("compare", true, true);
    if (needSeries(2, "items to rank") && compare) {
      const prior = numbersOf(table, compare.series);
      const both = prior
        ? series.filter(
            (value, index) => isNumber(value) && isNumber(prior[index]),
          )
        : null;
      if (both && both.length < 2)
        report.rowsChanged(
          "too-few-points",
          [...at, "series"],
          `The form \`movers\` needs at least 2 rows with a number in both \`${measure.series}\` and \`${compare.series}\`; found ${both.length}.`,
        );
      else if (both && both.length > CHART_CARD_LIMITS.segments)
        report.rowsChanged(
          "capacity-exceeded",
          [...at, "series"],
          `The measure reads ${count(both.length)} rows; the limit is ${CHART_CARD_LIMITS.segments}.`,
          { limit: "segments" },
        );
    }
  } else if (form === "distribution") {
    role("compare", false);
    if (!has("records"))
      missing(
        "records",
        "The form `distribution` reads a `records` column: one record per row.",
      );
    else if (records !== null && !records.some(isNumber))
      report.rowsChanged(
        "too-few-points",
        [...at, "records"],
        `The form \`distribution\` needs at least 1 number in \`${measure.records}\`; found 0.`,
      );
  } else if (form === "ratio-unit") {
    role("compare", false, has("labels"));
    if (has("labels")) {
      if (needSeries(1, "one share per row")) checkShares();
    } else {
      needValue();
      if (measure.unit !== "percent")
        report.add(
          "bad-unit",
          [...at, "unit"],
          "A ratio card turns a rate into `1 in N`: the measure needs `unit: percent` (or `labels` and a `series` for shares of a whole).",
        );
    }
  } else if (form === "hero-satellites") {
    needValue();
    role("target", false);
  }
}

/** Adds the diagnostics of a card chart. `t` are the checks of chart-source.mjs. */
export function checkCardChart(report, value, t) {
  const form = value.form;
  for (const key of Object.keys(value))
    if (DRAWN_ONLY_KEYS.includes(key))
      report.add(
        "unknown-prop",
        [key],
        `A card form has no \`${key}\`: its cards state \`measures\`. Allowed: ${t.list(CARD_ROOT_KEYS)}.`,
      );
    else if (!CARD_ROOT_KEYS.includes(key))
      report.add(
        "unknown-prop",
        [key],
        `\`${key}\` is not a property here. Allowed: ${t.list(CARD_ROOT_KEYS)}.`,
      );
  t.requireKeys(report, value, [], ["title", "data", "measures", "parts"]);
  if (!isMissing(value.title))
    t.checkText(report, value.title, ["title"], { limit: "label" });
  const table = isMissing(value.data) ? null : t.checkData(report, value.data);
  if (!isMissing(value.period)) checkPeriod(report, t, value.period);
  const known = isMissing(value.measures)
    ? new Map()
    : checkMeasures(report, t, value.measures, table);
  if (!isMissing(value.options))
    checkOptions(report, t, form, value.options, known);
  if (!isMissing(value.text))
    checkTextSlots(report, t, form, value.text, known);
  const ids = new Map();
  const cards = isMissing(value.parts)
    ? []
    : checkParts(report, t, form, value.parts, ids, known);
  if (!isMissing(value.steps))
    checkSteps(report, t, value.steps, ids, value.parts);
  if (!isMissing(value.design)) t.checkDesign(report, value.design);

  // Roles are checked on sound parts only: a broken measure has its own diagnostics.
  const options = isRecord(value.options) ? value.options : {};
  const context = {
    table,
    options,
    period: isRecord(value.period) ? value.period : null,
  };
  const checked = new Set();
  const check = (measure, at) => {
    if (checked.has(measure)) return;
    checked.add(measure);
    checkRoles(report, t, form, measure, at, context);
  };
  for (const card of cards) check(card.measure, card.at);
  if (form === "hero-satellites") {
    if (isMissing(options.satellites))
      report.add(
        "missing-prop",
        ["options", "satellites"],
        "A `hero-satellites` chart lists its satellites in `options.satellites`: the measures beside the hero.",
      );
    else if (Array.isArray(options.satellites))
      for (const [index, id] of options.satellites.entries()) {
        const owner = known.get(id);
        if (!owner) continue;
        if (cards.some((card) => card.measure === owner.measure))
          report.add(
            "bad-cards",
            ["options", "satellites", index],
            `The measure \`${id}\` is the hero of the card; a satellite is another measure.`,
          );
        else check(owner.measure, ["measures", owner.index]);
      }
  }
}

// ── Normalize ──────────────────────────────────────────────────────────────

/** The card chart with defaults filled in. `base` holds the fields shared with every chart. */
export function normalizeCardChart(value, base) {
  const period = value.period ?? {};
  const measures = value.measures.map((measure) => ({
    id: measure.id,
    label: measure.label,
    unit: measure.unit ?? null,
    currency: measure.currency ?? null,
    duration: measure.duration ?? null,
    decimals: measure.decimals ?? null,
    direction: measure.direction ?? "higher-better",
    accumulates: measure.accumulates ?? false,
    value: measure.value ?? null,
    series: measure.series ?? null,
    labels: measure.labels ?? null,
    records: measure.records ?? null,
    noun: measure.noun ?? null,
    baselines: (measure.baselines ?? []).map((baseline) => ({
      id: baseline.id,
      label: baseline.label,
      value: baseline.value ?? null,
      series: baseline.series ?? null,
    })),
    thresholds: isMissing(measure.thresholds)
      ? null
      : {
          onTrack: measure.thresholds.onTrack,
          atRisk: measure.thresholds.atRisk ?? null,
        },
    bands: (measure.bands ?? []).map((band) => ({
      label: band.label,
      to: band.to ?? null,
    })),
    limit: isMissing(measure.limit)
      ? null
      : { value: measure.limit.value, label: measure.limit.label ?? null },
    normal: isMissing(measure.normal)
      ? null
      : {
          low: measure.normal.low,
          high: measure.normal.high,
          label: measure.normal.label ?? null,
        },
  }));
  const authored = value.options ?? {};
  const options = {};
  for (const { name, default: fallback } of CARD_OPTIONS[value.form]) {
    const option = authored[name] ?? fallback;
    options[name] = Array.isArray(option) ? [...option] : option;
  }
  options.statusLabels = {};
  for (const key of STATUS_KEYS)
    if (!isMissing(authored.statusLabels?.[key]))
      options.statusLabels[key] = authored.statusLabels[key];
  const parts = value.parts.map((part) =>
    part.kind === "card"
      ? {
          id: part.id,
          kind: "card",
          measure: part.measure,
          title: part.title ?? "",
          sentence: part.sentence ?? "",
          width: part.width ?? CARD_DEFAULT_WIDTH,
          phone: part.phone ?? "show",
        }
      : {
          id: part.id,
          kind: "text",
          text: part.text,
          width: part.width ?? PART_DEFAULT_WIDTH.text,
          phone: part.phone ?? "show",
        },
  );
  const steps = (value.steps ?? []).map((step) => ({
    id: step.id,
    title: step.title ?? "",
    narration: step.narration ?? "",
    state: {
      marks: null,
      emphasis: null,
      panels: null,
      focus: step.state?.focus ?? null,
    },
  }));
  return {
    chart: CHART_VERSION,
    title: value.title,
    form: value.form,
    data: base.data,
    // A card form has no encoding: `y` is empty, so no series is read from it.
    encoding: { x: base.data.columns[0].key, y: [], series: null },
    panels: null,
    marks: [],
    emphasis: { mode: "off", rule: null, pick: null },
    text: base.text,
    parts,
    steps,
    design: base.design,
    period: {
      label: period.label ?? "",
      asOf: period.asOf ?? null,
      day: period.day ?? null,
      days: period.days ?? null,
    },
    measures,
    options,
  };
}

// ── Serialize ──────────────────────────────────────────────────────────────

const without = (record, drop) =>
  Object.fromEntries(
    Object.entries(record).filter(([, value]) => !drop(value)),
  );
const isNull = (value) => value === null;

/** The plain value of a normalized card chart, defaults that say nothing left out. */
export function cardChartSource(chart, data) {
  const out = { chart: CHART_VERSION, title: chart.title, form: chart.form };
  const period = without(
    { ...chart.period },
    (value) => value === null || value === "",
  );
  if (Object.keys(period).length > 0) out.period = period;
  out.data = data;
  out.measures = chart.measures.map((measure) => {
    const plain = without(
      { ...measure, baselines: undefined, bands: undefined },
      (value) => value === null || value === undefined,
    );
    if (measure.direction === "higher-better") delete plain.direction;
    if (!measure.accumulates) delete plain.accumulates;
    if (measure.baselines.length > 0)
      plain.baselines = measure.baselines.map((baseline) =>
        without(baseline, isNull),
      );
    if (measure.thresholds)
      plain.thresholds = without(measure.thresholds, isNull);
    if (measure.bands.length > 0)
      plain.bands = measure.bands.map((band) => without(band, isNull));
    if (measure.limit) plain.limit = without(measure.limit, isNull);
    if (measure.normal) plain.normal = without(measure.normal, isNull);
    return plain;
  });
  const options = {};
  for (const { name, default: fallback } of CARD_OPTIONS[chart.form]) {
    const value = chart.options[name];
    if (value !== null && value !== fallback) options[name] = value;
  }
  if (Object.keys(chart.options.statusLabels).length > 0)
    options.statusLabels = chart.options.statusLabels;
  if (Object.keys(options).length > 0) out.options = options;
  out.text = frameTextSource(chart.text);
  out.parts = chart.parts.map((part) =>
    part.kind === "card" ? without(part, (value) => value === "") : part,
  );
  if (chart.steps.length > 0)
    out.steps = chart.steps.map((step) => ({
      id: step.id,
      ...(step.title ? { title: step.title } : {}),
      ...(step.narration ? { narration: step.narration } : {}),
      ...(step.state.focus ? { state: { focus: step.state.focus } } : {}),
    }));
  if (chart.design !== null) out.design = chart.design;
  return out;
}
