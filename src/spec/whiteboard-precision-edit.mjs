/** Shared commands for the precision editor and the whiteboard service. */
import {
  alignWhiteboardBoxes,
  distributeWhiteboardBoxes,
  layoutConnectedItem,
  tidyWhiteboardBoxes,
} from "./whiteboard-arrange.mjs";
import {
  insertObjects,
  newObjectId,
  sessionBoard,
  updateObjects,
} from "./whiteboard-edit.mjs";
import { expandForMove, unitBounds } from "./whiteboard-geometry.mjs";
import { parseWhiteboard } from "./whiteboard-source.mjs";

const byIdOf = (board) =>
  new Map(board.objects.map((object) => [object.id, object]));

/** The objects a container carries, including nested groups and locked members. */
function carried(byId, id, out = new Set()) {
  if (out.has(id)) return out;
  const object = byId.get(id);
  if (!object) return out;
  out.add(id);
  if (object.type === "group" || object.type === "frame")
    for (const member of object.members) carried(byId, member, out);
  if (object.type === "layout")
    for (const cell of object.cells)
      for (const member of cell.members) carried(byId, member, out);
  return out;
}

/** Count distinct named and carried objects, including those that cannot move. */
export function carriedObjectCount(board, ids) {
  const byId = byIdOf(board);
  const all = new Set();
  for (const id of ids) carried(byId, id, all);
  return all.size;
}

/** A locked member fixes the entire unit that would carry it. */
export function movePlan(board, units) {
  const byId = byIdOf(board);
  const movable = [];
  const locked = [];
  for (const unit of units) {
    const ids = carried(byId, unit);
    if ([...ids].some((id) => byId.get(id)?.locked === true)) locked.push(unit);
    else movable.push(unit);
  }
  return { movable, locked };
}

const r2 = (n) => Math.round(n * 100) / 100;

/** The geometry of a move, without applying a source edit. */
export function movePatches(board, units, dx, dy) {
  const byId = byIdOf(board);
  const shift = (p) => ({ x: r2(p.x + dx), y: r2(p.y + dy) });
  const patches = new Map();
  for (const id of expandForMove(board, units)) {
    const object = byId.get(id);
    if ("box" in object)
      patches.set(id, { box: { ...object.box, ...shift(object.box) } });
    else if (object.type === "ink")
      patches.set(id, { at: shift(object.at), points: object.points });
    else if (object.type === "connector") {
      const patch = {};
      if ("point" in object.from)
        patch.from = { point: shift(object.from.point) };
      if ("point" in object.to) patch.to = { point: shift(object.to.point) };
      patches.set(id, patch);
    }
  }
  return patches;
}

const contains = (outer, inner) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h;

/** The topmost unlocked frame whose box holds all of `box`: where a new object belongs. */
export function frameFor(board, box) {
  for (let i = board.objects.length - 1; i >= 0; i--) {
    const object = board.objects[i];
    if (object.type === "frame" && !object.locked && contains(object.box, box))
      return object.id;
  }
  return null;
}

function arrangementUnits(board, selection) {
  const chosen = new Set(selection);
  const items = board.objects.flatMap((object) => {
    if (!chosen.has(object.id) || !("box" in object || object.type === "group"))
      return [];
    const box = unitBounds(board, object.id);
    return box ? [{ id: object.id, box }] : [];
  });
  const byId = byIdOf(board);
  const contained = new Set();
  for (const { id } of items)
    for (const member of carried(byId, id))
      if (member !== id) contained.add(member);
  return items.filter(({ id }) => !contained.has(id));
}

function placementPlan(board, selection, place) {
  const units = arrangementUnits(board, selection);
  const { locked } = movePlan(
    board,
    units.map(({ id }) => id),
  );
  const blocked = new Set(locked);
  const { boxes, lockedIds } = place(
    units.map((item) => ({ ...item, locked: blocked.has(item.id) })),
  );
  const patches = new Map();
  for (const { id, box } of units) {
    const placed = boxes.get(id);
    if (!placed || (box.x === placed.x && box.y === placed.y)) continue;
    const movement = movePatches(
      board,
      [id],
      placed.x - box.x,
      placed.y - box.y,
    );
    for (const [member, patch] of movement)
      if (Object.keys(patch).length > 0) patches.set(member, patch);
  }
  return { board, boxes, patches, lockedIds };
}

export function planTidy(board, selection, layout, gap, columns) {
  return placementPlan(board, selection, (items) =>
    tidyWhiteboardBoxes(items, layout, { gap, columns }),
  );
}

export function planArrange(board, selection, { align, distribute }) {
  return placementPlan(board, selection, (items) =>
    align
      ? alignWhiteboardBoxes(items, align)
      : distributeWhiteboardBoxes(items, distribute),
  );
}

export function canTidySelection(board, selection) {
  if (selection.length < 2) return false;
  const units = arrangementUnits(board, selection).map(({ id }) => id);
  return movePlan(board, units).movable.length >= 2;
}

/** A preview and its apply use the same patches. */
export function applyTidy(text, plan, options) {
  if (plan.patches.size === 0)
    return { ok: true, text, changed: false, ids: [] };
  return updateObjects(
    text,
    [...plan.patches].map(([id, set]) => ({ id, set })),
    options,
  );
}

export function addConnectedShape(text, board, from, direction, options = {}) {
  const source = board.objects.find(({ id }) => id === from);
  if (source?.type !== "shape" || source.locked) return null;
  const id = newObjectId(board, "shape", [
    ...(options.avoidIds ?? []),
    ...(options.retiredIds ?? []),
  ]);
  const {
    box,
    from: start,
    to: end,
  } = layoutConnectedItem(source, id, direction);
  const frame = frameFor(board, box);
  const read = options.session
    ? sessionBoard(text, options.session)
    : parseWhiteboard(text);
  if (read.ok === false) return { id, edit: read };
  const authored = read.value?.objects.find((object) => object.id === from);
  const edit = insertObjects(
    text,
    [
      {
        id,
        type: "shape",
        shape: options.shape ?? source.shape,
        box,
        color: source.color,
        ...(authored?.line ? { line: authored.line } : {}),
        ...(authored?.pattern ? { pattern: authored.pattern } : {}),
        ...(options.label !== undefined ? { label: options.label } : {}),
      },
      { type: "connector", from: start, to: end },
    ],
    { ...options, ...(frame ? { frame } : {}) },
  );
  return { id, edit };
}
