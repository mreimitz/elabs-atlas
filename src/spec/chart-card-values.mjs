/**
 * Everything a key-figure card states, computed from the chart's own data (DG-562; RS-42 Chart
 * Studio concept). Pure, rule based and React free: the same chart always gives the same
 * values, no model is called, and nothing depends on the reader's locale or time zone (dates
 * are written from their own text, month names come from `CARD_WORDS`). Every function takes a
 * normalized card chart (what `loadChart` of chart-source.mjs returns for a card form).
 *
 * Exports
 * - `computeCardValues(chart)` the view model of the chart: `{ form, period, cards, measures,
 *   values, text, parts }`. A card is `{ id, measure, form, kind, title, value, valueText,
 *   status, baselines, numbers, values, detail, sentence, unresolved, alt }`: `numbers` are the
 *   computed numbers, `values` the same as text by placeholder name (`CARD_VALUES`), `sentence`
 *   the authored or default sentence with its placeholders filled, `alt` the one-sentence text
 *   alternative.
 * - `fillCardText(text, values)` `{ text, unresolved }`, as `fillChartText` does for a chart;
 *   `{noun}` after a count of exactly one is written in the singular.
 * - `singularNoun(noun)`, `countNoun(count, noun)` one of a plural noun, and a count with it.
 * - `formatCardNumber(number, measure, { signed?, delta? })` a number written in the measure's
 *   unit (`delta` writes a difference: percentage points for a percent measure).
 * - `formatCardDate(text, { year? })`, `formatAsOf(text)` a date cell and an as-of as words.
 * - the rules on their own: `percentChange`, `statusOf`, `bandOf`, `quantile`,
 *   `fiveNumbers`, `roundShares`, `competitionRanks`, `composeShares`, `streakOf`,
 *   `projectRunRate`, `paceOf`, `rankMoves`, `nearestUnitFraction`, `sharedScale`.
 *
 * Origin: `quantile`, `paceOf`, `projectRunRate`, `nearestUnitFraction` and `sharedScale`
 * follow the rules of the key-figure card blocks of elabs-components (registry/blocks/kpi-*-01
 * and kpi-card-parts; Copyright (c) 2026 Manuel Reimitz, MIT License), rewritten here for the
 * chart format. See NOTICE.
 */
import {
  AS_OF_PATTERN,
  BASELINE_ROLES,
  CARD_PLACEHOLDER_PATTERN,
  CARD_SENTENCES,
  CARD_WORDS,
  DURATION_UNITS,
} from "./chart-card-schema.mjs";
import { cardRole, measureCells } from "./chart-card-source.mjs";

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const sum = (values) => values.reduce((total, value) => total + value, 0);
const mean = (values) => (values.length > 0 ? sum(values) / values.length : 0);
const words = (template, parts) =>
  template.replace(/\{([a-z-]+)\}/g, (whole, name) => parts[name] ?? whole);

// ── Writing numbers and dates ──────────────────────────────────────────────

const DEFAULT_DECIMALS = {
  percent: 1,
  "percentage-points": 1,
  currency: 2,
  count: 0,
  duration: 1,
};
const COMPACT_FROM = 10_000;
const COMPACT_UNITS = [
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];
const symbols = new Map();

/** The sign a currency code is written with (`€` for EUR); the code itself when it has none. */
function currencySymbol(code) {
  if (!symbols.has(code)) {
    let symbol = code;
    try {
      symbol =
        new Intl.NumberFormat("en", {
          style: "currency",
          currency: code,
          currencyDisplay: "narrowSymbol",
        })
          .formatToParts(0)
          .find((part) => part.type === "currency")?.value ?? code;
    } catch {
      symbol = code;
    }
    symbols.set(code, symbol);
  }
  return symbols.get(code);
}

const grouped = (text) => {
  const [whole, fraction] = text.split(".");
  const head = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${head}.${fraction}` : head;
};
const trimmed = (text) =>
  text.includes(".") ? text.replace(/\.?0+$/, "") : text;

/**
 * A number in the measure's unit. A currency or a count of 10,000 or more is shortened to
 * three significant digits (2.89M, 147K);
 * the measure's `decimals` are kept exactly, a default number of decimals drops trailing zeros
 * (except for a currency). A minus is `−`; `signed` puts `+` before a gain; a value that rounds
 * to zero has no sign.
 */
export function formatCardNumber(number, measure, options = {}) {
  if (!isNumber(number)) return "";
  const { signed = false, delta = false } = options;
  const unit =
    delta && measure.unit === "percent" ? "percentage-points" : measure.unit;
  const abs = Math.abs(number);
  let text;
  if ((unit === "currency" || unit === "count") && abs >= COMPACT_FROM) {
    const [size, letter] = COMPACT_UNITS.find(
      ([step]) => Math.round((abs / step) * 100) / 100 >= 1,
    );
    const scaled = abs / size;
    // Three significant digits: 2.89M, 14.7K, 147K.
    text = `${trimmed(scaled.toFixed(scaled < 9.995 ? 2 : scaled < 99.95 ? 1 : 0))}${letter}`;
  } else if (isNumber(measure.decimals))
    text = grouped(abs.toFixed(measure.decimals));
  else if (unit === "currency")
    text = grouped(abs.toFixed(DEFAULT_DECIMALS.currency));
  else text = grouped(trimmed(abs.toFixed(DEFAULT_DECIMALS[unit] ?? 3)));
  const zero = Number(text.replace(/[^0-9.]/g, "")) === 0;
  const sign = number < 0 && !zero ? "−" : signed && !zero ? "+" : "";
  if (unit === "percent") return `${sign}${text}%`;
  if (unit === "percentage-points") return `${sign}${text} pp`;
  if (unit === "currency") {
    const symbol = currencySymbol(measure.currency ?? "");
    return /^[A-Za-z]+$/.test(symbol)
      ? `${sign}${symbol} ${text}`
      : `${sign}${symbol}${text}`;
  }
  if (unit === "duration")
    return `${sign}${text} ${DURATION_UNITS[measure.duration] ?? ""}`.trim();
  if (unit === "count" || !unit) return `${sign}${text}`;
  return `${sign}${text} ${unit}`;
}

/** A share or a rate of change as text: `64%`, `+8.9%`; at most one decimal. */
function percentText(number, { signed = false } = {}) {
  return formatCardNumber(number, { unit: "percent" }, { signed });
}

/** A date cell (`2026`, `2026-08`, `2026-08-31`) as words; `year: false` leaves the year out. */
export function formatCardDate(text, { year = true } = {}) {
  if (typeof text !== "string") return String(text ?? "");
  const [y, m, d] = text.split("-");
  if (m === undefined) return y;
  const month = CARD_WORDS.months[Number(m) - 1] ?? m;
  if (d === undefined) return `${month} ${y}`;
  return year ? `${Number(d)} ${month} ${y}` : `${Number(d)} ${month}`;
}

/** `2026-08-31T09:40` → `31 Aug 2026, 09:40`: the day and time as written, in no other zone. */
export function formatAsOf(text) {
  const match = typeof text === "string" ? AS_OF_PATTERN.exec(text) : null;
  if (!match) return "";
  const day = formatCardDate(`${match[1]}-${match[2]}-${match[3]}`);
  if (match[4] === undefined) return day;
  return `${day}, ${match[4]}:${match[5]}${match[6] ? ` ${CARD_WORDS.utc}` : ""}`;
}

/**
 * A plural noun as one of it: `days` → `day`, `deliveries` → `delivery`, `boxes` → `box`. Only
 * the last word changes, by the regular English endings; a word that does not end in a plural
 * `s` (`people`, `staff`) stays as written.
 */
export function singularNoun(noun) {
  const text = String(noun ?? "");
  const cut = text.search(/[A-Za-z]+$/);
  if (cut === -1) return text;
  const word = text.slice(cut);
  let one = word;
  if (/[^aeiou]ies$/i.test(word)) one = `${word.slice(0, -3)}y`;
  else if (/(ch|sh|x|ss|zz)es$/i.test(word)) one = word.slice(0, -2);
  else if (/[^su]s$/i.test(word) && !/is$/i.test(word)) one = word.slice(0, -1);
  return text.slice(0, cut) + one;
}

/** A count and what it counts, the noun in the singular for exactly one: `1 day`, `3 days`. */
export function countNoun(count, noun) {
  return `${count} ${String(count) === "1" ? singularNoun(noun) : noun}`;
}

/**
 * Every placeholder replaced by its value; one without a value stays as written. `{noun}`
 * straight after a count of exactly one (a `1` as written, or a placeholder whose value is
 * `1`) is written in the singular: `for 1 week`, never `for 1 weeks`.
 */
export function fillCardText(text, values) {
  const unresolved = [];
  const filled = String(text ?? "").replace(
    CARD_PLACEHOLDER_PATTERN,
    (whole, name, offset, source) => {
      if (Object.hasOwn(values, name)) {
        if (name !== "noun") return values[name];
        const before = source.slice(0, offset);
        const counted = /\{([^{}]+)\} $/.exec(before);
        const one = counted
          ? values[counted[1]] === "1"
          : /(^|[^\d.,])1 $/.test(before);
        return one ? singularNoun(values[name]) : values[name];
      }
      if (!unresolved.includes(name)) unresolved.push(name);
      return whole;
    },
  );
  return { text: filled, unresolved };
}

// ── The rules ──────────────────────────────────────────────────────────────

/** Change from `baseline` to `actual` in percent of the baseline; null for a zero baseline. */
export function percentChange(actual, baseline) {
  if (!isNumber(actual) || !isNumber(baseline) || baseline === 0) return null;
  return ((actual - baseline) / Math.abs(baseline)) * 100;
}

/** Whether `value` is at least as good as `mark` for the direction. */
const meets = (value, mark, direction) =>
  direction === "lower-better" ? value <= mark : value >= mark;

/**
 * `on-track`, `at-risk` or `off-track`. With thresholds: on track at `onTrack` or better, at
 * risk at `atRisk` or better, otherwise off track. Without thresholds and with a target: on
 * track at the target or better, otherwise off track. With neither: null.
 */
export function statusOf(value, measure, target = null) {
  if (!isNumber(value)) return null;
  const { thresholds, direction } = measure;
  if (thresholds) {
    if (meets(value, thresholds.onTrack, direction)) return "on-track";
    return isNumber(thresholds.atRisk) &&
      meets(value, thresholds.atRisk, direction)
      ? "at-risk"
      : "off-track";
  }
  if (!isNumber(target)) return null;
  return meets(value, target, direction) ? "on-track" : "off-track";
}

/** The index of the band a value is in: the first whose `to` it does not pass; -1 for none. */
export function bandOf(bands, value) {
  if (!isNumber(value) || bands.length === 0) return -1;
  const index = bands.findIndex((band) => band.to === null || value <= band.to);
  return index === -1 ? bands.length - 1 : index;
}

/** The quantile `p` (0 to 1) of ascending numbers, interpolated between neighbours. */
export function quantile(sorted, p) {
  if (sorted.length === 0) return null;
  const position = (sorted.length - 1) * p;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

/** Minimum, first quartile, median, third quartile and maximum of any numbers. */
export function fiveNumbers(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0] ?? null,
    q1: quantile(sorted, 0.25),
    median: quantile(sorted, 0.5),
    q3: quantile(sorted, 0.75),
    max: sorted.at(-1) ?? null,
    sorted,
  };
}

/**
 * Whole numbers in the proportion of `values` that add up to exactly `whole` (largest
 * remainder; of equal remainders the earlier one is rounded up).
 */
export function roundShares(values, whole = 100) {
  const total = sum(values);
  if (total <= 0) return values.map(() => 0);
  const exact = values.map((value) => (value / total) * whole);
  const out = exact.map(Math.floor);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (let left = whole - sum(out), i = 0; left > 0; left -= 1, i += 1)
    out[order[i % order.length].index] += 1;
  return out;
}

/** Ranks from 1, best first; equal values share a rank and the next rank is skipped. */
export function competitionRanks(values, direction = "higher-better") {
  const better = (a, b) => (direction === "lower-better" ? a < b : a > b);
  return values.map(
    (value) => 1 + values.filter((other) => better(other, value)).length,
  );
}

/**
 * The parts of a whole: shares, ranks, and the small parts merged. A part whose share is below
 * `mergeBelow` percent, and a part already named `otherLabel`, become one part `otherLabel`,
 * unless that would rename a single part. Largest first, the merged part last. `shareRounded`
 * are whole percents that add up to 100.
 */
export function composeShares(parts, options = {}) {
  const { mergeBelow = 0, otherLabel = CARD_WORDS.other } = options;
  const total = sum(parts.map((part) => part.value));
  const priorTotal = parts.every((part) => isNumber(part.prior))
    ? sum(parts.map((part) => part.prior))
    : null;
  const share = (value, whole) =>
    isNumber(value) && isNumber(whole) && whole > 0
      ? (value / whole) * 100
      : null;
  const small = parts.filter(
    (part) =>
      part.label === otherLabel || share(part.value, total) < mergeBelow,
  );
  const merge =
    small.length > 1 || small.some((part) => part.label === otherLabel);
  const kept = merge ? parts.filter((part) => !small.includes(part)) : parts;
  const segments = kept
    .map((part, index) => ({ ...part, index, other: false, merged: 0 }))
    .sort((a, b) => b.value - a.value || a.index - b.index);
  const ranks = competitionRanks(segments.map((segment) => segment.value));
  for (const [index, segment] of segments.entries())
    segment.rank = ranks[index];
  if (merge)
    segments.push({
      label: otherLabel,
      value: sum(small.map((part) => part.value)),
      prior: priorTotal === null ? null : sum(small.map((part) => part.prior)),
      other: true,
      merged: small.length,
      rank: null,
    });
  const rounded = roundShares(segments.map((segment) => segment.value));
  return {
    total,
    priorTotal,
    merged: merge ? small.length : 0,
    segments: segments.map((segment, index) => {
      const now = share(segment.value, total);
      const before =
        priorTotal === null ? null : share(segment.prior, priorTotal);
      return {
        label: segment.label,
        value: segment.value,
        prior: isNumber(segment.prior) ? segment.prior : null,
        share: now,
        shareRounded: rounded[index],
        priorShare: before,
        deltaPp: now === null || before === null ? null : now - before,
        rank: segment.rank,
        other: segment.other,
        merged: segment.merged,
      };
    }),
  };
}

/** Hits of a row of yes and no: how many, the run at the end, and the longest run. */
export function streakOf(hits) {
  let current = 0;
  let longest = 0;
  let run = 0;
  for (const hit of hits) {
    run = hit ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  for (let i = hits.length - 1; i >= 0 && hits[i]; i -= 1) current += 1;
  const count = hits.filter(Boolean).length;
  return {
    count: hits.length,
    hits: count,
    misses: hits.length - count,
    ratio: hits.length > 0 ? (count / hits.length) * 100 : null,
    current,
    longest,
  };
}

/**
 * Where a total lands when the average of its last `window` points is carried forward to the
 * end of a period of `periods` points. The range is the larger of the spread of those points
 * (their standard deviation relative to the average) and `minBand` percent; it widens with the
 * square root of the distance and reaches its full width at the end.
 */
export function projectRunRate(points, options) {
  const { periods, toDate = sum(points), minBand = 0 } = options;
  const window = Math.min(options.window ?? 4, points.length);
  const recent = points.slice(points.length - window);
  const runRate = mean(recent);
  const spread = Math.sqrt(mean(recent.map((value) => (value - runRate) ** 2)));
  const band = Math.max(
    runRate === 0 ? 0 : Math.abs(spread / runRate),
    minBand / 100,
  );
  const remaining = Math.max(0, periods - points.length);
  const steps = [];
  for (let j = 1; j <= remaining; j += 1) {
    const value = toDate + runRate * j;
    const half = band * Math.abs(value) * Math.sqrt(j / remaining);
    steps.push({
      period: points.length + j,
      value,
      low: value - half,
      high: value + half,
    });
  }
  const end = steps.at(-1) ?? { value: toDate, low: toDate, high: toDate };
  return {
    elapsed: points.length,
    periods,
    remaining,
    window,
    toDate,
    runRate,
    band: band * 100,
    landing: end.value,
    low: end.low,
    high: end.high,
    steps,
  };
}

/**
 * The pace of a total on day `day` of `days` against the target for the whole period:
 * what was expected by now, and how many days the value is behind (positive) or ahead
 * (negative) of an even pace. For a lower-is-better total, ahead of the even pace is behind.
 */
export function paceOf(value, target, day, days, direction = "higher-better") {
  const expected = days > 0 ? (target * day) / days : null;
  const earned = target !== 0 ? (value / target) * days : null;
  const behind =
    earned === null
      ? null
      : direction === "lower-better"
        ? earned - day
        : day - earned;
  return {
    expected,
    expectedShare: days > 0 ? (day / days) * 100 : null,
    share: target !== 0 ? (value / target) * 100 : null,
    daysBehind: behind,
  };
}

/**
 * Items between two points in time: the change of each, its rank then and now (best first for
 * the direction, ties sharing a rank), the places it moved, the `top` risers and fallers, and
 * the scale both sides of zero share. `change` is `difference` (now minus then) or `relative`
 * (percent of then; 0 when then is 0).
 */
export function rankMoves(items, options = {}) {
  const {
    change = "difference",
    top = 3,
    direction,
    scaleStep = null,
  } = options;
  const now = competitionRanks(
    items.map((item) => item.value),
    direction,
  );
  const then = competitionRanks(
    items.map((item) => item.prior),
    direction,
  );
  const moved = items.map((item, index) => ({
    label: item.label,
    value: item.value,
    prior: item.prior,
    change:
      change === "relative"
        ? (percentChange(item.value, item.prior) ?? 0)
        : item.value - item.prior,
    rank: now[index],
    priorRank: then[index],
    places: then[index] - now[index],
    index,
  }));
  const byChange = [...moved].sort(
    (a, b) => b.change - a.change || a.index - b.index,
  );
  const largest = Math.max(0, ...moved.map((item) => Math.abs(item.change)));
  return {
    items: moved,
    risers: byChange.filter((item) => item.change > 0).slice(0, top),
    fallers: byChange
      .filter((item) => item.change < 0)
      .reverse()
      .slice(0, top),
    scale:
      isNumber(scaleStep) && scaleStep > 0
        ? Math.max(scaleStep, Math.ceil(largest / scaleStep) * scaleStep)
        : largest,
  };
}

/** A rate in percent as the nearest "1 in N"; null for a rate of 0 or less. */
export function nearestUnitFraction(rate) {
  if (!isNumber(rate) || rate <= 0) return null;
  return { numerator: 1, denominator: Math.max(1, Math.round(100 / rate)) };
}

/** One scale that holds a value and its baselines, with a tenth of the spread on each side. */
export function sharedScale(values) {
  const numbers = values.filter(isNumber);
  if (numbers.length === 0) return null;
  const low = Math.min(...numbers);
  const high = Math.max(...numbers);
  const pad = (high - low) * 0.1 || Math.abs(high) * 0.1 || 1;
  return { low: low - pad, high: high + pad };
}

// ── One measure ────────────────────────────────────────────────────────────

/** The rows of a measure: where its series has a number, with the label of each. */
function measureRows(chart, measure) {
  if (measure.series === null) return [];
  const series = measureCells(chart, measure.series);
  const labels =
    measure.labels === null ? null : measureCells(chart, measure.labels);
  const type = chart.data.columns.find(
    (column) => column.key === measure.labels,
  )?.type;
  const rows = [];
  for (const [index, value] of series.entries())
    if (isNumber(value))
      rows.push({
        index,
        value,
        label:
          labels === null
            ? String(rows.length + 1)
            : type === "date"
              ? formatCardDate(labels[index], { year: false })
              : labels[index],
      });
  return rows;
}

const total = (measure, values) =>
  values.length === 0
    ? null
    : measure.accumulates
      ? sum(values)
      : values.at(-1);

/** The value a measure states: authored, or its series, or the median of its records. */
function measureValue(chart, measure, rows) {
  if (isNumber(measure.value)) return measure.value;
  if (rows.length > 0)
    return total(
      measure,
      rows.map((row) => row.value),
    );
  if (measure.records !== null) {
    const records = measureCells(chart, measure.records).filter(isNumber);
    return records.length > 0 ? fiveNumbers(records).median : null;
  }
  return null;
}

/**
 * The value of a baseline: authored, or its series read like for like (on the rows where the
 * measure has a number, when it has a series).
 */
function baselineValue(chart, measure, baseline, rows) {
  if (isNumber(baseline.value)) return baseline.value;
  if (baseline.series === null) return null;
  const cells = measureCells(chart, baseline.series);
  const values = (
    rows.length > 0 ? rows.map((row) => cells[row.index]) : cells
  ).filter(isNumber);
  return total(measure, values);
}

function compare(actual, baseline, value, measure) {
  const delta = isNumber(actual) && isNumber(value) ? actual - value : null;
  const change = percentChange(actual, value);
  const lower = measure.direction === "lower-better";
  const verdict =
    delta === null
      ? null
      : delta === 0
        ? "level"
        : delta > 0 !== lower
          ? "better"
          : "worse";
  return {
    id: baseline.id,
    label: baseline.label,
    value,
    valueText: formatCardNumber(value, measure),
    delta,
    deltaText: formatCardNumber(delta, measure, { signed: true, delta: true }),
    change,
    changeText: change === null ? "" : percentText(change, { signed: true }),
    verdict,
  };
}

const put = (values, name, text) => {
  if (text !== "" && text !== null && text !== undefined)
    values[name] = String(text);
};

/** What every form shares for one measure; `compared` is the number baselines are set against. */
function baseModel(chart, measure) {
  const rows = measureRows(chart, measure);
  const value = measureValue(chart, measure, rows);
  const statusLabel = (key) =>
    key === null
      ? null
      : {
          key,
          label: chart.options.statusLabels[key] ?? CARD_WORDS.status[key],
        };
  const baselineOf = (baseline) =>
    baseline ? baselineValue(chart, measure, baseline, rows) : null;
  const role = (name) => cardRole(chart.form, chart.options, measure, name);
  const text = (number, options) => formatCardNumber(number, measure, options);
  return { measure, rows, value, statusLabel, baselineOf, role, text };
}

/** The baselines of a measure against `compared`, and their placeholders. */
function baselineValues(chart, base, compared, values) {
  const { measure } = base;
  const baselines = measure.baselines.map((baseline) =>
    compare(compared, baseline, base.baselineOf(baseline), measure),
  );
  const write = (owner, item) => {
    put(values, `${owner}.label`, item.label);
    put(values, `${owner}.value`, item.valueText);
    put(values, `${owner}.delta`, item.deltaText);
    put(values, `${owner}.change`, item.changeText);
    put(values, `${owner}.verdict`, CARD_WORDS.verdict[item.verdict]);
  };
  // A role first, so a baseline whose own ID is `target` or `compare` still wins its name.
  for (const name of BASELINE_ROLES) {
    const baseline = base.role(name);
    const item = baseline && baselines.find((one) => one.id === baseline.id);
    if (item) {
      item.role = item.role ?? name;
      write(name, item);
    }
  }
  for (const item of baselines) write(item.id, item);
  return baselines;
}

// ── The forms ──────────────────────────────────────────────────────────────

const FORMS = {
  "target-bullet"(chart, base) {
    const { measure, value, text } = base;
    const target = base.baselineOf(base.role("target"));
    const band = bandOf(measure.bands, value);
    const numbers = {
      target,
      gap:
        isNumber(target) && isNumber(value) ? Math.abs(value - target) : null,
      attainment:
        isNumber(target) && target !== 0 && isNumber(value)
          ? (value / target) * 100
          : null,
      band,
    };
    return {
      status: statusOf(value, measure, target),
      numbers,
      values: {
        band: band === -1 ? "" : measure.bands[band].label,
        gap: text(numbers.gap, { delta: true }),
        attainment:
          numbers.attainment === null ? "" : percentText(numbers.attainment),
      },
      detail: {
        bands: measure.bands.map((item, index) => ({
          label: item.label,
          from: index === 0 ? null : measure.bands[index - 1].to,
          to: item.to,
          holds: index === band,
        })),
      },
    };
  },

  "multi-baseline"(chart, base) {
    const { measure, value, text } = base;
    const items = measure.baselines.map((baseline) =>
      compare(value, baseline, base.baselineOf(baseline), measure),
    );
    const scale = sharedScale([value, ...items.map((item) => item.value)]);
    return {
      status: statusOf(value, measure, base.baselineOf(base.role("target"))),
      numbers: { count: items.length, scale },
      values: {
        comparisons: items
          .filter((item) => item.delta !== null)
          .map((item) =>
            words(CARD_WORDS.comparison, {
              delta: item.deltaText,
              label: item.label,
            }),
          )
          .join(CARD_WORDS.join),
        count: String(items.length),
        "scale.low": scale ? text(scale.low) : "",
        "scale.high": scale ? text(scale.high) : "",
      },
      detail: { scale },
    };
  },

  pace(chart, base) {
    const { measure, value, text } = base;
    const target = base.baselineOf(base.role("target"));
    const gap =
      isNumber(target) && isNumber(value) ? Math.abs(value - target) : null;
    const { day, days } = chart.period;
    if (
      !measure.accumulates ||
      !isNumber(day) ||
      !isNumber(days) ||
      !isNumber(target) ||
      !isNumber(value)
    )
      return {
        kind: "gauge",
        sentence: "pace.gauge",
        status: statusOf(value, measure, target),
        numbers: { target, gap },
        values: { kind: "gauge", gap: text(gap, { delta: true }) },
        detail: {},
      };
    const pace = paceOf(value, target, day, days, measure.direction);
    const behind = pace.daysBehind;
    const whole = behind === null ? null : Math.round(Math.abs(behind));
    const dayWord =
      whole === null
        ? ""
        : `${whole} ${whole === 1 ? CARD_WORDS.pace.day : CARD_WORDS.pace.days}`;
    const atRisk = chart.options.atRiskDays ?? 0;
    return {
      kind: "progress",
      sentence: "pace.progress",
      status:
        behind === null
          ? null
          : behind <= 0
            ? "on-track"
            : behind <= atRisk
              ? "at-risk"
              : "off-track",
      numbers: { target, gap, ...pace, days: whole },
      values: {
        kind: "progress",
        gap: text(gap, { delta: true }),
        share: pace.share === null ? "" : percentText(Math.round(pace.share)),
        expected: text(pace.expected),
        "expected-share": percentText(Math.round(pace.expectedShare)),
        days: dayWord,
        pace:
          whole === null
            ? ""
            : whole === 0
              ? CARD_WORDS.pace.level
              : words(
                  behind > 0 ? CARD_WORDS.pace.behind : CARD_WORDS.pace.ahead,
                  { days: dayWord },
                ),
      },
      detail: {},
    };
  },

  "status-threshold"(chart, base) {
    const { measure, value, rows, text } = base;
    const target = base.baselineOf(base.role("target"));
    const status = statusOf(value, measure, target);
    const mark = isNumber(target)
      ? target
      : (measure.thresholds?.onTrack ?? null);
    const points = rows.map((row) => ({
      label: row.label,
      value: row.value,
      status: statusOf(row.value, measure, target),
    }));
    let run = null;
    if (points.length > 0 && points.at(-1).status === status) {
      run = 0;
      for (
        let i = points.length - 1;
        i >= 0 && points[i].status === status;
        i -= 1
      )
        run += 1;
    }
    return {
      status,
      numbers: {
        target,
        gap: isNumber(mark) && isNumber(value) ? Math.abs(value - mark) : null,
        run,
      },
      values: {
        gap:
          isNumber(mark) && isNumber(value)
            ? text(Math.abs(value - mark), { delta: true })
            : "",
        run: run === null ? "" : String(run),
        threshold: measure.thresholds ? text(measure.thresholds.onTrack) : "",
      },
      detail: { points },
    };
  },

  streak(chart, base) {
    const { measure, rows, text } = base;
    const mark = measure.thresholds?.onTrack ?? null;
    const hit = (value) =>
      isNumber(mark) && meets(value, mark, measure.direction);
    const days = rows.map((row) => ({
      label: row.label,
      value: row.value,
      hit: hit(row.value),
    }));
    const streak = streakOf(days.map((day) => day.hit));
    const compareWith = base.role("compare");
    const prior =
      compareWith && compareWith.series !== null
        ? streakOf(
            measureCells(chart, compareWith.series).filter(isNumber).map(hit),
          )
        : null;
    return {
      sentence: `streak.${chart.options.headline}`,
      status: null,
      numbers: {
        ...streak,
        prior: prior ? { count: prior.count, hits: prior.hits } : null,
        priorDelta: prior ? streak.hits - prior.hits : null,
      },
      values: {
        hits: String(streak.hits),
        misses: String(streak.misses),
        count: String(streak.count),
        ratio:
          streak.ratio === null ? "" : percentText(Math.round(streak.ratio)),
        current: String(streak.current),
        longest: String(streak.longest),
        threshold: isNumber(mark) ? text(mark) : "",
        "missed-on": days
          .filter((day) => !day.hit)
          .map((day) => day.label)
          .join(CARD_WORDS.join),
        "prior-hits": prior ? String(prior.hits) : "",
        "prior-count": prior ? String(prior.count) : "",
        "prior-delta": prior
          ? formatCardNumber(streak.hits - prior.hits, {}, { signed: true })
          : "",
      },
      detail: { days },
      compared: null,
    };
  },

  forecast(chart, base) {
    const { measure, rows, text } = base;
    const points = rows.map((row) => row.value);
    const periods = chart.options.periods ?? points.length;
    const projection = projectRunRate(points, {
      periods,
      window: chart.options.window ?? 4,
      minBand: chart.options.minBand ?? 0,
      toDate: isNumber(measure.value) ? measure.value : sum(points),
    });
    const target = base.baselineOf(base.role("target"));
    const targetShare =
      isNumber(target) && target !== 0
        ? (projection.landing / target) * 100
        : null;
    const band = `${trimmed(projection.band.toFixed(1))}%`;
    const noun = measure.noun ?? CARD_WORDS.noun.forecast;
    const { steps, ...numbers } = projection;
    return {
      status: statusOf(projection.landing, measure, target),
      numbers: { ...numbers, target, targetShare },
      values: {
        "to-date": text(projection.toDate),
        elapsed: String(projection.elapsed),
        periods: String(periods),
        remaining: String(projection.remaining),
        window: String(projection.window),
        "run-rate": text(projection.runRate),
        landing: text(projection.landing),
        low: text(projection.low),
        high: text(projection.high),
        band,
        "target-share":
          targetShare === null ? "" : percentText(Math.round(targetShare)),
        method: words(CARD_WORDS.method, {
          window: String(projection.window),
          noun: projection.window === 1 ? singularNoun(noun) : noun,
          band,
        }),
      },
      detail: { points, steps },
      compared: projection.landing,
    };
  },

  "trend-reference"(chart, base) {
    const { measure, rows, text } = base;
    const reference = base.role("reference");
    const cells =
      reference && reference.series !== null
        ? measureCells(chart, reference.series)
        : null;
    const points = rows.map((row) => ({
      label: row.label,
      value: row.value,
      reference: cells && isNumber(cells[row.index]) ? cells[row.index] : null,
    }));
    const last = points.at(-1)?.value ?? null;
    const first = points[0]?.value ?? null;
    const trend =
      last === null
        ? null
        : last > first
          ? "rising"
          : last < first
            ? "falling"
            : "flat";
    const normal = measure.normal;
    const place = (value) =>
      value < normal.low ? "below" : value > normal.high ? "above" : "inside";
    const position = normal && last !== null ? place(last) : null;
    const inside = normal
      ? points.filter((point) => place(point.value) === "inside").length
      : null;
    return {
      status: statusOf(last, measure, null),
      numbers: { last, first, count: points.length, trend, position, inside },
      values: {
        last: text(last),
        first: text(first),
        count: String(points.length),
        trend: trend === null ? "" : CARD_WORDS.trend[trend],
        normal: position === null ? "" : CARD_WORDS.normal[position],
        "normal.low": normal ? text(normal.low) : "",
        "normal.high": normal ? text(normal.high) : "",
        "normal.label": normal ? (normal.label ?? CARD_WORDS.normal.label) : "",
        inside: inside === null ? "" : String(inside),
      },
      detail: { points },
      compared: last,
    };
  },

  composition(chart, base) {
    const { rows, text } = base;
    const compareWith = base.role("compare");
    const cells =
      compareWith && compareWith.series !== null
        ? measureCells(chart, compareWith.series)
        : null;
    const composed = composeShares(
      rows.map((row) => ({
        label: row.label,
        value: row.value,
        prior: cells && isNumber(cells[row.index]) ? cells[row.index] : null,
      })),
      {
        mergeBelow: chart.options.mergeBelow ?? 0,
        otherLabel: chart.options.otherLabel ?? CARD_WORDS.other,
      },
    );
    const segments = composed.segments.map((segment) => ({
      ...segment,
      valueText: text(segment.value),
      shareText: `${segment.shareRounded}%`,
      deltaText:
        segment.deltaPp === null
          ? ""
          : formatCardNumber(
              segment.deltaPp,
              { unit: "percentage-points" },
              { signed: true },
            ),
    }));
    const top = segments.find((segment) => !segment.other) ?? segments[0];
    const other = segments.find((segment) => segment.other);
    return {
      status: null,
      value: composed.total,
      numbers: {
        total: composed.total,
        priorTotal: composed.priorTotal,
        count: segments.length,
        merged: composed.merged,
      },
      values: {
        total: text(composed.total),
        count: String(segments.length),
        merged: String(composed.merged),
        "top.label": top?.label ?? "",
        "top.value": top?.valueText ?? "",
        "top.share": top?.shareText ?? "",
        "other.share": other?.shareText ?? "",
        list: segments
          .map((segment) =>
            words(CARD_WORDS.share, {
              label: segment.label,
              share: segment.shareText,
            }),
          )
          .join(CARD_WORDS.join),
      },
      detail: { segments },
      compared: composed.total,
    };
  },

  movers(chart, base) {
    const { measure, rows } = base;
    const compareWith = base.role("compare");
    const cells =
      compareWith && compareWith.series !== null
        ? measureCells(chart, compareWith.series)
        : [];
    const relative =
      (chart.options.change ??
        (measure.unit === "percent" || measure.unit === "percentage-points"
          ? "difference"
          : "relative")) === "relative";
    const moves = rankMoves(
      rows
        .filter((row) => isNumber(cells[row.index]))
        .map((row) => ({
          label: row.label,
          value: row.value,
          prior: cells[row.index],
        })),
      {
        change: relative ? "relative" : "difference",
        top: chart.options.top ?? 3,
        direction: measure.direction,
        scaleStep: chart.options.scaleStep,
      },
    );
    const changeText = (change, signed = true) =>
      relative
        ? percentText(change, { signed })
        : formatCardNumber(change, measure, { signed, delta: true });
    const placesText = (places) =>
      places === 0
        ? CARD_WORDS.places.level
        : words(places > 0 ? CARD_WORDS.places.up : CARD_WORDS.places.down, {
            places: String(Math.abs(places)),
          });
    const shown = (item) => ({
      ...item,
      changeText: changeText(item.change),
      placesText: placesText(item.places),
    });
    const risers = moves.risers.map(shown);
    const fallers = moves.fallers.map(shown);
    const listed = (items) =>
      items
        .map((item) =>
          words(CARD_WORDS.mover, {
            label: item.label,
            change: item.changeText,
          }),
        )
        .join(CARD_WORDS.join);
    return {
      status: null,
      numbers: { count: moves.items.length, scale: moves.scale, relative },
      values: {
        count: String(moves.items.length),
        scale: changeText(moves.scale, false),
        "riser.label": risers[0]?.label ?? "",
        "riser.change": risers[0]?.changeText ?? "",
        "riser.places": risers[0]?.placesText ?? "",
        "faller.label": fallers[0]?.label ?? "",
        "faller.change": fallers[0]?.changeText ?? "",
        "faller.places": fallers[0]?.placesText ?? "",
        risers: listed(risers),
        fallers: listed(fallers),
      },
      detail: { items: moves.items.map(shown), risers, fallers },
      compared: null,
    };
  },

  distribution(chart, base) {
    const { measure, text } = base;
    const records =
      measure.records === null
        ? []
        : measureCells(chart, measure.records).filter(isNumber);
    const five = fiveNumbers(records);
    const percentile = chart.options.percentile ?? 90;
    const at = quantile(five.sorted, percentile / 100);
    const limit = measure.limit;
    const lower = measure.direction === "lower-better";
    const over = limit
      ? records.filter((value) =>
          lower ? value > limit.value : value < limit.value,
        ).length
      : null;
    const overShare =
      over === null || records.length === 0
        ? null
        : (over / records.length) * 100;
    const { sorted, ...numbers } = five;
    return {
      status: measure.thresholds ? statusOf(at, measure, null) : null,
      numbers: {
        ...numbers,
        percentile,
        percentileValue: at,
        overCount: over,
        overShare,
      },
      values: {
        count: formatCardNumber(five.count, { unit: "count" }),
        min: text(five.min),
        q1: text(five.q1),
        median: text(five.median),
        q3: text(five.q3),
        max: text(five.max),
        percentile: words(CARD_WORDS.percentile, {
          percentile: String(percentile),
        }),
        "percentile-value": text(at),
        "over-count": over === null ? "" : String(over),
        "over-share": overShare === null ? "" : percentText(overShare),
        "limit.value": limit ? text(limit.value) : "",
        "limit.label": limit ? (limit.label ?? text(limit.value)) : "",
      },
      detail: { sorted },
      compared: at,
    };
  },

  "ratio-unit"(chart, base) {
    const { measure, value, rows, text } = base;
    const compareWith = base.role("compare");
    if (measure.labels !== null) {
      const outOf = chart.options.outOf ?? 10;
      const cells =
        compareWith && compareWith.series !== null
          ? measureCells(chart, compareWith.series)
          : null;
      const counts = roundShares(
        rows.map((row) => row.value),
        outOf,
      );
      const priors = cells
        ? roundShares(
            rows.map((row) =>
              isNumber(cells[row.index]) ? cells[row.index] : 0,
            ),
            outOf,
          )
        : null;
      const whole = sum(rows.map((row) => row.value));
      const units = rows.map((row, index) => ({
        label: row.label,
        value: row.value,
        share: whole > 0 ? (row.value / whole) * 100 : null,
        count: counts[index],
        priorCount: priors ? priors[index] : null,
      }));
      return {
        kind: "shares",
        sentence: "ratio-unit.shares",
        status: null,
        value: whole,
        numbers: { outOf, total: whole },
        values: {
          kind: "shares",
          "out-of": String(outOf),
          total: text(whole),
          list: units
            .map((unit) =>
              words(CARD_WORDS.unitShare, {
                count: String(unit.count),
                label: unit.count === 1 ? singularNoun(unit.label) : unit.label,
              }),
            )
            .join(CARD_WORDS.join),
        },
        detail: { units },
        compared: null,
      };
    }
    const fraction = nearestUnitFraction(value);
    const prior = nearestUnitFraction(base.baselineOf(compareWith));
    const written = (item) =>
      item === null
        ? ""
        : words(CARD_WORDS.fraction, {
            numerator: String(item.numerator),
            denominator: String(item.denominator),
          });
    return {
      kind: "rate",
      sentence: "ratio-unit.rate",
      status: statusOf(value, measure, null),
      numbers: { fraction, compareFraction: prior },
      values: {
        kind: "rate",
        fraction: written(fraction),
        denominator: fraction ? String(fraction.denominator) : "",
        "compare-fraction": written(prior),
      },
      detail: {},
    };
  },

  "hero-satellites"(chart, base, models) {
    const { measure, value } = base;
    const target = base.baselineOf(base.role("target"));
    const satellites = (chart.options.satellites ?? [])
      .map((id) => models.get(id))
      .filter(Boolean)
      .map((model) => ({
        measure: model.measure,
        label: model.label,
        value: model.value,
        valueText: model.valueText,
        status: model.status,
        baseline:
          model.baselines.find((item) => item.role === "target") ??
          model.baselines[0] ??
          null,
      }));
    return {
      status: statusOf(value, measure, target),
      numbers: { target, count: satellites.length },
      values: {
        count: String(satellites.length),
        satellites: satellites
          .map((item) =>
            words(CARD_WORDS.satellite, {
              label: item.label,
              value: item.valueText,
            }),
          )
          .join(CARD_WORDS.join),
      },
      detail: { satellites },
    };
  },
};

/** One measure as its form computes it. */
function measureModel(chart, measure, models) {
  const base = baseModel(chart, measure);
  const computed = FORMS[chart.form](chart, base, models);
  const value = computed.value === undefined ? base.value : computed.value;
  const compared = computed.compared === undefined ? value : computed.compared;
  const status = base.statusLabel(computed.status);
  const values = {};
  put(values, "label", measure.label);
  put(values, "value", base.text(value));
  put(values, "status", status?.label);
  put(values, "noun", measure.noun ?? CARD_WORDS.noun[chart.form]);
  for (const [name, text] of Object.entries(computed.values))
    put(values, name, text);
  const baselines = baselineValues(chart, base, compared, values);
  return {
    measure: measure.id,
    label: measure.label,
    kind: computed.kind ?? chart.form,
    sentenceKey: computed.sentence ?? chart.form,
    value,
    valueText: base.text(value),
    status,
    baselines,
    numbers: computed.numbers,
    values,
    detail: computed.detail,
  };
}

/** The view model of a card chart. */
export function computeCardValues(chart) {
  const asOfText = formatAsOf(chart.period.asOf);
  const period = {
    label: chart.period.label,
    asOf: chart.period.asOf,
    asOfText,
    day: chart.period.day,
    days: chart.period.days,
    elapsed:
      isNumber(chart.period.day) && isNumber(chart.period.days)
        ? chart.period.day / chart.period.days
        : null,
  };
  const periodValues = {};
  put(periodValues, "period.label", period.label);
  put(periodValues, "period.as-of", asOfText);
  put(periodValues, "period.day", period.day);
  put(periodValues, "period.days", period.days);

  // Satellites first: the hero reads them.
  const models = new Map();
  const heroes = new Set(
    chart.form === "hero-satellites"
      ? chart.parts
          .filter((part) => part.kind === "card")
          .map((part) => part.measure)
      : [],
  );
  const ordered = [
    ...chart.measures.filter((measure) => !heroes.has(measure.id)),
    ...chart.measures.filter((measure) => heroes.has(measure.id)),
  ];
  for (const measure of ordered) {
    const model = measureModel(chart, measure, models);
    Object.assign(model.values, periodValues);
    models.set(measure.id, model);
  }

  const values = { ...periodValues };
  for (const measure of chart.measures)
    for (const [name, text] of Object.entries(models.get(measure.id).values))
      if (!name.startsWith("period.")) values[`${measure.id}.${name}`] = text;

  const cardOf = (part) => {
    const model = models.get(part.measure);
    let sentence;
    if (part.sentence) sentence = fillCardText(part.sentence, model.values);
    else {
      const templates = CARD_SENTENCES[model.sentenceKey];
      for (const template of templates) {
        sentence = fillCardText(template, model.values);
        if (sentence.unresolved.length === 0) break;
      }
    }
    const title = part.title || model.label;
    const alt = [
      part.title && part.title !== model.label
        ? `${part.title}: ${sentence.text}`
        : sentence.text,
      period.label ? `${period.label}.` : "",
      asOfText ? words(CARD_WORDS.asOf, { "as-of": asOfText }) : "",
    ]
      .filter(Boolean)
      .join(" ");
    return {
      id: part.id,
      form: chart.form,
      title,
      ...model,
      sentence: sentence.text,
      unresolved: sentence.unresolved,
      alt,
    };
  };
  const parts = chart.parts.map((part) =>
    part.kind === "card"
      ? { id: part.id, kind: "card", card: cardOf(part) }
      : { id: part.id, kind: "text", ...fillCardText(part.text, values) },
  );
  const text = {};
  for (const [slot, value] of Object.entries(chart.text))
    // The data download and the logo (DG-562) have no text to fill.
    if (typeof value.text === "string")
      text[slot] = { ...fillCardText(value.text, values), show: value.show };
  return {
    form: chart.form,
    period,
    cards: parts
      .filter((part) => part.kind === "card")
      .map((part) => part.card),
    measures: Object.fromEntries(models),
    values,
    text,
    parts,
  };
}
