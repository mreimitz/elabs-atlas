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
 * chart is always right and the text is kept wherever that is safe.
 *
 * A chart may hold thousands of rows, and reading them costs far more than everything else. When
 * the caller has just read the chart from the text and the edit left the data alone, the `data`
 * block is taken out before the text is parsed and put back byte for byte (`withoutData`).
 * React free; the editor and the server's chart operations call it.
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
import {
  chartSource,
  normalizeChart,
  parseChart,
  serializeChart,
  validateChart,
} from "../spec/chart-source.mjs";

/** Two plain values (JSON data written in the same key order) are the same. */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The chart as the plain data its fresh text holds (key order and all). */
const plainOf = (chart) => JSON.parse(JSON.stringify(chartSource(chart)));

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

/** What stands in for the data while the rest of the text is edited. */
const STAND_IN = "chart-data";
const STAND_IN_LINE = `data: ${STAND_IN}`;

/**
 * `text` with its `data` block replaced by one short line, and the block: `{ text, block }`. The
 * block is the line `data:` at the start of a line and every indented line under it. Null when
 * the text is not written that way (a chart in braces, as JSON is).
 */
function withoutData(text) {
  const starts = [...text.matchAll(/^data:(?=[ \t\r\n])/gm)];
  if (starts.length !== 1) return null;
  const start = starts[0].index;
  let end = -1;
  for (let at = start; at < text.length;) {
    const stop = text.indexOf("\n", at);
    const next = stop < 0 ? text.length : stop;
    const line = text.slice(at, next).trimEnd();
    if (at === start || /^[ \t]+\S/.test(line)) end = at + line.length;
    // A comment or an empty line belongs to the block only when an indented line follows.
    else if (line !== "" && !line.startsWith("#")) break;
    at = next + 1;
  }
  return {
    text: text.slice(0, start) + STAND_IN_LINE + text.slice(end),
    block: text.slice(start, end),
  };
}

/** The edited text with its data block back in place; null when its place is not certain. */
function withData(out, block) {
  const parts = out.split(new RegExp(`^${STAND_IN_LINE}(?=\\r?$)`, "m"));
  return parts.length === 2 ? parts[0] + block + parts[1] : null;
}

/**
 * `text` (the text of `before`) brought to `after`; null when it cannot be kept. With `block`,
 * the text holds the stand-in for the data, which is the same in both charts.
 */
function edited(text, before, after, padding, block = null) {
  const held = block === null ? {} : { data: STAND_IN };
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length > 0 || !isMap(document.contents)) return null;
  if (
    block !== null &&
    (document.contents.flow || document.contents.get("data") !== STAND_IN)
  )
    return null;
  const target = plainOf(after);
  const wanted = JSON.stringify({ ...target, ...held });
  /** `out` reads back as `after`. */
  const readsBack = (out) => {
    const { value, diagnostics } = parseChart(out);
    if (diagnostics.length > 0 || !isPlainObject(value)) return false;
    if (block !== null) {
      if (value.data !== STAND_IN) return false;
      value.data = target.data;
    }
    if (validateChart(value).length > 0) return false;
    const back = chartSource(normalizeChart(value));
    return JSON.stringify({ ...back, ...held }) === wanted;
  };
  const finished = (out) => (block === null ? out : withData(out, block));
  const edits = { values: [], shaped: false };
  document.contents = merge(
    document,
    document.contents,
    { ...plainOf(before), ...held },
    { ...target, ...held },
    edits,
  );
  if (!edits.shaped) {
    const out = spliced(text, edits.values);
    if (out !== null && readsBack(out)) return finished(out);
  }
  // A key, an item or a shape changed: the text is written again from its own tree, which
  // keeps its comments and order. Each line that only the writer's spacing changed is then
  // given back as typed.
  const written = document.toString({
    lineWidth: 0,
    flowCollectionPadding: padding,
  });
  const out = restoreLines(text, written);
  if (readsBack(out)) return finished(out);
  return readsBack(written) ? finished(written) : null;
}

/** `edited`, with a text that cannot be merged (an alias, a key that is no text) as null. */
function tryEdited(...given) {
  try {
    return edited(...given);
  } catch {
    return null;
  }
}

/**
 * The text of `after`, written into `text` (the text of `before`). Returns the fresh text of
 * `serializeChart(after)` when the text cannot be kept. `loaded` says that `before` was read from
 * this very text, so data the edit left alone needs no second reading.
 */
export function editChartText(text, before, after, { loaded = false } = {}) {
  const padding = padded(text);
  const cut =
    loaded && same(before.data, after.data) ? withoutData(text) : null;
  return (
    (cut ? tryEdited(cut.text, before, after, padding, cut.block) : null) ??
    tryEdited(text, before, after, padding) ??
    serializeChart(after)
  );
}
