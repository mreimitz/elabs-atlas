/**
 * DG-541: what changed between two texts of one board, by object ID: the comparison a person sees
 * in History, the one MCP answers, and the one the browser makes of edits that were never saved.
 * Pure, and one function for the server and the browser, so the three never disagree.
 *
 * - Both texts are read as normalized boards, so a default written out is no change.
 * - An object keeps its ID for life. The same ID with another type is one object removed and one
 *   added.
 * - A layout's cells are fields of the layout, which is what is drawn.
 * - Objects (and steps) whose order changed have the field `layer` (`order`): the fewest of them
 *   that explain the new order.
 * - Entries come in the order of the newer board, removed ones after in the earlier order; then
 *   areas, steps and guides; then the board's settings.
 */
import {
  loadWhiteboard,
  normalizeWhiteboard,
  parseWhiteboard,
} from "./whiteboard-source.mjs";

/** The longest value and name an entry holds, and the most fields of one entry. */
const MAX_VALUE = 200;
const MAX_NAME = 120;
const MAX_FIELDS = 100;

/** What the outline calls an object without words (`outline-tree.ts` uses the editor's labels). */
const KINDS = {
  sticky: "Sticky note",
  text: "Text",
  connector: "Connector",
  ink: "Drawing",
  image: "Image",
  placement: "Placement",
  frame: "Frame",
  group: "Group",
  layout: "Layout",
  area: "Area",
  step: "Step",
  guide: "Guide",
};
const SHAPES = {
  rect: "Rectangle",
  rounded: "Rounded rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  triangle: "Triangle",
  cylinder: "Cylinder",
};
/** The kinds of entry that are objects on the board, and so can be drawn and brought back. */
export const WHITEBOARD_OBJECT_KINDS = Object.freeze([
  "sticky",
  "text",
  "shape",
  "connector",
  "ink",
  "image",
  "placement",
  "frame",
  "group",
  "layout",
]);

const EMPTY = {
  title: "",
  style: {},
  overview: null,
  objects: [],
  areas: [],
  guides: [],
  steps: [],
};

const asArray = (value) => (Array.isArray(value) ? value : []);
const clip = (text, max) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;
const point = (value) => `${value.x}, ${value.y}`;
const size = (value) => `${value.w} × ${value.h}`;
const rect = (value) => `${size(value)} at ${point(value)}`;

/** A stored board, or an empty one for a text that is no readable board. */
function boardOf(text) {
  if (typeof text !== "string" || text === "") return EMPTY;
  const { board } = loadWhiteboard(text);
  if (board) return board;
  // A board that breaks a rule of today (a limit, a reference) still compares.
  try {
    return normalizeWhiteboard(parseWhiteboard(text).value);
  } catch {
    return EMPTY;
  }
}

const firstLine = (text) =>
  String(text ?? "")
    .split("\n")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .find((part) => part.length > 0) ?? "";

/** An object's own words (the first line), else its kind and ID: the outline's name of it. */
export function changeName(kind, item) {
  const words = firstLine(
    { sticky: item.text, text: item.text, area: item.name }[kind] ??
      (kind === "shape" || kind === "connector" ? item.label : item.title),
  );
  const word = kind === "shape" ? SHAPES[item.shape] : KINDS[kind];
  return clip(words || `${word ?? kind} ${item.id}`, MAX_NAME);
}

const end = (value) =>
  value?.point ? point(value.point) : `${value?.object} (${value?.anchor})`;

function viewText(view) {
  if (view?.rect) return rect(view.rect);
  if (view?.objects) return view.objects.join(", ");
  const [kind, id] = Object.entries(view ?? {})[0] ?? [];
  return kind ? `${kind} ${id}` : null;
}

function cellText(cell) {
  const place =
    cell.column === undefined
      ? rect(cell.box)
      : `column ${cell.column}${cell.columnSpan > 1 ? ` to ${cell.column + cell.columnSpan - 1}` : ""}, row ${cell.row}${cell.rowSpan > 1 ? ` to ${cell.row + cell.rowSpan - 1}` : ""}`;
  return cell.members.length
    ? `${place}, holding ${cell.members.join(", ")}`
    : place;
}

/** What one object, area, step or guide says, as short texts by the name a person reads. */
function textsOf(item) {
  const texts = new Map();
  for (const [key, value] of Object.entries(item)) {
    if (key === "id" || key === "type") continue;
    if (value === null || value === undefined) continue;
    if (key === "box") {
      texts.set("position", point(value));
      texts.set("size", size(value));
    } else if (key === "at") {
      texts.set(
        "position",
        typeof value === "number" ? `${value}` : point(value),
      );
    } else if (key === "rect" || key === "crop") texts.set(key, rect(value));
    else if (key === "from" || key === "to") texts.set(key, end(value));
    else if (key === "members") texts.set(key, value.join(", "));
    else if (key === "columns" || key === "rows")
      texts.set(key, value.join(", "));
    else if (key === "view") texts.set(key, viewText(value));
    else if (key === "cells")
      for (const cell of value) texts.set(`cell ${cell.id}`, cellText(cell));
    else if (key === "locked") texts.set("locked", value ? "yes" : "no");
    else if (key !== "points") texts.set(key, String(value));
  }
  return texts;
}

function fieldsBetween(before, after) {
  const was = textsOf(before);
  const now = textsOf(after);
  const fields = [];
  for (const name of [...new Set([...now.keys(), ...was.keys()])]) {
    const a = was.get(name) ?? null;
    const b = now.get(name) ?? null;
    if (a !== b)
      fields.push({
        name,
        before: a === null ? null : clip(a, MAX_VALUE),
        after: b === null ? null : clip(b, MAX_VALUE),
      });
  }
  const strokes = asArray(before.points);
  const drawn = asArray(after.points);
  if (JSON.stringify(strokes) !== JSON.stringify(drawn))
    fields.push({
      name: "line",
      before: `${strokes.length} points`,
      after: `${drawn.length} points, redrawn`,
    });
  return fields;
}

/** The fewest of `after` that moved, `before` and `after` being two orders of the same IDs. */
function movedIds(before, after) {
  const at = new Map(before.map((id, index) => [id, index]));
  const tails = [];
  const ends = [];
  const previous = new Array(after.length).fill(-1);
  after.forEach((id, index) => {
    const value = at.get(id);
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (tails[middle] < value) low = middle + 1;
      else high = middle;
    }
    tails[low] = value;
    ends[low] = index;
    if (low > 0) previous[index] = ends[low - 1];
  });
  const stayed = new Set();
  for (let index = ends.at(-1) ?? -1; index >= 0; index = previous[index])
    stayed.add(after[index]);
  return new Set(after.filter((id) => !stayed.has(id)));
}

const VERBS = { added: "Added", removed: "Removed" };
function labelOf(entry) {
  const word = (KINDS[entry.kind] ?? "Shape").toLowerCase();
  if (entry.change !== "changed")
    return entry.kind === "setting"
      ? `Setting ${entry.name} ${entry.change}: ${entry.fields[0]?.after ?? entry.fields[0]?.before}`
      : `${VERBS[entry.change]} ${word} ${entry.name}`;
  const fields = entry.fields
    .map((field) => {
      const name = entry.kind === "setting" ? "" : `${field.name} `;
      if (field.before === null) return `${name}set to ${field.after}`;
      if (field.after === null) return `${name}removed (was ${field.before})`;
      return `${name}${field.before} → ${field.after}`;
    })
    .join("; ");
  return entry.kind === "setting"
    ? `Setting ${entry.name}: ${fields}`
    : `${entry.name}: ${fields}`;
}

/** The changes of one list of the board; `order` names its place field, null when order is nothing. */
function listChanges(before, after, kindOf, order) {
  const key = (item) => `${item.id} ${kindOf(item)}`;
  const was = new Map(before.map((item) => [key(item), item]));
  const now = new Map(after.map((item) => [key(item), item]));
  const keptBefore = before.map(key).filter((id) => now.has(id));
  const keptAfter = after.map(key).filter((id) => was.has(id));
  const moved = order ? movedIds(keptBefore, keptAfter) : new Set();
  const placeBefore = new Map(before.map((item, index) => [key(item), index]));
  const entries = [];
  const entry = (item, change, fields = []) =>
    entries.push({
      kind: kindOf(item),
      id: item.id,
      name: changeName(kindOf(item), item),
      change,
      fields: fields.slice(0, MAX_FIELDS),
    });
  after.forEach((item, index) => {
    const old = was.get(key(item));
    if (!old) return entry(item, "added");
    const fields = fieldsBetween(old, item);
    if (moved.has(key(item)))
      fields.push({
        name: order,
        before: `${placeBefore.get(key(item)) + 1} of ${before.length}`,
        after: `${index + 1} of ${after.length}`,
      });
    if (fields.length) entry(item, "changed", fields);
  });
  for (const item of before) if (!now.has(key(item))) entry(item, "removed");
  return entries;
}

const settingsOf = (board) => ({
  title: board.title ? String(board.title) : null,
  line: board.style?.line ?? null,
  pattern: board.style?.pattern ?? null,
  overview: board.overview ? rect(board.overview) : null,
});

/** The structured changes from the board `before` to the board `after`, each with its `label`. */
export function whiteboardChanges(before, after) {
  if (before === after) return [];
  const was = boardOf(before);
  const now = boardOf(after);
  const changes = [
    ...listChanges(was.objects, now.objects, (item) => item.type, "layer"),
    ...listChanges(was.areas, now.areas, () => "area", null),
    ...listChanges(was.steps, now.steps, () => "step", "order"),
    ...listChanges(was.guides, now.guides, () => "guide", null),
  ];
  const settingsBefore = settingsOf(was);
  const settingsAfter = settingsOf(now);
  for (const name of Object.keys(settingsAfter)) {
    const [a, b] = [settingsBefore[name], settingsAfter[name]];
    if (a === b) continue;
    changes.push({
      kind: "setting",
      id: null,
      name,
      change: a === null ? "added" : b === null ? "removed" : "changed",
      fields: [
        {
          name,
          before: a === null ? null : clip(a, MAX_VALUE),
          after: b === null ? null : clip(b, MAX_VALUE),
        },
      ],
    });
  }
  return changes.map((entry) => ({
    ...entry,
    label: clip(labelOf(entry), 8000),
  }));
}
