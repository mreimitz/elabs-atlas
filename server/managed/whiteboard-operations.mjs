import { isMap, isSeq } from "yaml";
import {
  GUIDE_AXES,
  BRUSHES,
  COLOR_ROLES,
  ID_PATTERN,
  LINE_STYLES,
  PATTERNS,
  SHAPES,
  OBJECT_TYPES,
  RESOLUTIONS,
  normalizeWhiteboard,
  parseWhiteboard,
  validateWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import {
  ARRANGE_TARGETS,
  addGuide,
  arrange,
  connect,
  declaredIds as valueIds,
  editDocument,
  frame,
  group,
  insertObjects,
  removeGuide,
  removeObjects,
  sessionBoard,
  ungroup,
  updateBoardStyle,
  updateObjects,
} from "../../src/spec/whiteboard-edit.mjs";
import {
  addConnectedShape,
  applyTidy,
  carriedObjectCount,
  planArrange,
  planTidy,
} from "../../src/spec/whiteboard-precision-edit.mjs";
import {
  addStroke,
  eraseStrokes,
  strokesInRect,
  tooManyInkPoints,
} from "../../src/spec/whiteboard-ink-edit.mjs";
import {
  addLayout,
  changeLayout,
  emptyCells,
  fillCell,
  removeLayout,
} from "../../src/spec/whiteboard-layout-edit.mjs";
import {
  WHITEBOARD_STICKIES_MAX,
  WHITEBOARD_STICKY_SPLITS,
  splitStickies,
  stickyObjects,
} from "../../src/spec/whiteboard-stickies.mjs";
import { isMediaId } from "./whiteboard-media.mjs";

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
 *
 * DG-537 adds `{op: "place", assetId, part?, resolution?, box? | at?, frameId?,
 * ref?}`: a placement of a saved document (or, with `part`, of one part of it)
 * on top, `resolution` live (the default) or approved. Exactly one of `box` and
 * `at` (`{x, y}`, the top-left corner; the size is the kind's default,
 * `placementSize`). Whether the caller may read the document, whether it has
 * the part and, for approved, an approved version is checked by the caller of
 * this module, for `place` and for an `insert` of a placement alike
 * (`placedSource` names what to check); the kinds it found come back in as
 * `options.kinds`. An `update` that sets a placement's `asset`, `part` or
 * `resolution` is applied as any other; when the placement is approved at the
 * end of the call, the result's `approvals` names it for the same check.
 *
 * DG-536 adds `image`, the pictures of the board's own Media (`mediaId` is the
 * `assetId` of the `media` tool):
 *
 * - `{op: "image", mediaId, box? | at?, crop?, alt?, frameId?, ref?}`: a new image
 *   object on top. Exactly one of `box` and `at`; with `at` it is 480x360: the
 *   server stores no picture's pixel size, so a caller who knows it gives a
 *   `box`. `alt` defaults to the picture's name, as in the browser. `crop` is the
 *   part of the picture the box shows, `{x, y, w, h}` in fractions of it.
 * - `{op: "image", mediaId, replace, crop?, alt?}`: shows another picture in the
 *   image object `replace`, which keeps its ID, box, layer and, without `alt`, its
 *   alt text, but not its crop: that was a part of the picture before. A locked
 *   object is refused.
 * - `{op: "stickies", text, split?, at, columns?, frameId?}`: the text as sticky
 *   notes, by the rule of the browser's "Paste as stickies"
 *   (src/spec/whiteboard-stickies.mjs): one per line, or with `split: "cells"`
 *   one per cell of tab-separated text. `at` is the grid's top-left corner. The
 *   result's preview names the notes, in the order of the text.
 *
 * Whether the board may show the picture is decided by the save that follows,
 * for every way to write one; `options.alts` holds the alt texts the caller of
 * this module made from the pictures' names.
 *
 * DG-535 adds freehand ink, through the commands the browser's pen and eraser
 * run (src/spec/whiteboard-ink-edit.mjs), so the same points store the same
 * object:
 *
 * - `{op: "ink", points, brush?, width?, color?, assist?, ref?}`: a new stroke,
 *   `points` in board coordinates, each `[x, y]` or `[x, y, pressure]`. The
 *   points are simplified as the pen's are. With `assist: true` the line or
 *   shape Smart assist fits is stored in its place; the result's `assist` names
 *   it, or null where nothing fits and the stroke stays.
 * - `{op: "erase", ids}` or `{op: "erase", rect, mode?}`: removes whole strokes.
 *   `rect` takes the strokes that touch it, or with `mode: "enclosing"` the
 *   ones inside it, and never a locked one or one a locked connector is bound
 *   to; `ids` refuses those and anything that is no ink. The result's `erased` lists what went.
 *
 * DG-538 adds layouts, through the commands of the browser's Layout tool
 * (src/spec/whiteboard-layout-edit.mjs), so both store the same boxes:
 *
 * - `{op: "layout", box? | at?, preset? | columns, rows, gap?, cells?, title?,
 *   frameId?, ref?}`: a new layout on top; `{x, y}` gives it the default size.
 * - `{op: "layout", id, box?, preset?, columns?, rows?, gap?, cells?, title?}`:
 *   changes one and fits the content of its cells again. The result's `layouts`
 *   names each layout made or changed.
 * - `{op: "cell", layoutId, cellId, content, ref?}`: puts an object (its ID or
 *   ref) or a new one (a mapping with `type`) into an empty cell; null takes the
 *   content out and leaves it where it is. `cellId` is an ID, or the cell's
 *   number from 1, for a layout made in the same call. `place` and `image` take
 *   `cell: {layoutId, cellId}` instead of `box` or `at`.
 * - `{op: "remove", id, keepContent}`: removes a layout as the browser does:
 *   true leaves the content of its cells on the board, false removes it too.
 *   Without `keepContent`, `remove` is the generic operation above.
 *
 * A stroke over a limit (points, or strokes on the board) is refused with the
 * command's own `capacity-exceeded` diagnostic in `diagnostics`.
 */

/** The most operations one write or validate applies. */
export const WHITEBOARD_OPERATIONS_MAX = 64;
/** Cumulative named and carried objects across geometry operations in one call. */
export const WHITEBOARD_GEOMETRY_OBJECTS_MAX = 2_000;
/**
 * The most ink points one call draws, over all its `ink` operations (ten strokes of the longest
 * kind): simplifying, fitting and storing them is work the server does in one piece.
 */
export const WHITEBOARD_CALL_INK_POINTS_MAX = 20_000;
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
  "place",
  "image",
  "stickies",
  "tidy",
  "connected",
  "style",
  "guide",
  "ink",
  "erase",
  "layout",
  "cell",
]);
/** The brush, width and colour of a stroke that names none: the pen's own first settings. */
const INK_STYLE = Object.freeze({ brush: "pen", width: 3, color: "ink-1" });
const ERASE_MODES = ["touching", "enclosing"];
/** The lists an operation adds to. */
export const WHITEBOARD_LISTS = Object.freeze(["objects", "areas", "steps"]);

const FIXED_KEYS = new Set(["id", "type"]);

const isPlainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

class OperationRefusal extends Error {
  constructor(reason, message, diagnostics) {
    super(message);
    this.reason = reason;
    this.diagnostics = diagnostics;
  }
}

const refuse = (reason, message, diagnostics) => {
  throw new OperationRefusal(reason, message, diagnostics);
};
/** A command's refusal; a limit's own diagnostic goes with it. */
const refuseResult = ({ reason, detail, diagnostics }) =>
  refuse(
    reason,
    detail,
    diagnostics?.some(({ limit }) => limit) ? diagnostics : undefined,
  );

/** The id of one sequence item, or undefined. */
const idOf = (node) =>
  isMap(node) && typeof node.get("id") === "string"
    ? node.get("id")
    : undefined;

/** Guides use the same ID space even though generic list operations do not address them. */
function guideIds(doc) {
  const guides = doc.get("guides");
  return new Set(isSeq(guides) ? guides.items.map(idOf).filter(Boolean) : []);
}

/** Every declared ID, including guides. */
function declaredIds(doc) {
  const ids = guideIds(doc);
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

/** The keys of a placement that say what it shows; of all operations only `update` changes them. */
const SOURCE_KEYS = ["asset", "part", "resolution"];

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
  /** Answers what a placement shows now when `set` names any of it (`SOURCE_KEYS`), else null. */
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
    return element.get("type") === "placement" &&
      SOURCE_KEYS.some((key) => Object.hasOwn(op.set, key))
      ? {
          asset: element.get("asset"),
          part: element.get("part") ?? null,
          resolution: element.get("resolution"),
        }
      : null;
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
  insert: ["type", "box", "text", "name", "style", "frameId", "ref"],
  arrange: ["ids", "to", "align", "distribute"],
  tidy: ["ids", "layout", "gap", "columns"],
  connected: ["from", "direction", "text", "type", "ref"],
  style: ["ids", "board", "line", "pattern", "follow"],
  guide: ["action", "id", "axis", "at"],
  group: ["ids", "ref"],
  ungroup: ["ids"],
  frame: ["id", "title", "box", "members", "ref"],
  connect: ["from", "to", "style", "ref"],
  place: [
    "assetId",
    "part",
    "resolution",
    "box",
    "at",
    "cell",
    "frameId",
    "ref",
  ],
  image: [
    "mediaId",
    "box",
    "at",
    "cell",
    "crop",
    "alt",
    "frameId",
    "ref",
    "replace",
  ],
  stickies: ["text", "split", "at", "columns", "frameId"],
  ink: ["points", "brush", "width", "color", "assist", "ref"],
  erase: ["ids", "rect", "mode"],
  layout: [
    "id",
    "preset",
    "box",
    "at",
    "title",
    "columns",
    "rows",
    "gap",
    "cells",
    "frameId",
    "ref",
  ],
  cell: ["layoutId", "cellId", "content", "ref"],
  // `remove` with `keepContent`; `remove` alone is generic (`typedName`).
  remove: ["id", "keepContent"],
};
/** The typed operation `op` is, or undefined for a generic or unknown one. */
const typedName = (op) => {
  const name = isPlainObject(op) ? op.op : undefined;
  if (name === "remove" && op.keepContent === undefined) return undefined;
  return Object.hasOwn(TYPED_KEYS, name) ? name : undefined;
};
/** Types `insert` makes; frames, groups and connectors have their own operations. */
const INSERT_TYPES = OBJECT_TYPES.filter(
  (type) => !["frame", "group", "connector"].includes(type),
);
/** Types a cell takes as new content; a group goes in by its ID. */
const CELL_TYPES = INSERT_TYPES.filter((type) => type !== "layout");
/** What a cell of the `layout` operation says. */
const CELL_KEYS = ["id", "column", "row", "columnSpan", "rowSpan"];
/** The key `text` writes, per type. */
const TEXT_KEY = { sticky: "text", text: "text", shape: "label" };

/** Default sizes of a placed document by kind, in board units; every other kind is a card. */
const PLACEMENT_SIZES = Object.freeze({
  diagram: { w: 480, h: 320 },
  chart: { w: 720, h: 480 },
  doc: { w: 360, h: 240 },
  story: { w: 320, h: 200 },
  // The box an image fits in: Atlas stores no picture size to take its shape from.
  image: { w: 480, h: 360 },
});
const CARD_SIZE = Object.freeze({ w: 280, h: 96 });
/** The size a placement of a document of `kind` gets when the caller gives none. */
export const placementSize = (kind) =>
  Object.hasOwn(PLACEMENT_SIZES, kind) ? PLACEMENT_SIZES[kind] : CARD_SIZE;

/** Alt text made from a name is at most this many characters. */
const ALT_MAX = 80;
/**
 * The alt text a picture named `name` in the Media gets, as the browser makes it from a name
 * (`altTextOf`, src/managed/document-assets.ts): without brackets, parentheses, backslashes and
 * control characters; "image" when nothing is left.
 */
export function pictureAlt(name) {
  const cleaned = [...(name ?? "")]
    // eslint-disable-next-line no-control-regex -- control characters are removed on purpose.
    .filter((c) => !/[[\]()\\\u0000-\u001f\u007f-\u009f]/.test(c))
    .slice(0, ALT_MAX)
    .join("")
    .trim();
  return cleaned || "image";
}

/**
 * DG-536: the ID of the picture the operation `op` adds without an `alt`, whose name its caller
 * looks up; null when there is nothing to look up, or `op` names the picture in a shape the
 * operation itself refuses.
 */
export function unnamedPicture(op) {
  if (op?.op !== "image" || op.replace !== undefined || op.alt !== undefined)
    return null;
  const mediaId =
    typeof op.mediaId === "string" ? op.mediaId.toLowerCase() : "";
  return isMediaId(mediaId) ? mediaId : null;
}

/**
 * DG-537: the document and part the typed operation `op` places, `{asset,
 * part, resolution}` (part null for the whole document), or null when it places
 * none or names them in a shape the operation itself refuses.
 */
export function placedSource(op) {
  const source =
    op?.op === "place"
      ? { asset: op.assetId, part: op.part, resolution: op.resolution }
      : op?.op === "insert" && op.type === "placement"
        ? op.style
        : op?.op === "cell" && op.content?.type === "placement"
          ? op.content
          : null;
  return typeof source?.asset === "string"
    ? {
        asset: source.asset,
        part: source.part ?? null,
        resolution: source.resolution === "approved" ? "approved" : "live",
      }
    : null;
}

/**
 * Refuses an operation that does not give exactly one of `box`, a well-formed `at` and, where it
 * takes one, `cell`.
 */
function requirePlace(op, places = ["box", "at", "cell"]) {
  if (places.filter((key) => op[key] !== undefined).length !== 1)
    refuse(
      "bad-argument",
      `Give exactly one of ${places.slice(0, -1).join(", ")} or ${places.at(-1)}.`,
    );
  if (op.cell !== undefined && op.frameId !== undefined)
    refuse("bad-argument", "An object in a cell takes no frameId.");
  if (
    op.at !== undefined &&
    (!isPlainObject(op.at) ||
      Object.keys(op.at).sort().join() !== "x,y" ||
      !Number.isFinite(op.at.x) ||
      !Number.isFinite(op.at.y))
  )
    refuse("bad-argument", "at must be {x, y}, the top-left corner.");
}

/** Remembers every ID an `item` of the call declares (a layout's cells too). */
const see = (call, item) => {
  for (const id of valueIds({ objects: [item] })) call.seen.add(id);
};

const ALIGNMENTS = ["left", "centre", "right", "top", "middle", "bottom"];
const DISTRIBUTIONS = ["horizontal", "vertical"];
const LAYOUTS = ["row", "column", "grid"];
const DIRECTIONS = ["left", "right", "up", "down"];

function choice(value, allowed, field) {
  if (!allowed.includes(value))
    refuse("bad-argument", `${field} must be one of ${allowed.join(", ")}.`);
}

function coordinate(value, field) {
  if (!Number.isFinite(value) || Number(value.toFixed(2)) !== value)
    refuse(
      "bad-argument",
      `${field} must be a finite board coordinate with at most two decimals.`,
    );
}

function currentBoard(text, call) {
  const checked = sessionBoard(text, call.session);
  if (!checked.ok) refuse(checked.reason, checked.detail);
  const invalid = checked.valid ? [] : validateWhiteboard(checked.value);
  if (invalid.length) refuse("invalid", invalid[0].message);
  return normalizeWhiteboard(checked.value);
}

function namedObjects(board, ids, command, minimum = 1) {
  if (!Array.isArray(ids))
    refuse("bad-argument", "Name at least one object ID.");
  const names = [...new Set(ids)];
  if (names.length < minimum)
    refuse(
      "bad-argument",
      command
        ? `${command} needs at least ${minimum} distinct object IDs.`
        : "Name at least one object ID.",
    );
  const objects = new Map(board.objects.map((object) => [object.id, object]));
  return names.map((value) => {
    const id = requireId(value);
    const object = objects.get(id);
    if (!object) refuse("not-found", `The board has no object "${id}".`);
    return object;
  });
}

/**
 * The layout `layoutId` and the ID of its cell `cellId`, which may be the cell's number from 1:
 * a layout made earlier in the call has cell IDs its caller does not know yet.
 */
function cellAt(text, layoutId, cellId, call) {
  const board = sessionBoard(text, call.session);
  if (!board.ok) refuse(board.reason, board.detail);
  const id = requireId(layoutId);
  const objects = board.value?.objects;
  const layout = Array.isArray(objects)
    ? objects.find((object) => object?.id === id)
    : undefined;
  if (!layout) refuse("not-found", `The board has no layout "${id}".`);
  if (layout.type !== "layout")
    refuse("wrong-type", `"${id}" is not a layout.`);
  const cells = Array.isArray(layout.cells) ? layout.cells : [];
  const cell = Number.isInteger(cellId)
    ? cells[cellId - 1]
    : cells.find((item) => item?.id === requireId(cellId));
  if (!cell)
    refuse(
      "not-found",
      `The layout "${id}" has no cell ${JSON.stringify(cellId)}.`,
    );
  return { layoutId: id, cellId: cell.id, members: cell.members ?? [] };
}

/** `object`, new, in the cell `cell` names, fitted to it. */
function intoCell(text, cell, object, named, call, options) {
  if (
    !isPlainObject(cell) ||
    Object.keys(cell).sort().join() !== "cellId,layoutId"
  )
    refuse("bad-argument", "cell must be {layoutId, cellId}.");
  const at = cellAt(text, named(cell.layoutId), cell.cellId, call);
  return fillCell(text, at.layoutId, at.cellId, object, options);
}

/** Refuses an ID the caller gives a new element when it is a ref of the call. */
function notRef(id, call) {
  if (call.refNames.has(id))
    refuse(
      "duplicate-id",
      `"${id}" is a ref of this call; give the element another ID.`,
    );
}

function cellEdit(text, op, named, call, options) {
  const { layoutId, cellId, members } = cellAt(
    text,
    named(op.layoutId),
    op.cellId,
    call,
  );
  const { content } = op;
  if (op.ref !== undefined && !isPlainObject(content))
    refuse("bad-argument", "ref names new content; this names an object.");
  if (content === null)
    return members.length === 0
      ? { ok: true, text, ids: [] }
      : emptyCells(text, members, options);
  if (typeof content === "string")
    return fillCell(text, layoutId, cellId, named(content), options);
  if (!isPlainObject(content))
    refuse(
      "bad-argument",
      "content must be an object's ID, a new object ({type, ...}) or null to empty the cell.",
    );
  if (!CELL_TYPES.includes(content.type))
    refuse(
      "bad-argument",
      `The type of new content must be one of ${CELL_TYPES.join(", ")}.`,
    );
  if (Object.hasOwn(content, "__proto__"))
    refuse("bad-argument", "content cannot set __proto__: no object has it.");
  notRef(content.id, call);
  return fillCell(text, layoutId, cellId, content, options);
}

function layoutEdit(text, op, named, call, options) {
  const id = named(op.id);
  if (op.cells !== undefined) {
    if (!Array.isArray(op.cells) || !op.cells.every(isPlainObject))
      refuse(
        "bad-argument",
        "cells must be a list of {id?, column, row, columnSpan?, rowSpan?}.",
      );
    for (const cell of op.cells)
      for (const key of Object.keys(cell))
        if (!CELL_KEYS.includes(key))
          refuse(
            "bad-argument",
            `A cell takes ${CELL_KEYS.join(", ")}; not ${key.slice(0, 64)}. The operation cell puts content into one.`,
          );
  }
  const set = Object.fromEntries(
    ["preset", "box", "title", "columns", "rows", "gap", "cells"]
      .filter((key) => op[key] !== undefined)
      .map((key) => [key, op[key]]),
  );
  for (const cell of op.cells ?? []) notRef(cell.id, call);
  if (id === undefined) {
    requirePlace(op, ["box", "at"]);
    return addLayout(
      text,
      { ...set, box: op.box ?? op.at },
      {
        ...options,
        ...(op.frameId === undefined ? {} : { frame: named(op.frameId) }),
      },
    );
  }
  for (const key of ["at", "frameId", "ref"])
    if (op[key] !== undefined)
      refuse(
        "bad-argument",
        `${key} belongs to a new layout; leave it out when id names one to change.`,
      );
  return changeLayout(text, requireId(id), set, options);
}

function removeEdit(text, op, named, options) {
  if (typeof op.keepContent !== "boolean")
    refuse("bad-argument", "keepContent must be true or false.");
  const id = requireId(named(op.id));
  // Its type and whether the board has it are the command's to check, for both answers.
  const kept = removeLayout(text, id, options);
  return op.keepContent || !kept.ok ? kept : removeObjects(text, [id], options);
}

function geometryEdit(name, text, op, resolvedIds, call, options) {
  const board = currentBoard(text, call);
  const command =
    name === "tidy" ? name : op.align !== undefined ? "align" : "distribute";
  const minimum = command === "distribute" ? 3 : 2;
  const ids = namedObjects(board, resolvedIds, command, minimum).map(
    ({ id }) => id,
  );
  call.geometryObjects += carriedObjectCount(board, ids);
  if (call.geometryObjects > WHITEBOARD_GEOMETRY_OBJECTS_MAX)
    refuse(
      "bad-argument",
      `Tidy, align and distribute can name at most ${WHITEBOARD_GEOMETRY_OBJECTS_MAX} objects per call, including carried members. Send the changes in several smaller calls.`,
    );
  let plan;
  if (name === "tidy") {
    choice(op.layout, LAYOUTS, "layout");
    if (op.gap !== undefined) {
      coordinate(op.gap, "gap");
      if (op.gap < 0) refuse("bad-argument", "gap cannot be negative.");
    }
    if (
      op.columns !== undefined &&
      (op.layout !== "grid" ||
        !Number.isSafeInteger(op.columns) ||
        op.columns < 1)
    )
      refuse("bad-argument", "columns must be a positive integer for a grid.");
    plan = planTidy(board, ids, op.layout, op.gap, op.columns);
  } else if (op.align !== undefined) {
    choice(op.align, ALIGNMENTS, "align");
    plan = planArrange(board, ids, { align: op.align });
  } else {
    choice(op.distribute, DISTRIBUTIONS, "distribute");
    plan = planArrange(board, ids, { distribute: op.distribute });
  }
  call.preview = true;
  for (const id of plan.boxes.keys()) call.boxIds.add(id);
  for (const id of plan.lockedIds) call.lockedIds.add(id);
  return applyTidy(text, plan, options);
}

function styleEdit(text, op, resolvedIds, call, options) {
  if (op.board !== undefined && op.board !== true)
    refuse("bad-argument", "board must be true when setting defaults.");
  if (op.follow !== undefined && op.follow !== true)
    refuse("bad-argument", "follow must be true when clearing overrides.");
  if ((op.board === true) === (op.ids !== undefined))
    refuse("bad-argument", "Give board: true or ids.");
  const fields = {};
  if (op.line !== undefined) {
    choice(op.line, LINE_STYLES, "line");
    fields.line = op.line;
  }
  if (op.pattern !== undefined) {
    choice(op.pattern, PATTERNS, "pattern");
    fields.pattern = op.pattern;
  }
  if (op.follow && (op.board || Object.keys(fields).length))
    refuse(
      "bad-argument",
      "follow clears both object overrides; give ids and leave line and pattern out.",
    );
  if (!op.follow && !Object.keys(fields).length)
    refuse("bad-argument", "Set line or pattern, or give follow: true.");
  if (op.board) return updateBoardStyle(text, fields, options);
  const objects = namedObjects(currentBoard(text, call), resolvedIds);
  for (const object of objects)
    if (object.type !== "shape" && object.type !== "connector")
      refuse("wrong-type", `"${object.id}" is not a shape or connector.`);
  return updateObjects(
    text,
    objects.map(({ id }) => ({
      id,
      set: op.follow ? { line: null, pattern: null } : fields,
    })),
    options,
  );
}

function guideEdit(text, op, options) {
  choice(op.action, ["add", "remove"], "action");
  if (op.action === "remove") {
    if (op.axis !== undefined || op.at !== undefined)
      refuse("bad-argument", "Remove a guide by id, without axis or at.");
    return removeGuide(text, requireId(op.id), options);
  }
  if (op.id !== undefined)
    refuse("bad-argument", "Adding a guide allocates a new ID.");
  choice(op.axis, GUIDE_AXES, "axis");
  coordinate(op.at, "at");
  return addGuide(text, { axis: op.axis, at: op.at }, options);
}

function inkEdit(text, op, call, options) {
  if (!Array.isArray(op.points) || op.points.length === 0)
    refuse("bad-argument", "points must be a list of at least one point.");
  const over = tooManyInkPoints(op.points.length);
  if (over) refuseResult(over);
  call.inkPoints += op.points.length;
  if (call.inkPoints > WHITEBOARD_CALL_INK_POINTS_MAX)
    refuse(
      "bad-argument",
      `One call draws at most ${WHITEBOARD_CALL_INK_POINTS_MAX} ink points. Send the strokes in several smaller calls.`,
    );
  const bad = op.points.findIndex(
    (point) =>
      !Array.isArray(point) ||
      point.length < 2 ||
      point.length > 3 ||
      !point.every(Number.isFinite) ||
      (point.length === 3 && (point[2] < 0 || point[2] > 1)),
  );
  if (bad >= 0)
    refuse(
      "bad-argument",
      `points[${bad}] must be [x, y] or [x, y, pressure], with pressure from 0 to 1.`,
    );
  const ink = { ...INK_STYLE };
  if (op.brush !== undefined) {
    choice(op.brush, BRUSHES, "brush");
    ink.brush = op.brush;
  }
  if (op.color !== undefined) {
    choice(op.color, COLOR_ROLES, "color");
    ink.color = op.color;
  }
  if (op.width !== undefined) {
    if (!Number.isFinite(op.width) || op.width <= 0)
      refuse("bad-argument", "width must be a number above zero.");
    ink.width = op.width;
  }
  if (op.assist !== undefined && typeof op.assist !== "boolean")
    refuse("bad-argument", "assist must be true or false.");
  return addStroke(text, op.points, ink, {
    ...options,
    assist: op.assist === true,
  });
}

function eraseEdit(text, op, ids, call, options) {
  if ((op.ids === undefined) === (op.rect === undefined))
    refuse("bad-argument", "Give exactly one of ids or rect.");
  if (op.mode !== undefined) {
    if (op.rect === undefined)
      refuse("bad-argument", "mode belongs to rect; leave it out with ids.");
    choice(op.mode, ERASE_MODES, "mode");
  }
  const board = currentBoard(text, call);
  if (op.rect === undefined)
    return eraseStrokes(
      text,
      namedObjects(board, ids).map(({ id }) => id),
      options,
    );
  const rect = op.rect;
  if (
    !isPlainObject(rect) ||
    Object.keys(rect).sort().join() !== "h,w,x,y" ||
    !Object.values(rect).every(Number.isFinite) ||
    rect.w <= 0 ||
    rect.h <= 0
  )
    refuse(
      "bad-argument",
      "rect must be {x, y, w, h} with w and h above zero.",
    );
  const found = strokesInRect(board, rect, op.mode);
  return found.length === 0
    ? { ok: true, text, ids: [] }
    : eraseStrokes(text, found, options);
}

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
      // DG-596 (M7): a sticky, text or shape may be a named value a `:calc[{Name}]` reads; the
      // board's validation refuses a name with braces or one the board already uses.
      if (op.name !== undefined) {
        if (!TEXT_KEY[op.type])
          refuse(
            "bad-argument",
            `A ${op.type} takes no name; a sticky, text or shape does.`,
          );
        if (typeof op.name !== "string" || op.name.trim() === "")
          refuse("bad-argument", "name must be a non-empty text.");
        object.name = op.name;
      }
      const textKey = TEXT_KEY[op.type];
      Object.assign(
        object,
        style({
          ...(textKey ? { [textKey]: "text" } : {}),
          ...(op.name === undefined ? {} : { name: "name" }),
        }),
      );
      result = insertObjects(text, [object], {
        ...options,
        ...(op.frameId === undefined ? {} : { frame: named(op.frameId) }),
      });
      break;
    }
    case "place": {
      if (typeof op.assetId !== "string" || op.assetId === "")
        refuse("bad-argument", "assetId must be a document's ID.");
      if (op.part != null && (typeof op.part !== "string" || op.part === ""))
        refuse("bad-argument", "part must be a story scene's key.");
      if (op.resolution !== undefined && !RESOLUTIONS.includes(op.resolution))
        refuse(
          "bad-argument",
          `resolution must be one of ${RESOLUTIONS.join(", ")}.`,
        );
      requirePlace(op);
      const asset = op.assetId.toLowerCase();
      const placement = {
        type: "placement",
        asset,
        ...(op.part == null ? {} : { part: op.part }),
        resolution: op.resolution ?? "live",
      };
      if (op.cell !== undefined) {
        result = intoCell(text, op.cell, placement, named, call, options);
        break;
      }
      result = insertObjects(
        text,
        [
          {
            ...placement,
            box: op.box ?? {
              ...op.at,
              ...placementSize(call.kinds.get(asset)),
            },
          },
        ],
        {
          ...options,
          ...(op.frameId === undefined ? {} : { frame: named(op.frameId) }),
        },
      );
      break;
    }
    case "image": {
      const media =
        typeof op.mediaId === "string" ? op.mediaId.toLowerCase() : null;
      if (!isMediaId(media))
        refuse(
          "bad-argument",
          "mediaId must be a picture's assetId, as the media tool answers it.",
        );
      if (op.alt !== undefined && typeof op.alt !== "string")
        refuse("bad-argument", "alt must be text.");
      if (op.replace !== undefined) {
        for (const key of ["box", "at", "cell", "frameId", "ref"])
          if (op[key] !== undefined)
            refuse(
              "bad-argument",
              `replace keeps the object where it is; leave ${key} out.`,
            );
        const id = requireId(named(op.replace));
        const board = sessionBoard(text, call.session);
        if (!board.ok) refuse(board.reason, board.detail);
        const objects = board.value?.objects;
        const object = Array.isArray(objects)
          ? objects.find((o) => o?.id === id)
          : undefined;
        if (object && object.type !== "image")
          refuse("wrong-type", `"${id}" is not an image object.`);
        const alt = op.alt === undefined ? {} : { alt: op.alt };
        // The old crop was a part of the old picture; null takes it away.
        const crop = op.crop ?? null;
        // An unknown ID is the command's own not-found.
        result = updateObjects(
          text,
          [{ id, set: { media, crop, ...alt } }],
          options,
        );
        break;
      }
      requirePlace(op);
      const crop = op.crop == null ? {} : { crop: op.crop };
      const alt = op.alt ?? call.alts.get(media) ?? pictureAlt();
      if (op.cell !== undefined) {
        const image = { type: "image", media, alt, ...crop };
        result = intoCell(text, op.cell, image, named, call, options);
        break;
      }
      result = insertObjects(
        text,
        [
          {
            type: "image",
            media,
            box: op.box ?? { ...op.at, ...placementSize("image") },
            alt,
            ...crop,
          },
        ],
        {
          ...options,
          ...(op.frameId === undefined ? {} : { frame: named(op.frameId) }),
        },
      );
      break;
    }
    case "stickies": {
      if (typeof op.text !== "string")
        refuse("bad-argument", "text must be the text to split into notes.");
      if (op.split !== undefined)
        choice(op.split, WHITEBOARD_STICKY_SPLITS, "split");
      if (
        op.columns !== undefined &&
        (!Number.isInteger(op.columns) ||
          op.columns < 1 ||
          op.columns > WHITEBOARD_STICKIES_MAX)
      )
        refuse(
          "bad-argument",
          `columns must be a whole number from 1 to ${WHITEBOARD_STICKIES_MAX}.`,
        );
      if (op.at === undefined)
        refuse("bad-argument", "at must be {x, y}, the top-left corner.");
      requirePlace(op, ["at"]);
      const split = splitStickies(op.text, {
        split: op.split,
        columns: op.columns,
      });
      if (!split.ok) refuseResult(split);
      result = insertObjects(text, stickyObjects(split.notes, op.at), {
        ...options,
        ...(op.frameId === undefined ? {} : { frame: named(op.frameId) }),
      });
      if (!result.ok) break;
      call.preview = true;
      for (const id of result.ids) call.boxIds.add(id);
      break;
    }
    case "arrange":
      if (
        ["to", "align", "distribute"].filter((key) => op[key] !== undefined)
          .length !== 1
      )
        refuse("bad-argument", "Give exactly one of to, align or distribute.");
      if (op.to !== undefined) {
        choice(op.to, ARRANGE_TARGETS, "to");
        result = arrange(text, namedAll(op.ids), op.to, options);
      } else
        result = geometryEdit(name, text, op, namedAll(op.ids), call, options);
      break;
    case "tidy":
      result = geometryEdit(name, text, op, namedAll(op.ids), call, options);
      break;
    case "connected": {
      choice(op.direction, DIRECTIONS, "direction");
      if (op.type !== undefined) choice(op.type, SHAPES, "type");
      if (op.text !== undefined && typeof op.text !== "string")
        refuse("bad-argument", "text must be text.");
      const board = currentBoard(text, call);
      const [source] = namedObjects(board, [named(op.from)]);
      if (source.type !== "shape")
        refuse("wrong-type", `"${source.id}" is not a shape.`);
      if (source.locked) refuse("locked", `"${source.id}" is locked.`);
      const connected = addConnectedShape(
        text,
        board,
        source.id,
        op.direction,
        {
          ...options,
          shape: op.type,
          label: op.text,
        },
      );
      call.preview = true;
      call.boxIds.add(connected.id);
      result = connected.edit;
      break;
    }
    case "style":
      result = styleEdit(text, op, namedAll(op.ids), call, options);
      break;
    case "guide":
      result = guideEdit(text, op, options);
      call.guides = true;
      if (op.action === "add" && result.ok)
        for (const id of result.ids) call.guideIds.add(id);
      break;
    case "ink":
      result = inkEdit(text, op, call, options);
      break;
    case "erase":
      result = eraseEdit(text, op, namedAll(op.ids), call, options);
      break;
    case "layout":
      result = layoutEdit(text, op, named, call, options);
      break;
    case "cell":
      result = cellEdit(text, op, named, call, options);
      break;
    case "remove":
      result = removeEdit(text, op, named, options);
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
  if (!result.ok) refuseResult(result);
  if (name === "erase") call.erased.push(...result.ids);
  if (name === "ink") {
    // The stroke a fitted shape replaced had an ID too: nothing later in the call gets it.
    if (result.raw) call.seen.add(result.raw.ids[0]);
    if (op.assist === true)
      call.assist.push({
        index: call.index,
        id: result.ids[0],
        fitted: result.shape ?? null,
      });
  }
  // What the operation made: ungroup's ids are released members, an existing frame's its own.
  const made =
    [
      "insert",
      "connect",
      "connected",
      "group",
      "place",
      "stickies",
      "ink",
    ].includes(name) ||
    (name === "guide" && op.action === "add") ||
    (name === "image" && op.replace === undefined) ||
    (["frame", "layout"].includes(name) && op.id === undefined) ||
    (name === "cell" && isPlainObject(op.content))
      ? (result.ids ?? [])
      : [];
  for (const id of made) call.seen.add(id);
  // A layout's cells come with the IDs the caller gave them.
  if (name === "insert") see(call, op.style);
  if (name === "remove") call.removed = result.ids;
  if (name === "layout") {
    call.layoutIds.add(result.ids[0]);
    for (const id of result.cells) call.seen.add(id);
  }
  if (op.ref !== undefined && made.length > 0) call.refs.set(op.ref, made[0]);
  return result.text;
}

/**
 * `operations` applied in order to `text`: `{ok: true, text, refs, approvals, layoutIds?}`
 * (`refs` maps each typed operation's `ref` to the ID it made; `approvals` lists
 * `{asset, part, resolution, op, index}` of each placement that an `update` set one
 * of these keys on and that is approved at the end of the call: its final values and
 * the last such `update`, lowest index first), or the first refusal
 * `{ok: false, index, op, reason, message, diagnostics?}` (reason "unknown-op",
 * "bad-argument", "not-found", "duplicate-id", "locked", "wrong-type",
 * "invalid" or "unreadable" for a text that does not parse as a board's YAML).
 * `options.avoidIds`: IDs no new object of a typed operation receives, nor a
 * lower number with the same prefix (getRevision's `highestRetiredIds`). An ID
 * the caller writes itself (`add`) is checked against the board's whole history
 * by the save that follows, not here. `options.kinds`: the placed documents' kinds by ID, for the
 * default size of `place` with `at`. `options.alts`: the alt texts of the pictures
 * `image` adds without one, by ID. `options.session`: the edit session to use, whose `reads`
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
  // By placement ID, in the order of the last `update` that set what each one shows.
  const approvals = new Map();
  const lastTyped = operations.findLastIndex(typedName);
  const refNames = operations
    .map((op) => op?.ref)
    .filter((ref) => typeof ref === "string" && ID_PATTERN.test(ref));
  const call = {
    refs: new Map(),
    refNames: new Set(refNames),
    layoutIds: new Set(),
    removed: [],
    kinds: options.kinds ?? new Map(),
    alts: options.alts ?? new Map(),
    seen: declaredIds(first),
    guideIds: guideIds(first),
    boxIds: new Set(),
    lockedIds: new Set(),
    geometryObjects: 0,
    inkPoints: 0,
    preview: false,
    guides: false,
    index: 0,
    assist: [],
    erased: [],
    // The call's refs too, the later ones included: no new ID may equal one.
    avoidIds: [...(options.avoidIds ?? []), ...refNames],
    session: Object.assign(options.session ?? {}, {
      held: { ...read, text },
      maxCharacters: WHITEBOARD_REREAD_CHARACTERS,
    }),
  };
  for (const [index, op] of operations.entries()) {
    const name = isPlainObject(op) ? op.op : undefined;
    call.index = index;
    try {
      if (!Object.hasOwn(OPERATIONS, name) && !Object.hasOwn(TYPED_KEYS, name))
        refuse(
          "unknown-op",
          `op must be one of ${WHITEBOARD_OPERATION_NAMES.join(", ")}.`,
        );
      if (!typedName(op)) {
        if (edit === null) {
          const opened = editDocument(current, {
            session: call.session,
            keep: index < lastTyped,
          });
          if (!opened.ok) refuse(opened.reason, opened.detail);
          edit = opened;
        }
        if (name === "add") {
          for (const id of valueIds({ objects: [op.item] })) {
            if (call.refs.has(id))
              refuse(
                "duplicate-id",
                `"${id}" is a ref of this call; give the element another ID.`,
              );
            if (call.guideIds.has(id))
              refuse(
                "duplicate-id",
                `"${id}" names a guide; give the element another ID.`,
              );
          }
        }
        const shows = OPERATIONS[name](edit.document, op, edit.touch);
        if (shows || name === "remove") approvals.delete(op.id);
        // An asset that is no text is the save's to refuse.
        if (shows?.resolution === "approved" && typeof shows.asset === "string")
          approvals.set(op.id, { ...shows, op: name, index });
        if (name === "add") see(call, op.item);
        if (name === "update") see(call, op.set);
      } else {
        if (edit) current = edit.finish();
        edit = null;
        current = typed(name, current, op, call);
        // What went with a layout is on the board no more, so nothing checks it.
        if (name === "remove")
          for (const id of call.removed) approvals.delete(id);
      }
    } catch (error) {
      if (!(error instanceof OperationRefusal)) throw error;
      return {
        ok: false,
        index,
        op: typeof name === "string" ? name.slice(0, 64) : null,
        reason: error.reason,
        message: `Operation ${index}: ${error.message}`,
        ...(error.diagnostics ? { diagnostics: error.diagnostics } : {}),
      };
    }
  }
  return {
    ok: true,
    text: edit ? edit.finish() : current,
    refs: Object.fromEntries(call.refs),
    approvals: [...approvals.values()],
    ...(call.preview
      ? { preview: { ids: [...call.boxIds], lockedIds: [...call.lockedIds] } }
      : {}),
    ...(call.guides ? { readGuides: true } : {}),
    ...(call.layoutIds.size > 0 ? { layoutIds: [...call.layoutIds] } : {}),
    ...(call.assist.length > 0 ? { assist: call.assist } : {}),
    ...(operations.some(({ op }) => op === "erase")
      ? { erased: call.erased }
      : {}),
  };
}
