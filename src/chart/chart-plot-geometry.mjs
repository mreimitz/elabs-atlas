/**
 * DG-556: from pixels to the chart's own values and back, for editing on the chart. React-free.
 *
 * A drawing reports where it put its values (a `PlotGeometry`); a pointer on it becomes a date, a
 * number, a name or a point of a series, never a pixel. What a drag writes is therefore true at
 * every width the chart is drawn in.
 *
 * Everything here is in the plot's own pixels: 0,0 is the plot's upper left corner. `along` is
 * the axis of the x values (across the plot, or down it for lying bars), `value` the other one.
 */

const DAY = 86_400_000;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** A date cell (`2026`, `2026-01`, `2026-01-31`) as a day number; NaN when it is none. */
function dayOf(text) {
  const [year, month = "1", day = "1"] = String(text).split("-");
  return Date.UTC(Number(year), Number(month) - 1, Number(day)) / DAY;
}
const dayText = (day) =>
  new Date(Math.round(day) * DAY).toISOString().slice(0, 10);

/** The number of the position nearest to `px`; -1 without one. */
export function nearestIndex(positions, px) {
  let best = -1;
  positions.forEach((position, index) => {
    if (!Number.isFinite(position)) return;
    if (
      best < 0 ||
      Math.abs(position - px) < Math.abs(positions[best] - px) - 1e-9
    )
      best = index;
  });
  return best;
}

/** How long each axis is, in pixels. */
const lengths = (geometry) =>
  geometry.lying
    ? { along: geometry.height, value: geometry.width }
    : { along: geometry.width, value: geometry.height };

/** A point of the plot as its place along the x values and along the value axis. */
export const axesOf = (geometry, point) =>
  geometry.lying
    ? { along: point.y, value: point.x }
    : { along: point.x, value: point.y };

// ------------------------------------------------------------------ the value axis

const bent = (geometry, value) =>
  geometry.value.scale === "log"
    ? Math.log(value)
    : geometry.value.scale === "sqrt"
      ? Math.sign(value) * Math.sqrt(Math.abs(value))
      : value;
const straight = (geometry, value) =>
  geometry.value.scale === "log"
    ? Math.exp(value)
    : geometry.value.scale === "sqrt"
      ? Math.sign(value) * value * value
      : value;

/** Where a value stands on the value axis, in pixels; null without such an axis. */
export function pixelOfValue(geometry, value) {
  if (!geometry.value) return null;
  const { low, high } = geometry.value;
  const from = bent(geometry, low.value);
  const share =
    (bent(geometry, value) - from) / (bent(geometry, high.value) - from);
  const px = low.px + share * (high.px - low.px);
  return Number.isFinite(px) ? px : null;
}

function rawValueAt(geometry, px) {
  const { low, high } = geometry.value;
  const from = bent(geometry, low.value);
  const share = (px - low.px) / (high.px - low.px);
  return straight(geometry, from + share * (bent(geometry, high.value) - from));
}

/**
 * A number rounded so that an axis spanning `span` has at least about 20 places to drag to: whole
 * units on a wide axis, decimals on a narrow one. `fine` gives ten times as many.
 */
export function roundToSpan(value, span, fine = false) {
  const decimals = clamp(
    Math.ceil((fine ? 2.3 : 1.3) - Math.log10(Math.abs(span) || 1) - 1e-9),
    0,
    8,
  );
  // Never a negative zero: it would be written as such.
  return Number(value.toFixed(decimals)) + 0;
}

/** The value under a pixel of the value axis, rounded and inside the plot. */
export function valueAtPixel(geometry, px, fine = false) {
  if (!geometry.value) return null;
  const end = lengths(geometry).value;
  const ends = [rawValueAt(geometry, 0), rawValueAt(geometry, end)];
  const value = clamp(
    rawValueAt(geometry, px),
    Math.min(...ends),
    Math.max(...ends),
  );
  return Number.isFinite(value)
    ? roundToSpan(value, ends[0] - ends[1], fine)
    : null;
}

// ------------------------------------------------------------------ the x values

const ranked = (type, value) =>
  type === "date" ? dayOf(value) : type === "number" ? Number(value) : NaN;

/** DG-563: the x value of the data nearest a pixel, as the data writes it; null without one. */
export function dataXAtPixel(geometry, px) {
  const near = nearestIndex(geometry.positions, px);
  return near < 0 ? null : geometry.values[near];
}

/** The x value under a pixel: any date or number between the ends, else the nearest name. */
export function xAtPixel(geometry, px) {
  const { type, values, positions } = geometry;
  const near = nearestIndex(positions, px);
  if (near < 0) return null;
  const last = values.length - 1;
  const from = ranked(type, values[0]);
  const to = ranked(type, values[last]);
  // Beside a band the values between two names mean nothing.
  if (geometry.band > 0 || !(to !== from) || !Number.isFinite(to - from))
    return values[near];
  const share = clamp(
    (px - positions[0]) / (positions[last] - positions[0]),
    0,
    1,
  );
  const value = from + share * (to - from);
  return type === "date" ? dayText(value) : roundToSpan(value, to - from, true);
}

/** Where an x value stands, in pixels: a value of the data, or a date or number between two. */
export function pixelOfX(geometry, x) {
  const { type, values, positions } = geometry;
  const index = values.findIndex((value) => String(value) === String(x));
  if (index >= 0)
    return Number.isFinite(positions[index]) ? positions[index] : null;
  const last = values.length - 1;
  const from = ranked(type, values[0]);
  const share = (ranked(type, x) - from) / (ranked(type, values[last]) - from);
  const px = positions[0] + share * (positions[last] - positions[0]);
  return Number.isFinite(px) && geometry.band === 0 ? px : null;
}

// ------------------------------------------------------------------ the series' lines

/** How far a point is from a line through points (null: a gap). */
function distanceTo(line, point) {
  let best = Infinity;
  line.forEach((to, at) => {
    if (!to) return;
    const from = line[at - 1] ?? to;
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = dx * dx + dy * dy;
    const share =
      length === 0
        ? 0
        : clamp(
            ((point.x - from[0]) * dx + (point.y - from[1]) * dy) / length,
            0,
            1,
          );
    best = Math.min(
      best,
      Math.hypot(
        from[0] + share * dx - point.x,
        from[1] + share * dy - point.y,
      ),
    );
  });
  return best;
}

/** The series whose line is nearest to a point, within `reach` pixels; null without one. */
export function seriesAt(geometry, point, reach = Infinity) {
  let best = null;
  let near = reach;
  for (const series of geometry.series) {
    const distance = distanceTo(series.line, point);
    if (distance <= near) {
      near = distance;
      best = series.key;
    }
  }
  return best;
}

/** The end of a series' line, for its name beside it; null without a value. */
export const seriesEnd = (geometry, key) =>
  geometry.series
    .find((series) => series.key === key)
    ?.line.findLast((point) => point !== null) ?? null;

/** The point of the data nearest to a pointer: first its x value, then the series there. */
export function pointAt(geometry, point) {
  const { along, value } = axesOf(geometry, point);
  const filled = geometry.positions.map((position, index) =>
    geometry.series.some((series) => series.line[index]) ? position : NaN,
  );
  const index = nearestIndex(filled, along);
  if (index < 0) return null;
  let best = null;
  for (const series of geometry.series) {
    const at = series.line[index];
    if (!at) continue;
    const distance = Math.abs(at[1] - value);
    if (!best || distance < best.distance) best = { distance, key: series.key };
  }
  return best && { x: geometry.values[index], series: best.key };
}

// ------------------------------------------------------------------ the marks

/** Where a range lies: the two edges in pixels along its axis, in the order `from`, `to`. */
export function rangeEdges(geometry, range) {
  if (range.axis === "y") {
    const from = pixelOfValue(geometry, Number(range.from));
    const to = pixelOfValue(geometry, Number(range.to));
    return from === null || to === null ? null : { from, to };
  }
  const from = pixelOfX(geometry, range.from);
  const to = pixelOfX(geometry, range.to);
  if (from === null || to === null) return null;
  // A band is covered whole, whichever end comes first.
  const half = (geometry.band / 2) * (from <= to ? 1 : -1);
  return { from: from - half, to: to + half };
}

/** Whether the edges of a mark on this axis stand across the plot (else they run along it). */
export const standsUpright = (geometry, axis) =>
  (axis === "x") !== geometry.lying;

/** DG-563: half the width of a target's tick that can be taken hold of, at least. */
const TICK_REACH = 7;

/** The box a mark takes in the plot; null when the drawing cannot place it. */
export function markBox(geometry, mark) {
  const { width, height } = geometry;
  if (mark.kind === "reference-line") {
    const at = pixelOfValue(geometry, mark.value);
    if (at === null) return null;
    return geometry.lying
      ? { left: at, right: at, top: 0, bottom: height }
      : { left: 0, right: width, top: at, bottom: at };
  }
  // DG-563: one tick of a target, as wide as the tick is drawn.
  if (mark.kind === "target") {
    const along = pixelOfX(geometry, mark.x);
    const at = pixelOfValue(geometry, mark.value);
    if (along === null || at === null) return null;
    const half = Math.max(TICK_REACH, geometry.band / 4);
    return geometry.lying
      ? { left: at, right: at, top: along - half, bottom: along + half }
      : { left: along - half, right: along + half, top: at, bottom: at };
  }
  if (mark.kind !== "range") return null;
  const edges = rangeEdges(geometry, mark);
  if (!edges) return null;
  const low = Math.min(edges.from, edges.to);
  const high = Math.max(edges.from, edges.to);
  return standsUpright(geometry, mark.axis)
    ? { left: low, right: high, top: 0, bottom: height }
    : { left: 0, right: width, top: low, bottom: high };
}

/** The range a point lies in: the smallest one, when several lie over each other. */
export function rangeAt(geometry, ranges, point) {
  let best = null;
  for (const range of ranges) {
    const box = markBox(geometry, { ...range, kind: "range" });
    if (
      !box ||
      point.x < box.left ||
      point.x > box.right ||
      point.y < box.top ||
      point.y > box.bottom
    )
      continue;
    const area = (box.right - box.left) * (box.bottom - box.top);
    if (!best || area < best.area) best = { area, id: range.id };
  }
  return best?.id ?? null;
}

/**
 * What a drag writes: the fields of the mark after its `part` was moved so that it stands at
 * `point`, or null when that is no place for it. `part` is `value` (a reference line), `from` or
 * `to` (an edge of a range), `point` (what a note points at), `text` (the middle of its text) or
 * `tick` (one tick of a target: its row's cell).
 */
export function dragPatch(geometry, mark, part, point) {
  const { along, value } = axesOf(geometry, point);
  if (part === "value") {
    const next = valueAtPixel(geometry, value);
    return next === null ? null : { value: next };
  }
  // DG-563: a target's tick moves along the value axis and sets its row's cell.
  if (part === "tick") {
    const next = valueAtPixel(geometry, value);
    return next === null || mark.kind !== "target"
      ? null
      : { row: mark.row, value: next };
  }
  if (part === "text") {
    const x = xAtPixel(geometry, along);
    const y = valueAtPixel(geometry, value, true);
    return x === null || y === null ? null : { textAt: { x, y } };
  }
  if (part === "point") {
    const at = pointAt(geometry, point);
    return at && { at };
  }
  const other = part === "from" ? "to" : "from";
  if (mark.axis === "y") {
    const next = valueAtPixel(geometry, value);
    // A range without a height is not seen and not found again.
    return next === null || next === Number(mark[other])
      ? null
      : { [part]: next };
  }
  const edges = rangeEdges(geometry, mark);
  const start = pixelOfX(geometry, mark.from);
  const end = pixelOfX(geometry, mark.to);
  if (!edges || start === null || end === null) return null;
  // The edge of a band is half a band away from the value it stands for.
  const centre = along - (edges[part] - (part === "from" ? start : end));
  const index = nearestIndex(geometry.positions, centre);
  const fixed = geometry.values.findIndex(
    (item) => String(item) === String(mark[other]),
  );
  if (index < 0) return null;
  // The edges never pass each other; between two points a range keeps a width.
  const least = geometry.band > 0 ? 0 : 1;
  if (fixed >= 0 && (part === "from" ? fixed - index : index - fixed) < least)
    return null;
  return { [part]: geometry.values[index] };
}

/** The fields of a new mark added where the pointer is. */
export function markFieldsAt(geometry, kind, point) {
  const { along, value } = axesOf(geometry, point);
  if (kind === "reference-line") {
    const at = valueAtPixel(geometry, value);
    return at === null ? null : { value: at };
  }
  if (kind === "note") {
    const at = pointAt(geometry, point);
    return at && { at };
  }
  const index = nearestIndex(geometry.positions, along);
  if (index < 0) return null;
  const last = geometry.values.length - 1;
  if (geometry.band > 0)
    return {
      axis: "x",
      from: geometry.values[index],
      to: geometry.values[index],
    };
  if (last < 1) return null;
  const from = Math.min(index, last - 1);
  return {
    axis: "x",
    from: geometry.values[from],
    to: geometry.values[from + 1],
  };
}

// ------------------------------------------------------------------ the text of a note

/** The size of a note's text, estimated from its characters as the other labels are. */
const NOTE = Object.freeze({ char: 5.8, line: 13, ring: 5, number: 8 });

/** A text broken into lines of at most `chars` characters, `max` lines at most. */
export function wrapText(text, chars, max) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && `${line} ${word}`.length > chars) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max - 1), `${lines[max - 1]}…`];
}

const longest = (lines) => Math.max(1, ...lines.map((line) => line.length));

/**
 * Where a note's text stands. `point` is what it points at, `middle` the authored middle of its
 * text (null: the automatic place over or under the point). The text stays inside the plot; one
 * that stands away from its point gets a line to it.
 */
export function notePlace(text, point, middle, width, height) {
  if (!middle) {
    const right = point.x > width * 0.55;
    const room = Math.max(60, right ? point.x : width - point.x);
    const lines = wrapText(text, Math.floor(room / NOTE.char), 3);
    // Over the point where there is room, else under it.
    const over = point.y - 10 - lines.length * NOTE.line > 0;
    const first = over
      ? point.y - 10 - (lines.length - 1) * NOTE.line
      : point.y + 20;
    const x = right ? point.x + 4 : point.x - 4;
    const wide = longest(lines) * NOTE.char;
    return {
      lines,
      anchor: right ? "end" : "start",
      x,
      first,
      box: {
        left: right ? x - wide : x,
        right: right ? x : x + wide,
        top: first - 10,
        bottom: first + (lines.length - 1) * NOTE.line + 3,
      },
      connector: null,
    };
  }
  const room = clamp(width * 0.4, 60, 220);
  const lines = wrapText(text, Math.floor(room / NOTE.char), 4);
  const wide = Math.min(width, longest(lines) * NOTE.char);
  const tall = lines.length * NOTE.line;
  const cx = clamp(middle.x, wide / 2, Math.max(wide / 2, width - wide / 2));
  const cy = clamp(middle.y, tall / 2, Math.max(tall / 2, height - tall / 2));
  const box = {
    left: cx - wide / 2,
    right: cx + wide / 2,
    top: cy - tall / 2,
    bottom: cy + tall / 2,
  };
  // The lines begin at the side the note points to.
  const right = cx < point.x;
  const from = {
    x: clamp(point.x, box.left, box.right),
    y: clamp(point.y, box.top, box.bottom),
  };
  const away = Math.hypot(from.x - point.x, from.y - point.y);
  const share = away > 0 ? NOTE.ring / away : 0;
  return {
    lines,
    anchor: right ? "end" : "start",
    x: right ? box.right : box.left,
    first: box.top + 10,
    box,
    connector:
      away > NOTE.ring + 4
        ? {
            x1: from.x,
            y1: from.y,
            x2: point.x + (from.x - point.x) * share,
            y2: point.y + (from.y - point.y) * share,
          }
        : null,
  };
}
