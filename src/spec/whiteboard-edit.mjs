/**
 * DG-534: the edit commands every board edit goes through, in the browser and over MCP. Each
 * command takes a board's exact text and answers the whole new text, so one command is one
 * text-to-text step (the undo history stores the text before and after). Pure and React free.
 *
 * Every command answers `{ ok: true, text, changed, ids? }` or
 * `{ ok: false, reason, detail, diagnostics? }`:
 * - `changed` is false when the command leaves the board as it was (then `text` is the input);
 * - `ids` names what the command made or touched (new IDs, released members, removed IDs);
 * - `reason` is `not-found` (an ID the board does not have), `locked` (a locked object would be
 *   moved, resized, removed, grouped or changed, or a locked group would lose a member),
 *   `wrong-type` (an ID of the wrong kind of object), `duplicate-id` (a new ID the board already
 *   uses or once used), `bad-argument` (malformed arguments) or `invalid` (the board is not valid
 *   before, or would not be valid after, the change; `diagnostics` lists why). `detail` is one
 *   plain line.
 *
 * Source preservation: the YAML document is changed node by node (an object keeps its node, so
 * comments, key order and the untouched keys stay), then printed; every line the change does
 * not reach keeps its exact bytes from the input, including the author's spacing inside `[ ]`
 * and `{ }`, and the input's line ends (LF or CRLF) and its final newline, or the lack of one.
 * A line-preserving result that cannot be proved equal to the change falls back to the printed
 * document, which keeps comments and key order but normalizes spacing. The printer indents by 2
 * spaces: a board indented otherwise is in effect reprinted whole on its first command (its
 * comments kept).
 *
 * Units: a group selects, moves, duplicates, removes and arranges as its members; a frame as
 * itself and its members; a layout as itself and the members of its cells (DG-534 P2, P6, P7).
 * Bound connector ends are derived from their objects and never written (P7). A layout cell takes
 * connector ends as an object does, and goes with its layout (DG-538; the commands that make,
 * change and fill layouts are in whiteboard-layout-edit.mjs).
 *
 * Options common to every command: `retiredIds` (IDs deleted earlier in the board's revision
 * chain; new IDs avoid them and the result is validated against them), `avoidIds` (IDs new IDs
 * must skip, for allocation only, never validated: the browser and MCP pass every ID
 * they have seen and the server's highest retired ID per prefix, so a deleted ID is never handed
 * out again), `maxBytes` and `session` (an empty object the caller passes to each command of one
 * run, each on the text of the one before: the board is then read once, and only what a command
 * changed is printed again, with the same results). Within one command the allocator also skips
 * every ID the board had when the command started, removed ones included.
 */
import {
  Pair,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  visit,
} from "yaml";
import { inkReach } from "./whiteboard-ink.mjs";
import { cellBounds } from "./whiteboard-layout.mjs";
import {
  ANCHORS,
  ID_PATTERN,
  OBJECT_TYPES,
  STEP_WAS,
  WHITEBOARD_LIMITS,
  parseWhiteboard,
  validateWhiteboard,
} from "./whiteboard-source.mjs";

/** ID prefixes for objects, reusable ruler guides and walkthrough steps. */
export const ID_PREFIXES = Object.freeze({
  sticky: "n",
  text: "t",
  shape: "s",
  connector: "c",
  ink: "i",
  image: "im",
  placement: "p",
  frame: "f",
  group: "g",
  layout: "l",
  guide: "r",
  step: "st",
});

/** The duplicate offset in board units (P6). */
export const DUPLICATE_OFFSET = 16;
export const ARRANGE_TARGETS = Object.freeze([
  "front",
  "back",
  "forward",
  "backward",
]);

/** Types with a `box`; `setBoxes` reaches only these. */
const BOXED = new Set([
  "sticky",
  "text",
  "shape",
  "image",
  "placement",
  "frame",
  "layout",
]);
const UNBINDABLE = new Set(["connector", "group"]);
const FIXED_KEYS = new Set(["id", "type"]);
const BLOCK_LISTS = new Set(["objects", "areas", "steps", "guides", "cells"]);
/** A map that is an item of a block list prints as a block map. */
const ITEM = Symbol("item");
/** Neighbour distance of `forward` and `backward` skips objects that draw nothing. */
const UNDRAWN = new Set(["group"]);

// ── Small helpers ──────────────────────────────────────────────────────────

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const clone = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
/** Board units keep two decimals; `-0` prints as `0`. */
const round2 = (value) => Math.round(value * 100) / 100 + 0;
export const asArray = (value) => (Array.isArray(value) ? value : []);
const quote = (id) => JSON.stringify(String(id).slice(0, 64));

class Refusal extends Error {
  constructor(reason, detail, diagnostics) {
    super(detail);
    this.reason = reason;
    this.diagnostics = diagnostics;
  }
}
export const refuse = (reason, detail, diagnostics) => {
  throw new Refusal(reason, detail, diagnostics);
};

function sameValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => sameValue(item, b[index]));
  }
  if (isRecord(a)) {
    if (!isRecord(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every(
      (key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]),
    );
  }
  return false;
}

// ── IDs ────────────────────────────────────────────────────────────────────

/** Every ID a board value declares: objects, layout cells, areas, steps and guides. */
export function declaredIds(board) {
  const ids = new Set();
  for (const object of asArray(board?.objects)) {
    if (typeof object?.id === "string") ids.add(object.id);
    for (const cell of asArray(object?.cells))
      if (typeof cell?.id === "string") ids.add(cell.id);
  }
  for (const list of ["areas", "steps", "guides"])
    for (const item of asArray(board?.[list]))
      if (typeof item?.id === "string") ids.add(item.id);
  return ids;
}

/**
 * A new ID for an object of `type`: the type's prefix (`ID_PREFIXES`) and the next number after
 * the highest one the board uses with that prefix (`n7` after `n6`), skipping every ID in
 * `taken` (the retired IDs, and IDs allocated earlier in the same command). `board` is a plain
 * or normalized board value.
 */
export function newObjectId(board, type, taken = []) {
  return nextId(ID_PREFIXES[type] ?? "o", [declaredIds(board), new Set(taken)]);
}

/**
 * `prefix` and the next number after the highest one any of the ID sets uses with it. Only safe
 * integers count (above them adding one changes nothing), and the result is one: when the
 * highest is the last safe integer, the next free number below it.
 */
function nextId(prefix, sets) {
  const pattern = new RegExp(`^${prefix}(\\d+)$`);
  const has = (id) => sets.some((set) => set.has(id));
  let highest = 0;
  for (const set of sets)
    for (const id of set) {
      const match = pattern.exec(id);
      const number = match ? Number(match[1]) : 0;
      if (Number.isSafeInteger(number)) highest = Math.max(highest, number);
    }
  if (highest < Number.MAX_SAFE_INTEGER) return `${prefix}${highest + 1}`;
  let next = highest - 1;
  while (has(`${prefix}${next}`)) next -= 1;
  return `${prefix}${next}`;
}

// ── The board model of one command ─────────────────────────────────────────

class Model {
  constructor(value, options) {
    this.value = value;
    this.original = clone(value);
    this.retired = new Set(options.retiredIds ?? []);
    this.avoid = new Set(options.avoidIds ?? []);
    /** Every ID the board declared when the command started: removed ones are never reused. */
    this.used = declaredIds(value);
    this.allocated = new Set();
    this.reindex();
  }

  get objects() {
    return this.value.objects;
  }

  reindex() {
    this.byId = new Map();
    for (const object of this.objects) this.byId.set(object.id, object);
  }

  /** The object `id`; refuses an unknown ID or one of the wrong type. */
  get(id, { types, verb } = {}) {
    if (typeof id !== "string" || id === "")
      refuse("bad-argument", "Each ID must be a non-empty text.");
    const object = this.byId.get(id);
    if (!object) refuse("not-found", `The board has no object ${quote(id)}.`);
    if (types && !types.includes(object.type))
      refuse(
        "wrong-type",
        `${quote(id)} is a ${object.type}; ${verb ?? "this"} needs ${types.length === 1 ? `a ${types[0]}` : `one of: ${types.join(", ")}`}.`,
      );
    return object;
  }

  /** The IDs of `ids`, checked to exist, without repeats. */
  ids(ids, options) {
    if (!Array.isArray(ids) || ids.length === 0)
      refuse("bad-argument", "Name at least one object ID.");
    const out = [];
    for (const id of ids) {
      this.get(id, options);
      if (!out.includes(id)) out.push(id);
    }
    return out;
  }

  /** A new ID for `type` that nothing in the board, its history or this command uses. */
  newId(type) {
    const id = nextId(ID_PREFIXES[type] ?? "o", [
      this.used,
      this.retired,
      this.avoid,
      this.allocated,
    ]);
    this.allocated.add(id);
    return id;
  }

  /** Whether `id` is taken: on the board, in its history, or allocated in this command. */
  taken(id) {
    return (
      this.used.has(id) ||
      this.allocated.has(id) ||
      this.retired.has(id) ||
      this.avoid.has(id)
    );
  }

  /** A new ID for the cell at `index` of the layout `layoutId`. */
  newCellId(layoutId, index) {
    let id = `${layoutId}c${index + 1}`;
    while (this.taken(id)) id = `${id}x`;
    this.allocated.add(id);
    return id;
  }

  /** Claims a caller's ID for a new object. */
  claim(id) {
    if (typeof id !== "string" || !ID_PATTERN.test(id))
      refuse(
        "bad-argument",
        `${quote(id)} is no ID: a letter, then letters, digits, - or _, at most 64 characters.`,
      );
    if (this.used.has(id) || this.allocated.has(id))
      refuse("duplicate-id", `The board already uses the ID ${quote(id)}.`);
    if (this.retired.has(id))
      refuse(
        "duplicate-id",
        `The ID ${quote(id)} belonged to something deleted earlier; use a new ID.`,
      );
    this.allocated.add(id);
    return id;
  }

  /** The direct members of a container: a group's or frame's list, a layout's cell members. */
  members(object) {
    if (object.type === "group" || object.type === "frame")
      return asArray(object.members);
    if (object.type === "layout")
      return asArray(object.cells).flatMap((cell) => asArray(cell?.members));
    return [];
  }

  /** `ids` with every container's members, recursively (the units the command acts on). */
  expand(ids) {
    const out = new Set();
    const walk = (id) => {
      if (out.has(id)) return;
      const object = this.byId.get(id);
      if (!object) return;
      out.add(id);
      for (const member of this.members(object)) walk(member);
    };
    for (const id of ids) walk(id);
    return out;
  }

  /** Refuses when any of `ids` is locked. */
  unlocked(ids, action) {
    for (const id of ids)
      if (this.byId.get(id)?.locked === true)
        refuse(
          "locked",
          `${quote(id)} is locked; unlock it before you ${action} it.`,
        );
  }

  /**
   * Refuses when removing or dissolving `gone` would take a member out of a locked group that
   * stays, at any nesting level (a group in a locked group holds the locked group's members too).
   */
  groupsKeep(gone) {
    for (const id of gone) {
      const seen = new Set([id]);
      let owner = this.containerOf(id, "group");
      while (owner && !seen.has(owner.id)) {
        if (!gone.has(owner.id)) this.unlocked([owner.id], "change");
        seen.add(owner.id);
        owner = this.containerOf(owner.id, "group");
      }
    }
  }

  /** The container of `kind` ("frame" | "group" | "cell") listing `id`, or null. */
  containerOf(id, kind) {
    for (const object of this.objects) {
      if (kind === "cell" && object.type === "layout") {
        for (const cell of asArray(object.cells))
          if (asArray(cell?.members).includes(id)) return cell;
      } else if (object.type === kind && asArray(object.members).includes(id))
        return object;
    }
    return null;
  }

  /** The layout that has the cell `id`, or undefined. */
  layoutOf(id) {
    return layoutWith(this.objects, id);
  }

  /** The IDs of the cells of the layouts among `ids`. */
  cellsOf(ids) {
    const cells = new Set();
    for (const id of ids)
      for (const cell of asArray(this.byId.get(id)?.cells)) cells.add(cell.id);
    return cells;
  }

  /** The connectors with an end on one of `ids` (objects or layout cells). */
  boundTo(ids) {
    return this.objects
      .filter(
        (object) =>
          object.type === "connector" &&
          [object.from, object.to].some((end) => ids.has(end?.object)),
      )
      .map((object) => object.id);
  }

  /** Removes `ids` from every member list. */
  dropMembership(ids) {
    for (const object of this.objects) {
      if (Array.isArray(object.members))
        object.members = object.members.filter((member) => !ids.has(member));
      for (const cell of asArray(object.cells))
        if (Array.isArray(cell?.members))
          cell.members = cell.members.filter((member) => !ids.has(member));
    }
  }

  setObjects(objects) {
    this.value.objects = objects;
    this.reindex();
  }

  /**
   * Dissolves the group `object`: it leaves the board and its members take its place in a
   * parent group, in its frame or layout cell (each member that has none of its own), and in
   * step `objects` views. Answers the released members.
   */
  dissolve(object) {
    const { id } = object;
    const members = asArray(object.members);
    const replace = (list, keep) =>
      list.flatMap((item) => (item === id ? keep : [item]));
    // The group leaves first, so its members count as free for its parent group.
    this.setObjects(this.objects.filter((item) => item !== object));
    for (const kind of ["group", "frame", "cell"]) {
      const owner = this.containerOf(id, kind);
      if (!owner) continue;
      const free = members.filter((member) => !this.containerOf(member, kind));
      owner.members = replace(owner.members, free);
    }
    for (const step of asArray(this.value.steps))
      if (Array.isArray(step?.view?.objects))
        step.view.objects = [...new Set(replace(step.view.objects, members))];
    return members;
  }
}

// ── Geometry (private: the bounds a removed object leaves for a step) ──────

function anchorPoint(box, anchor) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  if (anchor === "top") return { x: cx, y: box.y };
  if (anchor === "right") return { x: box.x + box.w, y: cy };
  if (anchor === "bottom") return { x: cx, y: box.y + box.h };
  if (anchor === "left") return { x: box.x, y: cy };
  return { x: cx, y: cy };
}

/**
 * The rectangle around `rects`, `pad` wider on every side, or null. A loop, never
 * `Math.min(...list)`: an ink stroke may have more points than a call takes arguments.
 */
function union(rects, pad = 0) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const rect of rects) {
    if (!rect) continue;
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  }
  if (left === Infinity) return null;
  const x = left - pad;
  const y = top - pad;
  return { x, y, w: right + pad - x, h: bottom + pad - y };
}

const pointsRect = (points, pad) =>
  union(
    points.map(({ x, y }) => ({ x, y, w: 0, h: 0 })),
    pad,
  );

/** The layout among `objects` that has the cell `id`, or undefined. */
function layoutWith(objects, id) {
  for (const object of objects)
    if (
      object.type === "layout" &&
      asArray(object.cells).some((cell) => cell?.id === id)
    )
      return object;
  return undefined;
}

/**
 * The bounds of one object or layout cell of a plain board (P3 unit bounds): its box; a connector's two
 * resolved ends; an ink stroke's points with half its drawn width; a group's members.
 */
function boundsOf(byId, id, depth = 0) {
  const object = byId.get(id);
  if (depth > 8) return null;
  if (!object) {
    const layout = layoutWith(byId.values(), id);
    return layout ? cellBounds(layout, id) : null;
  }
  if (isRecord(object.box)) return object.box;
  if (object.type === "ink") {
    const at = object.at ?? { x: 0, y: 0 };
    return pointsRect(
      asArray(object.points).map(([x = 0, y = 0]) => ({
        x: at.x + x,
        y: at.y + y,
      })),
      inkReach(object),
    );
  }
  if (object.type === "connector") {
    const end = (value) => {
      if (isRecord(value?.point)) return value.point;
      const box = boundsOf(byId, value?.object, depth + 1);
      return box ? anchorPoint(box, value.anchor) : null;
    };
    const ends = [end(object.from), end(object.to)].filter(Boolean);
    return pointsRect(ends);
  }
  if (object.type === "group")
    return union(
      asArray(object.members).map((member) =>
        boundsOf(byId, member, depth + 1),
      ),
    );
  return null;
}

/** A step rectangle around `rect`: two decimals, outward, never thinner than one unit. */
export function stepRect(rect) {
  const x = Math.floor(rect.x * 100) / 100 + 0;
  const y = Math.floor(rect.y * 100) / 100 + 0;
  const w = Math.max(1, Math.ceil((rect.x + rect.w - x) * 100) / 100);
  const h = Math.max(1, Math.ceil((rect.y + rect.h - y) * 100) / 100);
  return { x, y, w, h };
}

// ── Writing the YAML document ──────────────────────────────────────────────

const keyOf = (pair) =>
  isScalar(pair.key) ? String(pair.key.value) : pair.key;

/** Sets each new collection's style: item maps of block lists as blocks, the rest in flow. */
function styled(node, key, inFlow) {
  if (isMap(node)) {
    node.flow = inFlow || key !== ITEM;
    for (const pair of node.items) styled(pair.value, keyOf(pair), node.flow);
  } else if (isSeq(node)) {
    node.flow = inFlow || !BLOCK_LISTS.has(key);
    for (const item of node.items) styled(item, ITEM, node.flow);
  }
  return node;
}

const makeNode = (doc, value, key, inFlow = false) =>
  styled(doc.createNode(value, { aliasDuplicateObjects: false }), key, inFlow);

const hasIds = (list) =>
  list.every((item) => isRecord(item) && typeof item.id === "string");

/** Brings `node` to `next`, keeping every node (and its comments) that still fits. */
function reconcile(doc, node, next, key, inFlow) {
  if (isRecord(next)) {
    if (!isMap(node)) return makeNode(doc, next, key, inFlow);
    node.items = node.items.filter((pair) => Object.hasOwn(next, keyOf(pair)));
    for (const [name, value] of Object.entries(next)) {
      const pair = node.items.find((item) => keyOf(item) === name);
      if (pair) pair.value = reconcile(doc, pair.value, value, name, node.flow);
      else
        node.items.push(
          new Pair(doc.createNode(name), makeNode(doc, value, name, node.flow)),
        );
    }
    return node;
  }
  if (Array.isArray(next)) {
    if (!isSeq(node)) return makeNode(doc, next, key, inFlow);
    if (BLOCK_LISTS.has(key) && node.items.length === 0 && next.length > 0)
      node.flow = inFlow;
    const itemKey = node.flow ? null : ITEM;
    if (
      next.length > 0 &&
      hasIds(next) &&
      node.items.every(
        (item) => isMap(item) && typeof item.get("id") === "string",
      )
    ) {
      const byId = new Map(node.items.map((item) => [item.get("id"), item]));
      node.items = next.map((item) =>
        byId.has(item.id)
          ? reconcile(doc, byId.get(item.id), item, itemKey, node.flow)
          : makeNode(doc, item, itemKey, node.flow),
      );
      return node;
    }
    node.items = next.map((item, index) =>
      index < node.items.length
        ? reconcile(doc, node.items[index], item, itemKey, node.flow)
        : makeNode(doc, item, itemKey, node.flow),
    );
    return node;
  }
  if (isScalar(node)) {
    if (node.value === next) return node;
    if (typeof node.value !== typeof next) node.type = undefined;
    node.value = next;
    delete node.minFractionDigits;
    return node;
  }
  return makeNode(doc, next, key, inFlow);
}

// ── Keeping the author's lines ─────────────────────────────────────────────

/**
 * How far the exact line comparison goes: the changed lines it follows (its memory grows with
 * their square, at most about 4 MB) and its steps. Beyond either, `anchored` compares.
 */
export const LINE_MATCH_LIMITS = Object.freeze({
  changes: 1000,
  steps: 10_000_000,
});

/**
 * For each line of `b` the line of `a` it stands for (its index), or -1: equal lines, in order.
 * Within `LINE_MATCH_LIMITS` as many lines as possible (Myers); beyond them `anchored` may match
 * fewer, never a wrong one. `work` counts the steps and the stored cells.
 */
export function matchLines(a, b, work = { steps: 0, cells: 0 }) {
  const from = new Int32Array(b.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    from[start] = start;
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
    from[endB] = endA;
  }
  if (endA === start || endB === start) return from;
  // Equal lines as equal numbers: a long line is compared once, not at every step.
  const numbers = new Map();
  const numbered = (lines, end) =>
    Int32Array.from({ length: end - start }, (_, i) => {
      const line = lines[start + i];
      if (!numbers.has(line)) numbers.set(line, numbers.size);
      return numbers.get(line);
    });
  const left = numbered(a, endA);
  const right = numbered(b, endB);
  const pairs =
    shortest(left, right, work) ?? anchored(left, right, numbers.size, work);
  for (const [x, y] of pairs) from[start + y] = start + x;
  return from;
}

/** The most equal pairs `[x, y]` of `a` and `b` in order (Myers), or null beyond the limits. */
function shortest(a, b, work) {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, LINE_MATCH_LIMITS.changes);
  if (Math.abs(n - m) > max) return null;
  const lastStep = work.steps + LINE_MATCH_LIMITS.steps;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = false;
  for (let d = 0; !found; d += 1) {
    if (d > max || work.steps > lastStep) return null;
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    work.cells += 2 * d + 3;
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      work.steps += 1;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
        work.steps += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  // Walk back through the saved frontiers.
  const pairs = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d -= 1) {
    const frontier = trace[d];
    const at = (k) => frontier[k + d + 1];
    const k = x - y;
    const prevK =
      k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      pairs.push([x, y]);
    }
    x = prevX;
    y = prevY;
  }
  return pairs;
}

/**
 * Equal pairs `[x, y]` of `a` and `b` in order, in memory that grows with the number of lines
 * (and time, but for a logarithm): the lines both hold exactly once (an item's `- id:` line among
 * them) in their longest common order, and the equal lines around each. `a` and `b` hold numbers
 * below `size`.
 */
function anchored(a, b, size, work) {
  // Where each line is: -1 nowhere, -2 more than once.
  const places = (lines) => {
    const at = new Int32Array(size).fill(-1);
    lines.forEach((line, i) => (at[line] = at[line] === -1 ? i : -2));
    return at;
  };
  const inA = places(a);
  const inB = places(b);
  // The longest run of such lines whose places rise on both sides; `tails[i]` ends one of i + 1.
  const tails = [];
  const before = new Int32Array(b.length).fill(-1);
  work.cells += 2 * size + b.length;
  for (let y = 0; y < b.length; y += 1) {
    const x = inA[b[y]];
    if (x < 0 || inB[b[y]] < 0) continue;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      work.steps += 1;
      if (inA[b[tails[mid]]] < x) low = mid + 1;
      else high = mid;
    }
    if (low > 0) before[y] = tails[low - 1];
    tails[low] = y;
  }
  const anchors = [];
  for (let y = tails.at(-1) ?? -1; y >= 0; y = before[y])
    anchors.push([inA[b[y]], y]);
  anchors.reverse();
  // From each anchor back to the last match, and on to the next anchor.
  const pairs = [];
  let nextX = 0;
  let nextY = 0;
  for (const [index, [anchorX, anchorY]] of anchors.entries()) {
    const back = pairs.length;
    for (
      let [x, y] = [anchorX - 1, anchorY - 1];
      x >= nextX && y >= nextY && a[x] === b[y];
      x -= 1, y -= 1
    )
      pairs.push([x, y]);
    const [endX, endY] = anchors[index + 1] ?? [a.length, b.length];
    let [x, y] = [anchorX, anchorY];
    for (; x < endX && y < endY && a[x] === b[y]; x += 1, y += 1)
      pairs.push([x, y]);
    work.steps += pairs.length - back;
    [nextX, nextY] = [x, y];
  }
  return pairs;
}

const leading = (line) => /^[ \t]*/.exec(line)[0];
const squeeze = (line) => line.replace(/\s+/g, "");

/**
 * How the input's lines relate to the printed input's (both without line ends and final
 * newline): "same" (no difference), "spacing" (the same lines, differing only in spaces after
 * the indentation, as `[a]` and `[ a ]`), "lines" (as many lines, other differences) or "other".
 */
function lineRelation(textLines, baseLines) {
  if (textLines.length !== baseLines.length) return "other";
  let relation = "same";
  for (let i = 0; i < textLines.length; i += 1) {
    const t = textLines[i];
    const b = baseLines[i];
    if (t === b) continue;
    if (leading(t) === leading(b) && squeeze(t) === squeeze(b))
      relation = "spacing";
    else return "lines";
  }
  return relation;
}

/** The lines of a text without their line ends, whether it ends in a newline, whether CRLF. */
function linesOf(text) {
  const lines = text.split("\n");
  const finalNewline = lines.length > 1 && lines.at(-1) === "";
  if (finalNewline) lines.pop();
  return {
    lines: lines.map((line) =>
      line.endsWith("\r") ? line.slice(0, -1) : line,
    ),
    finalNewline,
    crlf: text.includes("\r\n"),
  };
}

/** One-entry cache: the printed form of the last text a command read or wrote. */
let printed = { text: null, base: null };

function printOf(text, doc) {
  if (printed.text === text) return printed.base;
  const base = doc.toString({ lineWidth: 0 });
  printed = { text, base };
  return base;
}

/**
 * The new text: the printed change `out`, with every line the change does not reach kept from
 * the input, in the input's line ends and final-newline state. Answers the text, whether
 * printing it again gives `out` (so the next command may skip printing it), and whether the
 * input already was its printed form but for spacing (`steady`).
 *
 * The "spacing" merge is not read back (that costs a full parse, about 25 ms on a 500-object
 * board). It is sound line for line: the input and its printed form have as many lines, in
 * document order, each pair equal but for whitespace after the indentation. The printer wrote
 * each printed line from the node the input line was read into, so whitespace that is content
 * (inside quotes, block scalars, plain scalars) comes out as it was read and such a pair is
 * equal; the spaces that can differ separate flow items, keys and comments and carry no value.
 * A kept input line therefore reads as the printed line it stands for, so the merged text has
 * the structure and values of `out`, and printing it again gives `out`.
 */
function writeBack(text, base, out, board, options) {
  const input = linesOf(text);
  const baseLines = linesOf(base).lines;
  const outLines = linesOf(out).lines;
  const eol = input.crlf ? "\r\n" : "\n";
  const join = (lines) => {
    const body = lines.join(eol);
    return input.finalNewline ? `${body}${eol}` : body;
  };
  const relation = lineRelation(input.lines, baseLines);
  if (relation === "same" || relation === "other")
    return {
      next: join(outLines),
      reprints: true,
      steady: relation === "same",
    };
  const from = matchLines(baseLines, outLines);
  const merged = join(
    outLines.map((line, j) => (from[j] < 0 ? line : input.lines[from[j]])),
  );
  if (relation === "spacing")
    return { next: merged, reprints: true, steady: true };
  // Other differences (indentation among them): keep the merged lines only when they read back
  // as the change (`read`, for the next command); otherwise the whole printed document.
  const read = readBoard(merged, options);
  return read.diagnostics.length === 0 && sameValue(read.value, board)
    ? { next: merged, reprints: false, read }
    : { next: join(outLines), reprints: true };
}

// ── A session: one read for a run of commands ──────────────────────────────

/** The board's lists: a session keeps each item's print and reads a changed item alone. */
const ITEM_LISTS = ["objects", "areas", "steps", "guides"];
/** The printed form of a list item, kept on the item until a command changes it. */
const PRINTED = Symbol("printed");

/** The session's count of characters read again grows by `length`; whether that is allowed. */
function mayRead(session, length) {
  session.characters = (session.characters ?? 0) + length;
  return session.characters <= (session.maxCharacters ?? Infinity);
}

/** A read of the whole board, counted by the session, which may refuse it. */
function readBoard(text, options) {
  const { session } = options;
  if (session) {
    if (!mayRead(session, text.length))
      refuse(
        "bad-argument",
        "The board is too large for this many changes in one call; nothing was changed. Send them in several smaller calls.",
      );
    session.reads = (session.reads ?? 0) + 1;
  }
  return parseWhiteboard(text, options);
}

/** What reading `text` gives: the board the session holds, or a read it then holds. */
export function sessionBoard(text, session) {
  if (session.held?.text === text) return { ok: true, ...session.held };
  try {
    session.held = { ...readBoard(text, { session }), text };
    return { ok: true, ...session.held };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { ok: false, reason: error.reason, detail: error.message };
  }
}

/** Makes `item` print once: later prints answer the same text and the same callbacks. */
function printOnce(item) {
  if (!isMap(item) || item[PRINTED]) return;
  const print = Object.getPrototypeOf(item).toString;
  item[PRINTED] = {};
  item.toString = (ctx, onComment, onChompKeep) => {
    const kept = item[PRINTED];
    kept.text ??= print.call(
      item,
      ctx,
      () => (kept.comment = true),
      () => (kept.chomp = true),
    );
    if (kept.comment) onComment?.();
    if (kept.chomp) onChompKeep?.();
    return kept.text;
  };
}

/** `item` is about to change: it prints anew. */
function printAgain(item) {
  delete item[PRINTED];
  delete item.toString;
}

/** Prepares the document's item lists for printing; `changed` items lose their kept print. */
function sessionItems(doc, changed) {
  for (const name of ITEM_LISTS) {
    const list = doc.contents.get(name, true);
    if (!isSeq(list) || list.flow) continue;
    for (const item of list.items) {
      if (!isMap(item)) continue;
      if (changed?.has(item.get("id"))) printAgain(item);
      printOnce(item);
    }
  }
}

/** The document's lists and their items as they are now, for `settle` after a change. */
const listsOf = (doc) =>
  ITEM_LISTS.map((name) => {
    const list = doc.contents.get(name, true);
    return { name, list, items: isSeq(list) ? [...list.items] : [] };
  });

/** The IDs of list items that are new in `next` or differ from `before`. */
function changedIds(before, next) {
  const changed = new Set();
  for (const name of ITEM_LISTS) {
    const old = new Map(asArray(before[name]).map((item) => [item.id, item]));
    for (const item of asArray(next[name]))
      if (!sameValue(old.get(item.id), item)) changed.add(item.id);
  }
  return changed;
}

/** Whether a document has none of what a board's reader refuses: aliases, anchors and tags. */
function isPlain(doc) {
  let plain = true;
  visit(doc, (_key, node) => {
    if (isAlias(node) || node?.anchor || node?.tag) plain = false;
    return plain ? undefined : visit.BREAK;
  });
  return plain;
}

/**
 * Brings the changed and printed `doc` to a board with the text and the value that reading its
 * new text would give, so the next command of the session need not read it. Only a comment between
 * two items can differ: reading gives it to the item below, and here one that came with the item
 * above stays with that one, so a later command moves or removes it with its own item. How: every
 * new item, and every one `isChanged` names, is read again from its own printed lines, and `value`
 * (the document's plain value) takes it. Where a comment or blank line belongs depends only on the
 * items beside it, so only the places where an item is new, changed or has another neighbour than
 * in `before` (`listsOf`) matter. Answers false where the result is not certain, and the next
 * command reads the whole text: a list in flow style, new or emptied, a text that keeps its
 * trailing blank lines (`|+`) at such a place, or a comment or blank line above a new first item
 * (it would become the list's).
 */
function settle(doc, before, isChanged, value, session) {
  for (const { name, list: oldList, items: old } of before) {
    const list = doc.contents.get(name, true);
    const items = isSeq(list) ? list.items : [];
    const place = new Map(old.map((item, index) => [item, index]));
    const anew = items.map((item) => !place.has(item) || isChanged(item));
    const moved = (index) =>
      anew[index] ||
      place.get(items[index]) !== (place.get(items[index - 1]) ?? -1) + 1;
    if (
      list === oldList &&
      items.length === old.length &&
      !items.some((_, index) => moved(index))
    )
      continue;
    if (list !== oldList || list.flow) return false;
    if (old.length === 0 || items.length === 0) return false;
    for (const [index, item] of items.entries()) {
      const above = items[index - 1];
      if (moved(index) || anew[index - 1]) {
        if (!isMap(item) || above?.[PRINTED]?.chomp) return false;
        if (!above && (item.commentBefore || item.spaceBefore)) return false;
      }
    }
    const last = items.length - 1;
    if (
      (anew[last] || place.get(items[last]) !== old.length - 1) &&
      items[last][PRINTED]?.chomp
    )
      return false;
    for (const [index, item] of items.entries()) {
      if (!anew[index]) continue;
      const source = `${name}:\n  - ${item[PRINTED].text}\n`;
      if (!mayRead(session, source.length)) return false;
      const read = parseDocument(source);
      const fresh = read.errors.length ? null : read.get(name)?.items?.[0];
      if (!isMap(fresh) || fresh.comment || item.comment) return false;
      if (read.toString({ lineWidth: 0 }) !== source) return false;
      if (!isPlain(read)) return false;
      value[name][index] = fresh.toJS(read);
      if (item.commentBefore) fresh.commentBefore = item.commentBefore;
      if (item.spaceBefore) fresh.spaceBefore = true;
      printOnce(fresh);
      fresh[PRINTED] = item[PRINTED];
      items[index] = fresh;
    }
  }
  return true;
}

const fits = (text, options) =>
  new TextEncoder().encode(text).length <=
  (options.maxBytes ?? WHITEBOARD_LIMITS.bytes);

/**
 * The board `text` as its YAML document, for a caller that changes list items itself between
 * commands of the same `session` (MCP's generic operations). `document` is the one the session
 * holds, or a new read; call `touch(item)` before changing an item of a list in place, and
 * `finish()` for the new text, the whole document printed. With `keep` (a command of the session
 * follows) the session then holds the changed board where `settle` allows, so that command does
 * not read it. `{ ok: false, reason, detail, diagnostics? }` when the text cannot be read.
 */
export function editDocument(text, options) {
  const { session, keep } = options;
  // A comment read from a text with CRLF line ends can keep a carriage return, which this print
  // shows: such a text is read, never carried.
  if (session.held?.steady && text.includes("\r")) session.held = null;
  const parsed = sessionBoard(text, session);
  if (!parsed.ok) return parsed;
  session.held = null;
  const { document, diagnostics } = parsed;
  if (diagnostics.length > 0 || !isMap(document?.contents))
    return {
      ok: false,
      reason: "invalid",
      detail: `The board cannot be read: ${diagnostics[0]?.message ?? "it is no mapping."}`,
      diagnostics,
    };
  if (keep) sessionItems(document);
  const steady =
    keep &&
    (parsed.steady ??
      ["same", "spacing"].includes(
        lineRelation(
          linesOf(text).lines,
          linesOf(printOf(text, document)).lines,
        ),
      ));
  const before = steady ? listsOf(document) : null;
  const touched = new Set();
  return {
    ok: true,
    document,
    touch(item) {
      touched.add(item);
      printAgain(item);
    },
    finish() {
      if (steady) sessionItems(document);
      const next = document.toString({ lineWidth: 0 });
      if (!steady || next.includes("\r") || !fits(next, options)) return next;
      const value = document.toJS({ maxAliasCount: 0 });
      if (settle(document, before, (item) => touched.has(item), value, session))
        session.held = {
          text: next,
          document,
          value,
          diagnostics: [],
          steady: true,
        };
      return next;
    },
  };
}

// ── Running a command ──────────────────────────────────────────────────────

export function run(text, options, change) {
  try {
    return changeBoard(text, options, change);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const { reason, message: detail, diagnostics } = error;
    return { ok: false, reason, detail, ...(diagnostics && { diagnostics }) };
  }
}

/** The sentence for a text over the byte limit, which is not read at all; else null. */
export function tooLarge(diagnostics) {
  const over = diagnostics.find(
    (d) => d.code === "capacity-exceeded" && d.limit === "bytes",
  );
  return over ? `The board is too large. ${over.message}` : null;
}

function changeBoard(text, options, change) {
  const { session } = options;
  // The board as the session holds it: what reading `text` gives, `valid` once checked, `steady`
  // when the text is its document's printed form but for spacing.
  const held = session?.held?.text === text ? session.held : null;
  if (session) session.held = null;
  const parsed = held ?? readBoard(text, options);
  if (
    parsed.diagnostics.length > 0 ||
    !isMap(parsed.document?.contents) ||
    !isRecord(parsed.value)
  )
    return {
      ok: false,
      reason: "invalid",
      detail:
        tooLarge(parsed.diagnostics) ??
        "The text is not a readable whiteboard.",
      diagnostics: parsed.diagnostics,
    };
  const invalid = held?.valid ? [] : validateWhiteboard(parsed.value, options);
  if (invalid.length > 0)
    return {
      ok: false,
      reason: "invalid",
      detail: "The board is not valid before this change; fix it first.",
      diagnostics: invalid,
    };
  const doc = parsed.document;
  if (session) sessionItems(doc);
  const base = printOf(text, doc);
  const value = parsed.value;
  if (!Array.isArray(value.objects)) value.objects = [];
  const model = new Model(value, options);
  const result = change(model) ?? {};
  if (sameValue(model.value, model.original)) {
    if (session) session.held = { ...parsed, text, valid: true };
    return { ok: true, text, changed: false, ...result };
  }
  const diagnostics = validateWhiteboard(model.value, options);
  if (diagnostics.length > 0)
    return {
      ok: false,
      reason: "invalid",
      detail: `The change would make the board invalid: ${diagnostics[0].message}`,
      diagnostics,
    };
  const before = session ? listsOf(doc) : null;
  const changed = session ? changedIds(model.original, model.value) : null;
  if (session) sessionItems(doc, changed);
  doc.contents = reconcile(doc, doc.contents, model.value, null, false);
  // Never write what was not validated: the document must read back as the changed board.
  const written = doc.toJS({ maxAliasCount: 0 });
  if (!sameValue(written, model.value))
    return {
      ok: false,
      reason: "invalid",
      detail: "The change could not be written exactly; nothing was changed.",
    };
  if (session) sessionItems(doc);
  const out = doc.toString({ lineWidth: 0 });
  const { next, reprints, steady, read } = writeBack(
    text,
    base,
    out,
    model.value,
    options,
  );
  if (reprints) printed = { text: next, base: out };
  if (session && read) session.held = { ...read, text: next, valid: true };
  else if (
    session &&
    steady &&
    fits(next, options) &&
    settle(doc, before, (item) => changed.has(item.get("id")), written, session)
  )
    session.held = {
      text: next,
      document: doc,
      value: written,
      diagnostics: [],
      valid: true,
      steady: true,
    };
  return { ok: true, text: next, changed: next !== text, ...result };
}

/** Splits trailing command options from the common ones. */
export const common = (options) => ({
  retiredIds: options?.retiredIds,
  avoidIds: options?.avoidIds,
  maxBytes: options?.maxBytes,
  session: options?.session,
});

function checkRect(rect, what) {
  if (
    !isRecord(rect) ||
    !["x", "y", "w", "h"].every((key) => isNumber(rect[key]))
  )
    refuse("bad-argument", `${what} must be { x, y, w, h } in board units.`);
  return {
    x: round2(rect.x),
    y: round2(rect.y),
    w: round2(rect.w),
    h: round2(rect.h),
  };
}

// ── Commands ───────────────────────────────────────────────────────────────

/** Adds one reusable guide and allocates an ID in the board's shared space. */
export function addGuide(text, { axis, at }, options = {}) {
  return run(text, common(options), (model) => {
    const id = model.newId("guide");
    (model.value.guides ??= []).push({ id, axis, at });
    return { ids: [id] };
  });
}

/** Removes one guide. The last guide's removal also removes the YAML key. */
export function removeGuide(text, id, options = {}) {
  return run(text, common(options), (model) => {
    const guides = asArray(model.value.guides);
    const index = guides.findIndex((guide) => guide.id === id);
    if (index < 0) refuse("not-found", `The board has no guide ${quote(id)}.`);
    guides.splice(index, 1);
    if (guides.length === 0) delete model.value.guides;
    return { ids: [id] };
  });
}

/** Changes the authored board defaults in one source edit. */
export function updateBoardStyle(text, style, options = {}) {
  return run(text, common(options), (model) => {
    if (!isRecord(style) || Object.keys(style).length === 0)
      refuse("bad-argument", "Set at least one board style field.");
    model.value.style = { ...model.value.style, ...style };
  });
}

/** A copy of `object` with a claimed or new ID, its first key; the caller puts it on the board. */
export function newObject(model, object) {
  if (!isRecord(object) || !OBJECT_TYPES.includes(object.type))
    refuse(
      "bad-argument",
      `Each object needs a type, one of: ${OBJECT_TYPES.join(", ")}.`,
    );
  const { id: given, ...copy } = clone(object);
  const id = given === undefined ? model.newId(copy.type) : model.claim(given);
  return { id, ...copy };
}

/**
 * Inserts `objects` (each a mapping with a `type`; a missing `id` is allocated by
 * `newObjectId`). They go on top of the z-order, or right after the object `after`, or at the
 * bottom when `after` is null. With `frame`, the new objects become that frame's members.
 * `ids` are the new IDs in the order given.
 */
export function insertObjects(text, objects, options = {}) {
  return run(text, common(options), (model) => {
    if (!Array.isArray(objects) || objects.length === 0)
      refuse("bad-argument", "Give at least one object to insert.");
    const created = objects.map((object) => newObject(model, object));
    let index = model.objects.length;
    if (options.after === null) index = 0;
    else if (options.after !== undefined)
      index = model.objects.indexOf(model.get(options.after)) + 1;
    const frame =
      options.frame === undefined
        ? null
        : model.get(options.frame, {
            types: ["frame"],
            verb: "insert into a frame",
          });
    model.objects.splice(index, 0, ...created);
    if (frame) {
      model.unlocked([frame.id], "change");
      frame.members = [
        ...asArray(frame.members),
        ...created.map((object) => object.id),
      ];
    }
    model.reindex();
    return { ids: created.map((object) => object.id) };
  });
}

/**
 * Sets keys of objects: `updates` is `[{ id, set }]`; a `null` value removes the key, and
 * `locked: false` removes the lock (false is the default). `id` and `type` never change, and
 * `members` is refused: `group`, `ungroup` and `frame` change membership, with their lock checks.
 * A locked object takes only a change of `locked`. Connectors on a cell that a layout's new
 * `cells` leave out are removed, as when an object is (DG-538).
 */
export function updateObjects(text, updates, options = {}) {
  return run(text, common(options), (model) => {
    if (!Array.isArray(updates) || updates.length === 0)
      refuse("bad-argument", "Give at least one { id, set } update.");
    const cells = model.cellsOf(updates.map((update) => update?.id));
    for (const update of updates) {
      const object = model.get(update?.id);
      const set = update.set;
      if (!isRecord(set) || Object.keys(set).length === 0)
        refuse(
          "bad-argument",
          `The update of ${quote(object.id)} sets nothing.`,
        );
      for (const key of Object.keys(set))
        if (FIXED_KEYS.has(key))
          refuse(
            "bad-argument",
            `An object's ${key} never changes; remove it and insert a new one.`,
          );
      if (Object.hasOwn(set, "members"))
        refuse(
          "bad-argument",
          `An update cannot set the members of ${quote(object.id)}; use group, ungroup or frame.`,
        );
      if (
        object.locked === true &&
        Object.keys(set).some((key) => key !== "locked")
      )
        model.unlocked([object.id], "change");
      for (const [key, value] of Object.entries(set)) {
        if (value === null || (key === "locked" && value === false))
          delete object[key];
        else object[key] = clone(value);
      }
    }
    for (const id of model.cellsOf(updates.map((update) => update.id)))
      cells.delete(id);
    const unbound = model.boundTo(cells);
    if (unbound.length > 0) removeFrom(model, unbound);
    return { ids: updates.map((update) => update.id) };
  });
}

/** Types that can be used as a named value (DG-596). */
export const VALUE_TYPES = Object.freeze(["sticky", "text", "shape"]);

/**
 * Uses a sticky, text or shape as a named value (`name` a text) or stops using it (`name` null
 * or blank). A name another object has is refused as `invalid` (`duplicate-name`); a type that
 * cannot hold a value, as `wrong-type`. A locked object refuses, as for any change.
 */
export function setValueName(text, id, name, options = {}) {
  return run(text, common(options), (model) => {
    const object = model.get(id, {
      types: VALUE_TYPES,
      verb: "use as a value",
    });
    const clear = name === null || (typeof name === "string" && !name.trim());
    if (!clear && typeof name !== "string")
      refuse("bad-argument", "A name is a text.");
    model.unlocked([object.id], "change");
    if (clear) delete object.name;
    else object.name = name.trim();
    return { ids: [object.id] };
  });
}

/**
 * Removes objects (P5). A group, frame or layout goes with its members. Connectors bound to a
 * removed object, or to a cell of a removed layout, go too; removed IDs leave every member list; a group left with fewer than two
 * members dissolves as `ungroup` does (its last member takes its place in member lists and step
 * views); a step whose view names a removed object, or shows nothing any more, is rewritten to
 * `{ rect }` around what it showed, as it was. A locked group keeps its members; a locked frame's
 * contents stay free (people lock frames as backdrops). `ids` are every removed and dissolved ID.
 */
export function removeObjects(text, ids, options = {}) {
  return run(text, common(options), (model) => ({
    ids: removeFrom(model, model.expand(model.ids(ids))),
  }));
}

/** `removeObjects` within a command: removes exactly `ids` and what is bound to them. */
export function removeFrom(model, ids) {
  const gone = new Set(ids);
  const cells = model.cellsOf(gone);
  for (const id of model.boundTo(new Set([...gone, ...cells]))) gone.add(id);
  model.unlocked(
    model.objects.filter((object) => gone.has(object.id)).map((o) => o.id),
    "remove",
  );
  model.groupsKeep(gone);
  // Bounds and step views as they were, before anything below changes them.
  const original = clone(model.value);
  model.setObjects(model.objects.filter((object) => !gone.has(object.id)));
  model.dropMembership(gone);
  const dissolved = [];
  for (;;) {
    const lone = model.objects.find(
      (object) => object.type === "group" && asArray(object.members).length < 2,
    );
    if (!lone) break;
    dissolved.push(lone.id);
    model.dissolve(lone);
  }
  keepStepPlaces(model, original, new Set([...gone, ...cells]));
  return [...gone, ...dissolved];
}

/**
 * A step that showed one of `gone` (objects or layout cells) keeps the place it had on
 * `original`, the plain board before the change, and says what it showed (`was`, DG-539).
 */
export function keepStepPlaces(model, original, gone) {
  const byId = new Map(original.objects.map((object) => [object.id, object]));
  for (const [index, step] of asArray(model.value.steps).entries()) {
    const view = asArray(original.steps)[index]?.view;
    if (!isRecord(view) || !isRecord(step?.view)) continue;
    const was = STEP_WAS.find((key) => view[key] !== undefined);
    if (!was) continue;
    const shown = was === "objects" ? asArray(view.objects) : [view[was]];
    // A view still showing something (a dissolved group's survivor) keeps its objects.
    const emptied =
      Array.isArray(step.view.objects) && step.view.objects.length === 0;
    if (!emptied && !shown.some((id) => gone.has(id))) continue;
    const rect = union(shown.map((id) => boundsOf(byId, id)));
    if (rect) step.view = { rect: stepRect(rect), was };
  }
}

/**
 * Puts `object` (a mapping with a `type`, without an ID) in the place of `id`: its layer, its
 * frame, group and layout cell, and the steps that show it. The new object gets a new ID, since
 * an ID never changes its type. Connectors bound to `id` bind to the new object, or keep their
 * end as a point where that type takes no connector; so do those on a cell of a replaced layout.
 * `ids` is the new ID.
 */
export function replaceObject(text, id, object, options = {}) {
  return run(text, common(options), (model) => {
    const old = model.get(id);
    model.unlocked([id], "change");
    model.groupsKeep(new Set([id]));
    if (!isRecord(object) || !OBJECT_TYPES.includes(object.type))
      refuse("bad-argument", "The new object needs a type.");
    const next = model.newId(object.type);
    const cells = model.cellsOf([id]);
    for (const item of model.objects)
      if (item.type === "connector")
        for (const key of ["from", "to"]) {
          const end = item[key];
          if (end?.object !== id && !cells.has(end?.object)) continue;
          if (end.object === id && !UNBINDABLE.has(object.type))
            end.object = next;
          else {
            const box = boundsOf(model.byId, end.object);
            const { x, y } = anchorPoint(box, end.anchor);
            item[key] = { point: { x: round2(x), y: round2(y) } };
          }
        }
    const renamed = (list) => list.map((item) => (item === id ? next : item));
    for (const kind of ["group", "frame", "cell"]) {
      const owner = model.containerOf(id, kind);
      if (owner) owner.members = renamed(owner.members);
    }
    for (const step of asArray(model.value.steps))
      if (Array.isArray(step?.view?.objects))
        step.view.objects = renamed(step.view.objects);
    model.setObjects(
      model.objects.map((item) =>
        item === old ? { id: next, ...clone(object) } : item,
      ),
    );
    return { ids: [next] };
  });
}

/**
 * Changes the z-order (P8): `front` and `back` move the set to the end or start of the list in
 * its own order; `forward` and `backward` move each object one place past its nearest other
 * neighbour that draws (a group draws nothing) in that direction. Containers bring their
 * members.
 */
export function arrange(text, ids, to, options = {}) {
  return run(text, common(options), (model) => {
    if (!ARRANGE_TARGETS.includes(to))
      refuse(
        "bad-argument",
        `to must be one of: ${ARRANGE_TARGETS.join(", ")}.`,
      );
    const set = model.expand(model.ids(ids));
    model.unlocked(set, "move");
    const list = [...model.objects];
    const picked = (object) => set.has(object.id);
    if (to === "front" || to === "back") {
      const moving = list.filter(picked);
      const staying = list.filter((object) => !picked(object));
      model.setObjects(
        to === "front" ? [...staying, ...moving] : [...moving, ...staying],
      );
      return { ids: [...set] };
    }
    const neighbour = (object) => !picked(object) && !UNDRAWN.has(object.type);
    if (to === "forward") {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        if (!picked(list[i])) continue;
        let j = i + 1;
        while (j < list.length && !neighbour(list[j])) j += 1;
        if (j >= list.length) continue;
        const [item] = list.splice(i, 1);
        list.splice(j, 0, item);
      }
    } else {
      for (let i = 0; i < list.length; i += 1) {
        if (!picked(list[i])) continue;
        let j = i - 1;
        while (j >= 0 && !neighbour(list[j])) j -= 1;
        if (j < 0) continue;
        const [item] = list.splice(i, 1);
        list.splice(j, 0, item);
      }
    }
    model.setObjects(list);
    return { ids: [...set] };
  });
}

/**
 * Groups objects (at least two) into a new group, listed right after its topmost member. A
 * group may hold groups (the dialect allows nesting up to its limit), so grouping groups nests
 * them. An object already in another group is refused: group that group instead. A locked object
 * is refused: in a group it would move and go with the others.
 */
export function group(text, ids, options = {}) {
  return run(text, common(options), (model) => {
    const members = model.ids(ids);
    if (members.length < 2)
      refuse("bad-argument", "A group needs at least two objects.");
    model.unlocked(members, "group");
    for (const id of members) {
      const owner = model.containerOf(id, "group");
      if (owner)
        refuse(
          "bad-argument",
          `${quote(id)} is already in the group ${quote(owner.id)}; group that group instead.`,
        );
    }
    const id =
      options.id === undefined ? model.newId("group") : model.claim(options.id);
    const top = Math.max(
      ...members.map((member) => model.objects.indexOf(model.byId.get(member))),
    );
    model.objects.splice(top + 1, 0, { id, type: "group", members });
    model.reindex();
    return { ids: [id] };
  });
}

/**
 * Dissolves groups. Their members take each group's place: in a parent group, in the group's
 * frame or layout cell (when the member has none of its own), and in step views that named the
 * group. A group inside a locked group is refused; one in a locked frame is not. `ids` are the
 * released members.
 */
export function ungroup(text, groupIds, options = {}) {
  return run(text, common(options), (model) => {
    const groups = model.ids(groupIds, { types: ["group"], verb: "ungroup" });
    model.unlocked(groups, "ungroup");
    model.groupsKeep(new Set(groups));
    const released = [];
    for (const id of groups)
      released.push(...model.dissolve(model.byId.get(id)));
    return { ids: released };
  });
}

/**
 * Creates a frame, or changes one (`id` of an existing frame). `title`, `box` and `members` are
 * set when given; `box` is required for a new frame. A member listed by another frame moves to
 * this one; a locked frame keeps its members, so that is refused. A new frame goes right below
 * its lowest member (counting the members of grouped or laid-out members), or at the bottom.
 */
export function frame(text, args = {}, options = {}) {
  return run(text, common(options), (model) => {
    if (!isRecord(args))
      refuse("bad-argument", "Give the frame's title, box and members.");
    const existing =
      args.id !== undefined && model.byId.has(args.id)
        ? model.get(args.id, { types: ["frame"], verb: "frame" })
        : null;
    if (existing) model.unlocked([existing.id], "change");
    if (args.title !== undefined && typeof args.title !== "string")
      refuse("bad-argument", "A frame's title is text.");
    const box = args.box === undefined ? undefined : checkRect(args.box, "box");
    if (!existing && !box) refuse("bad-argument", "A new frame needs a box.");
    let members;
    if (args.members !== undefined) {
      members =
        Array.isArray(args.members) && args.members.length === 0
          ? []
          : model.ids(args.members);
      if (existing && members.includes(existing.id))
        refuse("bad-argument", "A frame cannot be its own member.");
    }
    const target = existing ?? {
      id: args.id === undefined ? model.newId("frame") : model.claim(args.id),
      type: "frame",
    };
    if (args.title !== undefined) target.title = args.title;
    if (box) target.box = box;
    if (members !== undefined) {
      const others = new Set(members);
      for (const object of model.objects)
        if (object !== target && object.type === "frame") {
          if (asArray(object.members).some((member) => others.has(member)))
            model.unlocked([object.id], "change");
          object.members = asArray(object.members).filter(
            (member) => !others.has(member),
          );
        }
      target.members = members;
    } else if (!existing) target.members = [];
    if (!existing) {
      // Below every member, a group's or layout's own members too: a frame never covers them.
      const indexes = [...model.expand(asArray(target.members))].map((id) =>
        model.objects.indexOf(model.byId.get(id)),
      );
      const index = indexes.length > 0 ? Math.min(...indexes) : 0;
      // A new frame's keys in the usual order: id, type, title, box, members.
      const ordered = { id: target.id, type: "frame" };
      for (const key of ["title", "box", "members"])
        if (target[key] !== undefined) ordered[key] = target[key];
      model.objects.splice(index, 0, ordered);
      model.reindex();
    }
    return { ids: [target.id] };
  });
}

/** The side of `box` that faces `toward`. */
function facing(box, toward) {
  const dx = toward.x - (box.x + box.w / 2);
  const dy = toward.y - (box.y + box.h / 2);
  if (dx === 0 && dy === 0) return "center";
  if (Math.abs(dx) * box.h >= Math.abs(dy) * box.w)
    return dx > 0 ? "right" : "left";
  return dy > 0 ? "bottom" : "top";
}

/**
 * Connects two ends with a new connector on top. An end is an object or cell ID (bound, on the side
 * facing the other end), `{ object, anchor? }`, a free `{ point: { x, y } }` or `{ x, y }`.
 * Other keys (`label`, `color`, `line`, `pattern`, `arrow`, `id`) go on the connector.
 */
export function connect(text, args = {}, options = {}) {
  return run(text, common(options), (model) => {
    if (!isRecord(args))
      refuse("bad-argument", "Give the connector's from and to.");
    const { from, to, id: given } = args;
    const style = Object.fromEntries(
      Object.entries(args).filter(
        ([key]) => !["from", "to", "id", "type"].includes(key),
      ),
    );
    const read = (end, name) => {
      if (typeof end === "string") end = { object: end };
      if (!isRecord(end))
        refuse(
          "bad-argument",
          `${name} must be an object ID, { object, anchor } or a point.`,
        );
      if (end.object !== undefined) {
        if (!layoutWith(model.objects, end.object))
          model.get(end.object, {
            types: OBJECT_TYPES.filter((type) => !UNBINDABLE.has(type)),
            verb: "a connector end",
          });
        if (end.anchor !== undefined && !ANCHORS.includes(end.anchor))
          refuse(
            "bad-argument",
            `anchor must be one of: ${ANCHORS.join(", ")}.`,
          );
        return { object: end.object, anchor: end.anchor };
      }
      const point = isRecord(end.point) ? end.point : end;
      if (!isNumber(point.x) || !isNumber(point.y))
        refuse(
          "bad-argument",
          `${name} must be an object ID, { object, anchor } or a point.`,
        );
      return { point: { x: round2(point.x), y: round2(point.y) } };
    };
    const ends = [read(from, "from"), read(to, "to")];
    const centre = (end) => {
      if (end.point) return end.point;
      const box = boundsOf(model.byId, end.object);
      return box
        ? { x: box.x + box.w / 2, y: box.y + box.h / 2 }
        : { x: 0, y: 0 };
    };
    for (const [index, end] of ends.entries())
      if (end.object !== undefined && end.anchor === undefined) {
        const box = boundsOf(model.byId, end.object);
        end.anchor = box ? facing(box, centre(ends[1 - index])) : "center";
      }
    const id =
      given === undefined ? model.newId("connector") : model.claim(given);
    model.objects.push({
      id,
      type: "connector",
      from: ends[0],
      to: ends[1],
      ...clone(style),
    });
    model.reindex();
    return { ids: [id] };
  });
}

/** Moves one object's own geometry: box, ink origin, free connector points. */
export function shift(object, dx, dy) {
  const move = (point) => {
    point.x = round2(point.x + dx);
    point.y = round2(point.y + dy);
  };
  if (isRecord(object.box)) move(object.box);
  if (object.type === "ink" && isRecord(object.at)) move(object.at);
  if (object.type === "connector")
    for (const end of [object.from, object.to])
      if (isRecord(end?.point)) move(end.point);
}

/**
 * Duplicates objects (P6), each copy offset by `offset` units right and down and listed right
 * after its original, with new IDs. Containers bring their members; connectors among the copied
 * objects are copied and rebound to the copies; a copied group or frame lists the copies; a
 * copy of a frame member whose frame is not copied joins that frame, also a locked one: a locked
 * frame's contents stay free, and a copy stays where its original is. `ids` are the copies of
 * `ids`; `copies` maps every original to its copy.
 */
export function duplicate(text, ids, options = {}) {
  return run(text, common(options), (model) => {
    const offset = options.offset ?? DUPLICATE_OFFSET;
    if (!isNumber(offset))
      refuse("bad-argument", "offset must be a number of board units.");
    const asked = model.ids(ids);
    const set = model.expand(asked);
    const cells = model.cellsOf(set);
    const copied = (id) => set.has(id) || cells.has(id);
    for (const object of model.objects)
      if (
        object.type === "connector" &&
        [object.from, object.to].every((end) => copied(end?.object))
      )
        set.add(object.id);
    const copies = new Map();
    for (const object of model.objects)
      if (set.has(object.id)) copies.set(object.id, model.newId(object.type));
    const cellCopies = new Map();
    for (const [id, copy] of copies)
      for (const [index, cell] of asArray(model.byId.get(id).cells).entries())
        cellCopies.set(cell.id, model.newCellId(copy, index));
    const mapId = (id) => copies.get(id) ?? cellCopies.get(id) ?? id;
    const list = [];
    const joins = [];
    for (const object of model.objects) {
      list.push(object);
      if (!copies.has(object.id)) continue;
      const copy = clone(object);
      copy.id = copies.get(object.id);
      // A name is unique in the board: the copy is no second value (DG-596).
      delete copy.name;
      shift(copy, offset, offset);
      if (Array.isArray(copy.members)) copy.members = copy.members.map(mapId);
      if (copy.type === "connector")
        for (const end of [copy.from, copy.to])
          if (typeof end?.object === "string") end.object = mapId(end.object);
      if (Array.isArray(copy.cells))
        copy.cells = copy.cells.map((cell) => ({
          ...cell,
          id: mapId(cell.id),
          members: asArray(cell.members).map(mapId),
        }));
      const owner = model.containerOf(object.id, "frame");
      if (owner && !set.has(owner.id)) joins.push([owner, copy.id]);
      list.push(copy);
    }
    for (const [owner, id] of joins)
      owner.members = [...asArray(owner.members), id];
    model.setObjects(list);
    return {
      ids: asked.map(mapId),
      copies: Object.fromEntries(copies),
    };
  });
}

/**
 * Moves objects by `dx`, `dy` board units (P7). Containers move with their members; a
 * connector in the set moves its free points; bound ends follow their objects and are never
 * written. A locked object in the set refuses the move.
 */
export function translate(text, ids, dx, dy, options = {}) {
  return run(text, common(options), (model) => {
    if (!isNumber(dx) || !isNumber(dy))
      refuse("bad-argument", "dx and dy must be numbers of board units.");
    const set = model.expand(model.ids(ids));
    model.unlocked(set, "move");
    for (const id of set) shift(model.byId.get(id), dx, dy);
    return { ids: [...set] };
  });
}

/**
 * Sets the boxes of boxed objects (moves and resizes): `boxes` maps an object ID to its new
 * `{ x, y, w, h }` (rounded to two decimals). Cells of a layout are relative to it and stay.
 */
export function setBoxes(text, boxes, options = {}) {
  return run(text, common(options), (model) => {
    if (!isRecord(boxes) || Object.keys(boxes).length === 0)
      refuse("bad-argument", "Give at least one object's new box.");
    const ids = model.ids(Object.keys(boxes), {
      types: [...BOXED],
      verb: "a new box",
    });
    model.unlocked(ids, "resize");
    for (const id of ids) {
      const box = checkRect(boxes[id], `The box of ${quote(id)}`);
      const object = model.byId.get(id);
      object.box = isRecord(object.box) ? Object.assign(object.box, box) : box;
    }
    return { ids };
  });
}
