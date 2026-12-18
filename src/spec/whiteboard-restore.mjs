/**
 * DG-541: brings objects of an earlier revision of a board back onto the board as it is now, in
 * the browser and over MCP. One edit command like those of whiteboard-edit.mjs: text in, text
 * out, or a refusal; nothing else on the board changes.
 *
 * - What comes back: the objects named, every member of the containers among them, and the
 *   connectors of that revision between two of those objects. An object the board still has (the
 *   same ID and type) stays as it is: later work is never undone.
 * - IDs: the original one when nothing on the board uses it, else a new one. Containers and
 *   connectors that come back name the new one.
 * - A connector end whose object is neither on the board nor coming back becomes a free point
 *   where it was drawn.
 * - Place: each object returns to its layer (above the nearest one below it that is still
 *   there), and to its frame, its group and its layout cell when those are still there and free.
 * - `notes` says everything that differs from the earlier revision, in the order found.
 *
 * The caller saves the result as an ordinary revision that names the earlier one
 * (`returnedFromRevisionIds`), which is how the server accepts a deleted ID again.
 */
import { asArray, common, refuse, run } from "./whiteboard-edit.mjs";
import {
  anchorPoint,
  connectorEnds,
  unitBounds,
} from "./whiteboard-geometry.mjs";
import { loadWhiteboard, parseWhiteboard } from "./whiteboard-source.mjs";

/** What a note can say, as `code`. */
export const RESTORE_NOTE_CODES = Object.freeze([
  "still-there",
  "id-in-use",
  "rebound",
  "unbound",
  "left-out",
]);

const clone = (value) => JSON.parse(JSON.stringify(value));
const round2 = (value) => Math.round(value * 100) / 100 + 0;
const quote = (id) => JSON.stringify(String(id).slice(0, 64));

const membersOf = (object) =>
  object.type === "layout"
    ? asArray(object.cells).flatMap((cell) => asArray(cell?.members))
    : object.type === "group" || object.type === "frame"
      ? asArray(object.members)
      : [];

/** The earlier board: its objects as written, by ID, and as read (for geometry). */
function earlier(fromText) {
  const { board } = loadWhiteboard(fromText);
  const value = board ? parseWhiteboard(fromText).value : null;
  if (!board || !value)
    refuse("invalid", "The earlier version is not a readable whiteboard.");
  const objects = asArray(value.objects);
  return { board, objects, byId: new Map(objects.map((o) => [o.id, o])) };
}

/**
 * `ids` with their containers' members and the connectors between two of them, in the earlier
 * board's order.
 */
function closure(then, ids) {
  const set = new Set();
  const walk = (id) => {
    const object = then.byId.get(id);
    if (!object || set.has(id)) return;
    set.add(id);
    for (const member of membersOf(object)) walk(member);
  };
  for (const id of ids) walk(id);
  const ends = new Set(set);
  for (const id of set)
    for (const cell of asArray(then.byId.get(id).cells)) ends.add(cell.id);
  for (const object of then.objects)
    if (
      object.type === "connector" &&
      [object.from, object.to].every((end) => ends.has(end?.object))
    )
      set.add(object.id);
  return then.objects.filter((object) => set.has(object.id));
}

/** Where the earlier board drew one end of `connector`. */
function drawnEnd(then, connector, side) {
  const read = then.board.objects.find((o) => o.id === connector.id);
  const point = connectorEnds(then.board, read)?.[side];
  if (point) return { x: round2(point.x), y: round2(point.y) };
  const end = read[side];
  const box = unitBounds(then.board, end.object);
  const at = box ? anchorPoint(box, end.anchor) : { x: 0, y: 0 };
  return { x: round2(at.x), y: round2(at.y) };
}

/**
 * Restores the objects `ids` of the board `fromText` onto the board `text`. `ids` of the answer
 * are the restored objects' IDs on the board now, `restored` maps each earlier ID to it, and
 * `notes` are `{ code, id, newId?, end?, message }` (`RESTORE_NOTE_CODES`).
 */
export function restoreObjects(text, fromText, ids, options = {}) {
  return run(text, common(options), (model) => {
    if (!Array.isArray(ids) || ids.length === 0)
      refuse("bad-argument", "Name at least one object ID.");
    const then = earlier(fromText);
    for (const id of ids)
      if (typeof id !== "string" || !then.byId.has(id))
        refuse("not-found", `The earlier version has no object ${quote(id)}.`);
    const notes = [];
    const alive = (object) => model.byId.get(object.id)?.type === object.type;
    const back = [];
    for (const object of closure(then, ids)) {
      if (!alive(object)) back.push(object);
      else if (ids.includes(object.id))
        notes.push({
          code: "still-there",
          id: object.id,
          message: `${quote(object.id)} is still on the board; it was left as it is.`,
        });
    }
    if (back.length === 0)
      refuse(
        "bad-argument",
        "Nothing to restore: everything named is still on the board.",
      );

    // The ID each object and cell comes back with.
    const renamed = new Map();
    const take = (id, fresh) => {
      if (!model.used.has(id) && !model.allocated.has(id)) {
        model.allocated.add(id);
        return id;
      }
      const next = fresh();
      renamed.set(id, next);
      notes.push({
        code: "id-in-use",
        id,
        newId: next,
        message: `${quote(id)} is used by something else now; restored as ${quote(next)}.`,
      });
      return next;
    };
    const now = new Map();
    for (const object of back)
      now.set(
        object.id,
        take(object.id, () => model.newId(object.type)),
      );
    const cellsNow = new Map();
    for (const object of back)
      for (const [index, cell] of asArray(object.cells).entries())
        cellsNow.set(
          cell.id,
          take(cell.id, () => model.newCellId(now.get(object.id), index)),
        );

    /** The ID on the new board of what the earlier board called `id`, or null. */
    const target = (id) => {
      const known = now.get(id) ?? cellsNow.get(id);
      if (known) return known;
      const object = then.byId.get(id);
      if (object) return alive(object) ? id : null;
      // A cell of a layout that is still on the board.
      const layout = model.layoutOf(id);
      return layout && then.byId.get(layout.id)?.type === "layout" ? id : null;
    };
    const rebound = (id, what, old, next) => {
      if (renamed.has(old))
        notes.push({
          code: "rebound",
          id,
          newId: next,
          message: `${quote(id)} ${what} ${quote(next)} in place of ${quote(old)}.`,
        });
    };
    const kindOf = (container) =>
      container.type === "layout" ? "cell" : container.type;

    /** The members `list` of a restored `container` that can be its members now. */
    const membersNow = (container, list) =>
      asArray(list).flatMap((old) => {
        const id = target(old);
        // One of them may have a container of this kind of its own by now: it keeps that.
        const taken =
          id !== null &&
          !now.has(old) &&
          model.containerOf(id, kindOf(container)) !== null;
        if (id === null || taken) {
          notes.push({
            code: "left-out",
            id: old,
            message: `${quote(old)} is somewhere else now; ${quote(now.get(container.id))} comes back without it.`,
          });
          return [];
        }
        rebound(now.get(container.id), "holds", old, id);
        return [id];
      });

    const copies = new Map();
    for (const object of back) {
      const copy = { ...clone(object), id: now.get(object.id) };
      if (copy.type === "connector")
        for (const side of ["from", "to"]) {
          const old = copy[side]?.object;
          if (typeof old !== "string") continue;
          const id = target(old);
          if (id === null) {
            copy[side] = { point: drawnEnd(then, object, side) };
            notes.push({
              code: "unbound",
              id: copy.id,
              end: side,
              message: `${quote(copy.id)} was connected to ${quote(old)}, which is no longer on the board; its ${side} end is free now.`,
            });
          } else {
            copy[side].object = id;
            rebound(copy.id, "connects to", old, id);
          }
        }
      else if (copy.type === "layout")
        copy.cells = asArray(copy.cells).map((cell) => ({
          ...cell,
          id: cellsNow.get(cell.id),
          ...(cell.members === undefined
            ? {}
            : { members: membersNow(object, cell.members) }),
        }));
      else if (Array.isArray(copy.members))
        copy.members = membersNow(object, copy.members);
      copies.set(object.id, copy);
    }
    // A group holds two or more: one that lost its members to another place does not come back.
    for (let again = true; again;) {
      again = false;
      for (const [old, copy] of copies)
        if (copy.type === "group" && copy.members.length < 2) {
          copies.delete(old);
          for (const other of copies.values())
            for (const holder of [other, ...asArray(other.cells)])
              if (Array.isArray(holder.members))
                holder.members = holder.members.filter((id) => id !== copy.id);
          notes.push({
            code: "left-out",
            id: old,
            message: `The group ${quote(old)} has fewer than two members left; it does not come back.`,
          });
          again = true;
        }
    }
    if (copies.size === 0)
      refuse("bad-argument", "Nothing to restore: the group has no members.");

    // Layers: right above the nearest earlier neighbour below that is on the board.
    const list = [...model.objects];
    let below = null;
    for (const object of then.objects) {
      const copy = copies.get(object.id);
      if (copy) {
        list.splice(below === null ? 0 : list.indexOf(below) + 1, 0, copy);
        below = copy;
      } else if (alive(object)) below = model.byId.get(object.id);
    }
    model.setObjects(list);

    // Back into the frame, group and cell that stayed, where there is room.
    for (const holder of then.objects) {
      if (copies.has(holder.id) || !alive(holder)) continue;
      const live = model.byId.get(holder.id);
      const slots =
        holder.type === "layout"
          ? asArray(holder.cells).map((cell) => [
              cell.members,
              asArray(live.cells).find((c) => c.id === cell.id),
            ])
          : [[holder.members, live]];
      for (const [members, slot] of slots)
        for (const old of asArray(members)) {
          const copy = copies.get(old);
          if (!copy || !slot) continue;
          const full =
            holder.type === "layout"
              ? asArray(slot.members).length > 0
              : holder.type === "group" && live.locked === true;
          if (full)
            notes.push({
              code: "left-out",
              id: copy.id,
              message:
                holder.type === "layout"
                  ? `The cell ${quote(slot.id)} holds something else now; ${quote(copy.id)} comes back beside it.`
                  : `The group ${quote(live.id)} is locked; ${quote(copy.id)} comes back outside it.`,
            });
          else slot.members = [...asArray(slot.members), copy.id];
        }
    }
    model.reindex();
    return {
      ids: [...copies.values()].map((copy) => copy.id),
      restored: Object.fromEntries(
        [...copies].map(([old, copy]) => [old, copy.id]),
      ),
      notes,
    };
  });
}

/**
 * The objects of the board `fromText` that `text` no longer has, in the earlier order: what
 * "Restore selected" offers. An ID that names another kind of object now counts as gone.
 */
export function removedObjects(text, fromText) {
  const now = new Map(
    asArray(parseWhiteboard(text).value?.objects).map((object) => [
      object?.id,
      object?.type,
    ]),
  );
  return asArray(parseWhiteboard(fromText).value?.objects)
    .filter((object) => now.get(object?.id) !== object?.type)
    .map((object) => object.id);
}
