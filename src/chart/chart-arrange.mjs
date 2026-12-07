/**
 * DG-562: arranging the parts of a drawn chart on the chart itself (docs/chart-format.md,
 * "Arranging"). Pure and React free: where a part can be added or dropped, what that does to the
 * list of parts, the splits a divider snaps to and the height of a row. The controls
 * (chart-editor-arrange.tsx) draw these answers and decide nothing.
 *
 * Rows are not written in a chart: they follow from the part widths in reading order
 * (`partRows`). So every answer here is tried out: the list of parts it would give is laid out
 * again, and it is offered only when the part really lands where the line shows it, every other
 * part stays in its row, and the chart stays within six parts in three rows.
 *
 * A place is `{ kind: "row", row }`, a row of its own above row `row` (below the last row when
 * `row` is the number of rows), or `{ kind: "beside", row, at }`, in row `row` before its part
 * number `at` (at its end when `at` is the number of parts in it).
 *
 * What a landing changes besides the order:
 * - the part keeps its width where it fits, else it takes the nearest width that does;
 * - a part alone in its row makes room for the one that lands beside it;
 * - where a row would draw the next one up into it, a part of it is widened to keep them apart;
 * - a chart left alone in its row, or dropped in a row of its own, takes the full width.
 * A small chart stays small and a large one large; only the divider and the width setting
 * change that. A height belongs to its chart part and moves with it.
 */
import {
  CHART_LIMITS,
  PART_COLUMNS,
  PART_HEIGHTS,
  PART_WIDTHS,
  SMALL_CHART_WIDTHS,
  partRows,
  rowHeight,
} from "../spec/chart-schema.mjs";
import { newPart } from "./chart-edit.mjs";

/** The kinds a plus offers, in the order it lists them. */
export const NEW_PART_KINDS = Object.freeze([
  "figure",
  "text",
  "chart",
  "small-chart",
]);
/** The width a new part starts with: in a row of its own, and beside another part. */
export const NEW_PART_WIDTHS = Object.freeze({
  figure: { row: "quarter", beside: "quarter" },
  text: { row: "full", beside: "third" },
  chart: { row: "full", beside: "half" },
  "small-chart": { row: "third", beside: "third" },
});

const columns = (part) => PART_COLUMNS[part.width];
const sum = (parts) => parts.reduce((total, part) => total + columns(part), 0);
const ids = (parts) => parts.map((part) => part.id).join(" ");
const isSmall = (part) =>
  part.kind === "chart" && SMALL_CHART_WIDTHS.includes(part.width);

/** The widths `part` may take when it lands or makes room: a small chart stays small. */
const landingWidths = (part) =>
  PART_WIDTHS[part.kind].filter(
    (width) => isSmall({ ...part, width }) === isSmall(part),
  );

/** Every place of the parts as they are laid out, in reading order. */
export function places(parts) {
  const rows = partRows(parts);
  const out = [];
  rows.forEach((row, index) => {
    out.push({ kind: "row", row: index });
    for (let at = 0; at <= row.length; at += 1)
      out.push({ kind: "beside", row: index, at });
  });
  out.push({ kind: "row", row: rows.length });
  return out;
}

/**
 * `rows` with the widths that make the format lay them out so: where a row has room for the first
 * part of the next one, a part of that row is widened, the last one first. Null when no width
 * does it.
 */
function heldApart(rows) {
  const out = rows.map((row) => [...row]);
  for (let index = 0; index < out.length; index += 1) {
    const row = out[index];
    if (sum(row) > 12) return null;
    const next = out[index + 1];
    if (!next || sum(row) + columns(next[0]) > 12) continue;
    const free = 12 - sum(row);
    const widened = row.flatMap((part, at) => {
      const width = landingWidths(part).find((name) => {
        const more = PART_COLUMNS[name] - columns(part);
        return more > 0 && more <= free && free - more < columns(next[0]);
      });
      return width ? [{ at, width }] : [];
    });
    const last = widened.at(-1);
    if (!last) return null;
    row[last.at] = { ...row[last.at], width: last.width };
  }
  return out;
}

/**
 * The parts with `part` landed at `place`: a part of the list moves, a new one is added. Null
 * when it cannot land there, or when it is there already.
 */
export function landPart(parts, place, part) {
  const rows = partRows(parts);
  const others = (list) => list.filter((item) => item.id !== part.id);
  if (others(parts).length + 1 > CHART_LIMITS.parts) return null;
  const beside = place.kind === "beside";
  const target = beside ? others(rows[place.row] ?? []) : [];
  if (beside && target.length === 0) return null;

  /** The rows this place asks for, with the part at `width`. */
  const asked = (width) => {
    const landed = { ...part, width };
    const out = [];
    rows.forEach((row, index) => {
      const rest = others(row);
      if (index === place.row && !beside) out.push([landed]);
      if (index === place.row && beside) {
        // A part alone in its row makes room.
        const room = 12 - PART_COLUMNS[width];
        const [only] = rest;
        if (rest.length === 1 && columns(only) > room) {
          const narrower = landingWidths(only).findLast(
            (name) => PART_COLUMNS[name] <= room,
          );
          if (narrower) rest[0] = { ...only, width: narrower };
        }
        rest.splice(others(row.slice(0, place.at)).length, 0, landed);
      } else if (rest.length === 1 && rest.length < row.length) {
        // The chart the part leaves alone in its row takes the full width again.
        const [only] = rest;
        if (only.kind === "chart" && !isSmall(only))
          rest[0] = { ...only, width: "full" };
      }
      if (rest.length > 0) out.push(rest);
    });
    if (!beside && place.row >= rows.length) out.push([landed]);
    return out;
  };

  // A large chart in a row of its own has the full width; every other part stays near its own.
  const own =
    part.kind === "chart" && !isSmall(part) && !beside ? 12 : columns(part);
  const options = landingWidths(part)
    .sort((a, b) => {
      const [from, to] = [PART_COLUMNS[a], PART_COLUMNS[b]];
      return (
        Math.abs(from - own) - Math.abs(to - own) ||
        (beside ? from - to : to - from)
      );
    })
    .map(asked);
  const layout = (list) => list.map(ids).join("|");
  if (layout(options[0]) === layout(rows)) return null;
  if (options[0].length > CHART_LIMITS.partRows) return null;
  // The part's own width gives way first; a part of another row is widened only when none does.
  const found =
    options.find((list) => layout(partRows(list.flat())) === layout(list)) ??
    options.map(heldApart).find(Boolean);
  return found ? found.flat() : null;
}

/** The places the part `id` can be moved to, in reading order; never where it is. */
export function movePlaces(parts, id) {
  const part = parts.find((item) => item.id === id);
  if (!part) return [];
  return places(parts).filter((place) => landPart(parts, place, part) !== null);
}

/** Where a place stands in reading order. */
const order = (place) =>
  place.row * 100 + (place.kind === "row" ? 0 : 1 + place.at);

/**
 * The next place earlier (`by` -1) or later (1) than `from`, or than where the part is when
 * `from` is null; null when there is none.
 */
export function stepPlace(parts, id, from, by) {
  const rows = partRows(parts);
  const row = rows.findIndex((items) => items.some((item) => item.id === id));
  if (row < 0) return null;
  const at = rows[row].findIndex((item) => item.id === id);
  // Between the places before and after the part, both of which leave it where it is.
  const now = from ? order(from) : order({ kind: "beside", row, at }) + 0.5;
  const offered = movePlaces(parts, id);
  return (
    (by < 0
      ? offered.findLast((place) => order(place) < now)
      : offered.find((place) => order(place) > now)) ?? null
  );
}

/** How far outside the parts, in pixels, a drop still counts. */
const DROP_MARGIN = 48;

/** The line of a place: its two ends, half a gap outside the parts it stands between. */
function placeLine(place, boxes, gap) {
  const row = boxes[place.row];
  if (place.kind === "row") {
    const above = boxes[place.row - 1];
    const left = Math.min(...boxes.map((item) => item.left));
    const right = Math.max(...boxes.map((item) => item.right));
    const y = row ? row.top - gap.row / 2 : above.bottom + gap.row / 2;
    return { left, right, top: y, bottom: y };
  }
  const next = row.parts[place.at];
  const x = next
    ? next.left - gap.column / 2
    : row.parts.at(-1).right + gap.column / 2;
  return { left: x, right: x, top: row.top, bottom: row.bottom };
}

const outside = (value, low, high) => Math.max(low - value, 0, value - high);

/**
 * The offered place a pointer is nearest to, or null over the part itself and away from the
 * chart. `boxes` are the rows as drawn: `{ left, right, top, bottom, parts: [{ id, left, right }] }`.
 */
export function placeAt(
  offered,
  boxes,
  point,
  id,
  gap = { row: 22, column: 24 },
) {
  const away = (box) =>
    Math.hypot(
      outside(point.x, box.left, box.right),
      outside(point.y, box.top, box.bottom),
    );
  if (boxes.every((row) => away(row) > DROP_MARGIN)) return null;
  for (const row of boxes)
    for (const part of row.parts)
      if (part.id === id && away({ ...row, ...part }) === 0) return null;
  let best = null;
  let least = Infinity;
  for (const place of offered) {
    const distance = away(placeLine(place, boxes, gap));
    if (distance < least) [best, least] = [place, distance];
  }
  return best;
}

/**
 * Where a plus stands and which kinds it can add there: above, between and below the rows, and
 * at the end of a row. A place that takes no kind is left out.
 */
export function addPlaces(chart) {
  if (chart.parts.length >= CHART_LIMITS.parts) return [];
  const rows = partRows(chart.parts);
  return places(chart.parts)
    .filter(
      (place) => place.kind === "row" || place.at === rows[place.row].length,
    )
    .map((place) => ({
      place,
      kinds: NEW_PART_KINDS.filter((kind) => addedParts(chart, place, kind)),
    }))
    .filter((item) => item.kinds.length > 0);
}

/** The parts with a new one of `kind` at `place`, and its ID; null when it cannot land there. */
export function addedParts(chart, place, kind) {
  const part = newPart(chart, kind, NEW_PART_WIDTHS[kind][place.kind]);
  const parts = landPart(chart.parts, place, part);
  return parts && { parts, id: part.id };
}

/** Why no part can be added anywhere, in plain words; null while a plus is offered. */
export function addRefusal(chart) {
  if (chart.parts.length >= CHART_LIMITS.parts)
    return "A chart holds at most six parts. Remove one to add another, or place several charts in a document.";
  return addPlaces(chart).length > 0
    ? null
    : "The three rows of this chart are full. Make a part narrower or remove one to add another.";
}

/**
 * The splits of the part `id` and the one after it in its row, narrowest left part first. A pair
 * that fills its row keeps filling it; in a row with room left, the second part takes the width
 * that comes nearest to the pair's width. Every other part stays in its row. Empty when the part
 * is the last of its row.
 */
export function splits(parts, id) {
  const rows = partRows(parts);
  const row = rows.find((items) => items.some((item) => item.id === id)) ?? [];
  const at = row.findIndex((item) => item.id === id);
  const [left, right] = [row[at], row[at + 1]];
  if (!left || !right) return [];
  const total = columns(left) + columns(right);
  const room = 12 - (sum(row) - total);
  const before = rows.map(ids).join("|");
  const out = [];
  for (const first of PART_WIDTHS[left.kind]) {
    const fitting = PART_WIDTHS[right.kind]
      .map((width) => ({
        width,
        both: PART_COLUMNS[first] + PART_COLUMNS[width],
      }))
      .filter(({ both }) => (total === room ? both === total : both <= room))
      .sort(
        (a, b) =>
          Math.abs(a.both - total) - Math.abs(b.both - total) ||
          b.both - a.both,
      );
    const split = fitting.find(
      ({ width }) =>
        partRows(splitParts(parts, id, { left: first, right: width }))
          .map(ids)
          .join("|") === before,
    );
    if (split) out.push({ left: first, right: split.width });
  }
  return out;
}

/** The parts with the pair that starts at the part `id` split as given. */
export function splitParts(parts, id, split) {
  const at = parts.findIndex((part) => part.id === id);
  return parts.map((part, index) =>
    index === at
      ? { ...part, width: split.left }
      : index === at + 1
        ? { ...part, width: split.right }
        : part,
  );
}

/** The split nearest to a left part `wanted` columns wide (a fraction, where the pointer is). */
export function snapSplit(offered, wanted) {
  let best = offered[0];
  for (const split of offered)
    if (
      Math.abs(PART_COLUMNS[split.left] - wanted) <
      Math.abs(PART_COLUMNS[best.left] - wanted)
    )
      best = split;
  return best;
}

/**
 * The parts with the row that holds the part `id` at `height`: each of its chart parts has it.
 * Medium is what a chart without a height has, so it is not written.
 */
export function heightParts(parts, id, height) {
  const row =
    partRows(parts).find((items) => items.some((item) => item.id === id)) ?? [];
  return parts.map((part) => {
    if (part.kind !== "chart" || !row.includes(part)) return part;
    const { height: _was, ...plain } = part;
    return height === "medium" ? plain : { ...plain, height };
  });
}

/** The height `steps` (a fraction, as far as the pointer went) taller than `from`, snapped. */
export function snapHeight(from, steps) {
  const at = PART_HEIGHTS.indexOf(from) + Math.round(steps);
  return PART_HEIGHTS[Math.max(0, Math.min(PART_HEIGHTS.length - 1, at))];
}

export { partRows, rowHeight };
