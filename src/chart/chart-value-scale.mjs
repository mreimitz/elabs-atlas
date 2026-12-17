/**
 * The value axis of a chart, worked out from its numbers. Pure; shared by the chart sheet and the
 * chart blocks written in a document.
 *
 * - `niceScale(low, high)` the axis that holds a span: `{ domain, ticks }`.
 * - `stackDomain(stacks, others)` the range of an axis beside values stacked on each other.
 * - `withoutValueAxis(spec)` a stream's library spec without what stands on a value axis, and
 *   `NO_VALUE_AXIS` the classes that leave the axis itself out.
 */

/** The smallest of 1, 2, 2.5, 5 times a power of ten that is at least `raw`. */
function niceStep(raw) {
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 2, 2.5, 5, 10])
    if (factor * power >= raw * (1 - 1e-9)) return factor * power;
  return 10 * power;
}

/** A number freed of the binary noise a multiplication by a decimal step leaves. */
const clean = (number) => Number(number.toPrecision(12));

/**
 * The value axis that holds `low` to `high`: both ends on a nice step, at most four steps
 * apart where the span allows it. A flat span gets one unit of room on each side.
 */
export function niceScale(low, high) {
  if (!Number.isFinite(low) || !Number.isFinite(high))
    return { domain: [0, 1], ticks: [0, 1] };
  if (low > high) [low, high] = [high, low];
  if (low === high) {
    const room = Math.abs(low) > 0 ? niceStep(Math.abs(low) / 10) : 1;
    low -= room;
    high += room;
  }
  const step = niceStep((high - low) / 4);
  const from = clean(Math.floor(low / step + 1e-9) * step);
  const to = clean(Math.ceil(high / step - 1e-9) * step);
  const ticks = [];
  for (let index = 0; clean(from + index * step) <= to; index += 1)
    ticks.push(clean(from + index * step));
  return { domain: [from, to], ticks };
}

/**
 * The range of the value axis beside stacked areas, always with zero: `stacks` holds the values
 * on each other at each x value, `others` what else stands on the axis (reference lines). The
 * chart library makes that axis for the single values, not for their sums. Positive and negative
 * values are added up apart, which spans every partial sum in any order.
 */
export function stackDomain(stacks, others = []) {
  const number = (value) => typeof value === "number" && Number.isFinite(value);
  let low = 0;
  let high = 0;
  const hold = (value) => {
    low = Math.min(low, value);
    high = Math.max(high, value);
  };
  for (const stack of stacks) {
    const values = stack.filter(number);
    for (const part of [
      values.filter((value) => value < 0),
      values.filter((value) => value > 0),
    ])
      hold(part.reduce((sum, value) => sum + value, 0));
  }
  others.filter(number).forEach(hold);
  return low === high ? [0, 1] : niceScale(low, high).domain;
}

/**
 * DG-557: one stack from a middle line: the first half of its series on the near side of zero, the
 * rest on the far side, as the chart library splits them. Amounts in, places on the axis out.
 */
export const fromMiddle = (amounts) =>
  amounts.map((amount, index) =>
    index < Math.floor(amounts.length / 2) && typeof amount === "number"
      ? -amount
      : amount,
  );

/**
 * A stream shifts its bands at every x value, so no height on it is a value and no axis beside it
 * is right. The chart library always draws one, made for the single values, with its grid lines,
 * and has no setting to leave them out: these classes go on an element around the drawing.
 */
export const NO_VALUE_AXIS =
  "[&_[data-slot=y-axis]]:hidden [&_[data-grid-mode]]:hidden";

/**
 * The library spec of a stream without what is placed by a value: reference lines, value ranges
 * and computed lines. A note stays at its x value but loses the arrow to its point. Every other
 * chart's spec is returned as it is.
 */
export function withoutValueAxis(spec) {
  if (spec.type !== "stream") return spec;
  const { analytics: _analytics, annotations, axes, ...rest } = spec;
  const marks = (annotations ?? [])
    .filter(
      (mark) =>
        !(mark.kind === "line" && mark.y !== undefined) &&
        !(mark.kind === "range" && mark.y1 !== undefined),
    )
    .map((mark) =>
      mark.kind === "text" ? { ...mark, connector: undefined } : mark,
    );
  return {
    ...rest,
    ...(axes?.x ? { axes: { x: axes.x } } : {}),
    ...(marks.length > 0 ? { annotations: marks } : {}),
  };
}
