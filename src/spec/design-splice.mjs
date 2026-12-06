/**
 * DG-327 (RS-27 concept §5.3, "Source stays the model"): span-scoped splices on the stored text of
 * a theme (schema/theme.v1.json) or a story design (schema/story-template.v1.json). The visual
 * design editors write through these and never re-serialise: every byte outside the changed span
 * keeps its place, so comments, key order, quoting style, flow or block style and equal values
 * survive. Pure and React free; it never throws on user input.
 *
 * Every operation takes the current text and returns
 * - `{ ok: true, text, span }`: `span` is `{ from, to }`, the changed range in the NEW text (for
 *   undo and highlight). A write of the value already there returns the input text unchanged with
 *   an empty span.
 * - `{ ok: false, reason, detail }`, `reason` one of
 *   - `"changed"`: the target no longer holds what the caller read (DG-286's snapshot rule, see
 *     below), so a concurrent edit is never overwritten;
 *   - `"source-only"`: the change cannot be written as a splice here (an anchor or alias on the
 *     way, a flow mapping over several lines, a block scalar, a zero-length value). The editor
 *     offers Source instead; the text is never mangled;
 *   - `"invalid"`: the text does not parse, the target does not exist and may not be created, or
 *     the arguments are wrong.
 *
 * The snapshot rule. Every operation takes `read`, the value the caller read at the target (as the
 * text parses: a string, a number, `{ light, dark }`, a rectangle's keys, a layout's whole value),
 * `null` or `undefined` for "absent". The property must be present. The target is compared by
 * value, not by bytes, so a reformatting elsewhere never blocks an edit; a different value at the
 * target returns `"changed"`, and an edit of another key goes through untouched.
 *
 * Every splice is checked before it is returned: the new text must parse, and it must parse to the
 * old document with exactly the intended change; anything else is `"source-only"`. So a failed
 * operation never partially changes a document.
 *
 * Exports
 * - `readAt(text, path)` the value at `path` (`undefined` when absent), for taking a snapshot.
 * - `setScalar(text, { path, value, read })` / `removeEntry(text, { path, read })`: the generic
 *   one-scalar write and one-entry removal every other operation is built from.
 * - Theme roles (`brand`, `slide`, `document`, `diagram`, `illustration`):
 *   `setThemeRole(text, { group, role, scheme, value, read })` and
 *   `resetThemeRole(text, { group, role, scheme, read })`, `scheme` `"light"`, `"dark"` or
 *   `"both"`. The forms:
 *   - set both on a bare value: one scalar's bytes; on a one-line `{ light, dark }`: the pair
 *     becomes one bare value on that line; on a block pair or a flow pair over several lines: both
 *     scheme scalars, the form kept (a flow mapping over several lines takes scalar rewrites
 *     only, never an added or removed key);
 *   - set one scheme on a bare value: that value becomes `{ light: …, dark: … }` on its line, the
 *     other scheme keeping the bare value; on a pair: that scheme's scalar, or a key added inside
 *     the pair;
 *   - reset both: the role's line goes (its own beside comment with it; comment lines above stay);
 *   - reset one scheme of a bare value: it becomes `{ <other>: value }` (the reset scheme follows
 *     the parent); of a pair: that scheme's key goes. A pair is never collapsed to a bare value
 *     on reset, because a bare value means both schemes and would change the other one; a pair
 *     left empty removes the role's line.
 *   A missing override is added as one key line at the end of its group, creating the group key
 *   (after the groups that precede it in the schema's order) when absent. A group left empty
 *   loses its key (the schema needs at least one role), comment lines inside it stay.
 * - Theme fonts and logos: `setThemeFont` / `resetThemeFont` (`slot` `display` or `body`),
 *   `setThemeLogo` / `resetThemeLogo` (`slot` `primary` or `inverse`), same rules as one scalar.
 * - Story design overrides: `setStoryToken` / `resetStoryToken` (`tokens.<role>`) and
 *   `setStoryFont` / `resetStoryFont` (`key` `family`, or a weight `light`, `regular`, `medium`,
 *   `bold` under `fonts.weights`).
 * - `setRect(text, { target, rect, read })` sets `x`, `y`, `w`, `h` of a rectangle; `target` is
 *   `{ zone }` (master `fixed.<zone>`), `{ layout, zone }` (override `layouts.<l>.fixed.<zone>`)
 *   or `{ layout, region }` (`layouts.<l>.regions.<id>.at`). Only the keys in `rect` are written,
 *   each only when its value differs: a drop rewrites the changed numbers of one flow mapping on
 *   one line. A missing key is added inside the same mapping in `x y w h` order; a missing
 *   override or region `at` is added as one key (an override of a layout without `fixed` adds
 *   `fixed:` before `main:`). `read` names the keys the caller read (or `null` / `false` for an
 *   absent / hidden override); each key `read` names or `rect` writes must still hold its read
 *   value.
 * - `duplicateLayout(text, { layout, read })` inserts `<layout>-copy` (then `-copy-2`, …, the
 *   rule of `copyName` in src/design/design-model.ts, here `layoutCopyName`) directly after the
 *   source layout's block: a byte copy of the block, comments inside it included, with only the
 *   key renamed. Comment lines after the block's last line are the next entry's and are not
 *   copied. A block that defines an anchor is `"source-only"` (two anchors of one name). The
 *   result carries `name`, the new layout's key.
 * - `layoutCopyName(existing, name)` the copy's name.
 *
 * A path is an array of keys from the top-level mapping. Nothing here follows an alias or writes
 * inside an anchored node: an edit there would change every place that refers to it.
 *
 * DG-533: a path may step into a list by item index (a non-negative integer after a key, as in
 * `["objects", 3, "box", "x"]`), so a whiteboard object's field is one scalar splice too. A
 * list item is read and written through, never created, removed or replaced whole: an index
 * past the end is `"invalid"`, a path ending at an index is `"source-only"`, and `removeEntry`
 * takes key-only paths.
 */
import { isAlias, isMap, isScalar, isSeq, parse, parseDocument } from "yaml";

/** The theme's colour role groups (schema/theme.v1.json). */
export const THEME_ROLE_GROUPS = Object.freeze([
  "brand",
  "slide",
  "document",
  "diagram",
  "illustration",
]);
const SCHEMES = ["light", "dark"];
const RECT_KEYS = ["x", "y", "w", "h"];
const THEME_FONT_SLOTS = ["display", "body"];
const THEME_LOGO_SLOTS = ["primary", "inverse"];
const STORY_FONT_WEIGHTS = ["light", "regular", "medium", "bold"];

/** Top-level key order of a theme and of a story design: where a created key goes. */
const THEME_ORDER = [
  "theme",
  "version",
  "extends",
  "label",
  "description",
  "tokens",
  "brand",
  "fonts",
  "logos",
  "artwork",
  "slide",
  "document",
  "diagram",
  "illustration",
];
const STORY_ORDER = [
  "template",
  "theme",
  "theme-version",
  "zones",
  "version",
  "description",
  "canvas",
  "fonts",
  "tokens",
  "scale",
  "surfaces",
  "defaultSurface",
  "title",
  "contrast",
  "fixed",
  "artwork",
  "layouts",
];
const LAYOUT_ORDER = [
  "description",
  "density",
  "surface",
  "surfaces",
  "artwork",
  "retiredArtwork",
  "fixed",
  "main",
  "regions",
];

// ── Results ────────────────────────────────────────────────────────────────

const fail = (reason, detail) => ({ ok: false, reason, detail });
const invalid = (detail) => fail("invalid", detail);
const sourceOnly = (detail) => fail("source-only", detail);

/** A failure travelling up from a helper. */
class Refusal {
  constructor(reason, detail) {
    this.reason = reason;
    this.detail = detail;
  }
}
const refuse = (detail) => {
  throw new Refusal("source-only", detail);
};
const reject = (detail) => {
  throw new Refusal("invalid", detail);
};

/** Runs `body`, turning a `Refusal` into its failure. */
function guarded(body) {
  try {
    return body();
  } catch (error) {
    if (error instanceof Refusal) return fail(error.reason, error.detail);
    throw error;
  }
}

// ── Text helpers ───────────────────────────────────────────────────────────

const lineStart = (text, at) => text.lastIndexOf("\n", at - 1) + 1;

/** Offset just past the newline ending the line that holds `at` (or the text's end). */
function nextLine(text, at) {
  const newline = text.indexOf("\n", at);
  return newline === -1 ? text.length : newline + 1;
}

/** `end` moved back over whitespace, not before `start`. */
function trimEnd(text, start, end) {
  let at = end;
  while (at > start && /\s/.test(text[at - 1] ?? "")) at -= 1;
  return at;
}

const eolOf = (text) => (text.includes("\r\n") ? "\r\n" : "\n");
const columnOf = (text, at) => at - lineStart(text, at);
const startsItsLine = (text, at) =>
  text.slice(lineStart(text, at), at).trim() === "";
const isCommentLine = (line) => line.trim().startsWith("#");

/** Applies non-overlapping edits back to front; `null` when two overlap. */
function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.from - a.from || b.to - a.to);
  let out = text;
  let floor = Number.POSITIVE_INFINITY;
  for (const edit of sorted) {
    if (edit.to > floor) return null;
    out = out.slice(0, edit.from) + edit.insert + out.slice(edit.to);
    floor = edit.from;
  }
  return out;
}

// ── Values ─────────────────────────────────────────────────────────────────

function roundTrips(candidate, value, flow) {
  try {
    const parsed = flow ? parse(`[${candidate}]`)[0] : parse(candidate);
    return parsed === value;
  } catch {
    return false;
  }
}

/**
 * A scalar as YAML. A string keeps `quote` (the author's style at the target); without one it is
 * plain when it reads back as the same string in its context, else double-quoted.
 */
function renderScalar(value, flow, quote = "") {
  if (typeof value !== "string") return String(value);
  if (quote === "'" && !value.includes("\n"))
    return `'${value.replaceAll("'", "''")}'`;
  if (quote === '"') return JSON.stringify(value);
  if (value !== "" && !value.includes("\n") && roundTrips(value, value, flow))
    return value;
  return JSON.stringify(value);
}

/** A mapping key as YAML: plain when it reads back as itself. */
function renderKey(key, flow) {
  try {
    const probe = flow ? parse(`{${key}: 0}`) : parse(`${key}: 0`);
    if (
      probe &&
      typeof probe === "object" &&
      Object.keys(probe).length === 1 &&
      Object.keys(probe)[0] === key
    )
      return key;
  } catch {
    // quoted below
  }
  return JSON.stringify(key);
}

const quoteOf = (node) =>
  node.type === "QUOTE_DOUBLE" ? '"' : node.type === "QUOTE_SINGLE" ? "'" : "";

/**
 * What a splice writes: a scalar, or a flow mapping of scalars (`[key, value]` entries in order).
 */
const scalarWrite = (value) => ({ scalar: value });
const mapWrite = (entries) => ({ entries });

function renderWrite(write, flow) {
  if ("scalar" in write) return renderScalar(write.scalar, flow);
  const parts = write.entries.map(
    ([key, value]) => `${renderKey(key, true)}: ${renderScalar(value, true)}`,
  );
  return `{ ${parts.join(", ")} }`;
}

const writeValue = (write) =>
  "scalar" in write ? write.scalar : Object.fromEntries(write.entries);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Deep equality of parsed YAML values; mapping key order does not count. */
function sameValue(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined)
    return (a ?? null) === (b ?? null);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    return a.every((item, index) => sameValue(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((key) => key in b && sameValue(a[key], b[key]));
  }
  return false;
}

/** The value at `path` of a plain object, `undefined` when absent. */
function valueIn(root, path) {
  let node = root;
  for (const key of path) {
    if (typeof key === "number") {
      if (!Array.isArray(node)) return undefined;
    } else if (!isPlainObject(node)) return undefined;
    node = node[key];
  }
  return node;
}

function setIn(root, path, value) {
  let node = root;
  for (const [at, key] of path.slice(0, -1).entries()) {
    // A list item is stepped through, never created (locate refuses a missing one).
    if (typeof path[at + 1] !== "number" && !isPlainObject(node[key]))
      node[key] = {};
    node = node[key];
  }
  node[path.at(-1)] = value;
}

/** Deletes `path`, then every mapping it leaves empty (never the top level). */
function deleteIn(root, path) {
  for (let depth = path.length; depth > 0; depth -= 1) {
    const holder = valueIn(root, path.slice(0, depth - 1));
    if (!isPlainObject(holder)) return;
    delete holder[path[depth - 1]];
    if (depth === 1 || Object.keys(holder).length > 0) return;
  }
}

// ── The parsed document ────────────────────────────────────────────────────

/** The parsed text, or `null` when it has YAML errors or is no mapping. */
function load(text) {
  if (typeof text !== "string") return null;
  try {
    const doc = parseDocument(text);
    if (doc.errors.length > 0 || !isMap(doc.contents)) return null;
    return doc;
  } catch {
    return null;
  }
}

function plainOf(doc) {
  try {
    return doc.toJS();
  } catch {
    return undefined;
  }
}

const findPair = (map, key) =>
  map.items.find(
    (pair) => isScalar(pair.key) && String(pair.key.value) === key,
  );

/**
 * Follows `path` from the top level. Returns the deepest mapping reached (`map`), the pair and
 * node at the target when present, or `missing`, the index of the first absent key. A non-mapping
 * in the way is `blocked`. An alias or anchor on the way refuses.
 */
function locate(doc, path) {
  let map = doc.contents;
  let flow = Boolean(map.flow);
  const maps = [map];
  for (let index = 0; index < path.length; index += 1) {
    if (map.anchor) refuse(`an anchor (&${map.anchor}) on the way`);
    const pair = findPair(map, path[index]);
    if (!pair) return { map, maps, flow, missing: index };
    let node = pair.value;
    if (isAlias(node)) refuse("an alias on the way");
    if (node?.anchor) refuse(`an anchor (&${node.anchor}) on the way`);
    if (index === path.length - 1) return { map, maps, flow, pair, node };
    // DG-533: list indices after a key step into that list's items.
    while (typeof path[index + 1] === "number") {
      if (!isSeq(node)) return { map, maps, flow, blocked: index, node };
      flow = flow || Boolean(node.flow);
      const item = node.items[path[index + 1]];
      index += 1;
      if (item === undefined)
        reject(`${path.slice(0, index + 1).join(".")} does not exist`);
      if (isAlias(item)) refuse("an alias on the way");
      if (item?.anchor) refuse(`an anchor (&${item.anchor}) on the way`);
      if (index === path.length - 1) refuse("a whole list item");
      node = item;
    }
    if (!isMap(node)) return { map, maps, flow, blocked: index, node };
    map = node;
    flow = flow || Boolean(map.flow);
    maps.push(map);
  }
  return { map, maps, flow, node: map };
}

const singleLine = (text, node) =>
  !text.slice(node.range[0], node.range[1]).includes("\n");

/** The end of a pair's last character of content (a beside comment on its last line included). */
function pairEnd(text, pair) {
  const end = Math.max(pair.key.range[1], pair.value?.range?.[1] ?? 0);
  return trimEnd(text, pair.key.range[0], end);
}

function hasBlockScalar(node) {
  if (!node) return false;
  if (isScalar(node))
    return node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED";
  if (isMap(node) || isSeq(node))
    return node.items.some((item) =>
      isScalar(item) || isMap(item) || isSeq(item)
        ? hasBlockScalar(item)
        : hasBlockScalar(item.key) || hasBlockScalar(item.value),
    );
  return false;
}

function hasAnchor(node) {
  if (!node || typeof node !== "object") return false;
  if (node.anchor) return true;
  if (isMap(node) || isSeq(node))
    return node.items.some((item) =>
      isMap(item) || isSeq(item) || isScalar(item)
        ? hasAnchor(item)
        : hasAnchor(item.key) || hasAnchor(item.value),
    );
  return false;
}

/** The indent step of the first nested block mapping under `map`, or null. */
function indentStep(text, map) {
  for (const pair of map.items) {
    const child = pair.value;
    if (isMap(child) && !child.flow && child.items[0]) {
      const step =
        columnOf(text, child.items[0].key.range[0]) -
        columnOf(text, pair.key.range[0]);
      if (step > 0) return step;
    }
    if (isMap(child)) {
      const inner = indentStep(text, child);
      if (inner !== null) return inner;
    }
  }
  return null;
}

/** The text's indent step for created mappings (2 when it shows none). */
function stepOf(text, doc) {
  return indentStep(text, doc.contents) ?? 2;
}

// ── Edits on one mapping ───────────────────────────────────────────────────

/** Refuses a node whose bytes cannot be replaced as one scalar. */
function assertReplaceable(node) {
  if (!isScalar(node)) refuse("the target is not one value");
  if (node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED")
    refuse("a block scalar");
  if (node.tag) refuse("a tagged value");
  if (node.range[1] <= node.range[0]) refuse("an empty value");
}

/** Replace one scalar's bytes, keeping its quote style; `null` when it already holds `value`. */
function replaceScalar(text, node, value, flow) {
  assertReplaceable(node);
  if (node.value === value) return null;
  const [from, to] = node.range;
  return { from, to, insert: renderScalar(value, flow, quoteOf(node)) };
}

/**
 * The text of new keys `segments` (nested, the last holding `write`) inside `map`. A block
 * mapping gets lines at its key column; a flow mapping gets `key: …` entries.
 */
function entryText(segments, write, flow, column, step, eol) {
  const [first, ...rest] = segments;
  if (flow) {
    let value = renderWrite(write, true);
    for (const key of [...rest].reverse())
      value = `{ ${renderKey(key, true)}: ${value} }`;
    return `${renderKey(first, true)}: ${value}`;
  }
  if (rest.length === 0)
    return `${renderKey(first, false)}: ${renderWrite(write, false)}`;
  const lines = [`${renderKey(first, false)}:`];
  rest.forEach((key, index) => {
    const indent = " ".repeat(column + step * (index + 1));
    lines.push(
      index === rest.length - 1
        ? `${indent}${renderKey(key, false)}: ${renderWrite(write, false)}`
        : `${indent}${renderKey(key, false)}:`,
    );
  });
  return lines.join(eol);
}

/**
 * The edits that add `entries` (`[segments, write]`) to `map`, each placed before the first key
 * that comes later in `order`, else after the last key. Entries landing at one place keep their
 * order in one edit.
 */
function insertEdits(text, map, entries, order, step) {
  const eol = eolOf(text);
  const rank = (key) => (order ? order.indexOf(key) : -1);
  const placeOf = (key) => {
    const own = rank(key);
    if (own < 0) return null;
    return (
      map.items.find((pair) => {
        const other = rank(String(pair.key?.value));
        return other > own;
      }) ?? null
    );
  };
  if (map.flow) {
    if (!singleLine(text, map)) refuse("a flow mapping over several lines");
    if (map.items.length === 0) {
      const body = entries
        .map(([segments, write]) => entryText(segments, write, true))
        .join(", ");
      return [{ from: map.range[0], to: map.range[1], insert: `{ ${body} }` }];
    }
    const groups = new Map();
    for (const [segments, write] of entries) {
      const before = placeOf(segments[0]);
      const at = before ? before.key.range[0] : pairEnd(text, map.items.at(-1));
      const entry = entryText(segments, write, true);
      const list = groups.get(at) ?? { before: Boolean(before), parts: [] };
      list.parts.push(entry);
      groups.set(at, list);
    }
    return [...groups].map(([at, { before, parts }]) => ({
      from: at,
      to: at,
      insert: before
        ? parts.map((part) => `${part}, `).join("")
        : parts.map((part) => `, ${part}`).join(""),
    }));
  }
  const first = map.items[0];
  if (!first || !startsItsLine(text, first.key.range[0]))
    refuse("a mapping whose keys do not start their lines");
  const column = columnOf(text, first.key.range[0]);
  const top = lineStart(text, first.key.range[0]);
  const groups = new Map();
  for (const [segments, write] of entries) {
    const before = placeOf(segments[0]);
    let at;
    if (before) {
      if (!startsItsLine(text, before.key.range[0]))
        refuse("a key that does not start its line");
      // Above the comment lines that introduce the later key.
      at = lineStart(text, before.key.range[0]);
      while (at > top) {
        const previous = lineStart(text, at - 1);
        if (!isCommentLine(text.slice(previous, at))) break;
        at = previous;
      }
    } else {
      at = nextLine(text, pairEnd(text, map.items.at(-1)));
    }
    const line =
      " ".repeat(column) +
      entryText(segments, write, false, column, step, eol) +
      eol;
    groups.set(at, (groups.get(at) ?? "") + line);
  }
  return [...groups].map(([at, insert]) => ({
    from: at,
    to: at,
    insert:
      at === text.length && !text.endsWith("\n")
        ? eol + insert.slice(0, -eol.length)
        : insert,
  }));
}

/**
 * The edits that remove `pair` from `map`. A block entry loses its content lines (comment lines
 * inside it stay, unless it holds a block scalar whose lines may only look like comments); a flow
 * entry loses `key: value` and one comma.
 */
function removeEdits(text, map, pair) {
  if (hasAnchor(pair.value)) refuse("the entry defines an anchor");
  if (map.flow) {
    if (!singleLine(text, map)) refuse("a flow mapping over several lines");
    const end = pairEnd(text, pair);
    const start = pair.key.range[0];
    const after = /^\s*,\s*/.exec(text.slice(end, map.range[1]));
    if (after) return [{ from: start, to: end + after[0].length, insert: "" }];
    const before = /,\s*$/.exec(text.slice(map.range[0], start));
    return [
      {
        from: before ? map.range[0] + before.index : start,
        to: end,
        insert: "",
      },
    ];
  }
  if (!startsItsLine(text, pair.key.range[0]))
    refuse("a key that does not start its line");
  const from = lineStart(text, pair.key.range[0]);
  const to = nextLine(text, pairEnd(text, pair));
  if (hasBlockScalar(pair.value)) return [{ from, to, insert: "" }];
  const edits = [];
  for (let at = from; at < to;) {
    const end = nextLine(text, at);
    const line = text.slice(at, end);
    if (!isCommentLine(line) && line.trim() !== "")
      edits.push({ from: at, to: Math.min(end, to), insert: "" });
    at = end;
  }
  // One edit per run of removed lines.
  return edits.reduce((runs, edit) => {
    const last = runs.at(-1);
    if (last && last.to === edit.from) last.to = edit.to;
    else runs.push({ ...edit });
    return runs;
  }, []);
}

/**
 * Removes the entry at `path`, then each mapping that leaves empty up to (not including) the top
 * level: the highest such pair is removed whole.
 */
function removeAt(text, located, path) {
  const { maps, pair } = located;
  let depth = path.length - 1;
  while (depth > 0 && maps[depth].items.length === 1) depth -= 1;
  const holder = maps[depth];
  const target = findPair(holder, path[depth]);
  return removeEdits(text, holder, target ?? pair);
}

// ── Finishing ──────────────────────────────────────────────────────────────

/**
 * Applies `edits`, checks that the result parses to the old document with `mutate` applied, and
 * returns the result with its span. No edits: the input, unchanged.
 */
function finish(text, doc, edits, mutate, at = 0) {
  if (edits.length === 0) return { ok: true, text, span: { from: at, to: at } };
  const out = applyEdits(text, edits);
  if (out === null) return sourceOnly("overlapping edits");
  const after = load(out);
  if (!after) return sourceOnly("the splice would not parse");
  const expected = plainOf(doc);
  if (expected === undefined) return sourceOnly("the text has no plain value");
  mutate(expected);
  if (!sameValue(plainOf(after), expected))
    return sourceOnly("the splice would change more than its target");
  const from = Math.min(...edits.map((edit) => edit.from));
  const to = Math.max(...edits.map((edit) => edit.to));
  const delta = out.length - text.length;
  return { ok: true, text: out, span: { from, to: to + delta } };
}

/** The current value at `path` must equal `read` (`null`/`undefined` both mean absent). */
function snapshotHolds(doc, path, read, keys) {
  const current = valueIn(plainOf(doc), path);
  if (!keys) return sameValue(current ?? null, read ?? null);
  if (read === null || read === undefined || read === false)
    return sameValue(current ?? null, read ?? null);
  if (!isPlainObject(current) || !isPlainObject(read)) return false;
  return keys.every((key) => sameValue(current[key], read[key]));
}

function needsRead(op) {
  return op !== null && typeof op === "object" && "read" in op;
}

const isPath = (path) =>
  Array.isArray(path) &&
  typeof path[0] === "string" &&
  path.every(
    (key) =>
      (typeof key === "string" && key !== "") ||
      (Number.isInteger(key) && key >= 0),
  );

const isWritable = (value) =>
  typeof value === "string" ||
  typeof value === "boolean" ||
  (typeof value === "number" && Number.isFinite(value));

/**
 * The order for keys created in the mapping at `holder` (a path): top-level groups, layout keys,
 * rectangle keys, scheme keys.
 */
function orderFor(doc, holder) {
  if (holder.length === 0)
    return findPair(doc.contents, "template") ? STORY_ORDER : THEME_ORDER;
  if (holder.length === 2 && holder[0] === "layouts") return LAYOUT_ORDER;
  const last = holder.at(-1);
  if (
    last === "at" ||
    (holder[0] === "fixed" && holder.length === 2) ||
    (holder[0] === "layouts" && holder[2] === "fixed" && holder.length === 4)
  )
    return RECT_KEYS;
  if (THEME_ROLE_GROUPS.includes(holder[0]) && holder.length === 2)
    return SCHEMES;
  if (holder[0] === "fonts" && holder.length === 1) return THEME_FONT_SLOTS;
  if (holder[0] === "logos" && holder.length === 1) return THEME_LOGO_SLOTS;
  return undefined;
}

/**
 * The edits that write `write` at `path`: one scalar, the keys of a mapping, or new keys in the
 * deepest existing mapping (not above `minDepth` keys from the top).
 */
function writeEdits(text, doc, path, write, minDepth) {
  const located = locate(doc, path);
  if (located.blocked !== undefined)
    refuse(`${path.slice(0, located.blocked + 1).join(".")} is not a mapping`);
  if (located.missing !== undefined) {
    if (
      located.missing < minDepth ||
      path.slice(located.missing).some((key) => typeof key === "number")
    )
      reject(`${path.slice(0, located.missing + 1).join(".")} does not exist`);
    const holder = path.slice(0, located.missing);
    return insertEdits(
      text,
      located.map,
      [[path.slice(located.missing), write]],
      orderFor(doc, holder),
      stepOf(text, doc),
    );
  }
  const { node } = located;
  if ("scalar" in write) {
    const edit = replaceScalar(text, node, write.scalar, located.flow);
    return edit ? [edit] : [];
  }
  if (!isMap(node)) refuse("the target is not a mapping");
  if (node.anchor) refuse("an anchored mapping");
  const flow = located.flow || Boolean(node.flow);
  const edits = [];
  const added = [];
  for (const [key, value] of write.entries) {
    const pair = findPair(node, key);
    if (!pair) {
      added.push([[key], scalarWrite(value)]);
      continue;
    }
    if (isAlias(pair.value)) refuse("an alias");
    const edit = replaceScalar(text, pair.value, value, flow);
    if (edit) edits.push(edit);
  }
  if (added.length > 0)
    edits.push(
      ...insertEdits(text, node, added, orderFor(doc, path), stepOf(text, doc)),
    );
  return edits;
}

/** Where a no-op points: the target's start, else 0. */
function anchorAt(doc, path) {
  try {
    const located = locate(doc, path);
    return located.node?.range?.[0] ?? located.pair?.key?.range?.[0] ?? 0;
  } catch {
    return 0;
  }
}

// ── Generic ────────────────────────────────────────────────────────────────

/** The parsed value at `path`; `undefined` when absent. `{ ok: false }` when the text is broken. */
export function readAt(text, path) {
  const doc = load(text);
  if (!doc || !Array.isArray(path)) return invalid("the text does not parse");
  return { ok: true, value: valueIn(plainOf(doc), path) };
}

/** Sets one scalar at `path`, adding its key (and missing mappings) when absent. */
export function setScalar(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  const { path, value, read } = op;
  if (!isPath(path) || !isWritable(value)) return invalid("bad arguments");
  const doc = load(text);
  if (!doc) return invalid("the text does not parse");
  return guarded(() => {
    if (!snapshotHolds(doc, path, read)) return fail("changed");
    const edits = writeEdits(text, doc, path, scalarWrite(value), 0);
    return finish(
      text,
      doc,
      edits,
      (plain) => setIn(plain, path, value),
      anchorAt(doc, path),
    );
  });
}

/** Removes the entry at `path` (and each mapping left empty, never the top level). */
export function removeEntry(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  const { path, read } = op;
  if (!isPath(path) || path.some((key) => typeof key === "number"))
    return invalid("bad arguments");
  const doc = load(text);
  if (!doc) return invalid("the text does not parse");
  return guarded(() => {
    if (!snapshotHolds(doc, path, read)) return fail("changed");
    const located = locate(doc, path);
    if (located.blocked !== undefined || located.missing !== undefined)
      return finish(text, doc, [], () => {});
    const edits = removeAt(text, located, path);
    return finish(text, doc, edits, (plain) => deleteIn(plain, path));
  });
}

// ── Theme roles ────────────────────────────────────────────────────────────

const isScheme = (scheme) => scheme === "both" || SCHEMES.includes(scheme);

/** The `{ light, dark }` of a role node's parsed value, or null when it is no role value. */
function schemesOf(value) {
  if (typeof value === "string") return { light: value, dark: value };
  if (!isPlainObject(value)) return null;
  if (Object.keys(value).some((key) => !SCHEMES.includes(key))) return null;
  return { light: value.light, dark: value.dark };
}

/** Set one theme role for one scheme or both (rules in the module comment). */
export function setThemeRole(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  const { group, role, scheme, value, read } = op;
  if (
    !THEME_ROLE_GROUPS.includes(group) ||
    typeof role !== "string" ||
    role === "" ||
    !isScheme(scheme) ||
    typeof value !== "string" ||
    value === ""
  )
    return invalid("bad arguments");
  const doc = load(text);
  if (!doc) return invalid("the text does not parse");
  const path = [group, role];
  return guarded(() => {
    if (!snapshotHolds(doc, path, read)) return fail("changed");
    const located = locate(doc, path);
    if (located.blocked !== undefined)
      refuse(`${group} is not a mapping of roles`);
    const at = anchorAt(doc, path);
    // Absent: one new key line (or entry) in the group.
    if (located.missing !== undefined) {
      const write =
        scheme === "both" ? scalarWrite(value) : mapWrite([[scheme, value]]);
      const edits = writeEdits(text, doc, path, write, 0);
      return finish(text, doc, edits, (plain) =>
        setIn(plain, path, writeValue(write)),
      );
    }
    const { node } = located;
    const current = schemesOf(valueIn(plainOf(doc), path));
    if (!current) refuse("the role holds no colour value");
    const next = {
      light: scheme === "dark" ? current.light : value,
      dark: scheme === "light" ? current.dark : value,
    };
    if (next.light === current.light && next.dark === current.dark)
      return finish(text, doc, [], () => {}, at);
    // A bare value.
    if (isScalar(node)) {
      if (scheme === "both") {
        const edit = replaceScalar(text, node, value, located.flow);
        return finish(
          text,
          doc,
          edit ? [edit] : [],
          (plain) => setIn(plain, path, value),
          at,
        );
      }
      // One scheme: the bare value becomes a pair on its line.
      assertReplaceable(node);
      const quote = quoteOf(node);
      const pair = SCHEMES.map(
        (key) => `${key}: ${renderScalar(next[key], true, quote)}`,
      ).join(", ");
      const edit = {
        from: node.range[0],
        to: node.range[1],
        insert: `{ ${pair} }`,
      };
      return finish(text, doc, [edit], (plain) => setIn(plain, path, next), at);
    }
    if (!isMap(node)) refuse("the role holds no colour value");
    // A one-line pair set for both schemes becomes one bare value.
    if (scheme === "both" && node.flow && singleLine(text, node)) {
      const first = node.items.find((item) => isScalar(item.value));
      const quote = first ? quoteOf(first.value) : "";
      const edit = {
        from: node.range[0],
        to: node.range[1],
        insert: renderScalar(value, located.flow, quote),
      };
      return finish(
        text,
        doc,
        [edit],
        (plain) => setIn(plain, path, value),
        at,
      );
    }
    const entries = SCHEMES.filter(
      (key) => scheme === "both" || key === scheme,
    ).map((key) => [key, value]);
    const edits = writeEdits(text, doc, path, mapWrite(entries), 0);
    return finish(
      text,
      doc,
      edits,
      (plain) => {
        const own = valueIn(plain, path);
        for (const [key, entry] of entries) own[key] = entry;
      },
      at,
    );
  });
}

/** Reset one theme role for one scheme or both to its parent (rules in the module comment). */
export function resetThemeRole(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  const { group, role, scheme, read } = op;
  if (
    !THEME_ROLE_GROUPS.includes(group) ||
    typeof role !== "string" ||
    role === "" ||
    !isScheme(scheme)
  )
    return invalid("bad arguments");
  const doc = load(text);
  if (!doc) return invalid("the text does not parse");
  const path = [group, role];
  return guarded(() => {
    if (!snapshotHolds(doc, path, read)) return fail("changed");
    const located = locate(doc, path);
    if (located.blocked !== undefined || located.missing !== undefined)
      return finish(text, doc, [], () => {});
    const { node } = located;
    const at = anchorAt(doc, path);
    const plainValue = valueIn(plainOf(doc), path);
    const current = schemesOf(plainValue);
    if (!current) refuse("the role holds no colour value");
    const removeRole = () =>
      finish(text, doc, removeAt(text, located, path), (plain) =>
        deleteIn(plain, path),
      );
    if (scheme === "both") return removeRole();
    const other = scheme === "light" ? "dark" : "light";
    if (isScalar(node)) {
      assertReplaceable(node);
      const edit = {
        from: node.range[0],
        to: node.range[1],
        insert: `{ ${other}: ${renderScalar(current[other], true, quoteOf(node))} }`,
      };
      return finish(
        text,
        doc,
        [edit],
        (plain) => setIn(plain, path, { [other]: current[other] }),
        at,
      );
    }
    if (!isMap(node)) refuse("the role holds no colour value");
    const own = findPair(node, scheme);
    if (!own) return finish(text, doc, [], () => {}, at);
    if (node.items.length === 1) return removeRole();
    const edits = removeEdits(text, node, own);
    return finish(text, doc, edits, (plain) =>
      deleteIn(plain, [...path, scheme]),
    );
  });
}

// ── Theme fonts and logos, story design tokens and fonts ───────────────────

function slotWriter(prefix, slots) {
  return {
    set(text, op) {
      if (!needsRead(op)) return invalid("no read snapshot");
      if (!slots.includes(op.slot)) return invalid("bad slot");
      if (typeof op.value !== "string" || op.value === "")
        return invalid("bad value");
      return setScalar(text, {
        path: [...prefix, op.slot],
        value: op.value,
        read: op.read,
      });
    },
    reset(text, op) {
      if (!needsRead(op)) return invalid("no read snapshot");
      if (!slots.includes(op.slot)) return invalid("bad slot");
      return removeEntry(text, { path: [...prefix, op.slot], read: op.read });
    },
  };
}

const themeFonts = slotWriter(["fonts"], THEME_FONT_SLOTS);
const themeLogos = slotWriter(["logos"], THEME_LOGO_SLOTS);

/** `fonts.<slot>` of a theme, `slot` `display` or `body`. */
export const setThemeFont = themeFonts.set;
export const resetThemeFont = themeFonts.reset;
/** `logos.<slot>` of a theme, `slot` `primary` or `inverse`; the value is an artwork key. */
export const setThemeLogo = themeLogos.set;
export const resetThemeLogo = themeLogos.reset;

const isRoleName = (role) => typeof role === "string" && role !== "";

/** `tokens.<role>` of a story design. */
export function setStoryToken(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  if (!isRoleName(op.role) || typeof op.value !== "string" || op.value === "")
    return invalid("bad arguments");
  return setScalar(text, {
    path: ["tokens", op.role],
    value: op.value,
    read: op.read,
  });
}

export function resetStoryToken(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  if (!isRoleName(op.role)) return invalid("bad arguments");
  return removeEntry(text, { path: ["tokens", op.role], read: op.read });
}

const storyFontPath = (key) =>
  key === "family"
    ? ["fonts", "family"]
    : STORY_FONT_WEIGHTS.includes(key)
      ? ["fonts", "weights", key]
      : null;

/** `fonts.family` (a string) or `fonts.weights.<key>` (a number) of a story design. */
export function setStoryFont(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  const path = storyFontPath(op.key);
  const kind = op.key === "family" ? "string" : "number";
  if (!path || typeof op.value !== kind || op.value === "")
    return invalid("bad arguments");
  return setScalar(text, { path, value: op.value, read: op.read });
}

export function resetStoryFont(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  const path = storyFontPath(op.key);
  if (!path) return invalid("bad arguments");
  return removeEntry(text, { path, read: op.read });
}

// ── Story design rectangles ────────────────────────────────────────────────

/** The path of a rectangle target, or `null` when `target` names none. */
export function rectPath(target) {
  if (!target || typeof target !== "object") return null;
  const { zone, layout, region } = target;
  const name = (value) => typeof value === "string" && value !== "";
  if (name(layout) && name(region) && zone === undefined)
    return ["layouts", layout, "regions", region, "at"];
  if (name(layout) && name(zone) && region === undefined)
    return ["layouts", layout, "fixed", zone];
  if (name(zone) && layout === undefined && region === undefined)
    return ["fixed", zone];
  return null;
}

/** Sets the given `x y w h` of one rectangle (rules in the module comment). */
export function setRect(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  const { target, rect, read } = op;
  const path = rectPath(target);
  if (!path || !isPlainObject(rect)) return invalid("bad arguments");
  const keys = Object.keys(rect);
  if (
    keys.length === 0 ||
    keys.some(
      (key) =>
        !RECT_KEYS.includes(key) ||
        typeof rect[key] !== "number" ||
        !Number.isFinite(rect[key]),
    )
  )
    return invalid("bad rectangle");
  const doc = load(text);
  if (!doc) return invalid("the text does not parse");
  const entries = RECT_KEYS.filter((key) => key in rect).map((key) => [
    key,
    rect[key],
  ]);
  const checked = RECT_KEYS.filter(
    (key) => key in rect || (isPlainObject(read) && key in read),
  );
  return guarded(() => {
    if (!snapshotHolds(doc, path, read, checked)) return fail("changed");
    // The master zone, the layout and the region must exist; an override or `at` may be added.
    const minDepth = path[0] === "fixed" ? 2 : path[2] === "fixed" ? 2 : 4;
    const current = valueIn(plainOf(doc), path);
    if (current !== undefined && !isPlainObject(current))
      refuse("the zone is hidden or holds no rectangle");
    const edits = writeEdits(text, doc, path, mapWrite(entries), minDepth);
    return finish(
      text,
      doc,
      edits,
      (plain) => {
        if (!isPlainObject(valueIn(plain, path))) setIn(plain, path, {});
        const own = valueIn(plain, path);
        for (const [key, value] of entries) own[key] = value;
      },
      anchorAt(doc, path),
    );
  });
}

// ── Duplicate layout ───────────────────────────────────────────────────────

/** `<name>-copy`, then `-copy-2`, …: `copyName` of src/design/design-model.ts. */
export function layoutCopyName(existing, name) {
  const taken = new Set(existing);
  const base = `${name}-copy`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1)
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Inserts a byte copy of a layout's block after it, only its key renamed. */
export function duplicateLayout(text, op) {
  if (!needsRead(op)) return invalid("no read snapshot");
  const { layout, read } = op;
  if (typeof layout !== "string" || layout === "")
    return invalid("bad arguments");
  const doc = load(text);
  if (!doc) return invalid("the text does not parse");
  const path = ["layouts", layout];
  return guarded(() => {
    const layouts = findPair(doc.contents, "layouts")?.value;
    if (!isMap(layouts)) reject("no layouts");
    if (layouts.anchor) refuse("anchored layouts");
    if (layouts.flow) refuse("layouts written as a flow mapping");
    const pair = findPair(layouts, layout);
    if (!pair) reject(`no layout ${layout}`);
    if (!snapshotHolds(doc, path, read)) return fail("changed");
    if (isAlias(pair.value)) refuse("the layout is an alias");
    if (hasAnchor(pair.value) || pair.key.anchor)
      refuse("the layout defines an anchor");
    if (!isScalar(pair.key) || !startsItsLine(text, pair.key.range[0]))
      refuse("a layout key that does not start its line");
    const name = layoutCopyName(
      layouts.items.map((item) => String(item.key?.value)),
      layout,
    );
    const from = lineStart(text, pair.key.range[0]);
    const to = nextLine(text, pairEnd(text, pair));
    const block = text.slice(from, to);
    const keyAt = pair.key.range[0] - from;
    const keyEnd = pair.key.range[1] - from;
    const copy =
      block.slice(0, keyAt) + renderKey(name, false) + block.slice(keyEnd);
    // At the end of a text without a final newline the copy starts a new line.
    const lead = to === text.length && !text.endsWith("\n") ? eolOf(text) : "";
    const result = finish(
      text,
      doc,
      [{ from: to, to, insert: lead + copy }],
      (plain) => {
        plain.layouts[name] = structuredClone(plain.layouts[layout]);
      },
    );
    return result.ok ? { ...result, name } : result;
  });
}
