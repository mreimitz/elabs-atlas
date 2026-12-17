/**
 * DG-534: the whiteboard geometry the browser editor and the MCP whiteboard tools share. Pure and
 * React free; it reads a normalized board (whiteboard-source.mjs `normalizeWhiteboard`) and never
 * changes it.
 *
 * Selection units (product calls P2 and P3, 2026-12-06)
 * - An object inside a group selects as its outermost group. Frame and layout members are
 *   independent units. Every unit not inside a group is listed in `objects`, so the unit's own
 *   place there is its z position (later is on top).
 * - Unit bounds: a box; a connector is the bounding box of its two resolved ends; ink is the
 *   bounding box of `at` plus its points, widened on every side by half the width its brush draws
 *   (`inkReach`); a group is
 *   the union of its members' bounds.
 * - Marquee: `touching` takes a unit whose bounds meet the rectangle, `enclosing` one whose bounds
 *   lie inside it, edges inclusive in both. A frame or layout needs the whole box enclosed in both
 *   modes. A click hits the topmost object: a boxed object inside its box (edges inclusive), a
 *   connector within 6 units of its segment or on its label (where the caller says it is drawn), ink within 6 units plus half the drawn width of its
 *   polyline, a frame only on its title band (the top 32 units of its box). Elsewhere a click on a
 *   frame falls through to what lies under it. A layout is hit anywhere in its box where none of
 *   its content is (DG-538: the first click selects the layout, the next one a cell).
 * - A unit is excluded with reason `locked` when its object, or any group member inside it, has
 *   `locked: true`; with a `scope` given, a unit with any ID (its own or a group member's) outside
 *   the scope is excluded with reason `out-of-scope`. Locked wins. Click, marquee and Select all
 *   answer `{ ids, excluded }`, both in z order.
 *
 * Resize (product call P4)
 * - `resizeBox` keeps the opposite edge or corner fixed; dragging past it flips the box; width and
 *   height never fall below `MIN_SIZE`; edges round to 0.01. With aspect lock a corner handle keeps
 *   the start ratio, the axis whose scale moved further from 1 driving; an edge handle scales the
 *   other dimension about the fixed edge's midpoint. A flat start box (zero width or height) has
 *   no ratio, so the lock is ignored for it. Non-finite input throws; no NaN or Infinity comes out.
 * - `scaleObjects` maps every selected object's geometry from the selection bounds to the new box:
 *   boxes, ink `at` and points (width unchanged), free connector points. Bound connector ends are
 *   derived from their anchors and never written, so a binding never changes. A layout also scales
 *   its cells (relative boxes, kept inside the new layout box) and each cell's members map from
 *   the old cell to the new one (owner call, DG-534 fix round 1). In a layout with tracks
 *   (DG-538) the cells follow from the box and are not written, and the one object in a cell is
 *   fitted into it again, as when it was placed there.
 *
 * The structural index (IDs, z positions, group parents) is cached per board object: treat a board
 * as immutable and derive a new one (as `withPatches` does) instead of editing it in place.
 */

import { inkReach } from "./whiteboard-ink.mjs";
import {
  cellBounds,
  cellContentBox,
  fitInside,
  hasTracks,
  relativeCellBoxes,
} from "./whiteboard-layout.mjs";

/** Smallest width or height a resize leaves, in board units. */
export const MIN_SIZE = 8;
/** Click distance for connectors and ink, in board units. */
export const HIT_TOLERANCE = 6;
/** Height of a frame's or layout's title band; a click selects a frame only there. */
export const TITLE_BAND = 32;
/** The eight resize handles, clockwise from the top. */
export const HANDLES = Object.freeze([
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
  "nw",
]);

const HANDLE_AXES = {
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
  nw: [-1, -1],
};
const BOXED = new Set([
  "sticky",
  "text",
  "shape",
  "image",
  "placement",
  "frame",
  "layout",
]);
const CONTAINERS = new Set(["frame", "layout"]);
const MAX_DEPTH = 16;

/** Round to 0.01, the source's precision, without a negative zero. */
const r2 = (v) => {
  const r = Math.round(v * 100) / 100;
  return r === 0 ? 0 : r;
};

const indexes = new WeakMap();
function indexOf(board) {
  let index = indexes.get(board);
  if (index) return index;
  const byId = new Map();
  const position = new Map();
  const groupOf = new Map();
  const layoutOf = new Map();
  board.objects.forEach((object, i) => {
    byId.set(object.id, object);
    position.set(object.id, i);
    if (object.type === "layout")
      for (const cell of object.cells) layoutOf.set(cell.id, object);
  });
  for (const object of board.objects)
    if (object.type === "group")
      for (const member of object.members)
        if (!groupOf.has(member)) groupOf.set(member, object.id);
  index = { byId, position, groupOf, layoutOf };
  indexes.set(board, index);
  return index;
}

/** The object `id` of a board, or null. */
export const objectOf = (board, id) => indexOf(board).byId.get(id) ?? null;
/** The layout a cell ID belongs to, or null (DG-538). */
export const layoutOfCell = (board, id) =>
  indexOf(board).layoutOf.get(id) ?? null;
const isLocked = (object) => object?.locked === true;

/** The point of `box` an anchor names. */
export function anchorPoint(box, anchor) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  switch (anchor) {
    case "top":
      return { x: cx, y: box.y };
    case "right":
      return { x: box.x + box.w, y: cy };
    case "bottom":
      return { x: cx, y: box.y + box.h };
    case "left":
      return { x: box.x, y: cy };
    default:
      return { x: cx, y: cy };
  }
}

function endPoint(board, end, depth) {
  if ("point" in end) return { x: end.point.x, y: end.point.y };
  const target = objectOf(board, end.object);
  const layout = target ? null : layoutOfCell(board, end.object);
  const box = target
    ? objectBounds(board, target, depth + 1)
    : layout && cellBounds(layout, end.object);
  return box ? anchorPoint(box, end.anchor) : null;
}

/** Both ends of a connector (object or ID) from the current boxes; null when one cannot resolve. */
export function connectorEnds(board, connector) {
  const object =
    typeof connector === "string" ? objectOf(board, connector) : connector;
  if (!object || object.type !== "connector") return null;
  return connectorEndsAt(board, object, 0);
}

function connectorEndsAt(board, object, depth) {
  if (depth > MAX_DEPTH) return null;
  const from = endPoint(board, object.from, depth);
  const to = endPoint(board, object.to, depth);
  return from && to ? { from, to } : null;
}

function pointsRect(points, pad = 0) {
  if (!points.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return {
    x: x0 - pad,
    y: y0 - pad,
    w: x1 - x0 + pad * 2,
    h: y1 - y0 + pad * 2,
  };
}

function union(rects) {
  let out = null;
  for (const r of rects) {
    if (!r) continue;
    if (!out) {
      out = { ...r };
      continue;
    }
    const x = Math.min(out.x, r.x);
    const y = Math.min(out.y, r.y);
    out = {
      x,
      y,
      w: Math.max(out.x + out.w, r.x + r.w) - x,
      h: Math.max(out.y + out.h, r.y + r.h) - y,
    };
  }
  return out;
}

const inkPoints = (object) =>
  object.points.map(([x = 0, y = 0]) => ({
    x: object.at.x + x,
    y: object.at.y + y,
  }));

function objectBounds(board, object, depth = 0) {
  if (depth > MAX_DEPTH) return null;
  if (BOXED.has(object.type)) return { ...object.box };
  switch (object.type) {
    case "connector": {
      const ends = connectorEndsAt(board, object, depth);
      return ends ? pointsRect([ends.from, ends.to]) : null;
    }
    case "ink":
      return pointsRect(inkPoints(object), inkReach(object));
    case "group":
      return union(
        object.members.map((id) => {
          const member = objectOf(board, id);
          return member ? objectBounds(board, member, depth + 1) : null;
        }),
      );
    default:
      return null;
  }
}

/** The selection unit an object belongs to: its outermost group, or the object itself. */
export function unitOf(board, id) {
  const { groupOf, byId } = indexOf(board);
  if (!byId.has(id)) return null;
  let unit = id;
  const seen = new Set([unit]);
  while (groupOf.has(unit)) {
    const parent = groupOf.get(unit);
    if (seen.has(parent)) break;
    seen.add(parent);
    unit = parent;
  }
  return unit;
}

/** The bounds of one object, unit (P3) or layout cell; null when it has no drawable geometry. */
export function unitBounds(board, unitId) {
  const object = objectOf(board, unitId);
  if (object) return objectBounds(board, object);
  const layout = layoutOfCell(board, unitId);
  return layout && cellBounds(layout, unitId);
}

/** The union of the bounds of the given objects; null when none has geometry. */
export function boundsOf(board, ids) {
  return union([...ids].map((id) => unitBounds(board, id)));
}

/** The unit's own ID and, for a group, every member ID inside it, nested groups included. */
function unitIds(board, unitId) {
  const out = [];
  const seen = new Set();
  const walk = (id, depth) => {
    if (seen.has(id) || depth > MAX_DEPTH) return;
    seen.add(id);
    out.push(id);
    const object = objectOf(board, id);
    if (object?.type === "group")
      for (const member of object.members) walk(member, depth + 1);
  };
  walk(unitId, 0);
  return out;
}

function exclusionOf(board, unitId, scope) {
  const ids = unitIds(board, unitId);
  if (ids.some((id) => isLocked(objectOf(board, id)))) return "locked";
  if (scope && ids.some((id) => !scope.has(id))) return "out-of-scope";
  return null;
}

function answer(board, unitIds_, opts) {
  const scope = opts?.scope ? new Set(opts.scope) : null;
  const { position } = indexOf(board);
  const unique = [...new Set(unitIds_)].sort(
    (a, b) => position.get(a) - position.get(b),
  );
  const ids = [];
  const excluded = [];
  for (const id of unique) {
    const reason = exclusionOf(board, id, scope);
    if (reason) excluded.push({ id, reason });
    else ids.push(id);
  }
  return { ids, excluded };
}

const units = (board) => {
  const { groupOf } = indexOf(board);
  return board.objects.filter((object) => !groupOf.has(object.id));
};

function normalRect(rect) {
  const x = rect.w < 0 ? rect.x + rect.w : rect.x;
  const y = rect.h < 0 ? rect.y + rect.h : rect.y;
  return { x, y, w: Math.abs(rect.w), h: Math.abs(rect.h) };
}

const touches = (a, b) =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
const encloses = (outer, inner) =>
  outer.x <= inner.x &&
  inner.x + inner.w <= outer.x + outer.w &&
  outer.y <= inner.y &&
  inner.y + inner.h <= outer.y + outer.h;
const inside = (box, p) =>
  p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;

function segmentDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t =
    length2 === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2),
        );
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function polylineDistance(p, points) {
  if (points.length === 1)
    return Math.hypot(p.x - points[0].x, p.y - points[0].y);
  let best = Infinity;
  for (let i = 1; i < points.length; i++)
    best = Math.min(best, segmentDistance(p, points[i - 1], points[i]));
  return best;
}

function hits(board, object, point, { tolerance, labelBox }) {
  if (CONTAINERS.has(object.type)) {
    const { box } = object;
    return inside(
      { x: box.x, y: box.y, w: box.w, h: Math.min(TITLE_BAND, box.h) },
      point,
    );
  }
  if (BOXED.has(object.type)) return inside(object.box, point);
  if (object.type === "connector") {
    const ends = connectorEnds(board, object);
    if (!ends) return false;
    if (segmentDistance(point, ends.from, ends.to) <= tolerance) return true;
    const label = object.label && labelBox?.(object.label, ends.from, ends.to);
    return !!label && inside(label, point);
  }
  if (object.type === "ink") {
    const points = inkPoints(object);
    return (
      points.length > 0 &&
      polylineDistance(point, points) <= tolerance + inkReach(object)
    );
  }
  return false;
}

/** The topmost object at `point`, itself and not its unit; null on empty canvas. */
export function topmostAt(board, point, opts = {}) {
  const how = {
    tolerance: opts.tolerance ?? HIT_TOLERANCE,
    labelBox: opts.labelBox,
  };
  for (let i = board.objects.length - 1; i >= 0; i--) {
    const object = board.objects[i];
    if (hits(board, object, point, how)) return object.id;
    if (object.type !== "layout" || !inside(object.box, point)) continue;
    // A layout's body: its own content first, also where that lies below it in the list.
    const content = new Set(expandForMove(board, [object.id]));
    for (let j = i - 1; j >= 0; j--) {
      const below = board.objects[j];
      if (content.has(below.id) && hits(board, below, point, how))
        return below.id;
    }
    return object.id;
  }
  return null;
}

/** The unit a click at `point` selects: the topmost object hit, as its unit. */
export function selectAt(board, point, opts = {}) {
  const id = topmostAt(board, point, opts);
  if (id === null) return { ids: [], excluded: [] };
  return answer(board, [unitOf(board, id)], opts);
}

/** The units a marquee selects, by the `touching` or `enclosing` rule. */
export function selectRect(board, rect, mode, opts = {}) {
  if (mode !== "touching" && mode !== "enclosing")
    throw new TypeError(`Unknown marquee mode: ${String(mode)}`);
  const area = normalRect(rect);
  const picked = [];
  for (const unit of units(board)) {
    const bounds = objectBounds(board, unit);
    if (!bounds) continue;
    const enclose = mode === "enclosing" || CONTAINERS.has(unit.type);
    if (enclose ? encloses(area, bounds) : touches(area, bounds))
      picked.push(unit.id);
  }
  return answer(board, picked, opts);
}

/** Every unit of the board (Select all). */
export function selectAll(board, opts = {}) {
  return answer(
    board,
    units(board)
      .filter((unit) => objectBounds(board, unit) !== null)
      .map((unit) => unit.id),
    opts,
  );
}

/**
 * The units named objects select, as a click or an outline pick on each would: every ID becomes
 * its unit (`unitOf`), then the one answer of click, marquee and Select all (locked units
 * excluded). IDs the board does not have are left out. Used by MCP `whiteboard read` with
 * `select: {ids}`.
 */
export function selectIds(board, ids, opts = {}) {
  const picked = [];
  for (const id of ids) {
    const unit = unitOf(board, id);
    if (unit !== null) picked.push(unit);
  }
  return answer(board, picked, opts);
}

/**
 * The object IDs a move writes, in z order: a group becomes its members (recursively), a frame
 * or a layout itself plus its members (every cell's members). A connector is listed only when
 * it has a free end: bound ends follow their anchors and are never written.
 */
export function expandForMove(board, ids) {
  const out = new Set();
  const seen = new Set();
  const walk = (id, depth) => {
    if (seen.has(id) || depth > MAX_DEPTH) return;
    seen.add(id);
    const object = objectOf(board, id);
    if (!object) return;
    if (object.type === "group") {
      for (const member of object.members) walk(member, depth + 1);
      return;
    }
    if (object.type === "connector") {
      if ("point" in object.from || "point" in object.to) out.add(id);
      return;
    }
    out.add(id);
    if (object.type === "frame")
      for (const member of object.members) walk(member, depth + 1);
    if (object.type === "layout")
      for (const cell of object.cells)
        for (const member of cell.members) walk(member, depth + 1);
  };
  for (const id of ids) walk(id, 0);
  const { position } = indexOf(board);
  return [...out].sort((a, b) => position.get(a) - position.get(b));
}

/** Whether a resize of this object keeps its aspect ratio unless the user inverts it. */
export function defaultAspectLocked(object) {
  return object?.type === "image" || object?.type === "placement";
}

const finiteRect = (r) =>
  !!r && [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v));

/** The box a drag of `handle` by `delta` makes of `start` (P4). */
export function resizeBox(start, handle, delta, opts = {}) {
  const axes = HANDLE_AXES[handle];
  if (!axes) throw new TypeError(`Unknown resize handle: ${String(handle)}`);
  const [hx, hy] = axes;
  const min = opts.min ?? MIN_SIZE;
  if (!finiteRect(start) || start.w < 0 || start.h < 0)
    throw new TypeError("resizeBox needs a start box of finite numbers.");
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y))
    throw new TypeError("resizeBox needs a finite delta.");
  if (!(min > 0 && Number.isFinite(min)))
    throw new TypeError("resizeBox needs a finite minimum above zero.");
  // A flat box (a straight connector, a collinear selection) has no ratio to keep.
  const aspect = opts.aspect === true && start.w > 0 && start.h > 0;
  // Signed sizes: negative when the drag crossed the fixed edge.
  const sw = hx ? start.w + hx * delta.x : start.w;
  const sh = hy ? start.h + hy * delta.y : start.h;
  let aw = Math.abs(sw);
  let ah = Math.abs(sh);
  if (aspect) {
    const kx = aw / start.w;
    const ky = ah / start.h;
    const drive =
      hx && hy
        ? Math.abs(sw / start.w - 1) >= Math.abs(sh / start.h - 1)
          ? kx
          : ky
        : hx
          ? kx
          : ky;
    const k = Math.max(drive, min / start.w, min / start.h);
    aw = start.w * k;
    ah = start.h * k;
  } else {
    if (hx) aw = Math.max(aw, min);
    if (hy) ah = Math.max(ah, min);
  }
  const span = (h, at, size, signed, length) => {
    if (h === 0) {
      if (length === size) return [at, at + size];
      const mid = at + size / 2;
      return [mid - length / 2, mid + length / 2];
    }
    const fixed = h > 0 ? at : at + size;
    const moving = fixed + h * (signed < 0 ? -1 : 1) * length;
    return fixed < moving ? [fixed, moving] : [moving, fixed];
  };
  const [x0, x1] = span(hx, start.x, start.w, sw, aw);
  const [y0, y1] = span(hy, start.y, start.h, sh, ah);
  const x = r2(x0);
  const y = r2(y0);
  return { x, y, w: r2(r2(x1) - x), h: r2(r2(y1) - y) };
}

/** Every object a scale writes: groups become their members; frames and layouts stay themselves. */
function expandForScale(board, ids) {
  const out = new Set();
  const walk = (id, depth) => {
    if (out.has(id) || depth > MAX_DEPTH) return;
    const object = objectOf(board, id);
    if (!object) return;
    if (object.type === "group")
      for (const member of object.members) walk(member, depth + 1);
    else out.add(id);
  };
  for (const id of ids) walk(id, 0);
  return [...out];
}

/** The affine map that takes the box `from` onto the box `to`; a flat axis only moves. */
function mapping(from, to) {
  const sx = from.w === 0 ? 1 : to.w / from.w;
  const sy = from.h === 0 ? 1 : to.h / from.h;
  return {
    sx,
    sy,
    x: (x) => to.x + (x - from.x) * sx,
    y: (y) => to.y + (y - from.y) * sy,
  };
}

const mapBox = (box, map) => {
  const x = r2(map.x(box.x));
  const y = r2(map.y(box.y));
  return {
    x,
    y,
    w: Math.max(MIN_SIZE, r2(r2(map.x(box.x + box.w)) - x)),
    h: Math.max(MIN_SIZE, r2(r2(map.y(box.y + box.h)) - y)),
  };
};

/** One cell edge pair scaled by `k` and kept within `0..size`, at least 0.01 long. */
function cellSpan(at, length, k, size) {
  const clamp = (v) => Math.min(size, Math.max(0, v));
  let start = clamp(r2(at * k));
  const end = clamp(r2((at + length) * k));
  let span = r2(end - start);
  if (span <= 0) {
    span = Math.min(0.01, size);
    start = r2(Math.min(start, size - span));
  }
  return [start, span];
}

/** The patch that maps one object's geometry; null when nothing of it is written. */
function patchOf(object, map) {
  const point = (p) => ({ x: r2(map.x(p.x)), y: r2(map.y(p.y)) });
  if (BOXED.has(object.type)) return { box: mapBox(object.box, map) };
  if (object.type === "ink")
    return {
      at: point(object.at),
      points: object.points.map(([x = 0, y = 0, ...rest]) => [
        r2(x * map.sx),
        r2(y * map.sy),
        ...rest,
      ]),
    };
  if (object.type === "connector") {
    const patch = {};
    if ("point" in object.from)
      patch.from = { point: point(object.from.point) };
    if ("point" in object.to) patch.to = { point: point(object.to.point) };
    return patch.from || patch.to ? patch : null;
  }
  return null;
}

/**
 * The geometry patches that scale the objects `ids` from the box `from` to the box `to` (P4). A
 * layout also scales its cells (kept inside its new box), and each cell's members map from the old
 * cell to the new one, as a multi-object resize applied per cell.
 */
export function scaleObjects(board, ids, from, to) {
  if (!finiteRect(from) || !finiteRect(to))
    throw new TypeError("scaleObjects needs boxes of finite numbers.");
  const map = mapping(from, to);
  const patches = new Map();
  const layouts = [];
  for (const id of expandForScale(board, ids)) {
    const object = objectOf(board, id);
    const patch = patchOf(object, map);
    if (patch) patches.set(id, patch);
    if (object.type === "layout") layouts.push(object);
  }
  for (const layout of layouts) {
    const patch = patches.get(layout.id);
    const box = patch.box;
    const kx = box.w / layout.box.w;
    const ky = box.h / layout.box.h;
    if (hasTracks(layout)) {
      for (const [id, member] of reflowPatches(board, { ...layout, box }))
        patches.set(id, member);
      continue;
    }
    patch.cells = layout.cells.map((cell) => {
      const [x, w] = cellSpan(cell.box.x, cell.box.w, kx, box.w);
      const [y, h] = cellSpan(cell.box.y, cell.box.h, ky, box.h);
      const next = { x, y, w, h };
      const cellMap = mapping(
        {
          ...cell.box,
          x: layout.box.x + cell.box.x,
          y: layout.box.y + cell.box.y,
        },
        { ...next, x: box.x + x, y: box.y + y },
      );
      for (const id of expandForScale(board, cell.members)) {
        const object = objectOf(board, id);
        const member = patchOf(object, cellMap);
        if (member) patches.set(id, member);
        // A layout inside a cell scales its own cells in turn.
        if (object.type === "layout") layouts.push(object);
      }
      return { ...cell, box: next, members: [...cell.members] };
    });
  }
  const { position } = indexOf(board);
  return new Map(
    [...patches].sort(([a], [b]) => position.get(a) - position.get(b)),
  );
}

/** The box content takes in a cell: the whole content space, or fitted to it in proportion. */
function fittedBox(board, object, room) {
  const from = objectBounds(board, object);
  if (!from) return null;
  const keeps = defaultAspectLocked(object) || !BOXED.has(object.type);
  return { from, to: keeps ? fitInside(from, room) : room };
}

/**
 * The geometry patches that put the object `id` into the cell box `box` (DG-538): an image, an
 * Atlas asset, a drawing and a group keep their proportions, everything else fills the cell.
 */
export function fitIntoCell(board, id, box) {
  const object = objectOf(board, id);
  const fitted = object && fittedBox(board, object, cellContentBox(box));
  return fitted ? scaleObjects(board, [id], fitted.from, fitted.to) : new Map();
}

/**
 * The patches of the content of `next`, a layout of `board` with a changed box, tracks, gap or
 * cells: the one object of a cell is fitted into it; several objects (only a source written by
 * hand has them) map from the old cell to the new one. Content of a cell that stays is not touched.
 */
export function reflowPatches(board, next) {
  const before = objectOf(board, next.id);
  const boxes = relativeCellBoxes(next);
  const patches = new Map();
  next.cells.forEach((cell, index) => {
    const box = {
      ...boxes[index],
      x: r2(next.box.x + boxes[index].x),
      y: r2(next.box.y + boxes[index].y),
    };
    const old = before && cellBounds(before, cell.id);
    if (old && ["x", "y", "w", "h"].every((key) => old[key] === box[key]))
      return;
    const made =
      cell.members.length === 1
        ? fitIntoCell(board, cell.members[0], box)
        : old && cell.members.length > 1
          ? scaleObjects(board, cell.members, old, box)
          : [];
    for (const [id, patch] of made) patches.set(id, patch);
  });
  return patches;
}

/** A new board with each patch merged into its object; the input board is unchanged. */
export function withPatches(board, patches) {
  if (!patches.size) return board;
  return {
    ...board,
    objects: board.objects.map((object) => {
      const patch = patches.get(object.id);
      if (!patch) return object;
      const next = { ...object, ...patch };
      if (!hasTracks(next)) return next;
      const boxes = relativeCellBoxes(next);
      next.cells = next.cells.map((cell, i) => ({ ...cell, box: boxes[i] }));
      return next;
    }),
  };
}
