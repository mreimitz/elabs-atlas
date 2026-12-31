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
 *   asset's YAML, or in a `style`, `color` or `bgcolor` attribute of a story's or document's
 *   body. Any one of them makes a redraw impossible (`redraw: false` on the refusal).
 * - `brandFacts(kind, text)`: all of this for the Public check in one parse, with the list of
 *   colour values its refusal carries.
 *
 * Nothing here reads the store, decides a permission or writes; the services do.
 */
import { colourLiteralIn } from "./story-html.mjs";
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

/** Every string in `value`, in order; an object an alias repeats is walked once. */
function* stringsIn(value, seen = new Set(), depth = 0) {
  if (typeof value === "string") yield value;
  else if (value !== null && typeof value === "object") {
    if (depth > 64 || seen.has(value)) return;
    seen.add(value);
    for (const item of Object.values(value))
      yield* stringsIn(item, seen, depth + 1);
  }
}

const BODY_COLOUR_ATTRIBUTE =
  /\b(?:style|color|bgcolor)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

/** Where a colour can stand in a text (see above): its YAML strings, then its body attributes. */
function* colourPlaces(kind, text, data) {
  yield* stringsIn(data);
  if (kind === "diagram") return;
  for (const match of text.matchAll(BODY_COLOUR_ATTRIBUTE))
    yield match[1] ?? match[2] ?? match[3] ?? "";
}

// What `colourLiteralIn` detects, each occurrence and a function with its arguments (one nested
// level, bounded). `coloursOf` asks the detector first, so the two agree on whether there is one.
const COLOUR_VALUES =
  /(?<![\w&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]{0,100}(?:\([^()]{0,40}\)[^()]{0,40}){0,4}\)?/gi;

function coloursOf(place) {
  const first = colourLiteralIn(place);
  if (first === null) return [];
  const all = place.match(COLOUR_VALUES) ?? [first];
  return all.map((value) => value.slice(0, MAX_COLOUR_VALUE_LENGTH));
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
    const literal = colourLiteralIn(place);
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
