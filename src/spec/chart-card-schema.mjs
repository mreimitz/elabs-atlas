/**
 * The key-figure card forms of the chart format (DG-562; RS-42 Chart Studio concept): their
 * constants, limits, diagnostic codes, the values a card computes (by name, so a text can hold
 * them as placeholders) and the one table of default sentences and words. Pure data, React
 * free, no Node APIs. The reader and validator are in chart-card-source.mjs (called by
 * chart-source.mjs), the computed values in chart-card-values.mjs, the starters in
 * chart-card-starters.mjs.
 *
 * A card form is a chart whose `form` is one of `CHART_CARD_FORMS` (chart-schema.mjs). It has
 * `measures` and card parts instead of an encoding. The chart sheet draws it as cards
 * (src/chart/chart-card-model.mjs, chart-card-sheet.tsx).
 */

/** Capacity limits of a card chart, beside `CHART_LIMITS` (which still apply). */
export const CHART_CARD_LIMITS = Object.freeze({
  measures: 12,
  /** Baselines of one measure. */
  baselines: 6,
  /** Bands of one measure. */
  bands: 6,
  /** Parts of a card chart (cards and texts). */
  cards: 16,
  /** Satellites beside the hero of a `hero-satellites` chart. */
  satellites: 6,
  /** Rows one composition, movers or share card reads (its segments or items). */
  segments: 50,
});

/** The diagnostic codes only a card chart can carry, beside `CHART_DIAGNOSTIC_CODES`. */
export const CHART_CARD_DIAGNOSTIC_CODES = Object.freeze([
  "unknown-measure",
  "missing-role",
  "bad-unit",
  "bad-thresholds",
  "bad-bands",
  "bad-period",
  "bad-shares",
  "too-few-points",
  "bad-cards",
  "unknown-card-placeholder",
]);

/** Root properties of a card chart. */
export const CARD_ROOT_KEYS = Object.freeze([
  "chart",
  "title",
  "form",
  "data",
  "period",
  "measures",
  "options",
  "text",
  "parts",
  "steps",
  "design",
]);
/** Root properties of a drawn form that a card form does not have. */
export const DRAWN_ONLY_KEYS = Object.freeze([
  "encoding",
  "panels",
  "marks",
  "emphasis",
]);

export const MEASURE_DIRECTIONS = Object.freeze([
  "higher-better",
  "lower-better",
]);
/**
 * The unit kinds that change how a number is written. Any other unit is free text put after
 * the number. There is no default currency: `currency` needs the measure's `currency` code.
 */
export const UNIT_KINDS = Object.freeze([
  "percent",
  "percentage-points",
  "currency",
  "count",
  "duration",
]);
/** What a `duration` measure counts in, and how that is written after the number. */
export const DURATION_UNITS = Object.freeze({
  seconds: "s",
  minutes: "min",
  hours: "h",
  days: "d",
});
export const CURRENCY_PATTERN = /^[A-Z]{3}$/;
/** `period.asOf`: a day, or a day and a time as written (never converted between zones). */
export const AS_OF_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(Z)?)?$/;
export const MAX_CARD_DECIMALS = 3;

export const CARD_PART_KINDS = Object.freeze(["card", "text"]);
export const CARD_WIDTHS = Object.freeze([
  "quarter",
  "third",
  "half",
  "two-thirds",
  "full",
]);
export const CARD_DEFAULT_WIDTH = "third";
export const STATUS_KEYS = Object.freeze(["on-track", "at-risk", "off-track"]);
export const STREAK_HEADLINES = Object.freeze(["ratio", "run"]);
export const MOVER_CHANGES = Object.freeze(["difference", "relative"]);

/** IDs a baseline or a measure may not take: they name computed groups in a placeholder. */
export const RESERVED_IDS = Object.freeze([
  "period",
  "limit",
  "normal",
  "top",
  "other",
  "riser",
  "faller",
  "scale",
]);
/** A baseline by its role, usable in a placeholder whatever the baseline's own ID is. */
export const BASELINE_ROLES = Object.freeze(["target", "compare", "reference"]);
/** What a placeholder can read of a baseline: `{target.delta}`, `{last-year.value}`. */
export const BASELINE_VALUES = Object.freeze([
  "label",
  "value",
  "delta",
  "change",
  "verdict",
]);
/** What a placeholder can read of the period. */
export const PERIOD_VALUES = Object.freeze([
  "period.label",
  "period.as-of",
  "period.day",
  "period.days",
]);

/**
 * The options of each form: `[name, type, default]`. Types: `baseline` (a baseline ID of the
 * measure), `number`, `count` (a whole number of at least 1), `percent` (0 to 100), `text`,
 * `measures` (a list of measure IDs), or a list of allowed words. `statusLabels` is an option
 * of every form.
 */
const OPTIONS = {
  "target-bullet": [["target", "baseline", "target"]],
  "multi-baseline": [["target", "baseline", "target"]],
  pace: [
    ["target", "baseline", "target"],
    ["atRiskDays", "number", 0],
  ],
  "status-threshold": [["target", "baseline", "target"]],
  streak: [
    ["headline", STREAK_HEADLINES, "ratio"],
    ["compare", "baseline", null],
  ],
  forecast: [
    ["target", "baseline", "target"],
    ["periods", "count", null],
    ["window", "count", 4],
    ["minBand", "percent", 0],
  ],
  "trend-reference": [["reference", "baseline", null]],
  composition: [
    ["compare", "baseline", null],
    ["mergeBelow", "percent", 0],
    ["otherLabel", "text", null],
  ],
  movers: [
    ["compare", "baseline", null],
    ["top", "count", 3],
    ["change", MOVER_CHANGES, null],
    ["scaleStep", "number", null],
  ],
  distribution: [
    ["compare", "baseline", null],
    ["percentile", "percent", 90],
  ],
  "ratio-unit": [
    ["compare", "baseline", null],
    ["outOf", "count", 10],
  ],
  "hero-satellites": [
    ["target", "baseline", "target"],
    ["satellites", "measures", null],
  ],
};
export const CARD_OPTIONS = Object.freeze(
  Object.fromEntries(
    Object.entries(OPTIONS).map(([form, rows]) => [
      form,
      Object.freeze(
        rows.map(([name, type, fallback]) =>
          Object.freeze({ name, type, default: fallback }),
        ),
      ),
    ]),
  ),
);

const COMMON_VALUES = ["label", "value", "status", "noun"];
/**
 * The values a card of each form computes, by placeholder name. Beside these every card text
 * may hold the period values (`PERIOD_VALUES`) and, for each baseline of its measure and each
 * role in `BASELINE_ROLES`, `{<id>.<one of BASELINE_VALUES>}`.
 */
const VALUES = {
  "target-bullet": ["band", "gap", "attainment"],
  "multi-baseline": ["comparisons", "count", "scale.low", "scale.high"],
  pace: ["kind", "gap", "share", "expected", "expected-share", "days", "pace"],
  "status-threshold": ["gap", "run", "threshold"],
  streak: [
    "hits",
    "misses",
    "count",
    "ratio",
    "current",
    "longest",
    "threshold",
    "missed-on",
    "prior-hits",
    "prior-count",
    "prior-delta",
  ],
  forecast: [
    "to-date",
    "elapsed",
    "periods",
    "remaining",
    "window",
    "run-rate",
    "landing",
    "low",
    "high",
    "band",
    "target-share",
    "method",
  ],
  "trend-reference": [
    "last",
    "first",
    "count",
    "trend",
    "normal",
    "normal.low",
    "normal.high",
    "normal.label",
    "inside",
  ],
  composition: [
    "total",
    "count",
    "merged",
    "top.label",
    "top.value",
    "top.share",
    "other.share",
    "list",
  ],
  movers: [
    "count",
    "scale",
    "riser.label",
    "riser.change",
    "riser.places",
    "faller.label",
    "faller.change",
    "faller.places",
    "risers",
    "fallers",
  ],
  distribution: [
    "count",
    "min",
    "q1",
    "median",
    "q3",
    "max",
    "percentile",
    "percentile-value",
    "over-count",
    "over-share",
    "limit.value",
    "limit.label",
  ],
  "ratio-unit": [
    "kind",
    "fraction",
    "denominator",
    "compare-fraction",
    "out-of",
    "total",
    "list",
  ],
  "hero-satellites": ["satellites", "count"],
};
export const CARD_VALUES = Object.freeze(
  Object.fromEntries(
    Object.entries(VALUES).map(([form, names]) => [
      form,
      Object.freeze([...COMMON_VALUES, ...names]),
    ]),
  ),
);

/** A placeholder of a card chart: one to three dotted names in braces. */
export const CARD_PLACEHOLDER_PATTERN =
  /\{([A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z][A-Za-z0-9_-]*){0,2})\}/g;

/** The placeholder names in a text of a card chart, in order, repeated as written. */
export function cardPlaceholdersIn(text) {
  return typeof text === "string"
    ? [...text.matchAll(CARD_PLACEHOLDER_PATTERN)].map((match) => match[1])
    : [];
}

/**
 * Whether a card of `form` can fill the placeholder `name`; `baselines` are the baseline IDs
 * of the card's measure.
 */
export function isCardPlaceholder(form, name, baselines = []) {
  if (PERIOD_VALUES.includes(name)) return true;
  if ((CARD_VALUES[form] ?? []).includes(name)) return true;
  const dot = name.indexOf(".");
  if (dot === -1) return false;
  const owner = name.slice(0, dot);
  return (
    (BASELINE_ROLES.includes(owner) || baselines.includes(owner)) &&
    BASELINE_VALUES.includes(name.slice(dot + 1))
  );
}

/**
 * The default sentence of each card, in plain English: the first of the list whose
 * placeholders all have a value is used, so the last of each list needs nothing optional. An
 * author overwrites it with the card part's `sentence`. One table, to be translated as one.
 */
export const CARD_SENTENCES = Object.freeze({
  "target-bullet": [
    "{label} is {value}, {target.delta} against {target.label} of {target.value}: {status}, in the range {band}.",
    "{label} is {value}, {target.delta} against {target.label} of {target.value}: {status}.",
  ],
  "multi-baseline": ["{label} is {value}: {comparisons}."],
  "pace.progress": [
    "{label} is {value} on day {period.day} of {period.days}, {share} of {target.label} of {target.value}; {expected} was expected by now: {pace}.",
  ],
  "pace.gauge": [
    "{label} is {value}, {target.delta} against {target.label} of {target.value}: {status}.",
  ],
  "status-threshold": [
    "{label} is {value}: {status} for {run} {noun}.",
    "{label} is {value}: {status}.",
  ],
  "streak.ratio": [
    "{label}: {hits} of {count} {noun} met {threshold}; the current run is {current}, the longest {longest}.",
  ],
  "streak.run": [
    "{label}: {current} {noun} in a row met {threshold}; {hits} of {count} overall, the longest run {longest}.",
  ],
  forecast: [
    "{label} is {to-date} after {elapsed} of {periods} {noun} and is projected to land at {landing} ({low} to {high}), {target-share} of {target.label} of {target.value}. {method}",
    "{label} is {to-date} after {elapsed} of {periods} {noun} and is projected to land at {landing} ({low} to {high}). {method}",
  ],
  "trend-reference": [
    "{label} was {last} in the latest of {count} {noun}, {reference.delta} against {reference.label} and {normal} {normal.label} ({normal.low} to {normal.high}).",
    "{label} was {last} in the latest of {count} {noun}, {reference.delta} against {reference.label}.",
    "{label} was {last} in the latest of {count} {noun}, {normal} {normal.label} ({normal.low} to {normal.high}).",
  ],
  composition: [
    "{label} is {total} across {count} {noun}; {top.label} is the largest with {top.share}. {list}.",
  ],
  movers: [
    "{label} across {count} {noun} against {compare.label}: {riser.label} rose most ({riser.change}), {faller.label} fell most ({faller.change}).",
    "{label} across {count} {noun} against {compare.label}: {riser.label} rose most ({riser.change}); none fell.",
    "{label} across {count} {noun} against {compare.label}: {faller.label} fell most ({faller.change}); none rose.",
    "{label} across {count} {noun} against {compare.label}: no change.",
  ],
  distribution: [
    "{label}: the median of {count} {noun} is {median}, {percentile} is {percentile-value}, and {over-share} are past {limit.label}.",
    "{label}: the median of {count} {noun} is {median} and {percentile} is {percentile-value}.",
  ],
  "ratio-unit.rate": [
    "{label} is {value}: {fraction} {noun}, against {compare-fraction} for {compare.label}.",
    "{label} is {value}: {fraction} {noun}.",
    "{label} is {value}.",
  ],
  "ratio-unit.shares": ["{label}, out of {out-of} {noun}: {list}."],
  "hero-satellites": [
    "{label} is {value}, {target.delta} against {target.label} of {target.value}: {status}. Beside it: {satellites}.",
    "{label} is {value}. Beside it: {satellites}.",
  ],
});

/** Every word a computed text is built from. One table, to be translated as one. */
export const CARD_WORDS = Object.freeze({
  status: Object.freeze({
    "on-track": "on track",
    "at-risk": "at risk",
    "off-track": "off track",
  }),
  /** How a value compares with a baseline, read with the measure's direction. */
  verdict: Object.freeze({
    better: "better",
    worse: "worse",
    level: "level",
  }),
  /** `{comparisons}`: one baseline, and what joins several. */
  comparison: "{delta} against {label}",
  join: ", ",
  /** `{pace}`. `{days}` is the whole number of days. */
  pace: Object.freeze({
    behind: "{days} behind pace",
    ahead: "{days} ahead of pace",
    level: "exactly on pace",
    day: "day",
    days: "days",
  }),
  trend: Object.freeze({ rising: "rising", falling: "falling", flat: "flat" }),
  normal: Object.freeze({
    inside: "inside",
    above: "above",
    below: "below",
    label: "the normal range",
  }),
  /** `{method}` of a forecast. */
  method:
    "Method: the average of the last {window} {noun} carried forward, with a range of ±{band} that widens to the end of the period.",
  /** `{list}` of a composition, `{risers}` and `{fallers}`, `{satellites}`. */
  share: "{label} {share}",
  mover: "{label} {change}",
  satellite: "{label} {value}",
  other: "Other",
  /** `{fraction}`: `1 in 12`. */
  fraction: "{numerator} in {denominator}",
  /** `{list}` of a share card: `5 Promoters`. */
  unitShare: "{count} {label}",
  percentile: "P{percentile}",
  places: Object.freeze({
    up: "up {places}",
    down: "down {places}",
    level: "no move",
  }),
  /** What one row of a measure is called when the measure names no `noun`. */
  noun: Object.freeze({
    "status-threshold": "periods",
    streak: "days",
    forecast: "periods",
    "trend-reference": "periods",
    composition: "parts",
    movers: "items",
    distribution: "records",
    "ratio-unit": "cases",
  }),
  asOf: "As of {as-of}.",
  utc: "UTC",
  months: Object.freeze([
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ]),
});
