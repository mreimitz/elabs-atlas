/**
 * DG-562: what the chart sheet draws for a key-figure card chart, worked out from the computed
 * card values (`computeCardValues` of chart-card-values.mjs). Pure and React free: the same
 * chart and width always give the same model, so every number, every word, every tone and the
 * geometry of every small drawing are tested without a browser
 * (scripts/tests/chart-card-model.test.mjs). The component (chart-card-sheet.tsx and
 * chart-card-forms.tsx) draws this model and decides nothing.
 *
 * Exports
 * - `chartCardSheetModel(chart, { width? })` the sheet: headline, subheader, source, as-of line
 *   and the parts on the grid of twelve columns, each card part with its `card` model.
 * - `cardModel(card, measure, view)` one card: `{ id, form, kind, title, headline, status,
 *   comparisons, facts, notes, visual, compact, sentence, alt }` (`CardModel` in the types).
 * - `comparisonOf(baseline, measure, subject?)` one comparison row: arrow by the sign of the
 *   difference, tone by the measure's direction, and the words that say both.
 * - `CARD_COMPACT_BELOW` the card width, in pixels, under which a card takes its compact
 *   arrangement; `CARD_DRAW_WORDS` every word the drawing adds, one table.
 *
 * Tone is never told by colour alone: a comparison carries the word `better`, `worse` or
 * `level`, a status its label, a missed day its own shape.
 *
 * Origin: the arrangement of each card follows the key-figure card blocks of elabs-components
 * (registry/blocks/kpi-*-01; Copyright (c) 2026 Manuel Reimitz, MIT License), rewritten here
 * for the chart format. See NOTICE.
 */
import {
  CARD_WORDS,
  DURATION_UNITS,
  UNIT_KINDS,
} from "../spec/chart-card-schema.mjs";
import {
  computeCardValues,
  countNoun,
  formatCardNumber,
  singularNoun,
} from "../spec/chart-card-values.mjs";
import { chartForm } from "../spec/chart-schema.mjs";
import { resolveChartState } from "../spec/chart-values.mjs";
import { PART_SPANS, SHEET_WIDTHS, sheetFocus } from "./chart-sheet-model.mjs";

/** A card narrower than this, in pixels, takes its compact arrangement. */
export const CARD_COMPACT_BELOW = 304;

/** A waffle is drawn for at most this many units. */
const WAFFLE_MAX = 100;

/** Every word the drawing adds to the computed values. One table, to be translated as one. */
export const CARD_DRAW_WORDS = Object.freeze({
  against: "against",
  levelWith: "Level with",
  lowerBetter: "Lower is better.",
  landsAt: "Lands at",
  range: "Range",
  after: "after",
  of: "of",
  in: "in",
  expectedBy: "expected by day",
  median: "Median",
  min: "Min",
  q1: "Q1",
  q3: "Q3",
  max: "Max",
  past: "past",
  currentRun: "Current run",
  longestRun: "Longest run",
  inARow: "in a row",
  met: "met",
  atLeast: "at least",
  atMost: "at most",
  missed: "Missed",
  noMisses: "No misses",
  more: "more",
  before: "in the period before",
  rose: "Rose most",
  fell: "Fell most",
  noneRose: "None rose",
  noneFell: "None fell",
  scale: "Bars on a scale of ±",
  other: "other",
  oneSquare: "One square is 1",
  today: "Today",
  actual: "Solid line: actual",
  projection: "Dashed line: projection",
  likelyRange: "Shaded: likely range",
  targetLine: "Dotted line",
  thisLine: "Strong line",
  referenceLine: "Faint line",
  normalBand: "Shaded",
  valueMark: "Now",
  trendWord: "Trend",
  beside: "Beside it",
  ofTarget: "of target",
});

const STATUS_TONES = Object.freeze({
  "on-track": "success",
  "at-risk": "warning",
  "off-track": "destructive",
});
const VERDICT_TONES = Object.freeze({
  better: "good",
  worse: "bad",
  level: "neutral",
});

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const capital = (text) =>
  text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
const clamp01 = (number) => Math.min(1, Math.max(0, number));
/** Where a value sits between two ends, 0 to 1; the middle of a flat scale. */
const position = (value, low, high) =>
  high > low ? clamp01((value - low) / (high - low)) : 0.5;
const arrowOf = (number) =>
  !isNumber(number) || number === 0 ? "flat" : number > 0 ? "up" : "down";

/** A value text split into its number and the unit written after it: `36.2 h`, `42 points`. */
function headlineOf(text, measure, extra = {}) {
  const unit =
    measure.unit === "duration"
      ? (DURATION_UNITS[measure.duration] ?? "")
      : measure.unit && !UNIT_KINDS.includes(measure.unit)
        ? measure.unit
        : "";
  const split = unit !== "" && text.endsWith(` ${unit}`);
  return {
    text,
    number: split ? text.slice(0, -unit.length - 1) : text,
    unit: split ? unit : "",
    prefix: "",
    ...extra,
  };
}

/** How the chart library writes a value of this measure on an axis. */
function axisFormat(measure) {
  if (measure.unit === "percent") return { style: "number", suffix: "%" };
  if (measure.unit === "percentage-points")
    return { style: "number", suffix: " pp" };
  if (measure.unit === "currency")
    return {
      style: "currency",
      currency: measure.currency ?? undefined,
      abbreviate: "auto",
    };
  if (measure.unit === "duration")
    return {
      style: "number",
      suffix: ` ${DURATION_UNITS[measure.duration] ?? ""}`.trimEnd(),
    };
  if (!measure.unit || measure.unit === "count")
    return { style: "number", abbreviate: "auto" };
  return { style: "number", suffix: ` ${measure.unit}` };
}

/** The end of a scale that holds `value`: the next half or fifth of its power of ten. */
function scaleEnd(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = value / power >= 2 ? power / 2 : power / 5;
  return Number((Math.ceil(value / step - 1e-9) * step).toPrecision(12));
}

/** A scale end as written: a whole number has no decimals ("€0", "100%"). */
function scaleText(value, measure) {
  return formatCardNumber(
    value,
    Number.isInteger(value) ? { ...measure, decimals: 0 } : measure,
  );
}

function statusModel(status) {
  return status
    ? {
        key: status.key,
        label: capital(status.label),
        tone: STATUS_TONES[status.key] ?? "neutral",
      }
    : null;
}

/**
 * One comparison row, or null when the baseline gives no difference. `arrow` is the sign of
 * the difference, `tone` whether that is good for the measure's direction, `word` says the
 * tone. A percent measure's difference is in percentage points, so its relative change is left
 * out. `subject` names what is compared when that is not the card's headline (`P90`).
 */
export function comparisonOf(baseline, measure, subject = "") {
  if (!baseline || !isNumber(baseline.delta) || !baseline.deltaText)
    return null;
  const verdict = baseline.verdict ?? "level";
  const flat = verdict === "level" || baseline.delta === 0;
  const change =
    measure.unit === "percent" || measure.unit === "percentage-points" || flat
      ? ""
      : baseline.changeText;
  const reference = `${baseline.label} (${baseline.valueText})`;
  const lead = subject ? `${subject} ` : "";
  const text = flat
    ? `${lead}${subject ? CARD_DRAW_WORDS.levelWith.toLowerCase() : CARD_DRAW_WORDS.levelWith} ${reference}`
    : `${lead}${baseline.deltaText}${change ? ` (${change})` : ""} ${CARD_DRAW_WORDS.against} ${reference}`;
  const word = CARD_WORDS.verdict[flat ? "level" : verdict];
  return {
    id: baseline.id,
    label: baseline.label,
    subject,
    valueText: baseline.valueText,
    deltaText: flat ? "" : baseline.deltaText,
    changeText: change,
    arrow: flat ? "flat" : arrowOf(baseline.delta),
    tone: flat ? "neutral" : VERDICT_TONES[verdict],
    word,
    text,
    alt: `${text}: ${word}.`,
  };
}

const comparisonsOf = (card, measure, subject) =>
  card.baselines
    .map((baseline) => comparisonOf(baseline, measure, subject))
    .filter(Boolean);

const byRole = (card, role) =>
  card.baselines.find((baseline) => baseline.role === role) ?? null;

// ── The twelve forms ───────────────────────────────────────────────────────
// Each returns what is its own: `headline`, `comparisons`, `facts` (label and text pairs),
// `notes` (plain lines), `visual` (the small drawing's inputs) and `compact` (what the narrow
// arrangement keeps).

const FORMS = {
  "target-bullet"(card, measure) {
    const { target } = card.numbers;
    const bands = card.detail.bands ?? [];
    const marks = [card.value, target, ...bands.map((band) => band.to)].filter(
      isNumber,
    );
    const top = Math.max(...marks, 0);
    const max =
      measure.unit === "percent" && top <= 100 ? 100 : scaleEnd(top * 1.1);
    const min = Math.min(0, ...marks);
    const held = bands.find((band) => band.holds) ?? null;
    return {
      comparisons: comparisonsOf(card, measure),
      notes:
        measure.direction === "lower-better"
          ? [CARD_DRAW_WORDS.lowerBetter]
          : [],
      visual: isNumber(card.value)
        ? {
            type: "bullet",
            value: card.value,
            target: isNumber(target) ? target : null,
            min,
            max,
            scale: {
              min: scaleText(min, measure),
              max: scaleText(max, measure),
            },
            bands: bands.map((band) => ({
              label: band.label,
              to: isNumber(band.to) ? Math.min(band.to, max) : max,
            })),
            band: held ? held.label : null,
            higherIsBetter: measure.direction !== "lower-better",
            format: axisFormat(measure),
            labels: {
              value: card.label,
              target: byRole(card, "target")?.label ?? "",
            },
          }
        : null,
      compact: { axis: false },
    };
  },

  "multi-baseline"(card, measure) {
    const scale = card.numbers.scale;
    const comparisons = comparisonsOf(card, measure);
    const others =
      scale && isNumber(card.value)
        ? card.baselines
            .filter((baseline) => isNumber(baseline.value))
            .map((baseline) => ({
              id: baseline.id,
              label: baseline.label,
              valueText: baseline.valueText,
              at: position(baseline.value, scale.low, scale.high),
              value: false,
            }))
            .sort((a, b) => a.at - b.at)
            // Neighbours on the scale take turns below and above it, so their names do not meet.
            .map((dot, index) => ({
              ...dot,
              side: index % 2 === 0 ? "below" : "above",
            }))
        : [];
    const dots =
      others.length > 0
        ? [
            {
              id: "value",
              label: card.label,
              valueText: card.valueText,
              at: position(card.value, scale.low, scale.high),
              value: true,
              side: "none",
            },
            ...others,
          ]
        : [];
    return {
      comparisons,
      visual:
        dots.length > 1
          ? {
              type: "dots",
              dots,
              lowText: card.values["scale.low"] ?? "",
              highText: card.values["scale.high"] ?? "",
              alt: `${dots.map((dot) => `${dot.label} ${dot.valueText}`).join(CARD_WORDS.join)}.`,
            }
          : null,
      compact: { visual: false },
    };
  },

  pace(card, measure, view) {
    const target = byRole(card, "target");
    if (card.kind === "gauge") {
      const percent = measure.unit === "percent";
      const scaleOf = (number) =>
        percent || !isNumber(card.numbers.target) || card.numbers.target === 0
          ? number
          : (number / card.numbers.target) * 100;
      const thresholds = [];
      if (measure.thresholds) {
        if (isNumber(measure.thresholds.atRisk))
          thresholds.push({
            value: scaleOf(measure.thresholds.atRisk),
            label: capital(CARD_WORDS.status["at-risk"]),
          });
        thresholds.push({
          value: scaleOf(measure.thresholds.onTrack),
          label: capital(CARD_WORDS.status["on-track"]),
        });
      }
      return {
        comparisons: comparisonsOf(card, measure),
        visual: isNumber(card.value)
          ? {
              type: "gauge",
              value: Math.min(100, Math.max(0, scaleOf(card.value))),
              centerValue: scaleOf(card.value),
              suffix: "%",
              label: percent ? card.label : CARD_DRAW_WORDS.ofTarget,
              target: isNumber(card.numbers.target)
                ? scaleOf(card.numbers.target)
                : null,
              thresholds,
              alt: card.sentence,
            }
          : null,
        compact: { width: 160 },
      };
    }
    const { share, expectedShare } = card.numbers;
    const { day, days } = view.period;
    const reference = target ? `${target.label} (${target.valueText})` : "";
    return {
      comparisons: [],
      facts: [
        {
          label: `${CARD_DRAW_WORDS.of} ${reference}`,
          text: card.values.share ?? "",
        },
      ],
      notes: [
        `${card.values.expected} ${CARD_DRAW_WORDS.expectedBy} ${day} ${CARD_DRAW_WORDS.of} ${days}.`,
        `${capital(card.values.pace ?? "")}.`,
      ],
      visual: {
        type: "progress",
        value: Math.min(100, Math.max(0, share ?? 0)),
        marker: isNumber(expectedShare)
          ? Math.min(100, Math.max(0, expectedShare))
          : null,
        markerLabel: `${card.values["expected-share"]} ${CARD_DRAW_WORDS.expectedBy} ${day}`,
        tone: card.status ? STATUS_TONES[card.status.key] : "neutral",
        label: `${card.label}: ${card.values.share} ${CARD_DRAW_WORDS.of} ${reference}`,
      },
      compact: {},
    };
  },

  "status-threshold"(card, measure) {
    const points = card.detail.points ?? [];
    const thresholds = measure.thresholds;
    const text = (number) => formatCardNumber(number, measure);
    const run = card.numbers.run;
    const notes =
      isNumber(run) && card.status
        ? [
            `${capital(card.status.label)} for ${countNoun(run, card.values.noun ?? "")}.`,
          ]
        : [];
    let visual = null;
    if (thresholds && isNumber(card.value)) {
      const cuts = [thresholds.atRisk, thresholds.onTrack]
        .filter(isNumber)
        .sort((a, b) => a - b);
      const all = [
        card.value,
        ...cuts,
        ...points.map((point) => point.value).filter(isNumber),
      ];
      const spread =
        Math.max(...all) - Math.min(...all) || Math.abs(all[0]) || 1;
      const low = Math.min(...all) - spread * 0.08;
      const high = Math.max(...all) + spread * 0.08;
      const up = measure.direction !== "lower-better";
      const keys =
        cuts.length === 2
          ? ["off-track", "at-risk", "on-track"]
          : ["off-track", "on-track"];
      if (!up) keys.reverse();
      const edges = [low, ...cuts, high];
      const zones = keys.map((key, index) => ({
        key,
        label: capital(CARD_WORDS.status[key]),
        tone: STATUS_TONES[key],
        from: position(edges[index], low, high),
        to: position(edges[index + 1], low, high),
        holds: card.status?.key === key,
      }));
      visual = {
        type: "track",
        zones,
        ticks: cuts.map((cut) => ({
          at: position(cut, low, high),
          text: text(cut),
        })),
        marker: {
          at: position(card.value, low, high),
          text: card.valueText,
        },
        series:
          points.length > 1
            ? {
                values: points.map((point) => point.value),
                labels: points.map((point) => point.label),
                target: isNumber(card.numbers.target)
                  ? card.numbers.target
                  : null,
                caption: `${countNoun(points.length, card.values.noun ?? "")}, ${points[0].label} to ${points.at(-1).label}`,
              }
            : null,
        alt: `${card.label} ${card.valueText}; ${zones
          .map(
            (zone, index) =>
              `${zone.label} ${index === 0 ? "to" : "from"} ${text(index === 0 ? edges[1] : edges[index])}`,
          )
          .join(CARD_WORDS.join)}.`,
      };
    }
    return {
      comparisons: comparisonsOf(card, measure),
      notes,
      visual,
      compact: { series: false },
    };
  },

  streak(card, measure, view, chart) {
    const { count, hits, current, longest, ratio, prior, priorDelta } =
      card.numbers;
    const noun = card.values.noun ?? CARD_WORDS.noun.streak;
    const days = card.detail.days ?? [];
    const missed = days.filter((day) => !day.hit).map((day) => day.label);
    const byRun = chart.options?.headline === "run";
    const headline = byRun
      ? {
          text: `${countNoun(current, noun)} ${CARD_DRAW_WORDS.inARow}`,
          number: String(current),
          unit: `${current === 1 ? singularNoun(noun) : noun} ${CARD_DRAW_WORDS.inARow}`,
          prefix: "",
        }
      : {
          text: `${hits} ${CARD_DRAW_WORDS.of} ${countNoun(count, noun)}`,
          number: `${hits} ${CARD_DRAW_WORDS.of} ${count}`,
          unit: count === 1 ? singularNoun(noun) : noun,
          prefix: "",
        };
    const comparisons = [];
    if (prior && isNumber(priorDelta)) {
      const reference = `${prior.hits} ${CARD_DRAW_WORDS.of} ${prior.count} ${CARD_DRAW_WORDS.before}`;
      const flat = priorDelta === 0;
      const word =
        CARD_WORDS.verdict[
          flat ? "level" : priorDelta > 0 ? "better" : "worse"
        ];
      const deltaText = formatCardNumber(priorDelta, {}, { signed: true });
      const text = flat
        ? `${CARD_DRAW_WORDS.levelWith} ${reference}`
        : `${deltaText} ${CARD_DRAW_WORDS.against} ${reference}`;
      comparisons.push({
        id: "prior",
        label: CARD_DRAW_WORDS.before,
        subject: "",
        valueText: String(prior.hits),
        deltaText: flat ? "" : deltaText,
        changeText: "",
        arrow: arrowOf(priorDelta),
        tone: flat ? "neutral" : priorDelta > 0 ? "good" : "bad",
        word,
        text,
        alt: `${text}: ${word}.`,
      });
    }
    const threshold = card.values.threshold
      ? `${capital(CARD_DRAW_WORDS.met)}: ${measure.direction === "lower-better" ? CARD_DRAW_WORDS.atMost : CARD_DRAW_WORDS.atLeast} ${card.values.threshold}.`
      : "";
    const missedText =
      missed.length === 0
        ? `${CARD_DRAW_WORDS.noMisses}.`
        : `${CARD_DRAW_WORDS.missed}: ${missed.join(CARD_WORDS.join)}.`;
    const short = missed.slice(0, 3);
    return {
      headline,
      comparisons,
      facts: [
        { label: CARD_DRAW_WORDS.currentRun, text: countNoun(current, noun) },
        { label: CARD_DRAW_WORDS.longestRun, text: countNoun(longest, noun) },
        ...(isNumber(ratio)
          ? [
              {
                label: capital(CARD_DRAW_WORDS.met),
                text: formatCardNumber(Math.round(ratio), { unit: "percent" }),
              },
            ]
          : []),
      ],
      notes: [threshold, missedText].filter(Boolean),
      visual:
        days.length > 0
          ? {
              type: "days",
              cells: days.map((day) => ({
                label: day.label,
                hit: day.hit,
                valueText: formatCardNumber(day.value, measure),
              })),
              first: days[0].label,
              last: days.at(-1).label,
              alt: `${hits} ${CARD_DRAW_WORDS.of} ${countNoun(count, noun)} ${CARD_DRAW_WORDS.met}. ${missedText}`,
            }
          : null,
      compact: {
        missedText:
          missed.length > 3
            ? `${CARD_DRAW_WORDS.missed}: ${short.join(CARD_WORDS.join)} and ${missed.length - 3} ${CARD_DRAW_WORDS.more}.`
            : missedText,
      },
    };
  },

  forecast(card, measure) {
    const n = card.numbers;
    const noun = card.values.noun ?? CARD_WORDS.noun.forecast;
    const points = (card.detail.points ?? []).filter(isNumber);
    const steps = card.detail.steps ?? [];
    const target = byRole(card, "target");
    // The cumulative line ends on the value to date, whatever the points add up to.
    const shift = n.toDate - points.reduce((sum, value) => sum + value, 0);
    let running = shift;
    const rows = points.map((value, index) => {
      running += value;
      return { period: index + 1, value: running, low: running, high: running };
    });
    for (const step of steps)
      rows.push({
        period: step.period,
        value: step.value,
        low: step.low,
        high: step.high,
      });
    return {
      headline: headlineOf(card.values.landing ?? "", measure, {
        prefix: CARD_DRAW_WORDS.landsAt,
      }),
      comparisons: comparisonsOf(card, measure),
      facts: [
        {
          label: `${CARD_DRAW_WORDS.after} ${n.elapsed} ${CARD_DRAW_WORDS.of} ${countNoun(n.periods, noun)}`,
          text: card.values["to-date"] ?? "",
        },
        {
          label: CARD_DRAW_WORDS.range,
          text: `${card.values.low} to ${card.values.high}`,
        },
        ...(target && card.values["target-share"]
          ? [
              {
                label: `${CARD_DRAW_WORDS.of} ${target.label} (${target.valueText})`,
                text: card.values["target-share"],
              },
            ]
          : []),
      ],
      notes: [card.values.method ?? ""].filter(Boolean),
      visual:
        rows.length > 1
          ? {
              type: "projection",
              rows,
              // The index of the last actual point: the line is dashed from there on.
              todayIndex: Math.max(0, points.length - 1),
              today: points.length,
              todayLabel: CARD_DRAW_WORDS.today,
              periods: n.periods,
              target: isNumber(n.target) ? n.target : null,
              axisLabel: `${capital(singularNoun(noun))} 1 to ${n.periods}`,
              legend: [
                CARD_DRAW_WORDS.actual,
                CARD_DRAW_WORDS.projection,
                `${CARD_DRAW_WORDS.likelyRange} (±${card.values.band})`,
                // The target is named here, not on its line: a label in the plot sits under
                // the projected line and its range whenever the projection reaches the target.
                ...(isNumber(n.target) && target
                  ? [
                      `${CARD_DRAW_WORDS.targetLine}: ${target.label} ${target.valueText}`,
                    ]
                  : []),
              ],
              format: axisFormat(measure),
              alt: card.sentence,
            }
          : null,
      compact: { method: false, height: 148 },
    };
  },

  "trend-reference"(card, measure) {
    const points = card.detail.points ?? [];
    const noun = card.values.noun ?? CARD_WORDS.noun["trend-reference"];
    const reference = byRole(card, "reference");
    const baseline = points.map((point) => point.reference);
    const hasBaseline = points.length > 0 && baseline.every(isNumber);
    const normal = measure.normal;
    const legend = [`${CARD_DRAW_WORDS.thisLine}: ${card.label}`];
    if (hasBaseline && reference)
      legend.push(`${CARD_DRAW_WORDS.referenceLine}: ${reference.label}`);
    if (normal)
      legend.push(
        `${CARD_DRAW_WORDS.normalBand}: ${card.values["normal.label"]} (${card.values["normal.low"]} to ${card.values["normal.high"]})`,
      );
    const notes = [];
    if (normal && card.values.normal)
      notes.push(
        `${capital(card.values.normal)} ${card.values["normal.label"]} (${card.values["normal.low"]} to ${card.values["normal.high"]}).`,
      );
    return {
      comparisons: comparisonsOf(card, measure),
      facts: card.values.trend
        ? [
            {
              label: CARD_DRAW_WORDS.trendWord,
              text: capital(card.values.trend),
              arrow:
                card.numbers.trend === "rising"
                  ? "up"
                  : card.numbers.trend === "falling"
                    ? "down"
                    : "flat",
            },
          ]
        : [],
      notes,
      visual:
        points.length > 1
          ? {
              type: "trend",
              values: points.map((point) => point.value),
              labels: points.map((point) => point.label),
              baseline: hasBaseline ? baseline : null,
              band: normal ? [normal.low, normal.high] : null,
              labelsFor: {
                value: card.label,
                baseline: reference?.label ?? "",
                band: card.values["normal.label"] ?? "",
              },
              caption: `${countNoun(points.length, noun)}, ${points[0].label} to ${points.at(-1).label}`,
              legend,
              alt: card.sentence,
            }
          : null,
      compact: { legend: false },
    };
  },

  composition(card, measure) {
    const { total, priorTotal } = card.numbers;
    const noun = card.values.noun ?? CARD_WORDS.noun.composition;
    const compare = byRole(card, "compare");
    const segments = (card.detail.segments ?? []).map((segment, index) => ({
      label: segment.label,
      share: segment.shareRounded,
      shareText: segment.shareText,
      valueText: segment.valueText,
      deltaText: segment.deltaText ?? "",
      arrow:
        isNumber(segment.deltaPp) && /[1-9]/.test(segment.deltaText ?? "")
          ? arrowOf(segment.deltaPp)
          : "flat",
      other: segment.other,
      merged: segment.merged,
      index,
    }));
    const comparisons = [];
    if (compare && isNumber(priorTotal) && isNumber(total)) {
      const delta = total - priorTotal;
      const better =
        measure.direction === "lower-better" ? delta < 0 : delta > 0;
      const row = comparisonOf(
        {
          id: compare.id,
          label: compare.label,
          value: priorTotal,
          valueText: formatCardNumber(priorTotal, measure),
          delta,
          deltaText: formatCardNumber(delta, measure, {
            signed: true,
            delta: true,
          }),
          changeText:
            priorTotal === 0
              ? ""
              : formatCardNumber(
                  (delta / Math.abs(priorTotal)) * 100,
                  { unit: "percent" },
                  { signed: true },
                ),
          verdict: delta === 0 ? "level" : better ? "better" : "worse",
        },
        measure,
      );
      if (row) comparisons.push(row);
    }
    const rest = segments.slice(3);
    return {
      headline: headlineOf(card.values.total ?? card.valueText, measure),
      comparisons,
      facts: [],
      notes: [`${countNoun(card.numbers.count, noun)}.`],
      visual:
        segments.length > 0
          ? {
              type: "shares",
              segments,
              changeLabel: compare
                ? `${CARD_DRAW_WORDS.against} ${compare.label}`
                : "",
              alt: `${card.values.list ?? ""}.`,
            }
          : null,
      compact: {
        rows: 3,
        restText:
          rest.length > 0
            ? `${rest.length} ${CARD_DRAW_WORDS.more}: ${formatCardNumber(
                rest.reduce((sum, segment) => sum + segment.share, 0),
                { unit: "percent" },
              )}`
            : "",
      },
    };
  },

  movers(card, measure) {
    const { scale, relative, count } = card.numbers;
    const noun = card.values.noun ?? CARD_WORDS.noun.movers;
    const compare = byRole(card, "compare");
    const good = (change) =>
      change === 0
        ? "neutral"
        : (measure.direction === "lower-better" ? change < 0 : change > 0)
          ? "good"
          : "bad";
    const row = (item) => ({
      label: item.label,
      valueText: formatCardNumber(item.value, measure),
      changeText: item.changeText,
      placesText: item.placesText,
      rank: item.rank,
      arrow: arrowOf(item.change),
      tone: good(item.change),
      word: CARD_WORDS.verdict[
        good(item.change) === "good"
          ? "better"
          : good(item.change) === "bad"
            ? "worse"
            : "level"
      ],
      // The bar's length, as a share of half the track: the scale is ±`scale`.
      length:
        isNumber(scale) && scale > 0
          ? clamp01(Math.abs(item.change) / scale)
          : 0,
    });
    const risers = (card.detail.risers ?? []).map(row);
    const fallers = (card.detail.fallers ?? []).map(row);
    const scaleText = isNumber(scale)
      ? relative
        ? formatCardNumber(scale, { unit: "percent" })
        : formatCardNumber(scale, measure, { delta: true })
      : "";
    return {
      headline: null,
      comparisons: [],
      notes: [
        `${countNoun(count, noun)}${compare ? ` ${CARD_DRAW_WORDS.against} ${compare.label}` : ""}.`,
        ...(scaleText ? [`${CARD_DRAW_WORDS.scale}${scaleText}.`] : []),
      ],
      visual: {
        type: "movers",
        groups: [
          {
            id: "risers",
            label: CARD_DRAW_WORDS.rose,
            empty: CARD_DRAW_WORDS.noneRose,
            rows: risers,
          },
          {
            id: "fallers",
            label: CARD_DRAW_WORDS.fell,
            empty: CARD_DRAW_WORDS.noneFell,
            rows: fallers,
          },
        ],
        scaleText,
        alt: card.sentence,
      },
      compact: { rows: 2, places: false },
    };
  },

  distribution(card, measure) {
    const v = card.values;
    const noun = v.noun ?? CARD_WORDS.noun.distribution;
    const limit = measure.limit;
    const notes = [];
    if (limit && v["over-share"])
      notes.push(
        `${v["over-share"]} ${CARD_DRAW_WORDS.of} ${noun} ${CARD_DRAW_WORDS.past} ${v["limit.label"] || v["limit.value"]}.`,
      );
    const sorted = card.detail.sorted ?? [];
    return {
      headline: headlineOf(v.median ?? card.valueText, measure),
      headlineLabel: `${CARD_DRAW_WORDS.median} ${CARD_DRAW_WORDS.of} ${countNoun(v.count ?? "", noun)}`,
      comparisons: comparisonsOf(card, measure, v.percentile ?? ""),
      facts: [
        { label: CARD_DRAW_WORDS.min, text: v.min ?? "" },
        { label: CARD_DRAW_WORDS.q1, text: v.q1 ?? "" },
        { label: CARD_DRAW_WORDS.q3, text: v.q3 ?? "" },
        {
          label: v.percentile ?? "",
          text: v["percentile-value"] ?? "",
          key: true,
        },
        { label: CARD_DRAW_WORDS.max, text: v.max ?? "" },
      ].filter((fact) => fact.text),
      notes,
      visual:
        sorted.length > 1
          ? {
              type: "box",
              values: sorted,
              limit: limit
                ? {
                    value: limit.value,
                    label: v["limit.label"] || v["limit.value"],
                  }
                : null,
              format: axisFormat(measure),
              alt: card.sentence,
            }
          : null,
      compact: { facts: "key" },
    };
  },

  "ratio-unit"(card) {
    const v = card.values;
    const noun = v.noun ?? CARD_WORDS.noun["ratio-unit"];
    const compare = byRole(card, "compare");
    if (card.kind === "shares") {
      const units = card.detail.units ?? [];
      const outOf = card.numbers.outOf;
      const top = units[0] ?? null;
      return {
        headline: top
          ? {
              text: `${top.count} ${CARD_DRAW_WORDS.in} ${outOf} ${top.label}`,
              number: `${top.count} ${CARD_DRAW_WORDS.in} ${outOf}`,
              unit: top.count === 1 ? singularNoun(top.label) : top.label,
              prefix: "",
            }
          : null,
        comparisons: [],
        facts: units.map((unit) => ({
          label: capital(unit.label),
          text: `${unit.count} ${CARD_DRAW_WORDS.in} ${outOf}`,
          detail: formatCardNumber(unit.share, { unit: "percent" }),
        })),
        notes: [],
        visual:
          units.length > 0 && outOf <= WAFFLE_MAX
            ? {
                type: "waffle",
                total: outOf,
                columns: outOf <= 20 ? outOf : 10,
                data: units.map((unit, index) => ({
                  label: capital(unit.label),
                  value: unit.count,
                  variant: index === 0 ? "solid" : "outline",
                })),
                unitLabel: `${CARD_DRAW_WORDS.oneSquare} ${singularNoun(noun)} ${CARD_DRAW_WORDS.in} ${outOf}`,
                alt: `${v.list ?? ""}.`,
              }
            : null,
        compact: {},
      };
    }
    const fraction = card.numbers.fraction;
    const before = card.numbers.compareFraction;
    const notes = [];
    if (compare && v["compare-fraction"])
      notes.push(
        `${capital(compare.label)}: ${v["compare-fraction"]} (${compare.valueText}).`,
      );
    return {
      headline: fraction
        ? {
            text: `${v.fraction} ${noun}`,
            number: v.fraction ?? "",
            unit: noun,
            prefix: "",
          }
        : headlineOf(card.valueText, {}),
      comparisons: card.baselines
        .map((baseline) => comparisonOf(baseline, { unit: "percent" }))
        .filter(Boolean),
      facts: fraction
        ? [{ label: `${CARD_DRAW_WORDS.of} ${noun}`, text: card.valueText }]
        : [],
      notes,
      visual:
        fraction && fraction.denominator <= WAFFLE_MAX
          ? {
              type: "waffle",
              total: fraction.denominator,
              columns: fraction.denominator <= 20 ? fraction.denominator : 10,
              data: [
                {
                  label: card.label,
                  value: fraction.numerator,
                  variant: "solid",
                },
                {
                  label: `${capital(CARD_DRAW_WORDS.other)} ${noun}`,
                  value: fraction.denominator - fraction.numerator,
                  variant: "outline",
                },
              ],
              unitLabel: `${CARD_DRAW_WORDS.oneSquare} ${singularNoun(noun)} ${CARD_DRAW_WORDS.in} ${fraction.denominator}`,
              alt: `${v.fraction} ${noun}.`,
              before: before ?? null,
            }
          : null,
      compact: {},
    };
  },

  "hero-satellites"(card, measure) {
    const satellites = (card.detail.satellites ?? []).map((item) => ({
      id: item.measure,
      label: item.label,
      valueText: item.valueText,
      status: statusModel(item.status),
      // A satellite's own unit decides how its difference is written.
      comparison: comparisonOf(item.baseline, {
        unit: /%$/.test(item.valueText) ? "percent" : null,
      }),
    }));
    return {
      comparisons: comparisonsOf(card, measure),
      visual:
        satellites.length > 0
          ? {
              type: "satellites",
              label: CARD_DRAW_WORDS.beside,
              satellites,
            }
          : null,
      compact: { stacked: true },
    };
  },
};

/**
 * One card as it is drawn. `measure` is the card's measure of the chart, `view` what
 * `computeCardValues` returned, `chart` the chart (for its options).
 */
export function cardModel(card, measure, view, chart = { options: {} }) {
  const own = (FORMS[card.form] ?? (() => ({})))(card, measure, view, chart);
  const headline =
    own.headline === undefined
      ? card.valueText
        ? headlineOf(card.valueText, measure)
        : null
      : own.headline;
  return {
    id: card.id,
    form: card.form,
    kind: card.kind,
    title: card.title || card.label,
    headline,
    headlineLabel: own.headlineLabel ?? "",
    status: statusModel(card.status),
    comparisons: own.comparisons ?? [],
    facts: own.facts ?? [],
    notes: own.notes ?? [],
    visual: own.visual ?? null,
    compact: own.compact ?? {},
    // The card's sentence is shown only when its author wrote it (`chartCardSheetModel`).
    note: "",
    sentence: card.sentence,
    alt: card.alt,
    unresolved: card.unresolved,
  };
}

/**
 * The sheet of a card chart at a width. A phone stacks every part and leaves out the parts
 * hidden on a phone; a text column puts the narrow cards two to a row and gives every other
 * part the whole row; the full width honours each part's own width. A step (`options.step`)
 * changes only which part is in focus.
 */
export function chartCardSheetModel(chart, options = {}) {
  const width = Object.hasOwn(SHEET_WIDTHS, options.width ?? "")
    ? options.width
    : "full";
  const view = computeCardValues(chart);
  const form = chartForm(chart.form);
  const authored = new Map(chart.parts.map((part) => [part.id, part]));
  const measures = new Map(chart.measures.map((item) => [item.id, item]));
  const slot = (name) => {
    const text = view.text[name];
    return text && text.show !== false && text.text.trim()
      ? { text: text.text, unresolved: text.unresolved }
      : null;
  };
  const parts = [];
  for (const part of view.parts) {
    const source = authored.get(part.id) ?? {};
    if (width === "phone" && source.phone === "hide") continue;
    const named = PART_SPANS[source.width] ?? 12;
    const span =
      width === "phone"
        ? 12
        : width === "column"
          ? named <= 6
            ? 6
            : 12
          : named;
    if (part.kind === "card") {
      const card = cardModel(
        part.card,
        measures.get(part.card.measure) ?? {},
        view,
        chart,
      );
      if (source.sentence) card.note = part.card.sentence;
      parts.push({ id: part.id, kind: "card", span, card });
    } else
      parts.push({
        id: part.id,
        kind: "text",
        span,
        text: part.text,
        unresolved: part.unresolved,
      });
  }
  const filledHeadline = slot("headline");
  // A placement may hide the headline and the subheader there (DG-562, `heading=false`).
  const heading = options.heading !== false;
  const headline = heading ? filledHeadline : null;
  const subheader = heading ? slot("subheader") : null;
  const note = slot("note");
  const description = slot("description");
  const period = [
    view.period.label,
    view.period.asOfText
      ? CARD_WORDS.asOf.replace("{as-of}", view.period.asOfText)
      : "",
  ]
    .filter(Boolean)
    .join(". ")
    .replace(/\.\.$/, ".");
  return {
    width,
    pixelWidth: SHEET_WIDTHS[width],
    form: {
      id: chart.form,
      label: form?.label ?? chart.form,
      asks: form?.asks ?? "",
    },
    name: filledHeadline?.text ?? chart.title,
    headline,
    subheader,
    note,
    source: slot("source"),
    byline: slot("byline"),
    description,
    // DG-562: the data download and the logo, when switched on.
    download: chart.text.download?.show === true,
    logo: chart.text.logo?.show === true,
    period,
    unresolved: [
      ...new Set(
        [headline, subheader, note, description, ...parts]
          .filter(Boolean)
          .flatMap((item) => item.unresolved ?? item.card?.unresolved ?? []),
      ),
    ],
    parts,
    focus: sheetFocus(resolveChartState(chart, options.step).focus, parts),
  };
}
