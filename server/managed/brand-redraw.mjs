/**
 * DG-610 (owner decision 2026-12-19): "Redraw with Corporate". The text an off-brand asset, or
 * one drawn with a folder's design system, would have in Public when it is drawn with the
 * workspace's official default design system instead.
 *
 * `redrawText({ kind, text, design })`: `text` is the exact stored YAML (a story, a document or
 * a diagram, brand-mode.mjs `BRAND_KINDS`) and `design` the name of the official default design
 * of that kind (what the kind's own front-matter key takes, theme-resolution.mjs `CHOICE_KEY`:
 * a story's `template:`, a document's `design:`, a diagram's `theme:`), or null when the
 * workspace has none. Answers one of:
 *
 * - `{ ok: true, text, changed }`: the kind's key names `design`, `brand:` is gone, and so are
 *   the version pins when the design changed, since they count another design's versions. Every
 *   other character (comments, order, quotes, line ends) stays. `changed` is false, and the text
 *   the very same, when there was nothing to do.
 * - `{ ok: false, reason, colourValues }`: `colour-values` (literal colours remain, listed;
 *   choosing a colour role for each is the author's), `no-default-system`, or `unreadable` (the
 *   YAML cannot be read, or not changed without rewriting other parts of it).
 *
 * Pure: it reads no store, decides no permission and writes nothing. The result is for the
 * Public copy alone; the source asset is never redrawn.
 */
import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, parseDocument, stringify } from "yaml";
import { CHOICE_KEY } from "../../src/spec/theme-resolution.mjs";
import { BRAND_KEY, BRAND_KINDS, brandFacts } from "./brand-mode.mjs";
import { DESIGN_NAME, FOLLOW_KEYWORD } from "./design-names.mjs";
import { RESOLVER_KIND, subjectData } from "./design-resolution.mjs";
import { frontMatterOf } from "./document-inspection.mjs";
import { yamlWriteProblem } from "./safe-yaml.mjs";

/** The keys that pin a version of the design an asset names, by stored kind. */
const VERSION_PINS = Object.freeze({
  story: ["template-version", "package-version"],
  doc: ["design-version", "package-version"],
  diagram: [],
});

const refused = (reason, colourValues = []) => ({
  ok: false,
  reason,
  colourValues,
});

/** Where the YAML of `text` stands (`[from, to)`), "none" without front matter, or null. */
function yamlRegion(kind, text) {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (kind === "diagram") return { from: start, to: text.length };
  const front = frontMatterOf(text);
  if (front === null) return "none";
  if (!front.closed || front.yaml === null) return null;
  const from = text.indexOf("\n", front.start) + 1;
  return { from, to: from + front.yaml.length };
}

/** The whole lines of `pair` in `yaml`, or null when it shares one with other YAML. */
function pairLines(yaml, pair) {
  const { key, value } = pair;
  if (value !== null && value !== undefined) {
    // An anchor may be used elsewhere, and a block scalar's range ends past its lines.
    if (!isScalar(value) || value.anchor || value.tag) return null;
    if (value.type === "BLOCK_LITERAL" || value.type === "BLOCK_FOLDED")
      return null;
  }
  const from = yaml.lastIndexOf("\n", key.range[0] - 1) + 1;
  const indent = yaml.slice(from, key.range[0]);
  const last = Math.max(key.range[1], value?.range?.[1] ?? 0);
  const rest = /^([ \t]*:)?[ \t]*(#[^\r\n]*)?(\r?\n|$)/.exec(yaml.slice(last));
  if (!/^ *$/.test(indent) || !rest) return null;
  return {
    from,
    to: last + rest[0].length,
    indent,
    comment: rest[2] ?? "",
    eol: rest[3],
  };
}

/** Whether a comment stands between the key of `pair` and its value, where no line keeps it. */
const commentInside = (yaml, { key, value }) =>
  value?.range ? yaml.slice(key.range[1], value.range[0]).includes("#") : false;

/** `yaml` (a block mapping, or empty) with `key: name` and without `drop`, or null. */
function rewritten(yaml, key, name, dropWhenChanged, eol) {
  const doc = parseDocument(yaml);
  if (doc.errors.length) return null;
  const written = stringify(name, { lineWidth: 0 }).trimEnd();
  const root = doc.contents;
  if (root === null || (isScalar(root) && root.value === null)) {
    // Nothing but comments, if anything: the key goes last.
    const gap = yaml === "" || yaml.endsWith("\n") ? "" : eol;
    return `${yaml}${gap}${key}: ${written}${eol}`;
  }
  if (!isMap(root) || root.flow || root.items.length === 0) return null;
  const pairs = new Map();
  for (const pair of root.items) {
    if (!isScalar(pair.key) || !pair.key.range) return null;
    pairs.set(pair.key.value, pair);
  }
  const edits = [];
  const choice = pairs.get(key);
  const changed = !choice || choice.value?.value !== name;
  if (choice && changed) {
    const lines = pairLines(yaml, choice);
    if (!lines) return null;
    const source = choice.value?.range
      ? yaml.slice(choice.value.range[0], choice.value.range[1])
      : "";
    if (source)
      edits.push([choice.value.range[0], choice.value.range[1], written]);
    else {
      // `design:` with nothing behind it.
      const colon = yaml.indexOf(":", choice.key.range[1]) + 1;
      edits.push([colon, colon, ` ${written}`]);
    }
  }
  let line = choice ? null : `${key}: ${written}`;
  for (const gone of [BRAND_KEY, ...(changed ? dropWhenChanged : [])]) {
    const pair = pairs.get(gone);
    if (!pair) continue;
    const lines = commentInside(yaml, pair) ? null : pairLines(yaml, pair);
    if (!lines) return null;
    // A comment beside a line that goes stays, on a line of its own; the choice of an asset
    // that named none takes the place of its `brand:`.
    const kept = [line, lines.comment].filter(Boolean);
    line = null;
    edits.push([
      lines.from,
      lines.to,
      kept.map((l) => `${lines.indent}${l}`).join(eol) +
        (kept.length ? lines.eol : ""),
    ]);
  }
  if (line !== null) {
    const first = root.items[0].key.range[0];
    const from = yaml.lastIndexOf("\n", first - 1) + 1;
    const indent = yaml.slice(from, first);
    if (!/^ *$/.test(indent)) return null;
    edits.push([from, from, `${indent}${line}${eol}`]);
  }
  let next = yaml;
  for (const [from, to, by] of edits.sort((a, b) => b[0] - a[0]))
    next = next.slice(0, from) + by + next.slice(to);
  return next;
}

export function redrawText({ kind, text, design }) {
  if (!BRAND_KINDS.includes(kind) || typeof text !== "string")
    return refused("unreadable");
  const { colourValues } = brandFacts(kind, text);
  if (colourValues.length) return refused("colour-values", colourValues);
  if (
    typeof design !== "string" ||
    !DESIGN_NAME.test(design) ||
    design === FOLLOW_KEYWORD
  )
    return refused("no-default-system");
  const region = yamlRegion(kind, text);
  if (region === null) return refused("unreadable");
  const key = CHOICE_KEY[RESOLVER_KIND[kind]];
  const eol = /\r?\n/.exec(text)?.[0] ?? "\n";
  let next;
  if (region === "none") {
    const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    const block = rewritten("", key, design, [], eol);
    next = `${text.slice(0, start)}---${eol}${block}---${eol}${text.slice(start)}`;
  } else {
    const yaml = text.slice(region.from, region.to);
    if (yamlWriteProblem(yaml) !== null) return refused("unreadable");
    const block = rewritten(yaml, key, design, VERSION_PINS[kind], eol);
    if (block === null) return refused("unreadable");
    next = text.slice(0, region.from) + block + text.slice(region.to);
  }
  // What the readers of the text see must be the same but for the keys changed here.
  const before = { ...subjectData(kind, text) },
    after = subjectData(kind, next);
  const expected = { ...before, [key]: design };
  delete expected[BRAND_KEY];
  if (before[key] !== design)
    for (const pin of VERSION_PINS[kind]) delete expected[pin];
  if (after === null || !isDeepStrictEqual({ ...after }, expected))
    return refused("unreadable");
  return { ok: true, text: next, changed: next !== text };
}
