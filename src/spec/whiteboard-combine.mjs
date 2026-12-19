/**
 * DG-567: combining a stale whiteboard proposal with the board Public holds now. React free and
 * run by the server (the proposal's combine preview and combine) and by the browser's dialog.
 *
 * Three boards: `base`, the publication the proposal was made from; `ours`, the board the
 * proposal submits; `theirs`, the board Public holds now. The combined board starts from
 * `theirs` and applies what `ours` changed since `base`, item by item (objects, layout cells,
 * areas, guides, steps, each by its ID) and property by property (supervisor product calls
 * 2026-12-19, recorded in the DG-567 log):
 *
 * - A property is one key of an item, except that geometry is one property (an object's `box`;
 *   an ink stroke's `at` and `points`; an area's `rect`; a guide's `axis` and `at`; a layout's
 *   tracks; a layout cell's box or grid place): never half a geometry. A text is one property
 *   too: it is never merged inside. Each style key is its own property.
 * - A property only one side changed takes that side's value; both changed it the same way, the
 *   one value. Both changed it differently: a conflict.
 * - Members (of a frame, group or layout cell) combine as sets: what either side added, less
 *   what either side took out.
 * - An item one side deleted and the other changed is a conflict; deleted on one side and
 *   unchanged on the other, it is gone. An item either side added is kept.
 * - A conflict is chosen per item: `resolutions[id]` is `"yours"` (what the proposal had) or
 *   `"published"` (what Public has); a layout cell's conflicts are its layout's, and the board's
 *   own title, style and overview are `board.title`, `board.style` and `board.overview` (an ID
 *   never holds a dot). Keeping yours of an item Public deleted gives it a new ID,
 *   since Public retired the old one.
 * - An item the proposal added under an ID Public now uses, or retired, gets a new ID too, and
 *   what the proposal points at it follows.
 * - The order (z-order, steps) is Public's, unless only the proposal reordered.
 * - What is left pointing at something gone follows the copy rules (whiteboard-remap.mjs): a
 *   connector end becomes a free point where it was drawn, a member leaves its container, a
 *   group with fewer than two members dissolves, a step keeps the place it showed. Each is a
 *   note. So is an object two sides put in different frames, groups or cells: it keeps Public's.
 *
 * `combineBoards({ base, ours, theirs, retiredIds, avoidIds, resolutions })` answers
 * `{ outcome: "clean" | "conflicts" | "invalid", text?, conflicts, notes, renamed, detail? }`.
 * `text` (with outcome "clean") is written through the edit pipeline from `theirs`, so it
 * validates and prints as the editor prints. `conflicts` always lists every conflict with its
 * choice (null while open); outcome is "conflicts" while any is open. `retiredIds` are the IDs
 * the target's chain retired; `avoidIds` IDs a new ID must not take besides (the proposal
 * copy's retired IDs).
 */
import { asArray, common, newObjectId, run } from "./whiteboard-edit.mjs";
import { anchorPoint, boundsOf } from "./whiteboard-geometry.mjs";
import {
  normalizeWhiteboard,
  parseWhiteboard,
  validateWhiteboard,
} from "./whiteboard-source.mjs";

/** What a note can say. */
export const COMBINE_NOTE_CODES = Object.freeze([
  /** A connector's end lost its object: it is a free point where it was drawn. */
  "unbound",
  /** A connector whose end could not be placed left the board. */
  "left-out",
  /** A group with fewer than two members left: its members stay, ungrouped. */
  "group-dissolved",
  /** A step whose target is gone shows the place it had. */
  "step-kept",
  /** An object both sides put into different containers keeps Public's. */
  "membership-published",
  /** Something the proposal added took a new ID: Public uses or retired its ID. */
  "renamed",
]);

export const COMBINE_CHOICES = Object.freeze(["yours", "published"]);

/** The kinds of conflict: both changed the item, or one deleted what the other changed. */
export const COMBINE_CONFLICT_KINDS = Object.freeze([
  "both-changed",
  "deleted-in-published",
  "deleted-in-yours",
]);

const LISTS = ["objects", "areas", "guides", "steps"];
const LIST_KIND = {
  objects: "object",
  areas: "area",
  guides: "guide",
  steps: "step",
};
const CELL_GEOMETRY = ["box", "column", "row", "columnSpan", "rowSpan"];

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const clone = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));

/** A key-order-free text of a value, to compare two. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}
const same = (a, b) => canonical(a) === canonical(b);

/** The properties of an item: `[name, keys]`, geometry and tracks grouped. */
function propertiesOf(kind, type, items) {
  const groups =
    kind === "cell"
      ? [["geometry", CELL_GEOMETRY]]
      : kind === "area"
        ? [["geometry", ["rect"]]]
        : kind === "guide"
          ? [["geometry", ["axis", "at"]]]
          : kind === "object" && type === "ink"
            ? [["geometry", ["at", "points"]]]
            : kind === "object" && type === "layout"
              ? [
                  ["geometry", ["box"]],
                  ["tracks", ["columns", "rows", "gap"]],
                ]
              : kind === "object"
                ? [["geometry", ["box"]]]
                : [];
  const grouped = new Set(groups.flatMap(([, keys]) => keys));
  const keys = new Set();
  for (const item of items)
    if (isRecord(item)) for (const key of Object.keys(item)) keys.add(key);
  const out = [...groups];
  for (const key of keys)
    if (key !== "id" && key !== "type" && !grouped.has(key))
      out.push([key, [key]]);
  return out;
}

const pick = (item, keys) => {
  const out = {};
  for (const key of keys) if (item?.[key] !== undefined) out[key] = item[key];
  return out;
};

/** Members as sets: Public's order, less what either side took out, plus what ours added. */
function mergeMembers(b, o, t) {
  const base = new Set(asArray(b));
  const ours = new Set(asArray(o));
  const out = asArray(t).filter((id) => !(base.has(id) && !ours.has(id)));
  for (const id of asArray(o))
    if (!base.has(id) && !out.includes(id)) out.push(id);
  return out;
}

/**
 * The order of a list: Public's, unless only the proposal reordered what all three hold. What
 * one side alone holds goes after its nearest predecessor on that side.
 */
function mergeOrder(bIds, oIds, tIds, kept) {
  const inAll = (id) =>
    bIds.includes(id) && oIds.includes(id) && tIds.includes(id);
  const seq = (ids) => ids.filter(inAll).join("\n");
  const oursOnly = seq(tIds) === seq(bIds) && seq(oIds) !== seq(bIds);
  const [lead, other] = oursOnly ? [oIds, tIds] : [tIds, oIds];
  const out = lead.filter((id) => kept.has(id));
  for (const source of [other, lead === tIds ? oIds : tIds])
    for (const [index, id] of source.entries()) {
      if (!kept.has(id) || out.includes(id)) continue;
      let at = 0;
      for (let k = index - 1; k >= 0; k -= 1) {
        const before = out.indexOf(source[k]);
        if (before >= 0) {
          at = before + 1;
          break;
        }
      }
      out.splice(at, 0, id);
    }
  for (const id of kept) if (!out.includes(id)) out.push(id);
  return out;
}

/**
 * One item's three-way merge. `choice` settles its conflicting properties ("yours" or
 * "published"; null leaves Public's in place). Answers the merged item and the properties in
 * conflict.
 */
function mergeItem(kind, b, o, t, choice) {
  const type = t?.type ?? o?.type;
  const out = clone(t);
  const conflicted = [];
  for (const [name, keys] of propertiesOf(kind, type, [b, o, t])) {
    if (name === "members") {
      out.members = mergeMembers(b?.members, o?.members, t?.members);
      continue;
    }
    if (kind === "object" && type === "layout" && name === "cells") {
      const cells = mergeEntries("cell", b?.cells, o?.cells, t?.cells, choice);
      out.cells = cells.items;
      for (const conflict of cells.conflicts)
        conflicted.push(
          ...conflict.properties.map((p) => `${conflict.id}.${p}`),
        );
      continue;
    }
    const [vb, vo, vt] = [pick(b, keys), pick(o, keys), pick(t, keys)];
    let take = null;
    if (same(vo, vb) || same(vo, vt)) take = vt;
    else if (same(vt, vb)) take = vo;
    else {
      conflicted.push(name);
      take = choice === "yours" ? vo : vt;
    }
    for (const key of keys) delete out[key];
    Object.assign(out, clone(take));
  }
  return { item: out, conflicted };
}

/**
 * Merges one ID-keyed list. Answers the merged items, in order, and the conflicts: an item
 * changed on both sides, or deleted on one and changed on the other. `choiceOf(id)` settles a
 * conflict, or a cell list's `choice` settles all of them.
 */
function mergeEntries(kind, bList, oList, tList, choiceOf) {
  const choice = typeof choiceOf === "function" ? choiceOf : () => choiceOf;
  const byId = (list) =>
    new Map(
      asArray(list)
        .filter(isRecord)
        .map((item) => [item.id, item]),
    );
  const [B, O, T] = [byId(bList), byId(oList), byId(tList)];
  const items = new Map();
  const conflicts = [];
  const ids = new Set([...B.keys(), ...O.keys(), ...T.keys()]);
  for (const id of ids) {
    const [b, o, t] = [B.get(id), O.get(id), T.get(id)];
    const label = { id, item: kind, type: (t ?? o ?? b)?.type ?? null };
    if (b && o && t) {
      const merged = mergeItem(kind, b, o, t, choice(id));
      items.set(id, merged.item);
      if (merged.conflicted.length)
        conflicts.push({
          ...label,
          kind: "both-changed",
          properties: merged.conflicted,
        });
    } else if (b && o && !t) {
      if (same(o, b)) continue;
      conflicts.push({
        ...label,
        kind: "deleted-in-published",
        properties: [],
      });
      // Keeping yours of a cell is the layout's; an object takes a new ID (`renamePlan`).
      if (choice(id) === "yours") items.set(id, clone(o));
    } else if (b && !o && t) {
      if (same(t, b)) continue;
      conflicts.push({
        ...label,
        kind: "deleted-in-yours",
        properties: [],
      });
      if (choice(id) !== "yours") items.set(id, clone(t));
    } else if (!b && o && t) {
      // Both added the same ID: the same thing is one; otherwise ours took a new ID first.
      items.set(id, clone(t));
    } else if (!b && (o || t)) items.set(id, clone(o ?? t));
  }
  const order = mergeOrder(
    asArray(bList).map((item) => item?.id),
    asArray(oList).map((item) => item?.id),
    asArray(tList).map((item) => item?.id),
    new Set(items.keys()),
  );
  return { items: order.map((id) => items.get(id)), conflicts };
}

// ── IDs ─────────────────────────────────────────────────────────────────────

/** Every ID a board declares, cells included. */
function declared(board) {
  const ids = new Set();
  for (const object of asArray(board?.objects)) {
    if (typeof object?.id === "string") ids.add(object.id);
    for (const cell of asArray(object?.cells))
      if (typeof cell?.id === "string") ids.add(cell.id);
  }
  for (const list of ["areas", "guides", "steps"])
    for (const item of asArray(board?.[list]))
      if (typeof item?.id === "string") ids.add(item.id);
  return ids;
}

/** Renames IDs (and every reference to them) across a plain board, in place. */
function renameBoard(board, map) {
  if (map.size === 0) return;
  const to = (id) => map.get(id) ?? id;
  const end = (value) => {
    if (isRecord(value) && typeof value.object === "string")
      value.object = to(value.object);
  };
  for (const object of asArray(board.objects)) {
    object.id = to(object.id);
    if (Array.isArray(object.members)) object.members = object.members.map(to);
    for (const cell of asArray(object.cells)) {
      cell.id = to(cell.id);
      if (Array.isArray(cell.members)) cell.members = cell.members.map(to);
    }
    end(object.from);
    end(object.to);
  }
  for (const list of ["areas", "guides"])
    for (const item of asArray(board[list])) item.id = to(item.id);
  for (const step of asArray(board.steps)) {
    step.id = to(step.id);
    const view = step.view;
    if (!isRecord(view)) continue;
    for (const key of ["frame", "layout", "cell", "area"])
      if (typeof view[key] === "string") view[key] = to(view[key]);
    if (Array.isArray(view.objects)) view.objects = view.objects.map(to);
  }
}

const prefixOf = (kind, item) =>
  kind === "object"
    ? item.type
    : kind === "step"
      ? "step"
      : kind === "guide"
        ? "guide"
        : kind === "cell"
          ? null
          : "area";

/**
 * The new IDs of what ours brings that Public cannot take under its ID: an item ours added
 * whose ID Public now uses for something else or retired, and an item Public deleted that the
 * proposal keeps ("yours"). Cells of a renamed layout are renamed with it.
 */
function renamePlan(B, O, T, retired, avoid, choiceOf) {
  const bIds = declared(B);
  const tIds = declared(T);
  const taken = new Set([...declared(O), ...tIds, ...retired, ...avoid]);
  const map = new Map();
  const fresh = (kind, item) => {
    const type = prefixOf(kind, item);
    const id = type
      ? newObjectId({ objects: [] }, type, [...taken])
      : `${item.id}x`;
    let unique = id;
    while (taken.has(unique)) unique = `${unique}x`;
    taken.add(unique);
    return unique;
  };
  const itemsOf = (board) => {
    const out = new Map();
    for (const list of LISTS)
      for (const item of asArray(board[list])) out.set(item.id, item);
    for (const object of asArray(board.objects))
      for (const cell of asArray(object.cells)) out.set(cell.id, cell);
    return out;
  };
  const [bItem, tItem] = [itemsOf(B), itemsOf(T)];
  // `choice` is the item's own; a cell's is its layout's. `kept`: its layout takes a new ID.
  const visit = (kind, item, choice, kept) => {
    const id = item.id;
    const inBase = bIds.has(id);
    const keptDeleted =
      inBase &&
      !tIds.has(id) &&
      choice === "yours" &&
      !same(item, bItem.get(id));
    const added =
      !inBase &&
      (retired.has(id) || (tIds.has(id) && !same(item, tItem.get(id))));
    if (kept || keptDeleted || added) map.set(id, fresh(kind, item));
    for (const cell of asArray(item.cells))
      visit("cell", cell, choice, kept || keptDeleted);
  };
  for (const list of LISTS)
    for (const item of asArray(O[list]))
      visit(LIST_KIND[list], item, choiceOf(item.id), false);
  return map;
}

// ── After the merge: what points at something gone ──────────────────────────

/** The place of `id` on the first of `boards` that draws it. */
function placeOf(boards, id) {
  for (const board of boards) {
    try {
      const box = boundsOf(board, [id]);
      if (box) return box;
    } catch {
      // A board whose geometry cannot be read gives no place.
    }
  }
  return null;
}

function settleReferences(out, sources, notes) {
  const objectIds = () => new Set(asArray(out.objects).map((o) => o.id));
  const cellIds = () =>
    new Set(
      asArray(out.objects).flatMap((o) => asArray(o.cells).map((c) => c.id)),
    );
  // Membership: one frame, one group and one cell per object; Public's container wins.
  const published = new Map();
  for (const object of asArray(sources.theirs.objects)) {
    for (const member of asArray(object.members))
      published.set(`${object.type}:${member}`, object.id);
    for (const cell of asArray(object.cells))
      for (const member of asArray(cell.members))
        published.set(`cell:${member}`, cell.id);
  }
  const holders = new Map();
  const containers = [];
  for (const object of asArray(out.objects)) {
    if (object.type === "frame" || object.type === "group")
      containers.push([object.type, object.id, object]);
    for (const cell of asArray(object.cells))
      containers.push(["cell", cell.id, cell]);
  }
  for (const [kind, id, holder] of containers)
    for (const member of asArray(holder.members)) {
      const slot = `${kind}:${member}`;
      if (!holders.has(slot)) holders.set(slot, []);
      holders.get(slot).push([id, holder]);
    }
  for (const [slot, list] of holders) {
    if (list.length < 2) continue;
    const keep = published.get(slot) ?? list[0][0];
    const member = slot.slice(slot.indexOf(":") + 1);
    for (const [id, holder] of list)
      if (id !== keep)
        holder.members = holder.members.filter((m) => m !== member);
    notes.push({ code: "membership-published", id: member, container: keep });
  }
  // Members that are gone leave; a group of fewer than two dissolves (repeat: groups nest).
  for (;;) {
    const ids = objectIds();
    for (const object of asArray(out.objects)) {
      if (Array.isArray(object.members))
        object.members = object.members.filter((id) => ids.has(id));
      for (const cell of asArray(object.cells))
        if (Array.isArray(cell.members))
          cell.members = cell.members.filter((id) => ids.has(id));
    }
    const lone = asArray(out.objects).find(
      (object) => object.type === "group" && asArray(object.members).length < 2,
    );
    if (!lone) break;
    out.objects = out.objects.filter((object) => object !== lone);
    notes.push({ code: "group-dissolved", id: lone.id });
  }
  // Connector ends whose object or cell is gone become free points where they were drawn.
  const boards = [sources.ours, sources.theirs, sources.base];
  const bindable = new Set([...objectIds(), ...cellIds()]);
  const kept = [];
  for (const object of asArray(out.objects)) {
    if (object.type !== "connector") {
      kept.push(object);
      continue;
    }
    let lost = false;
    for (const side of ["from", "to"]) {
      const end = object[side];
      if (!isRecord(end) || typeof end.object !== "string") continue;
      if (bindable.has(end.object)) continue;
      const box = placeOf(boards, end.object);
      if (!box) {
        lost = true;
        break;
      }
      const point = anchorPoint(box, end.anchor);
      object[side] = {
        point: {
          x: Math.round(point.x * 100) / 100,
          y: Math.round(point.y * 100) / 100,
        },
      };
      notes.push({ code: "unbound", id: object.id, end: side });
    }
    if (lost) notes.push({ code: "left-out", id: object.id });
    else kept.push(object);
  }
  out.objects = kept;
  // A step whose target is gone keeps the place it showed.
  const present = new Set([
    ...objectIds(),
    ...cellIds(),
    ...asArray(out.areas).map((area) => area.id),
  ]);
  for (const step of asArray(out.steps)) {
    const view = step?.view;
    if (!isRecord(view)) continue;
    const was = ["frame", "layout", "cell", "objects"].find(
      (key) => view[key] !== undefined,
    );
    if (view.area !== undefined && !present.has(view.area)) {
      const area = [sources.ours, sources.theirs, sources.base]
        .flatMap((board) => asArray(board.areas))
        .find((a) => a.id === view.area);
      if (area?.rect) {
        step.view = { rect: clone(area.rect) };
        notes.push({ code: "step-kept", id: step.id });
      }
      continue;
    }
    if (!was) continue;
    const shown = was === "objects" ? asArray(view.objects) : [view[was]];
    if (shown.every((id) => present.has(id))) continue;
    const still = shown.filter((id) => present.has(id));
    if (was === "objects" && still.length > 0) {
      step.view = { objects: still };
      continue;
    }
    const box = unionOf(shown.map((id) => placeOf(boards, id)));
    if (box) {
      step.view = { rect: rectOf(box), was };
      notes.push({ code: "step-kept", id: step.id });
    }
  }
}

function unionOf(boxes) {
  const list = boxes.filter(Boolean);
  if (list.length === 0) return null;
  const x = Math.min(...list.map((b) => b.x));
  const y = Math.min(...list.map((b) => b.y));
  const right = Math.max(...list.map((b) => b.x + b.w));
  const bottom = Math.max(...list.map((b) => b.y + b.h));
  return { x, y, w: right - x, h: bottom - y };
}

const round2 = (value) => Math.round(value * 100) / 100 + 0;
const rectOf = (box) => ({
  x: round2(box.x),
  y: round2(box.y),
  w: Math.max(round2(box.w), 1),
  h: Math.max(round2(box.h), 1),
});

// ── The combine ────────────────────────────────────────────────────────────

function readBoard(text, which) {
  const parsed = parseWhiteboard(text);
  if (!parsed.value || parsed.diagnostics.length > 0)
    return { error: `The ${which} board cannot be read.` };
  if (validateWhiteboard(parsed.value).length > 0)
    return { error: `The ${which} board is not valid.` };
  return { value: parsed.value };
}

/**
 * Combines `ours` (the proposal) with `theirs` (Public now) since `base` (the proposal's base
 * publication). See the module comment.
 */
export function combineBoards({
  base,
  ours,
  theirs,
  retiredIds = [],
  avoidIds = [],
  resolutions = {},
}) {
  const boards = {};
  for (const [name, text, which] of [
    ["base", base, "earlier published"],
    ["ours", ours, "proposed"],
    ["theirs", theirs, "published"],
  ]) {
    const read = readBoard(text, which);
    if (read.error)
      return {
        outcome: "invalid",
        detail: read.error,
        conflicts: [],
        notes: [],
        renamed: [],
      };
    boards[name] = read.value;
  }
  const choiceOf = (id) =>
    COMBINE_CHOICES.includes(resolutions?.[id]) ? resolutions[id] : null;
  const retired = new Set(retiredIds);
  const avoid = new Set(avoidIds);
  // Ours with the IDs Public cannot take renamed; the conflicts come from the unrenamed board.
  const O = clone(boards.ours);
  const renames = renamePlan(
    boards.base,
    O,
    boards.theirs,
    retired,
    avoid,
    choiceOf,
  );
  renameBoard(O, renames);
  const conflicts = [];
  const merged = { ...clone(boards.theirs) };
  for (const list of LISTS) {
    const kind = LIST_KIND[list];
    const plain = mergeEntries(
      kind,
      boards.base[list],
      boards.ours[list],
      boards.theirs[list],
      () => null,
    );
    conflicts.push(...plain.conflicts);
    const result = mergeEntries(
      kind,
      boards.base[list],
      O[list],
      boards.theirs[list],
      (id) => {
        // A kept-yours item Public deleted is ours' addition under its new ID now.
        const original = [...renames].find(([, to]) => to === id)?.[0];
        return choiceOf(original ?? id);
      },
    );
    if (result.items.length > 0 || merged[list] !== undefined)
      merged[list] = result.items;
  }
  // Top level: the title is one property; style per key; the overview one property.
  for (const key of ["title", "overview"]) {
    const [b, o, t] = [boards.base[key], boards.ours[key], boards.theirs[key]];
    if (same(o, b) || same(o, t)) continue;
    if (same(t, b)) {
      if (o === undefined) delete merged[key];
      else merged[key] = clone(o);
    } else {
      conflicts.push({
        id: `board.${key}`,
        item: "board",
        kind: "both-changed",
        type: null,
        properties: [key],
      });
      if (choiceOf(`board.${key}`) === "yours") {
        if (o === undefined) delete merged[key];
        else merged[key] = clone(o);
      }
    }
  }
  const style = mergeItem(
    "board",
    boards.base.style ?? {},
    boards.ours.style ?? {},
    boards.theirs.style ?? {},
    choiceOf("board.style"),
  );
  if (style.conflicted.length)
    conflicts.push({
      id: "board.style",
      item: "board",
      kind: "both-changed",
      type: null,
      properties: style.conflicted,
    });
  if (Object.keys(style.item ?? {}).length > 0) merged.style = style.item;
  else delete merged.style;
  for (const conflict of conflicts) conflict.choice = choiceOf(conflict.id);
  const renamed = [...renames].map(([from, to]) => ({ from, to }));
  const topLevel = new Set(
    LISTS.flatMap((list) => asArray(boards.ours[list]).map((item) => item.id)),
  );
  const notes = renamed
    .filter(
      ({ from }) => topLevel.has(from) && !conflicts.some((c) => c.id === from),
    )
    .map(({ from, to }) => ({ code: "renamed", id: to, was: from }));
  const sources = {
    base: normalizeWhiteboard(boards.base),
    ours: normalizeWhiteboard(O),
    theirs: normalizeWhiteboard(boards.theirs),
  };
  settleReferences(merged, sources, notes);
  const open = conflicts.filter((conflict) => conflict.choice === null);
  if (open.length > 0)
    return { outcome: "conflicts", conflicts, notes, renamed };
  const written = run(
    theirs,
    common({ retiredIds: [...retired], avoidIds: [...avoid] }),
    (model) => {
      for (const key of Object.keys(model.value)) delete model.value[key];
      Object.assign(model.value, merged);
      model.reindex();
    },
  );
  if (!written.ok)
    return {
      outcome: "invalid",
      detail: written.detail,
      diagnostics: written.diagnostics ?? [],
      conflicts,
      notes,
      renamed,
    };
  return { outcome: "clean", text: written.text, conflicts, notes, renamed };
}
