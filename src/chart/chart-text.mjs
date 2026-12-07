/**
 * DG-555: the text of an edited chart, written into the text it came from. `serializeChart`
 * writes a chart afresh, so its comments, its key order and its quoting would be lost on the
 * first edit. `editChartText` changes only what the edit changed: a value set in place keeps the
 * comment beside it, a key the edit removed goes with its line, a new key is added at the end of
 * its map, and a list keeps its items (and their comments) up to the length it now has. In a list
 * whose items have IDs (parts, marks, steps) an item is known by its ID, so one that moves takes
 * its comments with it.
 *
 * The result is checked: it must read back as the edited chart. When it does not (an anchor, a
 * merge key, a text that is not a chart), the fresh text of `serializeChart` is the answer, so the
 * chart is always right and the text is kept wherever that is safe. React free; the editor and
 * its tests call it.
 */
import {
  isAlias,
  isCollection,
  isMap,
  isScalar,
  isSeq,
  parse,
  parseDocument,
  Scalar,
} from "yaml";
import { loadChart, serializeChart } from "../spec/chart-source.mjs";

/** Two plain values (JSON data written in the same key order) are the same. */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The chart as the plain data its fresh text holds (key order and all). */
const plainOf = (chart) => parseDocument(serializeChart(chart)).toJS();

/** A key node's own name. */
const keyName = (pair) =>
  isScalar(pair.key) ? String(pair.key.value) : undefined;

/** A new node for `value`, in the style of the list it joins (rows are flow lists). */
function freshNode(document, value, like) {
  const node = document.createNode(value, { aliasDuplicateObjects: false });
  if (like && isCollection(like) && isCollection(node)) node.flow = like.flow;
  return node;
}

/** A replacement node keeps the comments and the blank line of the node it replaces. */
function replaced(document, old, value) {
  const node = freshNode(document, value, old);
  // One value that becomes a list of values stays on its line: `y: cost`, `y: [cost, gain]`.
  if (isScalar(old) && isSeq(node) && node.items.every(isScalar))
    node.flow = true;
  if (old && typeof old === "object") {
    if (old.commentBefore) node.commentBefore = old.commentBefore;
    if (old.comment) node.comment = old.comment;
    if (old.spaceBefore) node.spaceBefore = old.spaceBefore;
  }
  return node;
}

/**
 * For a list whose items all have an ID: which item of the text each item of `after` was, -1 for
 * a new one. Null when the items stay in their places, or have no IDs to go by.
 */
function listOrder(node, after) {
  const ids = node.items.map((item) => (isMap(item) ? item.get("id") : null));
  const known = (id) => typeof id === "string" && id !== "";
  if (!ids.every(known) || new Set(ids).size !== ids.length) return null;
  if (!after.every((item) => isPlainObject(item) && known(item.id)))
    return null;
  const from = after.map((item) => ids.indexOf(item.id));
  const inPlace =
    from.length === ids.length &&
    from.every(
      (was, at) =>
        was === at || (was < 0 && !after.some((item) => item.id === ids[at])),
    );
  return inPlace ? null : from;
}

/**
 * `node` (the text's) brought to `after`, where `before` was the chart's value at the same
 * place before the edit. The node returned is `node` itself, changed in place, whenever it can
 * be; it is new only where its shape changes. `flow` says the node sits inside a flow list or
 * map (`[a, b]`), where a comma ends a plain value.
 */
function merge(document, node, before, after, edits, flow = false) {
  if (isAlias(node)) throw new Error("alias");
  const inner = flow || (isCollection(node) && Boolean(node.flow));
  if (isPlainObject(after) && isMap(node)) {
    const seen = new Set();
    for (const pair of [...node.items]) {
      const key = keyName(pair);
      if (key === undefined) throw new Error("key");
      seen.add(key);
      if (key in after) {
        pair.value = merge(
          document,
          pair.value,
          isPlainObject(before) ? before[key] : undefined,
          after[key],
          edits,
          inner,
        );
        continue;
      }
      // Gone from the chart: the edit removed it. A key the old chart did not write either
      // (`unit: null`) says nothing the chart holds; it stays as typed.
      if (isPlainObject(before) && key in before) {
        node.delete(pair.key);
        edits.shaped = true;
      }
    }
    for (const [key, value] of Object.entries(after)) {
      if (seen.has(key)) continue;
      // Not in the text but the same in both charts: a default the text leaves out.
      if (isPlainObject(before) && same(before[key], value)) continue;
      node.set(document.createNode(key), freshNode(document, value));
      edits.shaped = true;
    }
    return node;
  }
  if (Array.isArray(after) && isSeq(node)) {
    const like = node.items[0];
    const from = listOrder(node, after);
    if (from) {
      const was = [...node.items];
      node.items = after.map((value, at) =>
        from[at] < 0
          ? freshNode(document, value, like)
          : merge(
              document,
              was[from[at]],
              Array.isArray(before) ? before[from[at]] : undefined,
              value,
              edits,
              inner,
            ),
      );
      edits.shaped = true;
      return node;
    }
    after.forEach((value, at) => {
      node.items[at] =
        at < node.items.length
          ? merge(
              document,
              node.items[at],
              Array.isArray(before) ? before[at] : undefined,
              value,
              edits,
              inner,
            )
          : freshNode(document, value, like);
    });
    if (node.items.length !== after.length) edits.shaped = true;
    node.items.length = after.length;
    return node;
  }
  if (!Array.isArray(after) && !isPlainObject(after) && isScalar(node)) {
    if (node.value !== after) {
      edits.values.push({
        range: node.range,
        type: node.type,
        value: after,
        flow,
      });
      node.value = after;
    }
    return node;
  }
  edits.shaped = true;
  return replaced(document, node, after);
}

/**
 * Whether `source` reads as `value` as a map's value and, when it sits inside a flow list or
 * map, as a flow item too (where a comma would end it).
 */
function readsAs(source, value, flow) {
  try {
    return (
      same(parse(`k: ${source}`), { k: value }) &&
      (!flow || same(parse(`[${source}]`), [value]))
    );
  } catch {
    return false;
  }
}

/** One scalar's new source, in its old quoting where that can hold it. */
function scalarSource(value, type, flow) {
  if (typeof value !== "string") return String(value);
  if (type === Scalar.QUOTE_SINGLE) {
    const single = `'${value.replace(/'/g, "''")}'`;
    if (!value.includes("\n") && readsAs(single, value, flow)) return single;
  }
  if (type === Scalar.PLAIN && readsAs(value, value, flow)) return value;
  return JSON.stringify(value);
}

/**
 * Only values changed: each is written over its own place in the text, so every other byte
 * (comments, padding, quoting, blank lines) stays as typed.
 */
function spliced(text, values) {
  let out = text;
  const sorted = [...values].sort((a, b) => b.range[0] - a.range[0]);
  for (const { range, type, value, flow } of sorted) {
    if (!range) return null;
    out =
      out.slice(0, range[0]) +
      scalarSource(value, type, flow) +
      out.slice(range[1]);
  }
  return out;
}

/** Whether most flow lists of the text are written `[ a, b ]` rather than `[a, b]`. */
function padded(text) {
  const open = text.match(/[[{](?=\S)(?![\]}])/g)?.length ?? 0;
  const spaced = text.match(/[[{] (?=\S)/g)?.length ?? 0;
  return spaced > open;
}

/** A line with the writer's spacing taken out: inside flow brackets and before a comment. */
const spacing = (line) =>
  line
    .replace(/([[{])\s+/g, "$1")
    .replace(/\s+([\]}])/g, "$1")
    .replace(/\s+#/g, " #")
    .trimEnd();

/** Each written line whose content a typed line holds, spaced as it was typed. */
function restoreLines(text, written) {
  const typed = new Map();
  for (const line of text.split("\n")) {
    const key = spacing(line);
    if (!typed.has(key)) typed.set(key, line);
  }
  return written
    .split("\n")
    .map((line) => typed.get(spacing(line)) ?? line)
    .join("\n");
}

/** `out` reads back as the chart whose fresh text is `fresh`. */
function readsBack(out, fresh) {
  const back = loadChart(out);
  return back.chart !== null && serializeChart(back.chart) === fresh;
}

/**
 * The text of `after`, written into `text` (the text of `before`). Returns the fresh text of
 * `serializeChart(after)` when the text cannot be kept.
 */
export function editChartText(text, before, after) {
  const fresh = serializeChart(after);
  try {
    const document = parseDocument(text, { uniqueKeys: true });
    if (document.errors.length > 0 || !isMap(document.contents)) return fresh;
    const edits = { values: [], shaped: false };
    document.contents = merge(
      document,
      document.contents,
      plainOf(before),
      parseDocument(fresh).toJS(),
      edits,
    );
    if (!edits.shaped) {
      const out = spliced(text, edits.values);
      if (out !== null && readsBack(out, fresh)) return out;
    }
    // A key, an item or a shape changed: the text is written again from its own tree, which
    // keeps its comments and order. Each line that only the writer's spacing changed is then
    // given back as typed.
    const written = document.toString({
      lineWidth: 0,
      flowCollectionPadding: padded(text),
    });
    const out = restoreLines(text, written);
    if (readsBack(out, fresh)) return out;
    return readsBack(written, fresh) ? written : fresh;
  } catch {
    return fresh;
  }
}
