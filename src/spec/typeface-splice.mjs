// DG-549: span-scoped edits of a theme's `typefaces` in its stored YAML text. Pure functions over
// text, shared by the MCP design tool and tests (the theme editor's form is DG-549 part 2).
//
// One operation, setTypeface: the whole value of `typefaces.<family>` becomes `value` (a family
// `{ source?, licence?, files: [{ file, weight, style }] }`, or `null`, which retires the family;
// source and licence are information only, owner decision 2026-12-18).
// It takes the text and a `read` snapshot of what the caller saw at `typefaces.<family>` (`null`
// or `undefined` when absent, as in design-splice.mjs) and answers `{ ok: true, text, span }` or
// `{ ok: false, reason, detail }` with the text untouched. Only the target's bytes change:
// comments, key order, quoting and line endings elsewhere are kept, and every result is checked
// to parse to the old value with exactly the intended change.
//
// typefaceWithFile answers the family value with one file added (or swapped for the one of the
// same weight and style), for the MCP verb `font-add`.
import { isMap, isScalar, parse, parseDocument } from "yaml";
import {
  MAX_TYPEFACE_FILES,
  MAX_TYPEFACE_LICENCE,
  MAX_TYPEFACE_SOURCE,
  TYPEFACE_STYLES,
  TYPEFACE_WEIGHTS,
} from "./theme-font-rules.mjs";
import { readAt, setScalar } from "./design-splice.mjs";

/** A family name (theme schema `font`, as `typefaces` keys take it). */
export const TYPEFACE_FAMILY = /^[A-Za-z0-9 -]{1,80}$/;
const FONT_FILE = /^sha256:[a-f0-9]{64}$/;

const fail = (reason, detail) => ({ ok: false, reason, detail });
const invalid = (detail) => fail("invalid", detail);
const sourceOnly = (detail) => fail("source-only", detail);
const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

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

function load(text) {
  if (typeof text !== "string") return null;
  try {
    const doc = parseDocument(text);
    return doc.errors.length === 0 && isMap(doc.contents) ? doc : null;
  } catch {
    return null;
  }
}

function plainOf(text) {
  const doc = load(text);
  if (!doc) return undefined;
  try {
    return doc.toJS();
  } catch {
    return undefined;
  }
}

function spanOf(before, after) {
  let from = 0;
  const shortest = Math.min(before.length, after.length);
  while (from < shortest && before[from] === after[from]) from += 1;
  let tail = 0;
  while (
    tail < shortest - from &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail += 1;
  return { from, to: after.length - tail };
}

/** The checked result: `out` parses to `before` with `typefaces.<family>` set to `value`. */
function finish(before, out, family, value) {
  if (out === before)
    return { ok: true, text: before, span: { from: 0, to: 0 } };
  const expected = plainOf(before);
  const actual = plainOf(out);
  if (expected === undefined || actual === undefined)
    return sourceOnly("the splice would not parse");
  if (!isPlainObject(expected.typefaces)) expected.typefaces = {};
  expected.typefaces[family] = value;
  if (!sameValue(actual, expected))
    return sourceOnly("the splice would change more than its target");
  return { ok: true, text: out, span: spanOf(before, out) };
}

/** The pair of `typefaces.<family>` in the parsed document, or null. */
function familyPair(doc, family) {
  const group = doc.contents.items.find(
    (pair) => isScalar(pair.key) && String(pair.key.value) === "typefaces",
  );
  if (!group || !isMap(group.value)) return null;
  const pair = group.value.items.find(
    (item) => isScalar(item.key) && String(item.key.value) === family,
  );
  return pair ? { pair, map: group.value } : null;
}

const lineStart = (text, at) => text.lastIndexOf("\n", at - 1) + 1;
const eolOf = (text) => (text.includes("\r\n") ? "\r\n" : "\n");

function trimEnd(text, start, end) {
  let at = end;
  while (at > start && /\s/.test(text[at - 1] ?? "")) at -= 1;
  return at;
}

/** One scalar as YAML, plain when it reads back as itself. */
function scalarText(value) {
  if (typeof value !== "string") return String(value);
  try {
    if (
      value !== "" &&
      !value.includes("\n") &&
      parse(`[${value}]`)?.[0] === value
    )
      return value;
  } catch {
    // quoted below
  }
  return JSON.stringify(value);
}

/** Replaces the value of `pair` (from just after its colon) with `insert`. */
function replaceValue(text, pair, insert) {
  const keyEnd = pair.key.range[1];
  const colon = text.indexOf(":", keyEnd);
  if (colon < 0) return null;
  const from = colon + 1;
  const valueEnd = pair.value?.range?.[1] ?? from;
  const end = trimEnd(text, from, valueEnd);
  const lastLine = text.slice(lineStart(text, end), end);
  const beside = /\s+#[^\n]*$/.exec(lastLine);
  const to =
    beside && end - beside[0].length > from ? end - beside[0].length : end;
  return text.slice(0, from) + insert + text.slice(to);
}

/** The text's indent step for nested mappings (2 when it shows none). */
function stepOf(text, doc) {
  const visit = (map) => {
    for (const pair of map.items) {
      const child = pair.value;
      if (isMap(child) && !child.flow && child.items[0]) {
        const parent = pair.key.range[0] - lineStart(text, pair.key.range[0]);
        const inner =
          child.items[0].key.range[0] -
          lineStart(text, child.items[0].key.range[0]);
        if (inner > parent) return inner - parent;
      }
      if (isMap(child)) {
        const found = visit(child);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return visit(doc.contents) ?? 2;
}

/** The value written for a family, its keys in schema order. */
const ordered = (value) => ({
  ...(value.source === undefined ? {} : { source: value.source }),
  ...(value.licence === undefined ? {} : { licence: value.licence }),
  files: value.files.map(({ file, weight, style }) => ({
    file,
    weight,
    style,
  })),
});

/** `value` as YAML after a key's colon: a flow mapping, or a block at `indent` (one step in). */
function valueText(value, { flow, eol, indent, step }) {
  if (value === null) return " null";
  const file = (f) =>
    `file: ${f.file}, weight: ${f.weight}, style: ${scalarText(f.style)}`;
  const notes = ["source", "licence"].filter((key) => value[key] !== undefined);
  if (flow)
    return ` { ${[
      ...notes.map((key) => `${key}: ${scalarText(value[key])}`),
      `files: [${value.files.map((f) => `{ ${file(f)} }`).join(", ")}]`,
    ].join(", ")} }`;
  const inner = indent + " ".repeat(step);
  return [
    ...(value.source === undefined
      ? []
      : [`${eol}${indent}source: ${scalarText(value.source)}`]),
    ...(value.licence === undefined
      ? []
      : [`${eol}${indent}licence: ${scalarText(value.licence)}`]),
    `${eol}${indent}files:`,
    ...value.files.flatMap((f) => [
      `${eol}${inner}- file: ${f.file}`,
      `${eol}${inner}  weight: ${f.weight}`,
      `${eol}${inner}  style: ${scalarText(f.style)}`,
    ]),
  ].join("");
}

/** Why `value` is no family value the theme schema takes, or null. */
function valueProblem(value) {
  if (value === null) return null;
  if (!isPlainObject(value)) return "a family is a mapping or null";
  if (
    value.source !== undefined &&
    (typeof value.source !== "string" ||
      !value.source.trim() ||
      value.source.length > MAX_TYPEFACE_SOURCE)
  )
    return `source is 1 to ${MAX_TYPEFACE_SOURCE} characters`;
  if (
    value.licence !== undefined &&
    (typeof value.licence !== "string" ||
      !value.licence.trim() ||
      value.licence.length > MAX_TYPEFACE_LICENCE)
  )
    return `licence is 1 to ${MAX_TYPEFACE_LICENCE} characters`;
  if (
    !Array.isArray(value.files) ||
    value.files.length < 1 ||
    value.files.length > MAX_TYPEFACE_FILES
  )
    return `files holds 1 to ${MAX_TYPEFACE_FILES} files`;
  const seen = new Set();
  for (const f of value.files) {
    if (!isPlainObject(f) || !FONT_FILE.test(String(f.file)))
      return "a file is sha256:<64 lowercase hex>";
    if (!TYPEFACE_WEIGHTS.includes(f.weight))
      return "a weight is 100, 200, … 900";
    if (!TYPEFACE_STYLES.includes(f.style))
      return "a style is normal or italic";
    const key = `${f.weight}/${f.style}`;
    if (seen.has(key)) return "one file per weight and style";
    seen.add(key);
  }
  return null;
}

/**
 * Sets `typefaces.<family>` to `value` (a family, or null to retire it). `read` is what the
 * caller saw there. An unchanged value answers the text as it is.
 */
export function setTypeface(text, op) {
  if (!isPlainObject(op) || !("read" in op)) return invalid("no read snapshot");
  const { family } = op;
  if (typeof family !== "string" || !TYPEFACE_FAMILY.test(family))
    return invalid("bad family name");
  const problem = valueProblem(op.value);
  if (problem) return invalid(problem);
  const value = op.value === null ? null : ordered(op.value);
  const doc = load(text);
  const plain = plainOf(text);
  if (!doc || plain === undefined) return invalid("the text does not parse");
  const group = plain.typefaces;
  if (group !== undefined && group !== null && !isPlainObject(group))
    return sourceOnly("typefaces is not a mapping");
  const present = isPlainObject(group) && Object.hasOwn(group, family);
  const now = present ? group[family] : undefined;
  if (!sameValue(now ?? null, op.read ?? null)) return fail("changed");
  if (present && sameValue(now, value))
    return { ok: true, text, span: { from: 0, to: 0 } };
  let base = text;
  let found = present ? familyPair(doc, family) : null;
  if (!present) {
    // setScalar places a new key (creating `typefaces` in its theme order when needed); its
    // placeholder scalar is then replaced by the value.
    const placed = setScalar(text, {
      path: ["typefaces", family],
      value: "placeholder",
      read: null,
    });
    if (!placed.ok) return placed;
    base = placed.text;
    const placedDoc = load(base);
    found = placedDoc && familyPair(placedDoc, family);
  }
  if (!found || found.pair.value?.anchor)
    return sourceOnly("the family cannot be replaced as one value");
  const keyAt = found.pair.key.range[0];
  if (!found.map.flow && base.slice(lineStart(base, keyAt), keyAt).trim())
    return sourceOnly("a key that does not start its line");
  const column = keyAt - lineStart(base, keyAt);
  const step = stepOf(base, load(base) ?? doc);
  const out = replaceValue(
    base,
    found.pair,
    valueText(value, {
      flow: found.map.flow === true,
      eol: eolOf(base),
      indent: " ".repeat(column + step),
      step,
    }),
  );
  if (out === null) return sourceOnly("the family cannot be replaced");
  return finish(text, out, family, value);
}

/** The value at `typefaces.<family>` of `text` (design-splice's readAt). */
export function readTypeface(text, family) {
  return readAt(text, ["typefaces", family]);
}

/**
 * The family value `current` (what the text holds, or null/undefined) with font file `file` of
 * `weight` and `style` added, replacing the file of the same weight and style. `source` and
 * `licence` (information only, both optional) replace the family's when given.
 */
export function typefaceWithFile(
  current,
  { file, weight, style, source, licence },
) {
  const had = isPlainObject(current) ? current : null;
  const files = [
    ...(Array.isArray(had?.files) ? had.files : []).filter(
      (f) => !(isPlainObject(f) && f.weight === weight && f.style === style),
    ),
    { file, weight, style },
  ];
  const chosenSource = source ?? had?.source;
  const chosenLicence = licence ?? had?.licence;
  return {
    ...(chosenSource === undefined ? {} : { source: chosenSource }),
    ...(chosenLicence === undefined ? {} : { licence: chosenLicence }),
    files,
  };
}
