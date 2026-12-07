export const WHITEBOARD_TIDY_GAP = 16;
export const WHITEBOARD_CONNECTED_GAP = 48;

const round = (value) => Math.round(value * 100) / 100 || 0;
const compareIds = (a, b) => (a.id < b.id ? -1 : Number(a.id > b.id));
const byPosition = (axis, cross) => (a, b) =>
  a.box[axis] - b.box[axis] || a.box[cross] - b.box[cross] || compareIds(a, b);

function prepare(items) {
  return {
    movable: items.filter((item) => !item.locked),
    result: {
      boxes: new Map(),
      lockedIds: items
        .filter((item) => item.locked)
        .map(({ id }) => id)
        .sort(),
    },
  };
}

const ALIGNMENTS = {
  left: ["x", "w", 0],
  centre: ["x", "w", 0.5],
  right: ["x", "w", 1],
  top: ["y", "h", 0],
  middle: ["y", "h", 0.5],
  bottom: ["y", "h", 1],
};

export function alignWhiteboardBoxes(items, alignment) {
  if (!Object.hasOwn(ALIGNMENTS, alignment))
    throw new TypeError(`Unknown alignment: ${String(alignment)}`);
  const { movable, result } = prepare(items);
  if (movable.length < 2) return result;
  const [axis, size, weight] = ALIGNMENTS[alignment];
  const low = Math.min(...movable.map(({ box }) => box[axis]));
  const high = Math.max(...movable.map(({ box }) => box[axis] + box[size]));
  for (const { id, box } of movable)
    result.boxes.set(id, {
      ...box,
      [axis]: round(low + (high - low - box[size]) * weight),
    });
  return result;
}

/** Space between edges is uniform to storage precision, with the outer items fixed. */
export function distributeWhiteboardBoxes(items, direction) {
  if (direction !== "horizontal" && direction !== "vertical")
    throw new TypeError(`Unknown distribution direction: ${String(direction)}`);
  const { movable, result } = prepare(items);
  if (movable.length < 3) return result;
  const [axis, size, cross] =
    direction === "horizontal" ? ["x", "w", "y"] : ["y", "h", "x"];
  movable.sort(byPosition(axis, cross));
  const first = movable[0].box;
  const last = movable.at(-1).box;
  const totalSize = movable.reduce((sum, { box }) => sum + box[size], 0);
  const gap =
    (last[axis] + last[size] - first[axis] - totalSize) / (movable.length - 1);
  let position = first[axis];
  for (const [index, { id, box }] of movable.entries()) {
    const end = index === movable.length - 1;
    result.boxes.set(id, { ...box, [axis]: end ? box[axis] : round(position) });
    position += box[size] + gap;
  }
  return result;
}

function offsets(sizes, origin, gap) {
  let position = origin;
  return sizes.map((size) => {
    const start = position;
    position += size + gap;
    return start;
  });
}

function gridReadingOrder(items) {
  const ordered = items.sort(byPosition("y", "x"));
  const rows = [];
  for (const item of ordered) {
    const current = rows.at(-1);
    const first = current?.[0].box;
    if (!first || item.box.y + item.box.h / 2 > first.y + first.h)
      rows.push([item]);
    else current.push(item);
  }
  return rows.flatMap((row) => row.sort(byPosition("x", "y")));
}

/** Compute the same boxes for preview and apply; locked boxes are omitted from both. */
export function tidyWhiteboardBoxes(
  items,
  layout,
  { gap = WHITEBOARD_TIDY_GAP, columns } = {},
) {
  const { movable, result } = prepare(items);
  if (movable.length < 2) return result;
  const left = Math.min(...movable.map(({ box }) => box.x));
  const top = Math.min(...movable.map(({ box }) => box.y));
  const spacing = Number.isFinite(gap)
    ? Math.max(0, round(gap))
    : WHITEBOARD_TIDY_GAP;
  const columnCount =
    layout === "row"
      ? movable.length
      : layout === "column"
        ? 1
        : Math.max(
            1,
            Math.min(
              movable.length,
              Number.isFinite(columns)
                ? Math.floor(columns)
                : Math.ceil(Math.sqrt(movable.length)),
            ),
          );
  const ordered =
    layout === "grid"
      ? gridReadingOrder(movable)
      : movable.sort(
          layout === "row" ? byPosition("x", "y") : byPosition("y", "x"),
        );
  const widths = Array(columnCount).fill(0);
  const heights = Array(Math.ceil(movable.length / columnCount)).fill(0);
  for (const [index, { box }] of ordered.entries()) {
    const col = index % columnCount;
    const row = Math.floor(index / columnCount);
    widths[col] = Math.max(widths[col], box.w);
    heights[row] = Math.max(heights[row], box.h);
  }
  const xs = offsets(widths, left, spacing);
  const ys = offsets(heights, top, spacing);
  for (const [index, { id, box }] of ordered.entries())
    result.boxes.set(id, {
      ...box,
      x: round(xs[index % columnCount]),
      y: round(ys[Math.floor(index / columnCount)]),
    });
  return result;
}

const DIRECTIONS = {
  left: ["x", "w", -1, "left", "right"],
  right: ["x", "w", 1, "right", "left"],
  up: ["y", "h", -1, "top", "bottom"],
  down: ["y", "h", 1, "bottom", "top"],
};

export function layoutConnectedItem(source, newId, direction) {
  if (!Object.hasOwn(DIRECTIONS, direction))
    throw new TypeError(
      `Unknown connected-item direction: ${String(direction)}`,
    );
  const [axis, size, sign, from, to] = DIRECTIONS[direction];
  return {
    box: {
      ...source.box,
      [axis]: round(
        source.box[axis] + sign * (source.box[size] + WHITEBOARD_CONNECTED_GAP),
      ),
    },
    from: { object: source.id, anchor: from },
    to: { object: newId, anchor: to },
  };
}
