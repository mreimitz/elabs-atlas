/**
 * DG-610 (slice A, contract): an asset's brand mode and the two Public rules
 * (docs/managed-platform-contract.md, "Brand mode and Public").
 *
 * - An asset is on brand unless its front matter (a diagram: its top-level mapping) holds
 *   `brand: off`, next to its design choice (`design:`, a story's `template:`, a diagram's
 *   `theme:`). No key, or any other value, is on brand. There is no document column: the
 *   mode is part of the exact YAML, so switching it is an ordinary revision.
 * - `brandOf(kind, text)`: "on" or "off" for a kind that carries a brand mode (story, doc,
 *   diagram; `BRAND_KINDS`), null for any other kind or a text whose front matter cannot be
 *   read. Pure: it parses with the design resolver's own reader (`subjectData`).
 * - `brandSwitch(kind, before, after)`: the audit action a revision that changes the mode
 *   writes (`document.brand-off` or `document.brand-on`), or null when the mode is unchanged.
 *   A new document written off brand counts as a switch from on brand.
 * - `colourValuesIn(kind, text)`: conservative, until slice B lets an off-brand asset hold
 *   colour values: the literal colours (a `#…` hex or a colour function, story-html.mjs
 *   `colourLiteralIn`, the detector the story and design checks use) in any string of the
 *   asset's YAML (its values, never its keys), or in a `style`, `color` or `bgcolor` attribute
 *   of a story's or document's body. In an HTML tag there, `fill` and `stroke` count too, and so
 *   does a colour name (`red`, colour-names.mjs), which prose about a colour never does. An
 *   attribute's character references (`&#35;`) are read as what they stand for. Any one of
 *   them makes a redraw impossible (`redraw: false` on the refusal). Known limits for slice B to
 *   settle: a tag or attribute in a Markdown code example counts too, although it draws
 *   nothing, and a colour name as a YAML value (`fill: red`) does not count.
 * - `brandFacts(kind, text)`: all of this for the Public check in one parse, with the list of
 *   colour values its refusal carries.
 *
 * Nothing here reads the store, decides a permission or writes; the services do.
 */
import { colourLiteralIn } from "./story-html.mjs";
import { colourNamesIn, isColourName } from "./colour-names.mjs";
import { RESOLVER_KIND, subjectData } from "./design-resolution.mjs";
import { followsFolder } from "../../src/spec/theme-resolution.mjs";

/** The front-matter key of the brand mode. */
export const BRAND_KEY = "brand";
/** The value that switches an asset off brand; anything else (or no key) is on brand. */
export const BRAND_OFF = "off";
/** The stored kinds that carry a brand mode (those whose design choice is front matter). */
export const BRAND_KINDS = Object.freeze(["story", "doc", "diagram"]);
/** The audit actions of a brand switch, written with the revision that switches. */
export const BRAND_AUDIT = Object.freeze({
  off: "document.brand-off",
  on: "document.brand-on",
});
/** The audit action of a change to the workspace's brand settings. */
export const BRAND_SETTINGS_AUDIT = "admin.brand-settings.update";
/**
 * The rules a Public refusal names (400 `invalid-request` with `rule`, as every placement
 * refusal): an off-brand asset, and an asset drawn with a design system in a folder.
 */
export const OFF_BRAND_PUBLIC_RULE = "off-brand-public";
export const FOLDER_SYSTEM_PUBLIC_RULE = "folder-design-system-public";
/** The setting each rule follows. */
export const RULE_SETTING = Object.freeze({
  [OFF_BRAND_PUBLIC_RULE]: "offBrandPublic",
  [FOLDER_SYSTEM_PUBLIC_RULE]: "folderSystemsPublic",
});
/** The settings before an administrator saves any: both off (owner decision 2026-12-19). */
export const DEFAULT_BRAND_SETTINGS = Object.freeze({
  offBrandPublic: false,
  folderSystemsPublic: false,
});

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** "on" or "off" for front matter `data` (an object, or null for none). */
export const brandOfData = (data) =>
  isObject(data) && data[BRAND_KEY] === BRAND_OFF ? "off" : "on";

/** The brand mode of a stored text of `kind`, or null for a kind without one. */
export function brandOf(kind, text) {
  if (!BRAND_KINDS.includes(kind) || typeof text !== "string") return null;
  return brandOfData(subjectData(kind, text));
}

/** The audit action of a revision of `kind` from text `before` (null: new) to `after`. */
export function brandSwitch(kind, before, after) {
  if (!BRAND_KINDS.includes(kind)) return null;
  const was = before === null ? "on" : brandOf(kind, before),
    now = brandOf(kind, after);
  if (was === null || now === null || was === now) return null;
  return BRAND_AUDIT[now];
}

/** The most colour values a refusal lists, and the most characters of each. */
export const MAX_COLOUR_VALUES = 20;
export const MAX_COLOUR_VALUE_LENGTH = 120;

/** Every distinct string in `value`, in order; what an alias repeats is read once. */
function* stringsIn(value, seen = new Set(), depth = 0) {
  if (typeof value === "string") {
    if (seen.has(value)) return;
    seen.add(value);
    yield value;
  } else if (value !== null && typeof value === "object") {
    if (depth > 64 || seen.has(value)) return;
    seen.add(value);
    for (const item of Object.values(value))
      yield* stringsIn(item, seen, depth + 1);
  }
}

const BODY_COLOUR_ATTRIBUTE =
  /\b(?:style|color|bgcolor)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

// An HTML tag is read attribute by attribute (`tagAttributes`), never as one pattern, which would
// need a step of the pattern's stack for each of a tag's attributes. An attribute cannot hold a
// further `<` outside its quotes, so a text full of tags that never end is still read in linear
// time.
const TAG_START = /<[a-z][a-z0-9-]*/gi;
const TAG_ATTRIBUTE =
  /\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;
const TAG_END = /\s*\/?>/y;
/** The attributes of a tag that take a colour (`stop-color` and its like by their end). */
const COLOUR_ATTRIBUTE = /^(?:style|bgcolor|fill|stroke|(?:[a-z]+-)?color)$/i;

const NAMED_REFERENCES = Object.freeze({ num: "#", lpar: "(", rpar: ")" });
/** An attribute's value with the character references a colour can be written in read. */
const unescaped = (value) =>
  value.replace(
    /&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|(num|lpar|rpar)(?=;));?/g,
    (reference, hex, decimal, name) => {
      if (name) return NAMED_REFERENCES[name];
      const code = hex ? parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : reference;
    },
  );

/** The colour names in the value of a tag's attribute, each as `{ at, value }`. */
function namesIn(attribute, value) {
  if (attribute.toLowerCase() === "style") return colourNamesIn(value);
  const name = value.trim();
  return isColourName(name) ? [{ at: 0, value: name }] : [];
}

/** The attributes of the tags of `text` that take a colour, in order: `{ at, name, value }`. */
function* tagAttributes(text) {
  const starts = new RegExp(TAG_START);
  for (let start; (start = starts.exec(text)) !== null;) {
    const found = [];
    let at = starts.lastIndex;
    for (;;) {
      TAG_ATTRIBUTE.lastIndex = at;
      const match = TAG_ATTRIBUTE.exec(text);
      if (match === null) break;
      at = TAG_ATTRIBUTE.lastIndex;
      if (COLOUR_ATTRIBUTE.test(match[1]))
        found.push({
          at: match.index,
          name: match[1],
          value: match[2] ?? match[3] ?? match[4] ?? "",
        });
    }
    TAG_END.lastIndex = at;
    // What never ends is no tag; what a tag holds in its quotes is none either.
    if (!TAG_END.test(text)) continue;
    starts.lastIndex = TAG_END.lastIndex;
    yield* found;
  }
}

/**
 * Where a colour can stand in a text (see above): its YAML strings, then its body attributes in
 * order, each as `{ value, names }` with the colour names found there (`namesIn`).
 */
function* colourPlaces(kind, text, data) {
  for (const value of stringsIn(data)) yield { value, names: [] };
  if (kind === "diagram") return;
  const places = [];
  for (const { at, name, value: written } of tagAttributes(text)) {
    const value = unescaped(written);
    places.push({ at, value, names: namesIn(name, value) });
  }
  for (const match of text.matchAll(BODY_COLOUR_ATTRIBUTE)) {
    const value = unescaped(match[1] ?? match[2] ?? match[3] ?? "");
    places.push({ at: match.index, value, names: [] });
  }
  // A tag's attribute comes before the same one found in the text: the sort is stable.
  yield* places.sort((a, b) => a.at - b.at);
}

// What `colourLiteralIn` detects, each occurrence and a function with its arguments (one nested
// level, bounded). `coloursOf` asks the detector first, so the two agree on whether there is one.
const COLOUR_VALUES =
  /(?<![\w&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]{0,100}(?:\([^()]{0,40}\)[^()]{0,40}){0,4}\)?/gi;

/**
 * The colour values of one place in order of appearance, each found as it is asked for: the
 * literals and the names are in order already, so one walk over both is enough.
 */
function* coloursOf({ value: place, names }) {
  const first = colourLiteralIn(place),
    listed = (value) => value.slice(0, MAX_COLOUR_VALUE_LENGTH);
  let literals = 0,
    next = 0;
  if (first !== null)
    for (const match of place.matchAll(COLOUR_VALUES)) {
      literals += 1;
      for (; next < names.length && names[next].at < match.index; next += 1)
        yield listed(names[next].value);
      yield listed(match[0]);
      // A name inside a function (`rgb(from red r g b)`) is part of that function's value.
      const end = match.index + match[0].length;
      while (next < names.length && names[next].at < end) next += 1;
    }
  // Only a guard, should the detector ever know a form that COLOUR_VALUES does not.
  if (first !== null && literals === 0) yield listed(first);
  for (; next < names.length; next += 1) yield listed(names[next].value);
}

function colourList(kind, text, data) {
  const found = new Map();
  for (const place of colourPlaces(kind, text, data))
    for (const value of coloursOf(place)) {
      const key = value.toLowerCase();
      if (!found.has(key)) found.set(key, value);
      if (found.size === MAX_COLOUR_VALUES) return [...found.values()];
    }
  return [...found.values()];
}

/** The first literal colour value in the asset's text (see above), or null. */
export function colourValuesIn(kind, text) {
  if (!BRAND_KINDS.includes(kind) || typeof text !== "string") return null;
  for (const place of colourPlaces(kind, text, subjectData(kind, text))) {
    const literal = colourLiteralIn(place.value) ?? place.names[0]?.value;
    if (literal) return literal;
  }
  return null;
}

/**
 * What the Public check reads of a text of `kind`, parsed once: whether it is `off` brand,
 * whether it `follows` the nearest folder's design system (it names no design of its own), and
 * its `colourValues`: the distinct literal colour values (compared without case) in order of
 * appearance, at most `MAX_COLOUR_VALUES`, each as written (a function with its arguments) up to
 * `MAX_COLOUR_VALUE_LENGTH`; [] exactly when `colourValuesIn` answers null. Null for a kind
 * without a brand mode.
 */
export function brandFacts(kind, text) {
  if (!BRAND_KINDS.includes(kind) || typeof text !== "string") return null;
  const data = subjectData(kind, text);
  return Object.freeze({
    off: brandOfData(data) === "off",
    follows: followsFolder(RESOLVER_KIND[kind], data),
    colourValues: Object.freeze(colourList(kind, text, data)),
  });
}
