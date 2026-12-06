import { isMap, isSeq } from "yaml";
import {
  ID_PATTERN,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

/**
 * DG-533 (MCP slice): structured changes to one whiteboard text, applied in
 * order to the text of the revision the caller read. Pure: no store, no
 * actor. The YAML document is edited in place, so comments and every element
 * an operation does not name keep their text; the result is checked by the
 * save (or validate) that follows, never here, so an operation can leave a
 * board the dialect refuses (a removed object a frame still lists) and the
 * save names that problem.
 *
 * Operations (at most WHITEBOARD_OPERATIONS_MAX; the first that cannot be
 * applied refuses the whole list and nothing changes):
 *
 * - `{op: "add", list, item, index?}`: append `item` (one object, frame,
 *   area or step: a mapping with an `id` the board does not use) to `list`
 *   ("objects", "areas" or "steps"), or insert it at `index`.
 * - `{op: "update", id, set}`: set each key of `set` on the object, layout
 *   cell, area or step `id` (null removes the key); `id` and `type` cannot
 *   be set.
 * - `{op: "remove", id}`: remove the object, area or step `id` from its list.
 * - `{op: "reorder", id, index}`: move the object, area or step `id` to
 *   `index` in its list (list order is paint order for objects and play
 *   order for steps).
 */

/** The most operations one write or validate applies. */
export const WHITEBOARD_OPERATIONS_MAX = 64;
/** The operation names, in the order the contract lists them. */
export const WHITEBOARD_OPERATION_NAMES = Object.freeze([
  "add",
  "update",
  "remove",
  "reorder",
]);
/** The lists an operation adds to. */
export const WHITEBOARD_LISTS = Object.freeze(["objects", "areas", "steps"]);

const FIXED_KEYS = new Set(["id", "type"]);

const isPlainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

class OperationRefusal extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

const refuse = (reason, message) => {
  throw new OperationRefusal(reason, message);
};

/** The id of one sequence item, or undefined. */
const idOf = (node) =>
  isMap(node) && typeof node.get("id") === "string"
    ? node.get("id")
    : undefined;

/** Every declared id: objects, layout cells, areas and steps. */
function declaredIds(doc) {
  const ids = new Set();
  for (const list of WHITEBOARD_LISTS) {
    const seq = doc.get(list);
    if (!isSeq(seq)) continue;
    for (const item of seq.items) {
      const id = idOf(item);
      if (id) ids.add(id);
      const cells = isMap(item) ? item.get("cells") : undefined;
      if (isSeq(cells))
        for (const cell of cells.items) {
          const cellId = idOf(cell);
          if (cellId) ids.add(cellId);
        }
    }
  }
  return ids;
}

/** `{seq, index}` of the top-level element `id` (object, area or step), or null. */
function findTop(doc, id) {
  for (const list of WHITEBOARD_LISTS) {
    const seq = doc.get(list);
    if (!isSeq(seq)) continue;
    const index = seq.items.findIndex((item) => idOf(item) === id);
    if (index >= 0) return { list, seq, index };
  }
  return null;
}

/** The mapping of the object, layout cell, area or step `id`, or null. */
function findElement(doc, id) {
  const top = findTop(doc, id);
  if (top) return top.seq.items[top.index];
  const objects = doc.get("objects");
  if (!isSeq(objects)) return null;
  for (const item of objects.items) {
    const cells = isMap(item) ? item.get("cells") : undefined;
    if (!isSeq(cells)) continue;
    const cell = cells.items.find((c) => idOf(c) === id);
    if (cell) return cell;
  }
  return null;
}

const requireId = (id) => {
  if (typeof id !== "string" || !ID_PATTERN.test(id))
    refuse(
      "bad-argument",
      "id must be a board ID (a letter, then letters, digits, _ or -).",
    );
  return id;
};

const requireIndex = (index, length) => {
  if (index === undefined) return length;
  if (!Number.isInteger(index) || index < 0 || index > length)
    refuse("bad-argument", `index must be a whole number from 0 to ${length}.`);
  return index;
};

const OPERATIONS = {
  add(doc, op) {
    if (!WHITEBOARD_LISTS.includes(op.list))
      refuse(
        "bad-argument",
        `list must be one of ${WHITEBOARD_LISTS.join(", ")}.`,
      );
    if (!isPlainObject(op.item))
      refuse(
        "bad-argument",
        "item must be a mapping (the object, area or step to add).",
      );
    const id = requireId(op.item.id);
    if (declaredIds(doc).has(id))
      refuse("duplicate-id", `The board already uses the ID "${id}".`);
    let seq = doc.get(op.list);
    if (!isSeq(seq)) {
      if (seq !== undefined && seq !== null)
        refuse("bad-argument", `The board's ${op.list} is not a list.`);
      doc.set(op.list, doc.createNode([]));
      seq = doc.get(op.list);
      seq.flow = false;
    }
    const index = requireIndex(op.index, seq.items.length);
    seq.items.splice(index, 0, doc.createNode(op.item));
  },
  update(doc, op) {
    const id = requireId(op.id);
    if (!isPlainObject(op.set) || Object.keys(op.set).length === 0)
      refuse("bad-argument", "set must be a mapping of at least one key.");
    const element = findElement(doc, id);
    if (!element) refuse("not-found", `The board has no "${id}".`);
    for (const [key, value] of Object.entries(op.set)) {
      if (FIXED_KEYS.has(key))
        refuse(
          "bad-argument",
          `${key} cannot be changed; remove the element and add a new one.`,
        );
      if (value === null) element.delete(key);
      else element.set(key, doc.createNode(value));
    }
  },
  remove(doc, op) {
    const id = requireId(op.id);
    const top = findTop(doc, id);
    if (!top)
      refuse("not-found", `The board has no object, area or step "${id}".`);
    top.seq.items.splice(top.index, 1);
  },
  reorder(doc, op) {
    const id = requireId(op.id);
    const top = findTop(doc, id);
    if (!top)
      refuse("not-found", `The board has no object, area or step "${id}".`);
    const [item] = top.seq.items.splice(top.index, 1);
    const index = requireIndex(op.index, top.seq.items.length);
    top.seq.items.splice(index, 0, item);
  },
};

/**
 * `operations` applied in order to `text`: `{ok: true, text}`, or the first
 * refusal `{ok: false, index, op, reason, message}` (reason "unknown-op",
 * "bad-argument", "not-found", "duplicate-id" or "unreadable" for a text that
 * does not parse as a board's YAML).
 */
export function applyWhiteboardOperations(text, operations) {
  if (!Array.isArray(operations) || operations.length === 0)
    return {
      ok: false,
      index: null,
      op: null,
      reason: "bad-argument",
      message: "operations must be a list of at least one operation.",
    };
  if (operations.length > WHITEBOARD_OPERATIONS_MAX)
    return {
      ok: false,
      index: null,
      op: null,
      reason: "bad-argument",
      message: `At most ${WHITEBOARD_OPERATIONS_MAX} operations per call.`,
    };
  const { document: doc, diagnostics } = parseWhiteboard(text);
  if (!doc || diagnostics.length > 0 || !isMap(doc.contents))
    return {
      ok: false,
      index: null,
      op: null,
      reason: "unreadable",
      message:
        "The revision's text is not readable whiteboard YAML: send the whole text instead.",
    };
  for (const [index, op] of operations.entries()) {
    const name = isPlainObject(op) ? op.op : undefined;
    try {
      if (!Object.hasOwn(OPERATIONS, name))
        refuse(
          "unknown-op",
          `op must be one of ${WHITEBOARD_OPERATION_NAMES.join(", ")}.`,
        );
      OPERATIONS[name](doc, op);
    } catch (error) {
      if (!(error instanceof OperationRefusal)) throw error;
      return {
        ok: false,
        index,
        op: typeof name === "string" ? name.slice(0, 64) : null,
        reason: error.reason,
        message: `Operation ${index}: ${error.message}`,
      };
    }
  }
  return { ok: true, text: doc.toString({ lineWidth: 0 }) };
}
