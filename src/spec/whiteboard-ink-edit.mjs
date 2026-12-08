/**
 * DG-535: the ink commands the browser editor and the MCP whiteboard tools share, so the same
 * points store the same object. Pure and React free. Samples are `[x, y]` or `[x, y, pressure]`
 * in board coordinates.
 *
 * The limits hold for new ink only: the board validator does not know them, so a board that is
 * already over a limit still opens, edits and saves. A refusal for a limit has the reason
 * `invalid` and one `capacity-exceeded` diagnostic (`limit` is `inkPoints` or `strokes`).
 */
import { fitWhiteboardStroke } from "./whiteboard-assist.mjs";
import {
  insertObjects,
  removeObjects,
  replaceObject,
  sessionBoard,
  tooLarge,
} from "./whiteboard-edit.mjs";
import { unitBounds } from "./whiteboard-geometry.mjs";
import {
  WHITEBOARD_INK_POINT_LIMIT,
  simplifyInkPoints,
} from "./whiteboard-ink.mjs";
import { frameFor } from "./whiteboard-precision-edit.mjs";
import { normalizeWhiteboard } from "./whiteboard-source.mjs";

/** The most strokes a board takes before it refuses new ones. */
export const WHITEBOARD_STROKE_LIMIT = 300;
/** The ink bar's widths, in board units. */
export const INK_WIDTHS = Object.freeze([1, 3, 6, 12]);

const r2 = (value) => Math.round(value * 100) / 100 + 0;

function overLimit(limit, path, detail) {
  return {
    ok: false,
    reason: "invalid",
    detail,
    diagnostics: [
      {
        code: "capacity-exceeded",
        severity: "error",
        path,
        message: detail,
        limit,
      },
    ],
  };
}

export const strokeCount = (board) =>
  board.objects.filter(({ type }) => type === "ink").length;

/** The stored object of a drawn stroke, without an ID; null when no sample is usable. */
export function inkObject(samples, { brush, width, color }) {
  const points = simplifyInkPoints(samples);
  if (points.length === 0) return null;
  const [x, y] = points[0];
  return {
    type: "ink",
    at: { x, y },
    points: points.map(([px, py, ...pressure]) => [
      r2(px - x),
      r2(py - y),
      ...pressure,
    ]),
    brush,
    width,
    color,
  };
}

/**
 * The shape or connector Smart assist makes of an ink object, without an ID; null when nothing
 * fits. A highlighter marks something that is already there, so it is never fitted.
 */
export function assistObject(ink) {
  if (ink.brush === "highlighter") return null;
  const fit = fitWhiteboardStroke(
    ink.points.map(([x, y]) => [r2(ink.at.x + x), r2(ink.at.y + y)]),
  );
  if (!fit) return null;
  const color = ink.color ?? "ink-1";
  if (fit.type === "line" || fit.type === "arrow")
    return {
      type: "connector",
      from: { point: fit.from },
      to: { point: fit.to },
      color,
      arrow: fit.type === "arrow" ? "end" : "none",
    };
  return {
    type: "shape",
    shape: fit.type === "rectangle" ? "rect" : fit.type,
    box: fit.box,
    color,
  };
}

const meets = (a, b) =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
const holds = (outer, inner) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h;

/**
 * Where a highlighter stroke goes: under every text object it covers, but never under anything
 * else it covers, which would hide it. `undefined` is the top, null the bottom.
 */
function underText(board, box) {
  let index = board.objects.length;
  for (let i = index - 1; i >= 0; i--) {
    const object = board.objects[i];
    if (!("box" in object) || !meets(object.box, box)) continue;
    if (object.type !== "text") break;
    index = i;
  }
  if (index === board.objects.length) return undefined;
  return index === 0 ? null : board.objects[index - 1].id;
}

function boardOf(text, options) {
  const read = sessionBoard(text, options.session ?? {});
  if (!read.ok) return read;
  if (read.diagnostics.length > 0 || !Array.isArray(read.value?.objects))
    return {
      ok: false,
      reason: "invalid",
      detail:
        tooLarge(read.diagnostics) ?? "The text is not a readable whiteboard.",
      diagnostics: read.diagnostics,
    };
  return { ok: true, board: normalizeWhiteboard(read.value) };
}

/**
 * Adds one stroke: on top (a highlighter under the text it covers), and in the unlocked frame
 * that holds all of it. With `assist` the stroke is then converted as `convertStroke` does:
 * `fitted` says whether it was, `shape` is what it became, and `raw` is the result with the stroke still in it, which the
 * editor keeps as its own undo step.
 */
export function addStroke(text, samples, style, options = {}) {
  const { assist = false, ...rest } = options;
  const common = { session: {}, ...rest };
  const read = boardOf(text, common);
  if (!read.ok) return read;
  const { board } = read;
  if (strokeCount(board) >= WHITEBOARD_STROKE_LIMIT)
    return overLimit(
      "strokes",
      "objects",
      `This whiteboard has the maximum number of strokes (${WHITEBOARD_STROKE_LIMIT}).`,
    );
  const ink = inkObject(samples, style);
  if (!ink)
    return {
      ok: false,
      reason: "bad-argument",
      detail: "A stroke needs at least one point of finite numbers.",
    };
  const box = unitBounds({ objects: [{ id: "i", ...ink }] }, "i");
  const frame = frameFor(board, box);
  const after = ink.brush === "highlighter" ? underText(board, box) : undefined;
  const raw = insertObjects(text, [ink], {
    ...common,
    ...(frame ? { frame } : {}),
    ...(after === undefined ? {} : { after }),
  });
  const shape = raw.ok && assist ? assistObject(ink) : null;
  if (!shape) return raw.ok ? { ...raw, fitted: false } : raw;
  const converted = replaceObject(raw.text, raw.ids[0], shape, common);
  return converted.ok ? { ...converted, fitted: true, shape, raw } : converted;
}

/** The refusal for a stroke given with more than the points one stroke takes; null when it fits. */
export const tooManyInkPoints = (count) =>
  count > WHITEBOARD_INK_POINT_LIMIT
    ? overLimit(
        "inkPoints",
        "points",
        `A stroke takes at most ${WHITEBOARD_INK_POINT_LIMIT} points, got ${count}.`,
      )
    : null;

/**
 * Converts stored strokes to what Smart assist fits, each in its own place: layer, frame, group,
 * layout cell and steps. Strokes nothing fits stay; `changed` is false when that is all of them.
 * `ids` names the result in the order given.
 */
export function convertStrokes(text, ids, options = {}) {
  const common = { session: {}, ...options };
  const read = boardOf(text, common);
  if (!read.ok) return read;
  const byId = new Map(read.board.objects.map((object) => [object.id, object]));
  let result = { ok: true, text, changed: false };
  const out = [];
  for (const id of ids) {
    const object = byId.get(id);
    const shape = object?.type === "ink" ? assistObject(object) : null;
    if (!shape) {
      out.push(id);
      continue;
    }
    const next = replaceObject(result.text, id, shape, common);
    if (!next.ok) return next;
    out.push(next.ids[0]);
    result = { ok: true, text: next.text, changed: true };
  }
  return { ...result, ids: out };
}

/**
 * The strokes an eraser may take: not locked, in no locked group at any level, and with no such
 * connector attached, which would have to go with the stroke.
 */
export function erasableStrokes(board) {
  const owner = new Map();
  for (const object of board.objects)
    if (object.type === "group")
      for (const member of object.members) owner.set(member, object);
  const locked = (object) => {
    const seen = new Set();
    for (let at = object; at && !seen.has(at.id); at = owner.get(at.id)) {
      if (at.locked) return true;
      seen.add(at.id);
    }
    return false;
  };
  const held = new Set();
  for (const object of board.objects)
    if (object.type === "connector" && locked(object))
      for (const end of [object.from, object.to]) held.add(end?.object);
  return board.objects.filter(
    (object) =>
      object.type === "ink" && !held.has(object.id) && !locked(object),
  );
}

/** Whole strokes by rectangle, as a selection rectangle takes them (`touching` or `enclosing`). */
export function strokesInRect(board, rect, mode = "touching") {
  const test = mode === "enclosing" ? holds : meets;
  return erasableStrokes(board)
    .filter(({ id }) => test(rect, unitBounds(board, id)))
    .map(({ id }) => id);
}

/** Removes whole strokes; refuses an ID that is not ink. */
export function eraseStrokes(text, ids, options = {}) {
  const common = { session: {}, ...options };
  const read = boardOf(text, common);
  if (!read.ok) return read;
  const other = read.board.objects.find(
    (object) => object.type !== "ink" && ids.includes(object.id),
  );
  if (other)
    return {
      ok: false,
      reason: "wrong-type",
      detail: `"${other.id}" is a ${other.type}; erase takes ink strokes only.`,
    };
  return removeObjects(text, ids, common);
}
