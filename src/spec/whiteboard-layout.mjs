/**
 * DG-538: where the cells of a whiteboard layout are. The one calculation that hit testing,
 * connector ends, drawing and focus read, in the browser and on the server. Pure, React free and
 * without imports (the source reader imports it).
 *
 * A layout gives its geometry in one of two ways, never both (whiteboard-source.mjs refuses a mix):
 * - Tracks: `columns` and `rows` list track sizes, `gap` is the space between tracks, and a cell
 *   names its `column` and `row` (from 1) with optional `columnSpan` and `rowSpan`. The space left
 *   after the gaps is shared among the tracks in proportion to their sizes, so resizing a layout
 *   changes its box only. The preset `card` keeps its top `LAYOUT_TITLE_BAND` units for its title.
 * - Cell boxes: every cell gives its own `box`, relative to the layout's box.
 * A normalized board carries every cell's relative `box` either way.
 */

/** The layout presets, in the Layout menu's order. */
export const LAYOUT_PRESETS = Object.freeze([
  "grid",
  "bento",
  "card",
  "card-grid",
]);
/** The size a preset is placed at, in board units. */
export const LAYOUT_SIZE = Object.freeze({ w: 720, h: 480 });
/** The space between tracks where the source gives none. */
export const LAYOUT_GAP = 16;
/** The smallest track an edit leaves, in board units. */
export const MIN_TRACK = 48;
/** The space between a cell's edge and the content placed in it. */
export const CELL_INSET = 8;
/** The height a `card` keeps above its cell for its title. */
export const LAYOUT_TITLE_BAND = 32;

const r2 = (v) => Math.round(v * 100) / 100 + 0;

/** Whether a layout (plain or normalized) gives its geometry by tracks. */
export const hasTracks = (layout) =>
  layout?.columns !== undefined || layout?.rows !== undefined;

const headOf = (layout) => (layout.layout === "card" ? LAYOUT_TITLE_BAND : 0);

/** Where each track of `sizes` starts and ends within `length`, from `from`. */
function spread(sizes, length, gap, from) {
  const room = length - gap * (sizes.length - 1);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  let before = 0;
  return sizes.map((size, i) => {
    const start = r2(from + (room * before) / total + gap * i);
    before += size;
    return { start, end: r2(from + (room * before) / total + gap * i) };
  });
}

/**
 * The tracks of a layout as `{ columns, rows }`, each a list of `{ start, end }` relative to the
 * layout's box; null for a layout that gives cell boxes.
 */
export function layoutTracks(layout) {
  if (!hasTracks(layout)) return null;
  const gap = layout.gap ?? LAYOUT_GAP;
  const head = headOf(layout);
  return {
    columns: spread(layout.columns, layout.box.w, gap, 0),
    rows: spread(layout.rows, layout.box.h - head, gap, head),
  };
}

/** The smallest box that leaves every track of `layout` at least `min` units. */
export function smallestLayout(layout, min = MIN_TRACK) {
  const gap = layout.gap ?? LAYOUT_GAP;
  const need = (sizes) =>
    (min * sizes.reduce((sum, size) => sum + size, 0)) / Math.min(...sizes) +
    gap * (sizes.length - 1);
  const up = (v) => Math.ceil(Math.round(v * 1e4) / 100) / 100;
  return {
    w: up(need(layout.columns)),
    h: up(need(layout.rows) + headOf(layout)),
  };
}

/** Every cell's box relative to the layout's box, in the order of `cells`. */
export function relativeCellBoxes(layout) {
  const tracks = layoutTracks(layout);
  if (!tracks) return layout.cells.map((cell) => ({ ...cell.box }));
  return layout.cells.map((cell) => {
    const first = tracks.columns[cell.column - 1];
    const last = tracks.columns[cell.column + (cell.columnSpan ?? 1) - 2];
    const top = tracks.rows[cell.row - 1];
    const bottom = tracks.rows[cell.row + (cell.rowSpan ?? 1) - 2];
    return {
      x: first.start,
      y: top.start,
      w: r2(last.end - first.start),
      h: r2(bottom.end - top.start),
    };
  });
}

/** Every cell of a layout on the board: `{ id, box }` in board units, in the order of `cells`. */
export function layoutCells(layout) {
  const boxes = relativeCellBoxes(layout);
  return layout.cells.map((cell, i) => ({
    id: cell.id,
    box: {
      x: r2(layout.box.x + boxes[i].x),
      y: r2(layout.box.y + boxes[i].y),
      w: boxes[i].w,
      h: boxes[i].h,
    },
  }));
}

/** The cell `id` of a layout on the board, or null. */
export const cellBounds = (layout, id) =>
  layoutCells(layout).find((cell) => cell.id === id)?.box ?? null;

/** The ID of the cell at `point` (edges inclusive, the later cell on a shared edge), or null. */
export function cellAt(layout, point) {
  const cells = layoutCells(layout);
  for (let i = cells.length - 1; i >= 0; i--) {
    const { id, box } = cells[i];
    if (
      point.x >= box.x &&
      point.x <= r2(box.x + box.w) &&
      point.y >= box.y &&
      point.y <= r2(box.y + box.h)
    )
      return id;
  }
  return null;
}

/** The space content placed in a cell takes: the cell less `CELL_INSET` on every side. */
export function cellContentBox(box) {
  const inset = (length) => Math.min(CELL_INSET, Math.max(0, (length - 1) / 2));
  const [x, y] = [inset(box.w), inset(box.h)];
  return {
    x: r2(box.x + x),
    y: r2(box.y + y),
    w: r2(box.w - 2 * x),
    h: r2(box.h - 2 * y),
  };
}

/** The largest box of `size`'s proportions inside `room`, in its middle. */
export function fitInside(size, room) {
  if (!(size.w > 0 && size.h > 0)) return { ...room };
  const k = Math.min(room.w / size.w, room.h / size.h);
  const w = r2(size.w * k);
  const h = r2(size.h * k);
  return {
    x: r2(room.x + (room.w - w) / 2),
    y: r2(room.y + (room.h - h) / 2),
    w,
    h,
  };
}

const PRESETS = {
  grid: {
    columns: 3,
    rows: 2,
    cells: [1, 2].flatMap((row) =>
      [1, 2, 3].map((column) => ({ column, row })),
    ),
  },
  bento: {
    columns: 4,
    rows: 2,
    cells: [
      { column: 1, row: 1, columnSpan: 2, rowSpan: 2 },
      { column: 3, row: 1 },
      { column: 4, row: 1 },
      { column: 3, row: 2 },
      { column: 4, row: 2 },
    ],
  },
  card: { columns: 1, rows: 1, cells: [{ column: 1, row: 1 }] },
  "card-grid": {
    columns: 3,
    rows: 1,
    cells: [1, 2, 3].map((column) => ({ column, row: 1 })),
  },
};

/** The tracks, gap and cells (without IDs) of a preset for a box of size `size`, or null. */
export function presetLayout(preset, size = LAYOUT_SIZE, gap = LAYOUT_GAP) {
  if (!Object.hasOwn(PRESETS, preset)) return null;
  const { columns, rows, cells } = PRESETS[preset];
  const head = headOf({ layout: preset });
  const each = (count, length) =>
    Array(count).fill(Math.max(0.01, r2((length - gap * (count - 1)) / count)));
  return {
    columns: each(columns, size.w),
    rows: each(rows, size.h - head),
    gap,
    cells: cells.map((cell) => ({ ...cell })),
  };
}

/** The tracks' sizes as they are drawn, the form an edit writes them in. */
export function drawnTrackSizes(layout) {
  const tracks = layoutTracks(layout);
  if (!tracks) return null;
  const size = ({ start, end }) => r2(end - start);
  return { columns: tracks.columns.map(size), rows: tracks.rows.map(size) };
}

/**
 * The track sizes after the line behind track `index` (from 0) moved by `delta` units: the two
 * neighbouring tracks share the change, and neither is left under `MIN_TRACK` (a track already
 * smaller may only grow).
 */
export function moveTrackLine(layout, axis, index, delta) {
  const sizes = drawnTrackSizes(layout)?.[axis];
  if (!sizes || index < 0 || index >= sizes.length - 1) return null;
  const [a, b] = [sizes[index], sizes[index + 1]];
  const low = Math.min(0, MIN_TRACK - a);
  const high = Math.max(0, b - MIN_TRACK);
  const by = Math.min(high, Math.max(low, delta));
  const next = [...sizes];
  next[index] = r2(a + by);
  next[index + 1] = r2(a + b - next[index]);
  return next;
}
