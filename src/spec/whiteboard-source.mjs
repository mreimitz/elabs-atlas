/**
 * The whiteboard source format, version 1 (DG-533; RS-40 whiteboard concept). Parse, validate and
 * normalize a board's exact YAML, and change one field of it as a byte splice. Pure and React
 * free: no Node APIs, no I/O, so the managed server, MCP and the browser share it. It never
 * throws on user input. The published JSON Schema is whiteboard-schema.mjs
 * (`pnpm schema:build` writes it to schema/whiteboard.v1.json); this module is the gate.
 *
 * The shape (every key not listed is refused):
 *
 *   whiteboard: 1                 # dialect version (required)
 *   title: Architecture review    # required
 *   style: { line: clean, pattern: solid }          # board defaults by role; optional
 *   overview: { x: -400, y: -300, w: 1600, h: 900 } # saved overview, board units; optional
 *   objects:                      # required; list order is the z-order (first is bottom)
 *     - { id, type: sticky, box, text?, color?, name? }
 *     - { id, type: text, box, text, color?, name? }
 *     - { id, type: shape, shape: rect|rounded|ellipse|diamond|triangle|cylinder, box, label?,
 *         color?, line?, pattern?, name? }      # rounded is a rounded rectangle
 *     # `name` (sticky, text, shape) makes the object a named value a `:calc[{Name}]` can read;
 *     # unique in the board (`duplicate-name`), no braces
 *     - { id, type: connector, from: <end>, to: <end>, label?, color?, line?, pattern?,
 *         arrow?: none|start|end|both }
 *         # <end> is { object: <object or layout cell id>, anchor: top|right|bottom|left|center } or
 *         # { point: { x, y } }; a bound end never carries coordinates
 *     - { id, type: ink, at: { x, y }, points: [[x, y], [x, y, pressure], …],
 *         brush?: pen|marker|highlighter, width?, color? }      # points relative to `at`
 *     - { id, type: image, media: <media id>, box, alt?, crop?: { x, y, w, h } }
 *         # crop: the part of the picture the box shows, in fractions of the picture (DG-536)
 *     - { id, type: placement, asset: <document id>, part?, resolution: live|approved, box }
 *     - { id, type: frame, box, members: [<object id>, …], title?, color? }
 *     - { id, type: group, members: [<object id>, …] }
 *     - { id, type: layout, layout: grid|bento|card|card-grid, box, title?,
 *         cells: [{ id, box, members: [<object id>, …] }, …] }  # cell box relative to layout box
 *     - { id, type: layout, layout, box, title?, columns: [<size>, …], rows: [<size>, …], gap?,
 *         cells: [{ id, column, row, columnSpan?, rowSpan?, members }, …] }
 *         # the same by tracks (DG-538, whiteboard-layout.mjs): one layout gives tracks or cell
 *         # boxes, never both
 *     # every object type also takes `locked?: true|false` (default false): a locked object
 *     # stays put; edits refuse to move, resize, remove or change it until it is unlocked
 *   areas:                        # named areas; optional
 *     - { id, name, rect: { x, y, w, h } }   # `name` unique in the board
 *   guides:                       # reusable editor guides; optional
 *     - { id, axis: x|y, at }    # a line at a constant coordinate on that axis
 *   steps:                        # ordered walkthrough; optional
 *     - { id, title?, caption?, view: { frame: <id> } | { layout: <id> } | { cell: <id> }
 *         | { area: <id> } | { objects: [<id>, …] } | { rect: { x, y, w, h }, was?: <kind> } }
 *         # was: what the step showed before its target was removed (frame, layout, cell or
 *         # objects); the rect is then that target's last place (DG-539, whiteboard-steps.mjs)
 *
 * Geometry (`box`, `rect`, `overview`, `at`, points, `width`) is in board units: finite numbers
 * with at most two decimals, negative values ordinary. `w`, `h` and `width` are above zero. A
 * colour is a role from `COLOR_ROLES`, never a literal. Objects, layout cells, areas, guides and steps
 * share one ID space (`ID_PATTERN`). Membership is explicit: a frame, group or layout cell lists
 * its members; an object has at most one frame, one group and one cell listing it, and the
 * nesting of containers (frame, group, layout) is at most `WHITEBOARD_LIMITS.nesting` deep.
 * Anchors, aliases, explicit tags and several documents are refused: a one-field write must not
 * change any other place (invariant 9). Selection, presence, viewport, camera and undo history
 * are never in the source.
 *
 * Exports
 * - `parseWhiteboard(text, { maxBytes? })` `{ value, document, diagnostics }`: the YAML read.
 *   `value` is the plain value (null when the text is unreadable or over the byte limit).
 * - `validateWhiteboard(value, { retiredIds? })` the diagnostics of a plain value, in source
 *   order. `retiredIds` are the IDs deleted earlier in the board's revision chain (the server
 *   supplies them); a board using one gets `reused-id`.
 * - `normalizeWhiteboard(value)` the board with every default filled in (for a valid value).
 * - `loadWhiteboard(text, options)` `{ board, diagnostics }`: all three, `board` null when any
 *   diagnostic is reported; each diagnostic carries the 1-based `line` of its place when found.
 * - `setWhiteboardField(text, { id, field, value, read }, options)` one scalar of the object,
 *   layout cell, area or step `id` (`field` a key path inside it, as `["box", "x"]`) written as a
 *   splice by design-splice.mjs: every other byte stays. `{ ok: true, text, span }`, or
 *   `{ ok: false, reason, detail, diagnostics? }` with reason `"changed"`, `"source-only"` or
 *   `"invalid"` (also when the result would not validate; nothing is written then).
 * - Constants: `WHITEBOARD_VERSION`, `WHITEBOARD_LIMITS`, `WHITEBOARD_DIAGNOSTIC_CODES`,
 *   `OBJECT_TYPES`, `COLOR_ROLES`, `ID_PATTERN` and the enums of each field.
 *
 * Diagnostic: `{ code, severity: "error", path, message, limit?, line? }`; `path` is the place in
 * the dialect's path syntax (`objects[3].box.x`, "" for the whole source), `limit` names the
 * limit of a `capacity-exceeded` (a key of `WHITEBOARD_LIMITS`). Every diagnostic is an error: a
 * valid board has none. At most 200 are reported.
 */
import {
  LineCounter,
  isAlias,
  isMap,
  isPair,
  isScalar,
  isSeq,
  parseDocument,
  visit,
} from "yaml";
import { setScalar } from "./design-splice.mjs";
import {
  LAYOUT_GAP,
  hasTracks,
  layoutTracks,
  relativeCellBoxes,
} from "./whiteboard-layout.mjs";
import {
  resolveWhiteboardLineStyle,
  WHITEBOARD_DEFAULT_LINE_STYLE,
} from "./whiteboard-line-style.mjs";

export const WHITEBOARD_VERSION = 1;

/** Capacity limits (DG-533 invariant 10). `bytes` equals the server's MAX_ASSET_SOURCE_BYTES. */
export const WHITEBOARD_LIMITS = Object.freeze({
  objects: 2000,
  placements: 200,
  steps: 100,
  guides: 100,
  layouts: 20,
  cells: 48,
  nesting: 4,
  bytes: 2_000_000,
});

/** Every code a diagnostic can carry; the invariant a code guards is noted beside it. */
export const WHITEBOARD_DIAGNOSTIC_CODES = Object.freeze([
  "yaml-syntax",
  "yaml-duplicate-key",
  "yaml-unsupported", // invariant 9: anchors, aliases, tags, several documents
  "not-a-whiteboard",
  "unsupported-version",
  "unknown-prop",
  "missing-prop",
  "wrong-type",
  "not-in-enum",
  "out-of-range",
  "bad-geometry", // invariant 1
  "bad-id",
  "duplicate-id", // invariant 2
  "reused-id", // invariant 2
  "order-key", // invariant 3
  "bound-end-coordinates", // invariant 4
  "implicit-membership", // invariant 5
  "derived-content", // invariant 6
  "literal-color", // invariant 7
  "transient-state", // invariant 8
  "unknown-reference",
  "bad-reference-kind",
  "conflicting-props", // a layout with tracks and cell boxes (DG-538)
  "membership-conflict",
  "membership-cycle",
  "bad-view",
  "duplicate-name",
  "capacity-exceeded", // invariant 10
]);

export const OBJECT_TYPES = Object.freeze([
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
export const LINE_STYLES = Object.freeze(["clean", "sketch"]);
export const PATTERNS = Object.freeze(["solid", "dashed", "dotted"]);
export const GUIDE_AXES = Object.freeze(["x", "y"]);
export const SHAPES = Object.freeze([
  "rect",
  "rounded",
  "ellipse",
  "diamond",
  "triangle",
  "cylinder",
]);
export const ANCHORS = Object.freeze([
  "top",
  "right",
  "bottom",
  "left",
  "center",
]);
export const ARROWS = Object.freeze(["none", "start", "end", "both"]);
export const BRUSHES = Object.freeze(["pen", "marker", "highlighter"]);
export const LAYOUTS = Object.freeze(["grid", "bento", "card", "card-grid"]);
export const RESOLUTIONS = Object.freeze(["live", "approved"]);
/** Colour roles; the theme maps each to a Light and a Dark colour (invariant 7). */
export const COLOR_ROLES = Object.freeze([
  "neutral",
  "ink-1",
  "ink-2",
  "ink-3",
  "accent-1",
  "accent-2",
  "accent-3",
  "accent-4",
  "accent-5",
  "accent-6",
  "note-1",
  "note-2",
  "note-3",
  "note-4",
  "note-5",
  "note-6",
  "positive",
  "caution",
  "negative",
]);
export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

const MAX_DIAGNOSTICS = 200;
const UTF8 = new TextEncoder();
const CONTAINERS = new Set(["frame", "group", "layout"]);
/** Types a connector end may not bind to. */
const UNBINDABLE = new Set(["connector", "group"]);
/** Keys of editor state that never belong in the source (invariant 8). */
const TRANSIENT_KEYS = new Set([
  "selection",
  "selected",
  "presence",
  "viewport",
  "camera",
  "zoom",
  "cursor",
  "cursors",
  "undo",
  "redo",
  "history",
  "focus",
  "editing",
]);
/** Keys that would state an order the list position already states (invariant 3). */
const ORDER_KEYS = new Set([
  "z",
  "zIndex",
  "z-index",
  "order",
  "index",
  "layer",
  "rank",
]);
/** Content a placement would copy from its source asset (invariant 6). */
const DERIVED_KEYS = new Set([
  "title",
  "name",
  "label",
  "text",
  "caption",
  "summary",
  "description",
  "content",
  "preview",
  "thumbnail",
  "image",
]);
const CSS_COLOR_NAMES = new Set([
  "black",
  "white",
  "red",
  "green",
  "blue",
  "yellow",
  "orange",
  "purple",
  "pink",
  "brown",
  "gray",
  "grey",
  "cyan",
  "magenta",
  "transparent",
  "currentcolor",
]);

const ROOT_KEYS = [
  "whiteboard",
  "title",
  "style",
  "overview",
  "objects",
  "areas",
  "steps",
  "guides",
];
/** Per object type: required keys, then optional keys (besides `id` and `type`). */
const OBJECT_FIELDS = {
  sticky: [["box"], ["text", "color", "name"]],
  text: [
    ["box", "text"],
    ["color", "name"],
  ],
  shape: [
    ["shape", "box"],
    ["label", "color", "line", "pattern", "name"],
  ],
  connector: [
    ["from", "to"],
    ["label", "color", "line", "pattern", "arrow"],
  ],
  ink: [
    ["at", "points"],
    ["brush", "width", "color"],
  ],
  image: [
    ["media", "box"],
    ["alt", "crop"],
  ],
  placement: [["asset", "resolution", "box"], ["part"]],
  frame: [
    ["box", "members"],
    ["title", "color"],
  ],
  group: [["members"], []],
  layout: [
    ["layout", "box", "cells"],
    ["title", "columns", "rows", "gap"],
  ],
};
const ENUMS = {
  shape: SHAPES,
  line: LINE_STYLES,
  pattern: PATTERNS,
  arrow: ARROWS,
  brush: BRUSHES,
  layout: LAYOUTS,
  resolution: RESOLUTIONS,
};
const TRACK_KEYS = new Set(["columns", "rows", "gap"]);
const TEXT_KEYS = new Set(["text", "label", "title", "caption", "alt", "name"]);

// ── Paths and diagnostics ──────────────────────────────────────────────────

/** `["objects", 3, "box"]` → `objects[3].box`. */
function pathText(segments) {
  let out = "";
  for (const segment of segments)
    out +=
      typeof segment === "number"
        ? `[${segment}]`
        : out
          ? `.${segment}`
          : segment;
  return out;
}

/** `objects[3].box` → `["objects", 3, "box"]`. */
function pathSegments(path) {
  return (path.match(/[^.[\]]+|\[\d+\]/g) ?? []).map((part) =>
    part.startsWith("[") ? Number(part.slice(1, -1)) : part,
  );
}

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const describe = (value) =>
  value === null
    ? "null"
    : Array.isArray(value)
      ? "a list"
      : typeof value === "object"
        ? "a mapping"
        : typeof value === "string"
          ? JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value)
          : String(value);

const count = (n) => n.toLocaleString("en-US");

class Report {
  constructor() {
    this.items = [];
  }
  add(code, segments, message, extra) {
    if (this.items.length >= MAX_DIAGNOSTICS) return;
    this.items.push({
      code,
      severity: "error",
      path: pathText(segments),
      message,
      ...extra,
    });
  }
}

// ── Parse ──────────────────────────────────────────────────────────────────

/** Reads the text as YAML. Over the byte limit nothing is parsed. */
export function parseWhiteboard(text, options = {}) {
  const report = new Report();
  if (typeof text !== "string") {
    report.add("not-a-whiteboard", [], "The source is not text.");
    return { value: null, document: null, diagnostics: report.items };
  }
  const maxBytes = options.maxBytes ?? WHITEBOARD_LIMITS.bytes;
  const bytes = UTF8.encode(text).length;
  if (bytes > maxBytes) {
    report.add(
      "capacity-exceeded",
      [],
      `The source is ${count(bytes)} bytes; the limit is ${count(maxBytes)} bytes.`,
      { limit: "bytes" },
    );
    return { value: null, document: null, diagnostics: report.items };
  }
  const lineCounter = new LineCounter();
  let document;
  try {
    document = parseDocument(text, { lineCounter, prettyErrors: false });
  } catch {
    report.add("yaml-syntax", [], "The source is not readable YAML.");
    return { value: null, document: null, diagnostics: report.items };
  }
  document.lineCounter = lineCounter;
  for (const error of document.errors) {
    const line = lineCounter.linePos(error.pos?.[0] ?? 0).line;
    if (error.code === "DUPLICATE_KEY")
      report.add(
        "yaml-duplicate-key",
        [],
        "A key appears twice in one mapping.",
        { line },
      );
    else if (error.code === "MULTIPLE_DOCS")
      report.add(
        "yaml-unsupported",
        [],
        "The source holds more than one YAML document.",
        {
          line,
        },
      );
    else
      report.add(
        "yaml-syntax",
        [],
        `The YAML cannot be read: ${firstLine(error.message)}`,
        { line },
      );
  }
  if (report.items.length > 0)
    return { value: null, document, diagnostics: report.items };
  visit(document, (_key, node) => {
    if (report.items.length > 0) return visit.BREAK;
    let problem = null;
    if (isAlias(node)) problem = "an alias";
    else if (node && typeof node === "object" && !isPair(node) && node.anchor)
      problem = "an anchor";
    // The parser sets `tag` only for a tag written in the source (`!!str 1`, `!thing x`).
    else if (node && typeof node === "object" && !isPair(node) && node.tag)
      problem = "an explicit tag";
    if (problem === null) return undefined;
    const line = lineCounter.linePos(node.range?.[0] ?? 0).line;
    report.add(
      "yaml-unsupported",
      [],
      `The source uses ${problem}; a whiteboard is plain YAML so a write changes one place only.`,
      { line },
    );
    return visit.BREAK;
  });
  if (report.items.length > 0)
    return { value: null, document, diagnostics: report.items };
  let value;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch {
    report.add("yaml-syntax", [], "The YAML cannot be read.");
    return { value: null, document, diagnostics: report.items };
  }
  return { value: value ?? null, document, diagnostics: [] };
}

const firstLine = (message) => String(message).split("\n")[0];

// ── Validate ───────────────────────────────────────────────────────────────

function isGeometry(value) {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number(value.toFixed(2)) === value
  );
}

function looksLikeLiteralColor(value) {
  const text = value.trim().toLowerCase();
  return (
    /^#[0-9a-f]{3,8}$/.test(text) ||
    /^(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/.test(text) ||
    CSS_COLOR_NAMES.has(text)
  );
}

/**
 * Checks the keys of one mapping in the order the invariants rank them: editor state, order
 * keys, derived content (placements), coordinates on a bound end, then any other unknown key.
 * Returns the keys that are allowed and present.
 */
function checkKeys(
  report,
  value,
  segments,
  allowed,
  { derived = false, boundEnd = false } = {},
) {
  let coordinates = false;
  for (const key of Object.keys(value)) {
    if (allowed.includes(key)) continue;
    const at = [...segments, key];
    if (TRANSIENT_KEYS.has(key))
      report.add(
        "transient-state",
        at,
        `\`${key}\` is editor state (selection, presence, viewport or undo); it is never stored in the board.`,
      );
    else if (ORDER_KEYS.has(key))
      report.add(
        "order-key",
        at,
        `\`${key}\` would state an order; the position in the list is the order.`,
      );
    else if (derived && DERIVED_KEYS.has(key))
      report.add(
        "derived-content",
        at,
        `A placement stores no \`${key}\`: it shows what its source asset has now.`,
      );
    else if (boundEnd && (key === "x" || key === "y" || key === "point")) {
      // One diagnostic per end, at its first coordinate key.
      if (coordinates) continue;
      coordinates = true;
      report.add(
        "bound-end-coordinates",
        at,
        "A connector end bound to an object stores the object and an anchor, never coordinates.",
      );
    } else report.add("unknown-prop", at, `\`${key}\` is not a property here.`);
  }
}

function requireKeys(report, value, segments, keys) {
  let ok = true;
  for (const key of keys) {
    if (value[key] !== undefined && value[key] !== null) continue;
    ok = false;
    if (key === "members")
      report.add(
        "implicit-membership",
        [...segments, key],
        "A container lists its members explicitly; nothing belongs to it by position alone.",
      );
    else
      report.add("missing-prop", [...segments, key], `\`${key}\` is required.`);
  }
  return ok;
}

function checkNumber(report, value, segments) {
  if (isGeometry(value)) return true;
  report.add(
    "bad-geometry",
    segments,
    `${describe(value)} is no board-unit number: use a finite number with at most two decimals, no unit.`,
  );
  return false;
}

function checkRect(report, value, segments) {
  if (!isRecord(value)) {
    report.add(
      "wrong-type",
      segments,
      `Expected a mapping { x, y, w, h }, got ${describe(value)}.`,
    );
    return false;
  }
  checkKeys(report, value, segments, ["x", "y", "w", "h"]);
  if (!requireKeys(report, value, segments, ["x", "y", "w", "h"])) return false;
  let ok = true;
  for (const key of ["x", "y", "w", "h"]) {
    if (!checkNumber(report, value[key], [...segments, key])) ok = false;
    else if ((key === "w" || key === "h") && value[key] <= 0) {
      report.add(
        "out-of-range",
        [...segments, key],
        `\`${key}\` must be above zero.`,
      );
      ok = false;
    }
  }
  return ok;
}

/** An image's crop: a window inside the picture, in fractions of it with at most four decimals. */
function checkCrop(report, value, segments) {
  const keys = ["x", "y", "w", "h"];
  if (!isRecord(value)) {
    report.add(
      "wrong-type",
      segments,
      `Expected a mapping { x, y, w, h }, got ${describe(value)}.`,
    );
    return;
  }
  checkKeys(report, value, segments, keys);
  if (!requireKeys(report, value, segments, keys)) return;
  for (const key of keys) {
    const part = value[key];
    const side = key === "w" || key === "h";
    if (
      typeof part === "number" &&
      Number(part.toFixed(4)) === part &&
      part <= 1 &&
      (side ? part > 0 : part >= 0)
    )
      continue;
    report.add(
      "bad-geometry",
      [...segments, key],
      `${describe(part)} is no part of the picture: use a fraction ${side ? "above 0 and at most 1" : "from 0 to 1"}, with at most four decimals.`,
    );
    return;
  }
  for (const [start, side] of [
    ["x", "w"],
    ["y", "h"],
  ])
    if (Math.round((value[start] + value[side]) * 10000) > 10000)
      report.add(
        "out-of-range",
        [...segments, side],
        `The crop ends outside the picture: \`${start}\` and \`${side}\` together are at most 1.`,
      );
}

function checkPoint(report, value, segments) {
  if (!isRecord(value)) {
    report.add(
      "wrong-type",
      segments,
      `Expected a mapping { x, y }, got ${describe(value)}.`,
    );
    return;
  }
  checkKeys(report, value, segments, ["x", "y"]);
  if (!requireKeys(report, value, segments, ["x", "y"])) return;
  checkNumber(report, value.x, [...segments, "x"]);
  checkNumber(report, value.y, [...segments, "y"]);
}

function checkText(report, value, segments) {
  if (typeof value !== "string")
    report.add(
      "wrong-type",
      segments,
      `Expected text, got ${describe(value)}; quote it.`,
    );
}

function checkName(report, value, segments) {
  if (typeof value !== "string" || value.trim() === "")
    report.add(
      "wrong-type",
      segments,
      `Expected a non-empty name, got ${describe(value)}.`,
    );
}

/** A value name: a non-empty text without braces (it is written `{Name}` in a calculation). */
function checkValueName(report, value, segments) {
  if (typeof value !== "string" || value.trim() === "") {
    report.add(
      "wrong-type",
      segments,
      `Expected a non-empty name, got ${describe(value)}.`,
    );
    return false;
  }
  if (/[{}]/u.test(value)) {
    report.add(
      "out-of-range",
      segments,
      "A name cannot hold `{` or `}`; a calculation writes it as `{Name}`.",
    );
    return false;
  }
  return true;
}

function checkEnum(report, value, segments, choices) {
  if (typeof value !== "string")
    report.add(
      "wrong-type",
      segments,
      `Expected one of ${choices.join(", ")}, got ${describe(value)}.`,
    );
  else if (!choices.includes(value))
    report.add(
      "not-in-enum",
      segments,
      `${describe(value)} is not one of ${choices.join(", ")}.`,
    );
}

function checkColor(report, value, segments) {
  if (typeof value !== "string")
    report.add(
      "wrong-type",
      segments,
      `Expected a colour role, got ${describe(value)}.`,
    );
  else if (looksLikeLiteralColor(value))
    report.add(
      "literal-color",
      segments,
      `${describe(value)} is a literal colour; use a colour role (${COLOR_ROLES.slice(0, 4).join(", ")}, …) so Light and Dark both render.`,
    );
  else if (!COLOR_ROLES.includes(value))
    report.add(
      "not-in-enum",
      segments,
      `${describe(value)} is not a colour role.`,
    );
}

function checkIdList(report, value, segments) {
  if (!Array.isArray(value)) {
    report.add(
      "wrong-type",
      segments,
      `Expected a list of IDs, got ${describe(value)}.`,
    );
    return [];
  }
  const out = [];
  value.forEach((item, index) => {
    if (typeof item !== "string")
      report.add(
        "wrong-type",
        [...segments, index],
        `Expected an ID, got ${describe(item)}.`,
      );
    else out.push([item, [...segments, index]]);
  });
  return out;
}

/** Collects one ID; reports a malformed, repeated or retired one. */
function claimId(report, ids, retired, value, segments, entry) {
  const at = [...segments, "id"];
  if (value === undefined || value === null) {
    report.add("missing-prop", at, "`id` is required.");
    return;
  }
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    report.add(
      "bad-id",
      at,
      `${describe(value)} is no ID: a letter, then letters, digits, \`-\` or \`_\`, at most 64 characters.`,
    );
    return;
  }
  if (ids.has(value)) {
    report.add(
      "duplicate-id",
      at,
      `The ID ${describe(value)} is already used in this board.`,
    );
    return;
  }
  if (retired.has(value)) {
    report.add(
      "reused-id",
      at,
      `The ID ${describe(value)} belonged to something deleted earlier; a new thing gets a new ID.`,
    );
  }
  ids.set(value, { ...entry, segments });
}

function checkEnd(report, value, segments) {
  if (!isRecord(value)) {
    report.add(
      "wrong-type",
      segments,
      `Expected { object, anchor } or { point }, got ${describe(value)}.`,
    );
    return null;
  }
  if (value.object !== undefined) {
    checkKeys(report, value, segments, ["object", "anchor"], {
      boundEnd: true,
    });
    if (!requireKeys(report, value, segments, ["anchor"])) return null;
    checkEnum(report, value.anchor, [...segments, "anchor"], ANCHORS);
    if (typeof value.object !== "string") {
      report.add(
        "wrong-type",
        [...segments, "object"],
        `Expected an object ID, got ${describe(value.object)}.`,
      );
      return null;
    }
    return [value.object, [...segments, "object"]];
  }
  checkKeys(report, value, segments, ["point"]);
  if (value.point === undefined || value.point === null)
    report.add(
      "missing-prop",
      [...segments, "point"],
      "A connector end needs `object` and `anchor`, or a free `point`.",
    );
  else checkPoint(report, value.point, [...segments, "point"]);
  return null;
}

function checkInkPoints(report, value, segments) {
  if (!Array.isArray(value)) {
    report.add(
      "wrong-type",
      segments,
      `Expected a list of [x, y] or [x, y, pressure], got ${describe(value)}.`,
    );
    return;
  }
  if (value.length === 0)
    report.add("out-of-range", segments, "A stroke has at least one point.");
  value.forEach((point, index) => {
    const at = [...segments, index];
    if (!Array.isArray(point) || point.length < 2 || point.length > 3) {
      report.add(
        "wrong-type",
        at,
        `Expected [x, y] or [x, y, pressure], got ${describe(point)}.`,
      );
      return;
    }
    checkNumber(report, point[0], [...at, 0]);
    checkNumber(report, point[1], [...at, 1]);
    if (point.length === 3) {
      const pressure = point[2];
      if (typeof pressure !== "number" || !Number.isFinite(pressure))
        report.add(
          "wrong-type",
          [...at, 2],
          `Expected a pressure from 0 to 1, got ${describe(pressure)}.`,
        );
      else if (pressure < 0 || pressure > 1)
        report.add("out-of-range", [...at, 2], "A pressure is from 0 to 1.");
    }
  });
}

/**
 * The diagnostics of a plain whiteboard value (see the module comment), in source order for the
 * shape checks, then the cross references and the capacity limits.
 */
export function validateWhiteboard(value, options = {}) {
  const report = new Report();
  const retired = new Set(options.retiredIds ?? []);
  if (!isRecord(value) || !Object.hasOwn(value, "whiteboard")) {
    report.add(
      "not-a-whiteboard",
      [],
      "A whiteboard source is a mapping that starts with `whiteboard: 1`.",
    );
    return report.items;
  }
  if (value.whiteboard !== WHITEBOARD_VERSION) {
    report.add(
      "unsupported-version",
      ["whiteboard"],
      `Whiteboard version ${describe(value.whiteboard)} is not supported; this Atlas reads version ${WHITEBOARD_VERSION}.`,
    );
    return report.items;
  }
  checkKeys(report, value, [], ROOT_KEYS);
  requireKeys(report, value, [], ["title", "objects"]);
  if (value.title !== undefined && value.title !== null)
    checkName(report, value.title, ["title"]);
  if (value.style !== undefined) {
    if (!isRecord(value.style))
      report.add(
        "wrong-type",
        ["style"],
        `Expected a mapping { line, pattern }, got ${describe(value.style)}.`,
      );
    else {
      checkKeys(report, value.style, ["style"], ["line", "pattern"]);
      if (value.style.line !== undefined)
        checkEnum(report, value.style.line, ["style", "line"], LINE_STYLES);
      if (value.style.pattern !== undefined)
        checkEnum(report, value.style.pattern, ["style", "pattern"], PATTERNS);
    }
  }
  if (value.overview !== undefined)
    checkRect(report, value.overview, ["overview"]);

  const ids = new Map();
  /** [container id, kind ("frame" | "group" | "cell"), member id, path] */
  const memberships = [];
  /** [source id, target id, path, expected ("bindable" | type | "area" | "any")] */
  const references = [];
  const layouts = [];
  /** Lower-cased names of the objects used as values (DG-596). */
  const valueNames = new Set();
  let placements = 0;

  const objects = value.objects;
  if (objects !== undefined && objects !== null && !Array.isArray(objects))
    report.add(
      "wrong-type",
      ["objects"],
      `Expected a list of objects, got ${describe(objects)}.`,
    );
  const objectList = Array.isArray(objects) ? objects : [];
  objectList.forEach((object, index) => {
    const at = ["objects", index];
    if (!isRecord(object)) {
      report.add(
        "wrong-type",
        at,
        `Expected an object mapping, got ${describe(object)}.`,
      );
      return;
    }
    const type = object.type;
    const fields = typeof type === "string" ? OBJECT_FIELDS[type] : undefined;
    if (type === undefined || type === null)
      report.add("missing-prop", [...at, "type"], "`type` is required.");
    else if (!fields) checkEnum(report, type, [...at, "type"], OBJECT_TYPES);
    claimId(report, ids, retired, object.id, at, {
      kind: "object",
      type: fields ? type : null,
    });
    if (!fields) return;
    const [required, optional] = fields;
    checkKeys(
      report,
      object,
      at,
      ["id", "type", ...required, ...optional, "locked"],
      { derived: type === "placement" },
    );
    if (
      object.locked !== undefined &&
      object.locked !== null &&
      typeof object.locked !== "boolean"
    )
      report.add(
        "wrong-type",
        [...at, "locked"],
        `Expected true or false, got ${describe(object.locked)}.`,
      );
    requireKeys(report, object, at, required);
    if (type === "placement") placements += 1;
    for (const key of [...required, ...optional]) {
      const field = object[key];
      if (field === undefined || field === null) continue;
      const fieldAt = [...at, key];
      if (key === "box") checkRect(report, field, fieldAt);
      else if (key === "crop") checkCrop(report, field, fieldAt);
      else if (key === "at") checkPoint(report, field, fieldAt);
      else if (key === "color") checkColor(report, field, fieldAt);
      else if (key === "points") checkInkPoints(report, field, fieldAt);
      else if (key === "width") {
        if (checkNumber(report, field, fieldAt) && field <= 0)
          report.add("out-of-range", fieldAt, "`width` must be above zero.");
      } else if (key === "columns" || key === "rows")
        checkTracks(report, field, fieldAt);
      else if (key === "gap") {
        if (checkNumber(report, field, fieldAt) && field < 0)
          report.add("out-of-range", fieldAt, "`gap` cannot be below zero.");
      } else if (key in ENUMS && !(type === "layout" && key === "title"))
        checkEnum(report, field, fieldAt, ENUMS[key]);
      else if (key === "name") {
        if (checkValueName(report, field, fieldAt)) {
          const folded = field.trim().toLowerCase();
          if (valueNames.has(folded))
            report.add(
              "duplicate-name",
              fieldAt,
              `Another object is named ${describe(field)}; a calculation names a value by its name.`,
            );
          valueNames.add(folded);
        }
      } else if (TEXT_KEYS.has(key)) checkText(report, field, fieldAt);
      else if (key === "media" || key === "asset" || key === "part")
        checkName(report, field, fieldAt);
      else if (key === "members")
        for (const [member, memberAt] of checkIdList(report, field, fieldAt))
          memberships.push([object.id, type, member, memberAt]);
      else if (key === "from" || key === "to") {
        const bound = checkEnd(report, field, fieldAt);
        if (bound) references.push([object.id, bound[0], bound[1], "bindable"]);
      } else if (key === "cells")
        checkCells(
          report,
          ids,
          retired,
          object,
          field,
          fieldAt,
          memberships,
          layouts,
        );
    }
  });

  if (value.areas !== undefined && value.areas !== null) {
    if (!Array.isArray(value.areas))
      report.add(
        "wrong-type",
        ["areas"],
        `Expected a list of areas, got ${describe(value.areas)}.`,
      );
    else {
      const names = new Set();
      value.areas.forEach((area, index) => {
        const at = ["areas", index];
        if (!isRecord(area)) {
          report.add(
            "wrong-type",
            at,
            `Expected an area mapping, got ${describe(area)}.`,
          );
          return;
        }
        checkKeys(report, area, at, ["id", "name", "rect"]);
        claimId(report, ids, retired, area.id, at, {
          kind: "area",
          type: "area",
        });
        requireKeys(report, area, at, ["name", "rect"]);
        if (area.name !== undefined && area.name !== null) {
          checkName(report, area.name, [...at, "name"]);
          if (typeof area.name === "string") {
            if (names.has(area.name))
              report.add(
                "duplicate-name",
                [...at, "name"],
                `Another area is named ${describe(area.name)}; a link names an area by its name.`,
              );
            names.add(area.name);
          }
        }
        if (area.rect !== undefined && area.rect !== null)
          checkRect(report, area.rect, [...at, "rect"]);
      });
    }
  }

  let stepCount = 0;
  if (value.steps !== undefined && value.steps !== null) {
    if (!Array.isArray(value.steps))
      report.add(
        "wrong-type",
        ["steps"],
        `Expected a list of steps, got ${describe(value.steps)}.`,
      );
    else {
      stepCount = value.steps.length;
      value.steps.forEach((step, index) => {
        const at = ["steps", index];
        if (!isRecord(step)) {
          report.add(
            "wrong-type",
            at,
            `Expected a step mapping, got ${describe(step)}.`,
          );
          return;
        }
        checkKeys(report, step, at, ["id", "title", "caption", "view"]);
        claimId(report, ids, retired, step.id, at, {
          kind: "step",
          type: "step",
        });
        requireKeys(report, step, at, ["view"]);
        for (const key of ["title", "caption"])
          if (step[key] !== undefined && step[key] !== null)
            checkText(report, step[key], [...at, key]);
        if (step.view !== undefined && step.view !== null)
          checkView(report, step.id, step.view, [...at, "view"], references);
      });
    }
  }

  if (value.guides !== undefined) {
    if (!Array.isArray(value.guides))
      report.add(
        "wrong-type",
        ["guides"],
        `Expected a list of guides, got ${describe(value.guides)}.`,
      );
    else
      value.guides.forEach((guide, index) => {
        const at = ["guides", index];
        if (!isRecord(guide)) {
          report.add(
            "wrong-type",
            at,
            `Expected a guide mapping, got ${describe(guide)}.`,
          );
          return;
        }
        checkKeys(report, guide, at, ["id", "axis", "at"]);
        claimId(report, ids, retired, guide.id, at, {
          kind: "guide",
          type: "guide",
        });
        if (requireKeys(report, guide, at, ["axis", "at"])) {
          checkEnum(report, guide.axis, [...at, "axis"], GUIDE_AXES);
          checkNumber(report, guide.at, [...at, "at"]);
        }
      });
  }

  // Cross references: membership, bindings and step views.
  const conflicts = new Map();
  for (const [container, kind, member, at] of memberships) {
    const target = ids.get(member);
    if (!target) {
      report.add(
        "unknown-reference",
        at,
        `No object has the ID ${describe(member)}.`,
      );
      continue;
    }
    if (target.kind !== "object") {
      report.add(
        "bad-reference-kind",
        at,
        `${describe(member)} is a ${target.kind}, not an object.`,
      );
      continue;
    }
    const slot = `${kind === "frame" ? "frame" : kind === "group" ? "group" : "cell"}:${member}`;
    if (conflicts.has(slot)) {
      report.add(
        "membership-conflict",
        at,
        `${describe(member)} is already listed by ${describe(conflicts.get(slot))}; an object has at most one ${kind === "frame" ? "frame" : kind === "group" ? "group" : "layout cell"}.`,
      );
      continue;
    }
    conflicts.set(slot, container);
  }
  for (const [source, target, at, expected] of references) {
    const found = ids.get(target);
    if (!found) {
      report.add(
        "unknown-reference",
        at,
        `Nothing in this board has the ID ${describe(target)}.`,
      );
      continue;
    }
    const fits =
      expected === "any"
        ? found.kind === "object"
        : expected === "bindable"
          ? found.kind === "cell" ||
            (found.kind === "object" &&
              !UNBINDABLE.has(found.type) &&
              target !== source)
          : expected === "area" || expected === "cell"
            ? found.kind === expected
            : found.kind === "object" && found.type === expected;
    if (!fits)
      report.add(
        "bad-reference-kind",
        at,
        expected === "bindable"
          ? `A connector binds to another drawn object, not to ${target === source ? "itself" : `a ${found.type ?? found.kind}`}.`
          : `${describe(target)} is ${found.type ?? found.kind}, not ${expected === "any" ? "an object" : `a ${expected}`}.`,
      );
  }

  checkNesting(report, objectList, memberships, ids);

  // Capacity limits (invariant 10).
  const over = (limit, segments, have, noun) =>
    report.add(
      "capacity-exceeded",
      segments,
      `The board has ${count(have)} ${noun}; the limit is ${count(WHITEBOARD_LIMITS[limit])} ${noun}.`,
      { limit },
    );
  if (objectList.length > WHITEBOARD_LIMITS.objects)
    over("objects", ["objects"], objectList.length, "objects");
  if (placements > WHITEBOARD_LIMITS.placements)
    over("placements", ["objects"], placements, "placements");
  if (layouts.length > WHITEBOARD_LIMITS.layouts)
    over("layouts", ["objects"], layouts.length, "layouts");
  for (const [cells, at] of layouts)
    if (cells > WHITEBOARD_LIMITS.cells)
      report.add(
        "capacity-exceeded",
        at,
        `The layout has ${count(cells)} cells; the limit is ${count(WHITEBOARD_LIMITS.cells)} cells per layout.`,
        { limit: "cells" },
      );
  if (stepCount > WHITEBOARD_LIMITS.steps)
    over("steps", ["steps"], stepCount, "steps");
  if (
    Array.isArray(value.guides) &&
    value.guides.length > WHITEBOARD_LIMITS.guides
  )
    over("guides", ["guides"], value.guides.length, "guides");
  return report.items;
}

const PLACE_KEYS = ["column", "row", "columnSpan", "rowSpan"];

function checkTracks(report, value, segments) {
  if (!Array.isArray(value) || value.length === 0) {
    report.add(
      "wrong-type",
      segments,
      `Expected a list of at least one track size, got ${describe(value)}.`,
    );
    return;
  }
  if (value.length > WHITEBOARD_LIMITS.cells)
    report.add(
      "capacity-exceeded",
      segments,
      `The layout has ${count(value.length)} ${segments.at(-1)}; the limit is ${count(WHITEBOARD_LIMITS.cells)}.`,
      { limit: "cells" },
    );
  value.forEach((size, index) => {
    if (checkNumber(report, size, [...segments, index]) && size <= 0)
      report.add(
        "out-of-range",
        [...segments, index],
        "A track size must be above zero.",
      );
  });
}

/**
 * Whether a layout gives its geometry by tracks (DG-538): `{ columns, rows }` as track counts, or
 * null for one that gives cell boxes. Reports tracks given by half and a box too small for them.
 */
function checkTrackedLayout(report, layout, segments) {
  if (!hasTracks(layout)) {
    if (layout.gap !== undefined && layout.gap !== null)
      report.add(
        "missing-prop",
        [...segments, "gap"],
        "`gap` needs `columns` and `rows`; this layout gives cell boxes.",
      );
    return null;
  }
  requireKeys(report, layout, segments, ["columns", "rows"]);
  const good = (sizes) =>
    Array.isArray(sizes) &&
    sizes.length > 0 &&
    sizes.every((size) => isGeometry(size) && size > 0);
  const { box, columns, rows } = layout;
  const gap = layout.gap ?? LAYOUT_GAP;
  if (
    good(columns) &&
    good(rows) &&
    isGeometry(gap) &&
    gap >= 0 &&
    isRecord(box) &&
    [box.w, box.h].every(isGeometry)
  ) {
    const tracks = layoutTracks(layout);
    if ([...tracks.columns, ...tracks.rows].some((t) => t.end <= t.start))
      report.add(
        "out-of-range",
        [...segments, "box"],
        "The layout's box is too small for its tracks and the gaps between them.",
      );
  }
  return {
    columns: Array.isArray(columns) ? columns.length : 0,
    rows: Array.isArray(rows) ? rows.length : 0,
  };
}

/**
 * A cell's place: whole numbers inside the tracks, on no other cell. `placed` holds the cells before
 * it, or is null when there are too many to compare. A cell is compared as one rectangle and never
 * walked column by row: the track counts come from an author and may be far over the limit.
 */
function checkPlace(report, cell, at, tracks, placed) {
  let whole = true;
  for (const key of PLACE_KEYS) {
    const value = cell[key];
    if (value === undefined || value === null) continue;
    if (!Number.isInteger(value) || value < 1) {
      whole = false;
      report.add(
        "out-of-range",
        [...at, key],
        `\`${key}\` is a whole number from 1, not ${describe(value)}.`,
      );
    }
  }
  // Tracks that are missing or unreadable were reported already.
  if (!whole || !cell.column || !cell.row || !tracks.columns || !tracks.rows)
    return;
  const right = cell.column + (cell.columnSpan ?? 1) - 1;
  const bottom = cell.row + (cell.rowSpan ?? 1) - 1;
  for (const [last, have, key] of [
    [right, tracks.columns, "column"],
    [bottom, tracks.rows, "row"],
  ])
    if (last > have) {
      report.add(
        "out-of-range",
        [...at, key],
        `The cell reaches ${key} ${count(last)}; the layout has ${count(have)} ${key}${have === 1 ? "" : "s"}.`,
      );
      whole = false;
    }
  if (!whole || !placed) return;
  // The first column and row it shares, read row by row, and the cell that is there.
  let shared = null;
  for (const other of placed) {
    const column = Math.max(cell.column, other.column);
    const row = Math.max(cell.row, other.row);
    if (column > Math.min(right, other.right)) continue;
    if (row > Math.min(bottom, other.bottom)) continue;
    if (
      !shared ||
      row < shared.row ||
      (row === shared.row && column < shared.column)
    )
      shared = { column, row, id: other.id };
  }
  if (shared)
    report.add(
      "membership-conflict",
      at,
      `The cell lies on ${describe(shared.id)} at column ${shared.column}, row ${shared.row}; cells do not overlap.`,
    );
  placed.push({
    id: cell.id,
    column: cell.column,
    row: cell.row,
    right,
    bottom,
  });
}

function checkCells(
  report,
  ids,
  retired,
  layout,
  cells,
  segments,
  memberships,
  layouts,
) {
  if (!Array.isArray(cells)) {
    report.add(
      "wrong-type",
      segments,
      `Expected a list of cells, got ${describe(cells)}.`,
    );
    return;
  }
  layouts.push([cells.length, segments]);
  const box = layout.box;
  const tracked = checkTrackedLayout(report, layout, segments.slice(0, -1));
  // Too many cells is reported with the capacity limits; their overlaps are then not compared.
  const placed = cells.length > WHITEBOARD_LIMITS.cells ? null : [];
  cells.forEach((cell, index) => {
    const at = [...segments, index];
    if (!isRecord(cell)) {
      report.add(
        "wrong-type",
        at,
        `Expected a cell mapping, got ${describe(cell)}.`,
      );
      return;
    }
    if (tracked && Object.hasOwn(cell, "box"))
      report.add(
        "conflicting-props",
        [...at, "box"],
        "A layout with `columns` and `rows` calculates its cell boxes; give the cell `column` and `row` instead of `box`.",
      );
    checkKeys(
      report,
      cell,
      at,
      tracked
        ? ["id", "box", ...PLACE_KEYS, "members"]
        : ["id", "box", "members"],
    );
    claimId(report, ids, retired, cell.id, at, { kind: "cell", type: "cell" });
    requireKeys(
      report,
      cell,
      at,
      tracked ? ["column", "row", "members"] : ["box", "members"],
    );
    if (tracked) checkPlace(report, cell, at, tracked, placed);
    else if (cell.box !== undefined && cell.box !== null) {
      const ok = checkRect(report, cell.box, [...at, "box"]);
      if (
        ok &&
        isRecord(box) &&
        [box.w, box.h].every(isGeometry) &&
        (cell.box.x < 0 ||
          cell.box.y < 0 ||
          cell.box.x + cell.box.w > box.w ||
          cell.box.y + cell.box.h > box.h)
      )
        report.add(
          "out-of-range",
          [...at, "box"],
          "A cell lies inside its layout: its box is relative to the layout's box, from 0 to the layout's w and h.",
        );
    }
    if (cell.members !== undefined && cell.members !== null)
      for (const [member, memberAt] of checkIdList(report, cell.members, [
        ...at,
        "members",
      ]))
        memberships.push([layout.id, "cell", member, memberAt]);
  });
}

const VIEW_KEYS = ["frame", "layout", "cell", "area", "objects", "rect"];
/** What a step may have shown before its target was removed (DG-539): `was` beside a `rect`. */
export const STEP_WAS = Object.freeze(["frame", "layout", "cell", "objects"]);

function checkView(report, stepId, view, segments, references) {
  if (!isRecord(view)) {
    report.add(
      "wrong-type",
      segments,
      `Expected a view mapping, got ${describe(view)}.`,
    );
    return;
  }
  const gone = view.rect !== undefined && view.rect !== null;
  checkKeys(report, view, segments, gone ? [...VIEW_KEYS, "was"] : VIEW_KEYS);
  if (gone && view.was !== undefined)
    checkEnum(report, view.was, [...segments, "was"], STEP_WAS);
  const present = VIEW_KEYS.filter(
    (key) => view[key] !== undefined && view[key] !== null,
  );
  if (present.length !== 1) {
    report.add(
      "bad-view",
      segments,
      present.length === 0
        ? "A step shows exactly one of: frame, layout, cell, area, objects or rect."
        : `A step shows exactly one of frame, layout, cell, area, objects or rect, not ${present.join(" and ")}.`,
    );
    return;
  }
  const [key] = present;
  const at = [...segments, key];
  if (key === "rect") checkRect(report, view.rect, at);
  else if (key === "objects")
    for (const [target, targetAt] of checkIdList(report, view.objects, at))
      references.push([stepId, target, targetAt, "any"]);
  else if (typeof view[key] !== "string")
    report.add("wrong-type", at, `Expected an ID, got ${describe(view[key])}.`);
  else references.push([stepId, view[key], at, key]);
}

/** Membership cycles, then the nesting depth of containers (invariant 10). */
function checkNesting(report, objects, memberships, ids) {
  const parents = new Map();
  const children = new Map();
  const listed = new Map();
  for (const [container, , member, at] of memberships) {
    const target = ids.get(member);
    if (!target || target.kind !== "object" || typeof container !== "string")
      continue;
    if (!CONTAINERS.has(target.type) && member !== container) continue;
    if (!children.has(container)) children.set(container, []);
    children.get(container).push(member);
    if (!parents.has(member)) parents.set(member, []);
    parents.get(member).push(container);
    if (!listed.has(`${container}>${member}`))
      listed.set(`${container}>${member}`, at);
  }
  // Cycles: a depth-first walk over container → member edges.
  const state = new Map();
  let cyclic = false;
  const walk = (node) => {
    state.set(node, 1);
    for (const child of children.get(node) ?? []) {
      if (state.get(child) === 1) {
        cyclic = true;
        report.add(
          "membership-cycle",
          listed.get(`${node}>${child}`),
          `${describe(child)} contains ${describe(node)}, directly or through other containers, so it cannot also be its member.`,
        );
      } else if (!state.has(child)) walk(child);
    }
    state.set(node, 2);
  };
  for (const node of children.keys()) if (!state.has(node)) walk(node);
  if (cyclic) return;
  const levels = new Map();
  const level = (node) => {
    if (levels.has(node)) return levels.get(node);
    const value = 1 + Math.max(0, ...(parents.get(node) ?? []).map(level));
    levels.set(node, value);
    return value;
  };
  const index = objects.findIndex(
    (object) =>
      isRecord(object) &&
      CONTAINERS.has(object.type) &&
      typeof object.id === "string" &&
      ids.get(object.id)?.kind === "object" &&
      level(object.id) > WHITEBOARD_LIMITS.nesting,
  );
  if (index >= 0)
    report.add(
      "capacity-exceeded",
      ["objects", index],
      `${describe(objects[index].id)} is nested ${level(objects[index].id)} containers deep; the limit is ${WHITEBOARD_LIMITS.nesting} levels of nesting.`,
      { limit: "nesting" },
    );
}

// ── Normalize ──────────────────────────────────────────────────────────────

const clone = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));

/** The board with defaults filled in. Expects a value `validateWhiteboard` accepts. */
export function normalizeWhiteboard(value) {
  const style = {
    line: value.style?.line ?? WHITEBOARD_DEFAULT_LINE_STYLE.line,
    pattern: value.style?.pattern ?? WHITEBOARD_DEFAULT_LINE_STYLE.pattern,
  };
  const objects = (value.objects ?? []).map((object) => {
    const out = { id: object.id, type: object.type };
    const defaults = {
      sticky: { text: "", color: "note-1" },
      text: { color: "ink-1" },
      shape: {
        label: "",
        color: "ink-1",
      },
      connector: {
        label: "",
        color: "ink-1",
        arrow: "end",
      },
      ink: { brush: "pen", width: 2, color: "ink-1" },
      image: { alt: "" },
      placement: { part: null },
      frame: { title: "", color: "neutral" },
      group: {},
      layout: { title: "" },
    }[object.type];
    const inherited = resolveWhiteboardLineStyle(object, style);
    const [required, optional] = OBJECT_FIELDS[object.type];
    for (const key of [...required, ...optional]) {
      const field = object[key];
      // An image that shows its whole picture has no crop, not an empty one.
      if (key === "crop" && (field === undefined || field === null)) continue;
      // A layout that gives cell boxes has no tracks, not empty ones.
      if (object.type === "layout" && TRACK_KEYS.has(key)) {
        if (hasTracks(object))
          out[key] = key === "gap" ? (field ?? LAYOUT_GAP) : clone(field);
        continue;
      }
      // A name is stated only when the author gave one.
      if (key === "name" && (field === undefined || field === null)) continue;
      out[key] =
        field === undefined || field === null
          ? (defaults[key] ?? inherited?.[key] ?? null)
          : clone(field);
    }
    if (hasTracks(out)) {
      const boxes = relativeCellBoxes(out);
      out.cells = out.cells.map((cell, index) => ({
        id: cell.id,
        box: boxes[index],
        members: cell.members,
        column: cell.column,
        row: cell.row,
        columnSpan: cell.columnSpan ?? 1,
        rowSpan: cell.rowSpan ?? 1,
      }));
    }
    out.locked = object.locked === true;
    return out;
  });
  return {
    whiteboard: WHITEBOARD_VERSION,
    title: value.title,
    style,
    overview: value.overview ? clone(value.overview) : null,
    objects,
    areas: (value.areas ?? []).map((area) => ({
      id: area.id,
      name: area.name,
      rect: clone(area.rect),
    })),
    guides: (value.guides ?? []).map(({ id, axis, at }) => ({ id, axis, at })),
    steps: (value.steps ?? []).map((step) => ({
      id: step.id,
      title: step.title ?? "",
      caption: step.caption ?? "",
      view: clone(step.view),
    })),
  };
}

// ── Load ───────────────────────────────────────────────────────────────────

/** The 1-based line of the place a diagnostic names (its key for a key problem). */
function lineOf(document, path) {
  if (!document?.lineCounter || !document.contents) return undefined;
  let node = document.contents;
  let keyNode = null;
  for (const segment of pathSegments(path)) {
    if (typeof segment === "number") {
      if (!isSeq(node) || !node.items[segment]) break;
      node = node.items[segment];
      keyNode = null;
    } else {
      if (!isMap(node)) break;
      const pair = node.items.find(
        (item) => isScalar(item.key) && String(item.key.value) === segment,
      );
      if (!pair) break;
      keyNode = pair.key;
      node = pair.value ?? pair.key;
    }
  }
  const start = (keyNode ?? node)?.range?.[0];
  return typeof start === "number"
    ? document.lineCounter.linePos(start).line
    : undefined;
}

/** Parse, validate and normalize one source. */
export function loadWhiteboard(text, options = {}) {
  const parsed = parseWhiteboard(text, options);
  if (parsed.diagnostics.length > 0)
    return { board: null, diagnostics: parsed.diagnostics };
  const diagnostics = validateWhiteboard(parsed.value, options).map((item) => {
    const line = lineOf(parsed.document, item.path);
    return line === undefined ? item : { ...item, line };
  });
  if (diagnostics.length > 0) return { board: null, diagnostics };
  return { board: normalizeWhiteboard(parsed.value), diagnostics: [] };
}

// ── One-field write ────────────────────────────────────────────────────────

/** The path of the object, layout cell, area, guide or step `id` in a plain value, or null. */
function elementPath(value, id) {
  for (const [index, object] of (value?.objects ?? []).entries()) {
    if (object?.id === id) return ["objects", index];
    if (object?.type === "layout" && Array.isArray(object.cells))
      for (const [cell, item] of object.cells.entries())
        if (item?.id === id) return ["objects", index, "cells", cell];
  }
  for (const list of ["areas", "steps", "guides"])
    for (const [index, item] of (Array.isArray(value?.[list])
      ? value[list]
      : []
    ).entries())
      if (item?.id === id) return [list, index];
  return null;
}

/**
 * Writes one scalar of one element as a splice: `field` is the key path inside the element
 * (`["box", "x"]`), `read` the value the caller read there (`undefined` for absent). The result
 * must still be a valid board; otherwise nothing is written.
 */
export function setWhiteboardField(text, op, options = {}) {
  const parsed = parseWhiteboard(text, options);
  if (parsed.diagnostics.length > 0)
    return {
      ok: false,
      reason: "invalid",
      detail: "the source does not parse",
      diagnostics: parsed.diagnostics,
    };
  const { id, field, value } = op ?? {};
  if (
    typeof id !== "string" ||
    !Array.isArray(field) ||
    field.length === 0 ||
    !("read" in (op ?? {}))
  )
    return { ok: false, reason: "invalid", detail: "bad arguments" };
  const at = elementPath(parsed.value, id);
  if (!at)
    return {
      ok: false,
      reason: "invalid",
      detail: `no element has the ID ${JSON.stringify(id)}`,
    };
  if (field[0] === "id" || field[0] === "type")
    return {
      ok: false,
      reason: "invalid",
      detail: "an element's id and type never change",
    };
  const written = setScalar(text, {
    path: [...at, ...field],
    value,
    read: op.read,
  });
  if (!written.ok) return written;
  const check = loadWhiteboard(written.text, options);
  if (check.diagnostics.length > 0)
    return {
      ok: false,
      reason: "invalid",
      detail: "the change would make the board invalid",
      diagnostics: check.diagnostics,
    };
  return written;
}
