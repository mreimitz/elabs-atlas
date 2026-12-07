import { isMap, isSeq } from "yaml";
import {
  ID_PATTERN,
  OBJECT_TYPES,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import {
  ARRANGE_TARGETS,
  arrange,
  connect,
  declaredIds as valueIds,
  editDocument,
  frame,
  group,
  insertObjects,
  sessionBoard,
  ungroup,
} from "../../src/spec/whiteboard-edit.mjs";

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
 *
 * DG-534 adds typed operations that run the browser's own edit commands
 * (src/spec/whiteboard-edit.mjs), so a change over MCP obeys the editor's
 * rules: locks, group units, membership, connector bindings and new IDs that
 * never reuse one the board or its history used (the head's IDs, the IDs this
 * call made, and the numbers the server's highest retired IDs stand for,
 * `options.avoidIds`). A typed operation needs the board valid at its point in
 * the list and checks it after; it can name an object a typed operation
 * earlier in the same call made by that operation's `ref`. No new ID of the
 * call equals one of its refs, so a name never means two objects.
 *
 * Locks: `arrange` refuses a locked object or member, `group` a locked object,
 * `ungroup` a locked group or a group inside one, `frame` a change of a locked
 * frame or taking a member out of one, `insert` a locked `frameId`. A lock on a
 * frame fixes the frame and which objects `frame` and `insert` assign to it;
 * its contents stay free (people lock frames as backdrops): an object in it can
 * be deleted and a group in it ungrouped. `connect` may bind to a locked object
 * and a frame may hold one. The generic operations do not check locks.
 *
 * - `{op: "insert", type, box?, text?, style?, frameId?, ref?}`: a new object
 *   on top (not a group, frame or connector: they have their own operations);
 *   `text` is a sticky's or text's text and a shape's label; `style` holds the
 *   type's other keys (color, shape, line, ...), never one the operation's own
 *   arguments set; `frameId` makes it a member.
 * - `{op: "arrange", ids, to}`: z-order, `to` front, back, forward or
 *   backward; a group, frame or layout brings its members.
 * - `{op: "group", ids, ref?}` and `{op: "ungroup", ids}`.
 * - `{op: "frame", id?, title?, box?, members?, ref?}`: changes the frame
 *   `id`, or makes a new one (box required).
 * - `{op: "connect", from, to, style?, ref?}`: a new connector on top; an end
 *   is an object ID (or ref), `{object, anchor?}` or `{point: {x, y}}`.
 */

/** The most operations one write or validate applies. */
export const WHITEBOARD_OPERATIONS_MAX = 64;
/**
 * The most text one call reads again, in characters (four boards of the largest size). The board
 * is read once and carried from operation to operation, but some changes need another read of
 * the board or of a changed element (`settle` and `writeBack` in whiteboard-edit.mjs say which):
 * beyond this the call is refused, so its time does not grow with operations times board size.
 */
export const WHITEBOARD_REREAD_CHARACTERS = 8_000_000;
/** The operation names, in the order the contract lists them. */
export const WHITEBOARD_OPERATION_NAMES = Object.freeze([
  "add",
  "update",
  "remove",
  "reorder",
  "insert",
  "arrange",
  "group",
  "ungroup",
  "frame",
  "connect",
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

/**
 * The mapping `element` of the object, layout cell, area or step `id` and the list item `top`
 * that holds it (itself, or the cell's layout), or null.
 */
function findElement(doc, id) {
  const found = findTop(doc, id);
  if (found) {
    const top = found.seq.items[found.index];
    return { element: top, top };
  }
  const objects = doc.get("objects");
  if (!isSeq(objects)) return null;
  for (const item of objects.items) {
    const cells = isMap(item) ? item.get("cells") : undefined;
    if (!isSeq(cells)) continue;
    const cell = cells.items.find((c) => idOf(c) === id);
    if (cell) return { element: cell, top: item };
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
  update(doc, op, touch) {
    const id = requireId(op.id);
    if (!isPlainObject(op.set) || Object.keys(op.set).length === 0)
      refuse("bad-argument", "set must be a mapping of at least one key.");
    const found = findElement(doc, id);
    if (!found) refuse("not-found", `The board has no "${id}".`);
    const { element, top } = found;
    touch(top);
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

/** The keys each typed operation takes; any other key is refused, never ignored. */
const TYPED_KEYS = {
  insert: ["type", "box", "text", "style", "frameId", "ref"],
  arrange: ["ids", "to"],
  group: ["ids", "ref"],
  ungroup: ["ids"],
  frame: ["id", "title", "box", "members", "ref"],
  connect: ["from", "to", "style", "ref"],
};
/** Types `insert` makes; frames, groups and connectors have their own operations. */
const INSERT_TYPES = OBJECT_TYPES.filter(
  (type) => !["frame", "group", "connector"].includes(type),
);
/** The key `text` writes, per type. */
const TEXT_KEY = { sticky: "text", text: "text", shape: "label" };

/** Remembers every ID an `item` of the call declares (a layout's cells too). */
const see = (call, item) => {
  for (const id of valueIds({ objects: [item] })) call.seen.add(id);
};

/**
 * One typed operation on `text` through the shared edit command: the
 * command's new text and the IDs it made, or a refusal with the command's
 * reason (not-found, locked, wrong-type, duplicate-id, bad-argument, invalid).
 */
function typed(name, text, op, call) {
  for (const key of Object.keys(op))
    if (key !== "op" && !TYPED_KEYS[name].includes(key))
      refuse(
        "bad-argument",
        `${name} takes ${TYPED_KEYS[name].join(", ")}; not ${key.slice(0, 64)}.`,
      );
  const named = (id) =>
    typeof id === "string" && call.refs.has(id) ? call.refs.get(id) : id;
  const namedAll = (ids) => (Array.isArray(ids) ? ids.map(named) : ids);
  /** `op.style`, refused when it sets `own`, the keys the operation's arguments write. */
  const style = (own = {}) => {
    if (op.style === undefined) return {};
    if (!isPlainObject(op.style))
      refuse("bad-argument", "style must be a mapping of the object's keys.");
    for (const key of ["id", "type", "box", "members", "from", "to"])
      if (Object.hasOwn(op.style, key))
        refuse("bad-argument", `style cannot set ${key}.`);
    if (Object.hasOwn(op.style, "__proto__"))
      refuse("bad-argument", "style cannot set __proto__: no object has it.");
    for (const [key, argument] of Object.entries(own))
      if (Object.hasOwn(op.style, key))
        refuse(
          "bad-argument",
          `style cannot set ${key}; use the operation's ${argument}.`,
        );
    return op.style;
  };
  if (op.ref !== undefined) {
    if (typeof op.ref !== "string" || !ID_PATTERN.test(op.ref))
      refuse(
        "bad-argument",
        "ref must look like a board ID (a letter, then letters, digits, _ or -).",
      );
    if (call.refs.has(op.ref) || call.seen.has(op.ref))
      refuse(
        "duplicate-id",
        `ref "${op.ref}" already names an object; give another ref.`,
      );
  }
  const options = {
    avoidIds: [...call.seen, ...call.avoidIds],
    session: call.session,
  };
  let result;
  switch (name) {
    case "insert": {
      if (!INSERT_TYPES.includes(op.type))
        refuse(
          "bad-argument",
          `type must be one of ${INSERT_TYPES.join(", ")} (frame, group and connect are operations of their own).`,
        );
      const object = { type: op.type };
      if (op.box !== undefined) object.box = op.box;
      if (op.text !== undefined) {
        if (!TEXT_KEY[op.type])
          refuse("bad-argument", `A ${op.type} takes no text; use style.`);
        object[TEXT_KEY[op.type]] = op.text;
      }
      const textKey = TEXT_KEY[op.type];
      Object.assign(object, style(textKey ? { [textKey]: "text" } : {}));
      result = insertObjects(text, [object], {
        ...options,
        ...(op.frameId === undefined ? {} : { frame: named(op.frameId) }),
      });
      break;
    }
    case "arrange":
      if (!ARRANGE_TARGETS.includes(op.to))
        refuse(
          "bad-argument",
          `to must be one of ${ARRANGE_TARGETS.join(", ")}.`,
        );
      result = arrange(text, namedAll(op.ids), op.to, options);
      break;
    case "group":
      result = group(text, namedAll(op.ids), options);
      break;
    case "ungroup":
      result = ungroup(text, namedAll(op.ids), options);
      break;
    case "frame": {
      const id = named(op.id);
      if (id !== undefined) {
        if (op.ref !== undefined)
          refuse(
            "bad-argument",
            "Give id (a frame to change) or ref, not both.",
          );
        const board = sessionBoard(text, call.session);
        if (!board.ok) refuse(board.reason, board.detail);
        const objects = board.value?.objects;
        if (
          !Array.isArray(objects) ||
          !objects.some((object) => object?.id === id)
        )
          refuse(
            "not-found",
            `The board has no frame "${String(id).slice(0, 64)}"; leave id out to make one.`,
          );
      }
      result = frame(
        text,
        {
          ...(id === undefined ? {} : { id }),
          ...(op.title === undefined ? {} : { title: op.title }),
          ...(op.box === undefined ? {} : { box: op.box }),
          ...(op.members === undefined
            ? {}
            : { members: namedAll(op.members) }),
        },
        options,
      );
      break;
    }
    case "connect": {
      const end = (value) =>
        typeof value === "string"
          ? named(value)
          : isPlainObject(value) && value.object !== undefined
            ? { ...value, object: named(value.object) }
            : value;
      result = connect(
        text,
        { ...style(), from: end(op.from), to: end(op.to) },
        options,
      );
      break;
    }
  }
  if (!result.ok) refuse(result.reason, result.detail);
  // What the operation made: ungroup's ids are released members, an existing frame's its own.
  const made =
    ["insert", "connect", "group"].includes(name) ||
    (name === "frame" && op.id === undefined)
      ? (result.ids ?? [])
      : [];
  for (const id of made) call.seen.add(id);
  // A layout's cells come with the IDs the caller gave them.
  if (name === "insert") see(call, op.style);
  if (op.ref !== undefined && made.length === 1) call.refs.set(op.ref, made[0]);
  return result.text;
}

/**
 * `operations` applied in order to `text`: `{ok: true, text, refs}` (`refs`
 * maps each typed operation's `ref` to the ID it made), or the first refusal
 * `{ok: false, index, op, reason, message}` (reason "unknown-op",
 * "bad-argument", "not-found", "duplicate-id", "locked", "wrong-type",
 * "invalid" or "unreadable" for a text that does not parse as a board's YAML).
 * `options.avoidIds`: IDs no new object of a typed operation receives, nor a
 * lower number with the same prefix (getRevision's `highestRetiredIds`). An ID
 * the caller writes itself (`add`) is checked against the board's whole history
 * by the save that follows, not here. `options.session`: the edit session to use, whose `reads`
 * and `characters` then tell how often and how much the call read again (tests).
 */
export function applyWhiteboardOperations(text, operations, options = {}) {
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
  const read = parseWhiteboard(text);
  const { document: first, diagnostics } = read;
  if (!first || diagnostics.length > 0 || !isMap(first.contents))
    return {
      ok: false,
      index: null,
      op: null,
      reason: "unreadable",
      message:
        "The revision's text is not readable whiteboard YAML: send the whole text instead.",
    };
  // Both kinds work on the one board the session carries. The generic operations edit its YAML
  // document in place (`edit`, open for a run of them and printed at its end); a typed operation
  // runs on the text (`current`).
  let edit = null;
  let current = text;
  const lastTyped = operations.findLastIndex(
    (op) => isPlainObject(op) && Object.hasOwn(TYPED_KEYS, op.op),
  );
  const call = {
    refs: new Map(),
    seen: declaredIds(first),
    // The call's refs too, the later ones included: no new ID may equal one.
    avoidIds: [
      ...(options.avoidIds ?? []),
      ...operations
        .map((op) => op?.ref)
        .filter((ref) => typeof ref === "string" && ID_PATTERN.test(ref)),
    ],
    session: Object.assign(options.session ?? {}, {
      held: { ...read, text },
      maxCharacters: WHITEBOARD_REREAD_CHARACTERS,
    }),
  };
  for (const [index, op] of operations.entries()) {
    const name = isPlainObject(op) ? op.op : undefined;
    try {
      if (!Object.hasOwn(OPERATIONS, name) && !Object.hasOwn(TYPED_KEYS, name))
        refuse(
          "unknown-op",
          `op must be one of ${WHITEBOARD_OPERATION_NAMES.join(", ")}.`,
        );
      if (Object.hasOwn(OPERATIONS, name)) {
        if (edit === null) {
          const opened = editDocument(current, {
            session: call.session,
            keep: index < lastTyped,
          });
          if (!opened.ok) refuse(opened.reason, opened.detail);
          edit = opened;
        }
        if (name === "add")
          for (const id of valueIds({ objects: [op.item] }))
            if (call.refs.has(id))
              refuse(
                "duplicate-id",
                `"${id}" is a ref of this call; give the element another ID.`,
              );
        OPERATIONS[name](edit.document, op, edit.touch);
        if (name === "add") see(call, op.item);
        if (name === "update") see(call, op.set);
      } else {
        if (edit) current = edit.finish();
        edit = null;
        current = typed(name, current, op, call);
      }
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
  return {
    ok: true,
    text: edit ? edit.finish() : current,
    refs: Object.fromEntries(call.refs),
  };
}
