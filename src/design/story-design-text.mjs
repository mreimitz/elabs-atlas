/**
 * DG-327 step 3: what the story design editor needs to know about a draft's real text before it
 * writes into it through the span splices (`src/spec/design-splice.mjs`).
 *
 * - `storyTextFacts(text)` reads the text once per change: its plain value (what the editor
 *   takes its `read` snapshots from), and which rectangles, layouts and parts the text shares
 *   through a YAML anchor or alias. A splice refuses those (`"source-only"`: an edit there would
 *   change every place that refers to it), so the editor draws them locked, names the layouts
 *   they are shared with, and offers the Source instead of a move that would be refused.
 * - `rectPlan` turns a rectangle the editor drew and the place it was moved to into one
 *   `setRect` operation: only the keys that changed, with the snapshot of what the editor read
 *   at the target (`null` for an absent override, `false` for a hidden part).
 * - `resetPlan` is the `removeEntry` operations that drop a layout's own place for a master part
 *   (its override's `x y w h`; the override's other keys, a logo's variant say, stay).
 * - `sourcePlace` is the line and column of a path in the text, for "Change it in Source".
 *
 * Pure and React free: node tests import it directly.
 */
import {
  isAlias,
  isMap,
  isPair,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
} from "yaml";
import { rectPath } from "../spec/design-splice.mjs";

export const RECT_KEYS = Object.freeze(["x", "y", "w", "h"]);

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const findPair = (map, key) =>
  isMap(map)
    ? map.items.find(
        (pair) => isScalar(pair.key) && String(pair.key.value) === key,
      )
    : undefined;

/** The value at `path` of a plain value; `undefined` when absent. */
export function valueAt(plain, path) {
  let value = plain;
  for (const key of path) {
    if (!isPlainObject(value) || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

/** The key the editor and `storyTextFacts().shared` name a rectangle target by. */
export function rectKey(target) {
  if (target.region !== undefined)
    return `${target.layout}/region/${target.region}`;
  if (target.layout !== undefined)
    return `${target.layout}/fixed/${target.zone}`;
  return `master/${target.zone}`;
}

/** Calls `visit(node)` on a node and everything under it, keys included. */
function walk(node, visit) {
  if (!node) return;
  visit(node);
  if (isMap(node) || isSeq(node))
    for (const item of node.items) {
      if (isPair(item)) {
        walk(item.key, visit);
        walk(item.value, visit);
      } else walk(item, visit);
    }
}

/** The anchor names a node defines or refers to, itself and under it. */
function namesUnder(node) {
  const names = new Set();
  walk(node, (entry) => {
    if (entry.anchor) names.add(entry.anchor);
    if (isAlias(entry)) names.add(entry.source);
  });
  return names;
}

/**
 * The anchor names on the way to `path` from the top: each mapping passed, the node at the
 * target and, for a mapping there, its values (an `at` with an anchored number). Stops at an
 * alias (everything under it is shared) or where the path leaves the text.
 */
function namesOnPath(doc, path) {
  const names = new Set();
  let node = doc.contents;
  for (const key of path) {
    if (node?.anchor) names.add(node.anchor);
    const pair = findPair(node, key);
    if (!pair) return names;
    if (pair.key?.anchor) names.add(pair.key.anchor);
    node = pair.value;
    if (isAlias(node)) {
      names.add(node.source);
      return names;
    }
  }
  if (node?.anchor) names.add(node.anchor);
  if (isMap(node))
    for (const pair of node.items) {
      if (isAlias(pair.value)) names.add(pair.value.source);
      else if (pair.value?.anchor) names.add(pair.value.anchor);
    }
  return names;
}

/**
 * The facts of a story design text, or `null` when it does not parse (the editor then changes
 * nothing and says so).
 *
 * `shared[rectKey(target)]` is `{ anchor, layouts }` for a rectangle the text shares: the anchor
 * name and the other layouts that hold it (`"master"` for the master's parts). `copyBlocked`
 * likewise for a layout whose block defines or uses an anchor (Duplicate layout refuses it).
 */
export function storyTextFacts(text) {
  if (typeof text !== "string") return null;
  let doc;
  try {
    doc = parseDocument(text);
  } catch {
    return null;
  }
  if (doc.errors.length > 0 || !isMap(doc.contents)) return null;
  let plain;
  try {
    plain = doc.toJS({ maxAliasCount: 10000 });
  } catch {
    return null;
  }
  if (!isPlainObject(plain)) return null;

  // Who holds each anchor: the master (`fixed`), a layout, or something else (`null`).
  const holders = new Map();
  const hold = (names, owner) => {
    for (const name of names) {
      if (!holders.has(name)) holders.set(name, new Set());
      holders.get(name).add(owner);
    }
  };
  const layoutsNode = findPair(doc.contents, "layouts")?.value;
  for (const pair of doc.contents.items) {
    const key = isScalar(pair.key) ? String(pair.key.value) : null;
    if (key === "layouts" && isMap(pair.value)) {
      if (pair.value.anchor) hold([pair.value.anchor], null);
      for (const layout of pair.value.items) {
        const name = isScalar(layout.key) ? String(layout.key.value) : null;
        hold(namesUnder(layout.key), name);
        hold(namesUnder(layout.value), name);
      }
    } else hold(namesUnder(pair.value), key === "fixed" ? "master" : null);
  }

  const shareOf = (names, self) => {
    const [anchor] = names;
    if (anchor === undefined) return undefined;
    const layouts = new Set();
    for (const name of names)
      for (const owner of holders.get(name) ?? [])
        if (owner !== null && owner !== self) layouts.add(owner);
    return { anchor, layouts: [...layouts] };
  };

  const shared = {};
  const mark = (target, self) => {
    const share = shareOf(namesOnPath(doc, rectPath(target)), self);
    if (share) shared[rectKey(target)] = share;
  };
  const master = isPlainObject(plain.fixed) ? Object.keys(plain.fixed) : [];
  for (const zone of master) mark({ zone }, "master");
  const layouts = isPlainObject(plain.layouts) ? plain.layouts : {};
  const copyBlocked = {};
  for (const [name, layout] of Object.entries(layouts)) {
    for (const zone of master) mark({ layout: name, zone }, name);
    const regions = isPlainObject(layout?.regions) ? layout.regions : {};
    for (const region of Object.keys(regions))
      mark({ layout: name, region }, name);
    const pair = findPair(layoutsNode, name);
    const names = new Set([
      ...(layoutsNode?.anchor ? [layoutsNode.anchor] : []),
      ...namesUnder(pair?.key),
      ...namesUnder(pair?.value),
    ]);
    const share = shareOf(names, name);
    if (share) copyBlocked[name] = share;
  }
  return { plain, shared, copyBlocked };
}

const pick = (value, keys) => {
  const out = {};
  for (const key of keys)
    if (isPlainObject(value) && Object.hasOwn(value, key))
      out[key] = value[key];
  return out;
};

/**
 * One `setRect` operation for a rectangle drawn at `drawn` and moved to `next`: only the keys
 * that changed, and the snapshot of the target as the text the editor drew held it. `null`
 * when nothing changed.
 */
export function rectPlan(plain, target, next, drawn) {
  const keys = RECT_KEYS.filter((key) => next[key] !== drawn[key]);
  if (keys.length === 0) return null;
  const current = valueAt(plain, rectPath(target));
  const read =
    current === undefined || current === null
      ? null
      : current === false
        ? false
        : isPlainObject(current)
          ? pick(current, RECT_KEYS)
          : current;
  return { target, rect: pick(next, keys), read };
}

/**
 * Whether a layout places a master part itself (its override holds a place), and so may reset
 * it to the master's.
 */
export function placesOwn(plain, layout, zone) {
  const own = valueAt(plain, ["layouts", layout, "fixed", zone]);
  return isPlainObject(own) && RECT_KEYS.some((key) => Object.hasOwn(own, key));
}

/**
 * The `removeEntry` operations that give a master part its master place again on `layout`:
 * the whole override when it holds nothing but a place, else each of its place keys. Empty
 * when the layout places nothing of its own.
 */
export function resetPlan(plain, layout, zone) {
  const path = ["layouts", layout, "fixed", zone];
  const own = valueAt(plain, path);
  if (!placesOwn(plain, layout, zone)) return [];
  if (Object.keys(own).every((key) => RECT_KEYS.includes(key)))
    return [{ path, read: own }];
  return RECT_KEYS.filter((key) => Object.hasOwn(own, key)).map((key) => ({
    path: [...path, key],
    read: own[key],
  }));
}

/** The master parts a layout hides (`fixed.<zone>: false`), in the text's order. */
export function hiddenParts(plain, layout) {
  const fixed = valueAt(plain, ["layouts", layout, "fixed"]);
  return isPlainObject(fixed)
    ? Object.keys(fixed).filter((zone) => fixed[zone] === false)
    : [];
}

/**
 * Where `path` is written in the text, 1-based `{ line, col }`: its key, else the deepest key
 * on the way that exists, else the first line.
 */
export function sourcePlace(text, path) {
  const lines = new LineCounter();
  let doc;
  try {
    doc = parseDocument(text, { lineCounter: lines });
  } catch {
    return { line: 1, col: 1 };
  }
  let node = doc.contents;
  let at = null;
  for (const key of path) {
    const pair = findPair(node, key);
    if (!pair) break;
    at = pair.key?.range?.[0] ?? at;
    node = pair.value;
    if (isAlias(node)) break;
  }
  if (at === null) return { line: 1, col: 1 };
  const place = lines.linePos(at);
  return { line: place.line, col: place.col };
}
