/**
 * DG-542: copying part of one board onto another (or onto itself), React free and also run by
 * the server (MCP `whiteboard` verb `copy` with a scope). Two steps:
 *
 * - `clipOf(text, ids)` reads a scope of a board into a clip: the objects named, every member
 *   of the containers among them, and the connectors between two of those. A named connector
 *   whose other end is outside keeps that end as a free point where it was drawn; a connector
 *   that was not named and reaches outside stays behind. Both are noted. With `steps`, the
 *   walkthrough steps that show only what the clip holds come along.
 * - `pasteClip(text, clip, options)` puts a clip on a board as one edit command (text in, text
 *   out, or a refusal). Every object, layout cell and step gets a new ID; connectors, groups,
 *   frames, layout cells and steps name the new IDs; the whole clip moves by one exact offset so
 *   its box is centred on `at`. Objects the caller cannot take (`leaveOut`: a reference the
 *   person cannot open, a picture that could not be copied) stay out; a connector bound to one
 *   gets a free end where it was drawn, and a group left with fewer than two members dissolves.
 *
 * The notes of both say what differs from the source, in the order found. Their `code` is one of
 * `REMAP_NOTE_CODES`; the browser groups them by `reason` for its "{n} items were not copied."
 * notice. Restore (whiteboard-restore.mjs, DG-541) keeps its own rules: there an object keeps its
 * ID when it is free.
 */
import { asArray, common, refuse, run, shift } from "./whiteboard-edit.mjs";
import {
  anchorPoint,
  boundsOf,
  connectorEnds,
  unitBounds,
} from "./whiteboard-geometry.mjs";
import { loadWhiteboard, parseWhiteboard } from "./whiteboard-source.mjs";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

/** What a clip is, in the text a copy puts on the clipboard. */
export const CLIP_FORMAT = "atlas.whiteboard-clip";
export const CLIP_VERSION = 1;

/** What a note can say. */
export const REMAP_NOTE_CODES = Object.freeze([
  /** A copied connector's end lost its object: it is a free point now. */
  "unbound",
  /** A connector between the copy and something outside it stayed behind. */
  "connector-outside",
  /** An object the caller left out (`leaveOut`), with its reason. */
  "left-out",
  /** A group with fewer than two members left: what is left of it takes its place. */
  "group-dissolved",
]);

/** Why the caller leaves an object out (`pasteClip` option `leaveOut`). */
export const LEAVE_OUT_REASONS = Object.freeze(["restricted", "picture"]);

const clone = (value) => JSON.parse(JSON.stringify(value));
const round2 = (value) => Math.round(value * 100) / 100 + 0;
const quote = (id) => JSON.stringify(String(id).slice(0, 64));
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const membersOf = (object) =>
  object.type === "layout"
    ? asArray(object.cells).flatMap((cell) => asArray(cell?.members))
    : object.type === "group" || object.type === "frame"
      ? asArray(object.members)
      : [];

/** The board as written (`value`, what is copied) and as read (`board`, for geometry). */
function readBoard(text) {
  const { board } = loadWhiteboard(text);
  const value = board ? parseWhiteboard(text).value : null;
  if (!board || !value)
    refuse("invalid", "The board to copy from is not a readable whiteboard.");
  const objects = asArray(value.objects);
  return {
    board,
    value,
    objects,
    byId: new Map(objects.map((o) => [o.id, o])),
  };
}

/** Where `board` draws the `side` end of the connector `id`. */
function drawnEnd(board, id, side) {
  const read = board.objects.find((o) => o.id === id);
  const point = read && connectorEnds(board, read)?.[side];
  if (point) return { x: round2(point.x), y: round2(point.y) };
  const end = read?.[side];
  const box = end?.object ? unitBounds(board, end.object) : null;
  const at = box ? anchorPoint(box, end.anchor) : { x: 0, y: 0 };
  return { x: round2(at.x), y: round2(at.y) };
}

/** The IDs a step's view names: its frame, layout, cell or objects; null for an area or rect. */
function viewTargets(view) {
  if (!isRecord(view)) return null;
  for (const key of ["frame", "layout", "cell"])
    if (typeof view[key] === "string") return [view[key]];
  if (Array.isArray(view.objects)) return view.objects;
  return null;
}

/**
 * The clip of the objects `ids` of the board `text`: `{ ok, clip, notes }`, or a refusal. The
 * clip is `{ format, version, objects, ends, steps, bounds }`: the objects as written, in z-order;
 * `ends` the drawn point of every bound connector end (so a paste can free one); the steps that
 * show only what the clip holds (with `steps`); the box of it all.
 */
export function clipOf(text, ids, { steps = false } = {}) {
  try {
    if (!Array.isArray(ids) || ids.length === 0)
      refuse("bad-argument", "Name at least one object ID.");
    const source = readBoard(text);
    for (const id of ids)
      if (typeof id !== "string" || !source.byId.has(id))
        refuse("not-found", `The board has no object ${quote(id)}.`);
    const set = new Set();
    const walk = (id) => {
      const object = source.byId.get(id);
      if (!object || set.has(id)) return;
      set.add(id);
      for (const member of membersOf(object)) walk(member);
    };
    for (const id of ids) walk(id);
    const inside = new Set(set);
    for (const id of set)
      for (const cell of asArray(source.byId.get(id).cells))
        inside.add(cell.id);
    const notes = [];
    for (const object of source.objects) {
      if (object.type !== "connector") continue;
      const ends = [object.from, object.to].map((end) => end?.object);
      const bound = ends.filter((end) => typeof end === "string");
      if (set.has(object.id)) continue;
      if (bound.length > 0 && bound.every((end) => inside.has(end)))
        set.add(object.id);
      else if (bound.some((end) => inside.has(end)))
        notes.push({
          code: "connector-outside",
          id: object.id,
          message: `${quote(object.id)} connects to something outside the copy; it stays behind.`,
        });
    }
    const ends = {};
    const objects = source.objects
      .filter((object) => set.has(object.id))
      .map((object) => {
        const copy = clone(object);
        if (copy.type !== "connector") return copy;
        for (const side of ["from", "to"]) {
          const end = copy[side]?.object;
          if (typeof end !== "string") continue;
          const at = drawnEnd(source.board, copy.id, side);
          if (inside.has(end)) {
            ends[copy.id] = { ...ends[copy.id], [side]: at };
            continue;
          }
          copy[side] = { point: at };
          notes.push({
            code: "unbound",
            id: copy.id,
            end: side,
            message: `${quote(copy.id)} was connected to ${quote(end)}, which is not in the copy; its ${side} end is free now.`,
          });
        }
        return copy;
      });
    const box = boundsOf(source.board, [...set]);
    if (!box)
      refuse("bad-argument", "Nothing to copy: the objects have no place.");
    const taken = steps
      ? asArray(source.value.steps)
          .filter((step) => {
            const targets = viewTargets(step?.view);
            return targets !== null && targets.every((id) => inside.has(id));
          })
          .map(clone)
      : [];
    return {
      ok: true,
      clip: {
        format: CLIP_FORMAT,
        version: CLIP_VERSION,
        objects,
        ends,
        steps: taken,
        bounds: {
          x: round2(box.x),
          y: round2(box.y),
          w: round2(box.w),
          h: round2(box.h),
        },
      },
      notes,
    };
  } catch (error) {
    // A refusal (`refuse`) carries its reason; anything else is a bug and goes on.
    if (typeof error?.reason !== "string") throw error;
    return { ok: false, reason: error.reason, detail: error.message };
  }
}

/** Whether `value` has the shape of a clip this module wrote. */
export function isClip(value) {
  return (
    isRecord(value) &&
    value.format === CLIP_FORMAT &&
    value.version === CLIP_VERSION &&
    Array.isArray(value.objects) &&
    value.objects.length > 0 &&
    value.objects.every(
      (object) => isRecord(object) && typeof object.id === "string",
    ) &&
    isRecord(value.bounds) &&
    ["x", "y", "w", "h"].every((side) => Number.isFinite(value.bounds[side]))
  );
}

/**
 * Puts `clip` on the board `text`. Options (besides the edit options): `at` the board point the
 * clip's box is centred on (null or absent: where it was); `leaveOut` `{ id: reason }`
 * (`LEAVE_OUT_REASONS`); `media` `{ sourceMedia: targetMedia }` for the pictures copied into the
 * target board's own media; `steps` true to add the clip's steps after the board's own. The
 * answer's `ids` are the new IDs of the objects that came, in z-order; `copies` maps each source
 * ID (cells and steps included) to its new one; `notes` as `clipOf`'s.
 */
export function pasteClip(text, clip, options = {}) {
  return run(text, common(options), (model) => {
    if (!isClip(clip))
      refuse("bad-argument", "The clipboard holds no whiteboard objects.");
    const leaveOut = isRecord(options.leaveOut) ? options.leaveOut : {};
    const media = isRecord(options.media) ? options.media : {};
    const notes = [];
    const objects = clip.objects.map(clone);
    const byId = new Map(objects.map((object) => [object.id, object]));
    const gone = new Set();
    for (const object of objects) {
      const reason = leaveOut[object.id];
      if (!LEAVE_OUT_REASONS.includes(reason)) continue;
      // A container left out takes its members with it.
      const walk = (id) => {
        const inner = byId.get(id);
        if (!inner || gone.has(id)) return;
        gone.add(id);
        for (const member of membersOf(inner)) walk(member);
      };
      walk(object.id);
      notes.push({
        code: "left-out",
        id: object.id,
        reason,
        message:
          reason === "restricted"
            ? `${quote(object.id)} is a reference you cannot open; it was not copied.`
            : `The picture ${quote(object.id)} could not be copied.`,
      });
    }
    const cells = new Map();
    for (const object of objects)
      for (const cell of asArray(object.cells)) cells.set(cell.id, object.id);
    const kept = (id) =>
      (byId.has(id) && !gone.has(id)) ||
      (cells.has(id) && !gone.has(cells.get(id)));
    // Members of what stays, without what is left out; a group of fewer than two dissolves.
    for (let again = true; again;) {
      again = false;
      for (const object of objects) {
        if (gone.has(object.id)) continue;
        if (Array.isArray(object.members))
          object.members = object.members.filter(kept);
        for (const cell of asArray(object.cells))
          if (Array.isArray(cell.members))
            cell.members = cell.members.filter(kept);
        if (object.type === "group" && object.members.length < 2) {
          gone.add(object.id);
          // As `ungroup`: what is left of the group takes its place in member lists.
          const swap = (members) =>
            members.flatMap((id) => (id === object.id ? object.members : [id]));
          for (const other of objects) {
            if (Array.isArray(other.members))
              other.members = swap(other.members);
            for (const cell of asArray(other.cells))
              if (Array.isArray(cell.members))
                cell.members = swap(cell.members);
          }
          notes.push({
            code: "group-dissolved",
            id: object.id,
            message: `The group ${quote(object.id)} has fewer than two members in the copy; what is left of it takes its place.`,
          });
          again = true;
        }
      }
    }
    const coming = objects.filter((object) => !gone.has(object.id));
    if (!coming.some((object) => object.type !== "connector"))
      refuse("bad-argument", "Nothing to paste: everything was left out.");

    // New IDs for every object, then every cell.
    const copies = new Map();
    for (const object of coming)
      copies.set(object.id, model.newId(object.type));
    for (const object of coming)
      for (const [index, cell] of asArray(object.cells).entries())
        copies.set(cell.id, model.newCellId(copies.get(object.id), index));
    const mapped = (id) => copies.get(id);

    const dx = isRecord(options.at)
      ? round2(options.at.x - (clip.bounds.x + clip.bounds.w / 2))
      : 0;
    const dy = isRecord(options.at)
      ? round2(options.at.y - (clip.bounds.y + clip.bounds.h / 2))
      : 0;
    const ends = isRecord(clip.ends) ? clip.ends : {};
    const placed = [];
    for (const object of coming) {
      const copy = { ...object, id: mapped(object.id) };
      if (copy.type === "connector") {
        let ok = true;
        for (const side of ["from", "to"]) {
          const end = copy[side]?.object;
          if (typeof end !== "string") continue;
          if (copies.has(end)) {
            copy[side] = { ...copy[side], object: mapped(end) };
            continue;
          }
          const at = ends[object.id]?.[side];
          if (!isRecord(at)) {
            ok = false;
            break;
          }
          copy[side] = { point: { x: at.x, y: at.y } };
          notes.push({
            code: "unbound",
            id: object.id,
            end: side,
            message: `${quote(object.id)} was connected to ${quote(end)}, which was not copied; its ${side} end is free now.`,
          });
        }
        if (!ok) continue;
      }
      if (Array.isArray(copy.members)) copy.members = copy.members.map(mapped);
      if (Array.isArray(copy.cells))
        copy.cells = copy.cells.map((cell) => ({
          ...cell,
          id: mapped(cell.id),
          ...(Array.isArray(cell.members)
            ? { members: cell.members.map(mapped) }
            : {}),
        }));
      if (copy.type === "image" && typeof media[copy.media] === "string")
        copy.media = media[copy.media];
      shift(copy, dx, dy);
      placed.push(copy);
    }
    model.setObjects([...model.objects, ...placed]);

    if (options.steps === true)
      for (const step of asArray(clip.steps)) {
        if (!isRecord(step) || !isRecord(step.view)) continue;
        const targets = viewTargets(step.view);
        if (!targets || !targets.every((id) => copies.has(id))) continue;
        const [key] = Object.keys(step.view);
        const view =
          key === "objects"
            ? { objects: step.view.objects.map(mapped) }
            : { [key]: mapped(step.view[key]) };
        const id = model.newId("step");
        copies.set(step.id, id);
        if (!Array.isArray(model.value.steps)) model.value.steps = [];
        model.value.steps.push({
          id,
          ...(typeof step.title === "string" ? { title: step.title } : {}),
          ...(typeof step.caption === "string"
            ? { caption: step.caption }
            : {}),
          view,
        });
      }
    model.reindex();
    return {
      ids: placed.map((object) => object.id),
      copies: Object.fromEntries(copies),
      notes,
    };
  });
}

/**
 * The board `text` with every placement of a document named in `assets` (`{ old: new }`)
 * placing the new one: a whole-board copy's own charts (DG-542). Each value is replaced where it
 * is written, in the quotes it was written in, so swapping a document ID for another of the same
 * length leaves every other byte, and the place of every diagnostic, as it was. Answers
 * `{ text, ids }`, `ids` the placements changed in board order (the text unchanged when there is
 * none); null when the text is not a board this can change exactly (a value written as an alias,
 * a block scalar or with a tag).
 */
export function rebindAssets(text, assets) {
  const document = parseDocument(text);
  if (document.errors.length > 0 || !isMap(document.contents)) return null;
  const objects = document.contents.get("objects", true);
  if (objects === undefined) return { text, ids: [] };
  if (!isSeq(objects)) return null;
  const edits = [];
  for (const item of objects.items) {
    if (!isMap(item) || item.get("type") !== "placement") continue;
    const node = item.get("asset", true);
    if (!isScalar(node) || typeof node.value !== "string") continue;
    if (!Object.hasOwn(assets, node.value)) continue;
    const next = assets[node.value];
    const [start, end] = node.range ?? [];
    const raw = Number.isInteger(start) ? text.slice(start, end) : "";
    const quote = raw[0] === '"' || raw[0] === "'" ? raw[0] : "";
    if (
      typeof next !== "string" ||
      node.tag ||
      raw !== `${quote}${node.value}${quote}`
    )
      return null;
    edits.push({
      start,
      end,
      value: `${quote}${next}${quote}`,
      id: item.get("id"),
    });
  }
  let out = text;
  for (const edit of [...edits].reverse())
    out = out.slice(0, edit.start) + edit.value + out.slice(edit.end);
  return { text: out, ids: edits.map((edit) => String(edit.id)) };
}
