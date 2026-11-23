/**
 * The story envelope's save-time id pass (DG-287 scope 3; RS-26 study 1, scheme (c) refined):
 * every scene, beat, section, section instance, connection and route of the `story:` map
 * without an `id` gets one, written as one new line and never by re-serializing the front
 * matter (a YAML round trip rewrote 4 lines of the study's branching fixture). The slide ids
 * (`{#s-…}`) are the slide pass's (`addPresentationIds` in the slide source module); an editor save
 * runs both (`saveCodec("story")`), a whole-text MCP save neither. Pure apart from the `yaml`
 * package and the YAML bounds of safe-yaml.mjs: no Node APIs, no I/O.
 *
 * Exports
 * - `addStoryIds(text, { randomId, reserved })` `{ text, added }`, `added` `[{ kind, id, line }]`
 *   with `kind` `scene` | `beat` | `section` | `instance` | `connection` | `route` and `line`
 *   the element's first line in the input.
 * - `storyIdsOf(text)` every id of the elements this pass fills, in source order, valid or not.
 * - `envelopeIdsOf(text)` those and a slide scene entry's id: all a new id must avoid.
 *
 * Where the line goes, as for a diagram's story step ids (docs/dialect-v1.md, "Stories"):
 * - A block element gets `id: <prefix><random>` on a new line directly after its `title` line,
 *   else after its `label` line, else after its last key, at the element's key indent and in
 *   the line ending of the line before it. Every existing byte stays where it was.
 * - A flow element (`- { from: a, to: b }`) gets `, id: …` after its last value, inside its
 *   braces.
 * - An element that already has an `id` key is never touched, whatever its value: a malformed
 *   or duplicate id is its author's, reported as L-401.
 * - Left without an id: a slide scene's envelope entry (`type: slide`, which names its slide),
 *   an element written as an alias or carrying an anchor, and an element whose new line would
 *   change the value before it (a keep-chomping block scalar `|+`, `>+`).
 * - The edit is all or nothing: a source whose front matter does not parse or is past a YAML
 *   write bound (safe-yaml.mjs, DG-441), whose envelope uses an alias, or whose edited front
 *   matter is past such a bound or does not read back as exactly the old one plus the new ids
 *   comes back unchanged with nothing added. Running the pass again adds nothing.
 *
 * Ids are the kind's prefix (`STORY_ID_PREFIXES`) and 3 base36 characters, growing to at most 8
 * when a candidate is taken; never an id already in the text (envelope ids and `{#…}` ids) or
 * in `reserved`, never a content hash. `randomId(length)` returns `length` characters [a-z0-9];
 * it defaults to the platform CSPRNG.
 */
import { isMap, isScalar, isSeq, parseDocument, visit, Scalar } from "yaml";
import { STORY_ID_PREFIXES, storyFrontMatter } from "./story-envelope.mjs";
import { yamlWriteProblem } from "./safe-yaml.mjs";

/** A word a new envelope id or slide scene entry's id could equal. */
const ID_SHAPED_WORD = new RegExp(
  `(?<![a-z0-9-])(?:${[...Object.values(STORY_ID_PREFIXES), "s-"].join("|")})[a-z0-9]+`,
  "g",
);

const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
const KEEP_HEADER = /^[|>](?:[1-9]?\+|\+[1-9])/;
const BRACE_ID = /\{#([a-z][a-z0-9-]{0,63})/g;

function cryptoRandomId(length) {
  const crypto = globalThis.crypto;
  if (!crypto?.getRandomValues)
    throw new Error("No secure random source is available for story ids.");
  let out = "";
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const byte of bytes)
      if (byte < 252 && out.length < length) out += BASE36[byte % 36]; // 252 = 7 * 36
  }
  return out;
}

const keyOf = (pair) =>
  isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
const pairOf = (map, key) => map.items.find((pair) => keyOf(pair) === key);

/** The envelope's elements in source order: `{ kind, node, path }`, beats after their scene. */
function elementsOf(envelope) {
  const out = [];
  const listItems = (key) => {
    const pair = pairOf(envelope, key);
    return pair && isSeq(pair.value) ? pair.value.items : [];
  };
  listItems("scenes").forEach((node, index) => {
    if (!isMap(node)) return;
    const type = pairOf(node, "type");
    const isSlide =
      type && isScalar(type.value) && type.value.value === "slide";
    if (!isSlide) out.push({ kind: "scene", node, path: ["scenes", index] });
    const beats = pairOf(node, "beats");
    if (beats && isSeq(beats.value))
      beats.value.items.forEach((beat, beatIndex) => {
        if (isMap(beat))
          out.push({
            kind: "beat",
            node: beat,
            path: ["scenes", index, "beats", beatIndex],
          });
      });
  });
  listItems("sections").forEach((node, index) => {
    if (isMap(node))
      out.push({
        kind: pairOf(node, "link") ? "instance" : "section",
        node,
        path: ["sections", index],
      });
  });
  for (const [key, kind] of [
    ["connections", "connection"],
    ["routes", "route"],
  ])
    listItems(key).forEach((node, index) => {
      if (isMap(node)) out.push({ kind, node, path: [key, index] });
    });
  return out;
}

/** The envelope map of a parsed front matter, or null when the pass must leave the text alone. */
function envelopeOf(front) {
  if (!front || front.document.errors.length) return null;
  const root = front.document.contents;
  if (!isMap(root)) return null;
  const pair = pairOf(root, "story");
  if (!pair || !isMap(pair.value)) return null;
  let aliased = false;
  visit(pair.value, {
    Alias: () => {
      aliased = true;
      return visit.BREAK;
    },
  });
  return aliased ? null : pair.value;
}

export function storyIdsOf(text) {
  const envelope = envelopeOf(storyFrontMatter(text));
  if (!envelope) return [];
  const ids = [];
  for (const { node } of elementsOf(envelope)) {
    const pair = pairOf(node, "id");
    if (pair && isScalar(pair.value) && typeof pair.value.value === "string")
      ids.push(pair.value.value);
  }
  return ids;
}

export function envelopeIdsOf(text) {
  const front = storyFrontMatter(text);
  const envelope = envelopeOf(front);
  if (!envelope) {
    // A readable map with no `story:` is a slides-only story: no envelope, no ids. Anything else
    // (broken YAML, an alias, a front matter that does not close) cannot be read as ids, so every
    // word shaped like a new id counts: reserving too many only makes a new id longer.
    const root =
      front && !front.document.errors.length && front.document.contents;
    if (isMap(root) && !pairOf(root, "story")) return [];
    return text.match(ID_SHAPED_WORD) ?? [];
  }
  const ids = [];
  visit(envelope, {
    Pair: (_key, pair) => {
      if (keyOf(pair) === "id" && isScalar(pair.value))
        ids.push(String(pair.value.value));
    },
  });
  return ids;
}

/** Whether a new line can follow `value` exactly (no keep-chomping block scalar inside it). */
function endsExactly(value, source) {
  if (!value) return true;
  let exact = true;
  const check = (node) => {
    const block =
      node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED;
    if (block && node.range && KEEP_HEADER.test(source.slice(node.range[0])))
      exact = false;
  };
  if (isScalar(value)) check(value);
  else
    visit(value, {
      Scalar: (_key, node) => {
        check(node);
        return exact ? undefined : visit.BREAK;
      },
    });
  return exact;
}

/** Where the id goes in the front matter source and what is written there, or null. */
function insertionFor(node, id, source) {
  if (node.anchor !== undefined || !node.items.length) return null;
  if (node.flow) {
    const last = node.items.at(-1);
    const end = (last.value ?? last.key)?.range?.[1];
    return end === undefined ? null : { at: end, value: `, id: ${id}` };
  }
  const anchor =
    pairOf(node, "title") ?? pairOf(node, "label") ?? node.items.at(-1);
  if (!endsExactly(anchor.value, source)) return null;
  let end = (anchor.value ?? anchor.key).range[1];
  while (end > 0 && /\s/.test(source[end - 1])) end--;
  const lf = source.indexOf("\n", end);
  if (lf === -1) return null;
  const keyStart = node.items[0].key.range[0];
  const lineStart = source.lastIndexOf("\n", keyStart - 1) + 1;
  const indent = keyStart - lineStart;
  const eol = source[lf - 1] === "\r" ? "\r\n" : "\n";
  return {
    at: lf + 1,
    value: `${" ".repeat(indent)}id: ${id}${eol}`,
    indent,
  };
}

/** Structural equality of parsed YAML values; mapping key order does not count. */
function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a))
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameValue(item, b[i]))
    );
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  );
}

export function addStoryIds(
  text,
  { randomId = cryptoRandomId, reserved = [] } = {},
) {
  const unchanged = { text, added: [] };
  const front = storyFrontMatter(text);
  const envelope = envelopeOf(front);
  if (!envelope) return unchanged;
  const { source, lineOf } = front;
  const elements = elementsOf(envelope);
  const avoided = new Set(reserved);
  for (const match of text.matchAll(BRACE_ID)) avoided.add(match[1]);
  visit(envelope, {
    Pair: (_key, pair) => {
      if (keyOf(pair) === "id" && isScalar(pair.value))
        avoided.add(String(pair.value.value));
    },
  });
  const fresh = (prefix) => {
    for (let length = 3; length <= 8; length++)
      for (let attempt = 0; attempt < 8; attempt++) {
        const value = randomId(length);
        if (
          typeof value !== "string" ||
          value.length !== length ||
          !/^[a-z0-9]+$/.test(value)
        )
          throw new TypeError(
            "randomId(length) must return that many lower-case letters or digits.",
          );
        const id = `${prefix}${value}`;
        if (!avoided.has(id)) {
          avoided.add(id);
          return id;
        }
      }
    throw new Error("No free story id was found.");
  };

  const expected = front.document.toJS().story;
  const inserts = [];
  const added = [];
  for (const { kind, node, path } of elements) {
    if (pairOf(node, "id")) continue;
    // Check the place before spending an id on it.
    if (!insertionFor(node, "x", source)) continue;
    const id = fresh(STORY_ID_PREFIXES[kind]);
    inserts.push(insertionFor(node, id, source));
    added.push({ kind, id, line: lineOf(node.range[0]) });
    let target = expected;
    for (const step of path) target = target[step];
    target.id = id;
  }
  if (!inserts.length) return unchanged;
  // At one offset the deeper element's line goes first (a beat's before its scene's).
  inserts.sort((a, b) => a.at - b.at || (b.indent ?? 0) - (a.indent ?? 0));
  const parts = [];
  let from = 0;
  for (const { at, value } of inserts) {
    parts.push(source.slice(from, at), value);
    from = at;
  }
  parts.push(source.slice(from));
  const edited = parts.join("");
  // All or nothing: the edited front matter must read as the old one plus exactly the new ids.
  // DG-441: and hold the YAML write bounds the reader holds it to (storyFrontMatter), so the pass
  // never writes a front matter that no reader will parse (a new `id` key can tip a mapping's
  // key comparisons, or the size, past its bound).
  if (yamlWriteProblem(edited) !== null) return unchanged;
  const reread = parseDocument(edited, { uniqueKeys: true });
  if (reread.errors.length) return unchanged;
  const before = front.document.toJS();
  const after = reread.toJS();
  if (!sameValue(after, { ...before, story: expected })) return unchanged;
  const start = front.start;
  return {
    text: text.slice(0, start) + edited + text.slice(start + source.length),
    added,
  };
}
