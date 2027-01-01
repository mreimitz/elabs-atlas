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

/**
 * One entry on one line at the left edge, as the database reads it (migration
 * 178-proposal-redraw.sql, `check_review_publication`): the key plain or in quotes, a value
 * without an escape or a `#`, and a comment behind it. What is written another way is not
 * redrawn, so an approval never stores a text the database would refuse.
 */
const ENTRY =
  /^(?:[a-z-]+|"[a-z-]+"|'[a-z-]+')[ \t]*:(?:[ \t]+(?:(?:'[^'#\\\r\n]*'|"[^"#\\\r\n]*")[ \t]*|[^\s'"#\\&!*|>[{][^#\\\r\n]*)?)?((?<=[ \t])#[^\r\n]*)?(\r?\n|$)/;

/** The one line of `pair` (`{ from, to, comment, eol }`), or null when it is no `ENTRY`. */
function entryLine(yaml, { key, value }) {
  const from = key.range[0];
  if (from !== 0 && yaml[from - 1] !== "\n") return null;
  if (value !== null && value !== undefined && !isScalar(value)) return null;
  const line = ENTRY.exec(yaml.slice(from));
  if (!line) return null;
  const to = from + line[0].length;
  // A value that starts or goes on below.
  if (value?.source && value.range[1] > to) return null;
  return { from, to, comment: line[1] ?? "", eol: line[2] };
}

/** How many lines at the left edge of `yaml` look like an entry of `key`, inside a value too. */
const linesOf = (yaml, key) =>
  yaml.match(new RegExp(`^(?:${key}|"${key}"|'${key}')[ \\t]*:(?=\\s|$)`, "gm"))
    ?.length ?? 0;

/** `yaml` (a block mapping, or empty) with `key: name` and without `drop`, or null. */
function rewritten(yaml, key, name, dropWhenChanged, eol) {
  const doc = parseDocument(yaml);
  if (doc.errors.length) return null;
  const written = stringify(name, { lineWidth: 0 }).trimEnd();
  const root = doc.contents;
  if (root === null || (isScalar(root) && root.value === null)) {
    // Nothing but comments, if anything: the key goes last.
    if (yaml !== "" && !yaml.endsWith("\n")) return null;
    return `${yaml}${key}: ${written}${eol}`;
  }
  if (!isMap(root) || root.flow || root.items.length === 0) return null;
  const pairs = new Map();
  for (const pair of root.items) {
    if (!isScalar(pair.key) || !pair.key.range) return null;
    pairs.set(pair.key.value, pair);
  }
  const first = root.items[0].key.range[0];
  if (first !== 0 && yaml[first - 1] !== "\n") return null;
  // The entries this looks at: each on its own line, and seen nowhere else.
  const lines = new Map();
  for (const own of [key, BRAND_KEY, ...dropWhenChanged]) {
    const pair = pairs.get(own);
    if (linesOf(yaml, own) !== (pair ? 1 : 0)) return null;
    if (pair) lines.set(own, entryLine(yaml, pair));
    if (lines.get(own) === null) return null;
  }
  const edits = [];
  const choice = pairs.get(key);
  const changed = !choice || choice.value?.value !== name;
  if (choice && changed) {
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
    const entry = lines.get(gone);
    if (!entry) continue;
    // A comment beside a line that goes stays, on a line of its own; the choice of an asset
    // that named none takes the place of its `brand:`.
    const kept = [line, entry.comment].filter(Boolean);
    line = null;
    edits.push([
      entry.from,
      entry.to,
      kept.join(eol) + (kept.length ? entry.eol : ""),
    ]);
  }
  if (line !== null) edits.push([first, first, `${line}${eol}`]);
  let next = yaml;
  for (const [from, to, by] of edits.sort((a, b) => b[0] - a[0]))
    next = next.slice(0, from) + by + next.slice(to);
  return next;
}

/**
 * Stored `diagnostics` of `before` (`range` a pair of string offsets) for `after`, its
 * `redrawText`: one behind the changed lines moves with its text, one that touches them covers
 * them as they are now, and one before them, or without a `range`, stays.
 */
export function diagnosticsRedrawn(diagnostics, before, after) {
  if (!Array.isArray(diagnostics) || before === after) return diagnostics;
  const short = Math.min(before.length, after.length);
  let head = 0,
    tail = 0;
  while (head < short && before[head] === after[head]) head++;
  while (
    tail < short - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  const behind = before.length - tail,
    moved = after.length - before.length;
  return diagnostics.map((d) => {
    if (!Array.isArray(d?.range)) return d;
    const [start, end] = d.range;
    if (end <= head) return d;
    return {
      ...d,
      range:
        start >= behind
          ? [start + moved, end + moved]
          : [Math.min(start, head), Math.max(end, behind) + moved],
    };
  });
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
