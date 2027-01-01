/**
 * DG-610: an asset's brand mode, the colours its text holds and the rules about both
 * (docs/managed-platform-contract.md, "Brand mode and Public").
 *
 * - An asset is on brand unless its front matter (a diagram: its top-level mapping) holds
 *   `brand: off`, next to its design choice (`design:`, a story's `template:`, a diagram's
 *   `theme:`). There is no document column: the mode is part of the exact YAML, so switching
 *   it is an ordinary revision.
 * - `brandReading(kind, text)`: the brand line of a stored text as src/spec/brand-rules.mjs
 *   `readBrand` reads it, one of four states: `on` (no line, or `on`), `off` (exactly `off`),
 *   `invalid` (any other line, with a message) and `unreadable` (YAML that cannot be read).
 *   `invalid` and `unreadable` are neither: they allow no colour and are not on brand for
 *   Public. Null for a kind without a brand mode (`BRAND_KINDS`).
 * - `brandOf(kind, text)`: "on" or "off", and null for every other answer.
 * - `brandSwitch(kind, before, after)`: the audit action a revision that changes the mode
 *   writes (`document.brand-off` or `document.brand-on`), or null when the mode is unchanged.
 *   A new document written off brand counts as a switch from on brand.
 * - `requireColoursGone(kind, before, after)`: refuses a diagram or story going back on brand
 *   with colours left (`brand-colours-left`); `requireBrandLine(kind, text)` a malformed brand
 *   line where the text must be valid (`brand-line-invalid`).
 * - `fillColourProblems(inspection)`: for a diagram refused as invalid content, its errors about a
 *   colour where a fill name belongs, in the dialect's own sentence.
 * - `brandFacts(kind, text)`: what the Public check reads, with the colours the text holds. What
 *   counts depends on the kind:
 *   - a diagram by position (brand-rules.mjs `countedColours`): `fill` and `titleFill` of its
 *     boxes, a colour name too. An illustration's own artwork never counts.
 *   - a document never: no colour written in it is drawn.
 *   - a story by text: the literal colours (a `#…` hex or a colour function, story-html.mjs
 *     `colourLiteralIn`, the detector the story and design checks use) in a top-level string of
 *     its front matter, the ones the story compiler refuses a colour in (story-compile.mjs), or
 *     in a `style`, `color` or `bgcolor` attribute of its body. Its waiting screen
 *     (`waitingScreen.source`) is a slide body too and counts as one; no other nested value of
 *     the front matter is drawn or counts. In an HTML tag of a body, `fill` and `stroke` count
 *     too, and so does a colour name (`red`, colour-names.mjs), which prose about a colour never
 *     does. An attribute's character references (`&#35;`) are read as what they stand for.
 *     Markdown code (fences, and spans within one line) draws no colour and does not count; what
 *     may not be code on the story's page counts.
 *   Any one of them makes a redraw impossible (`redraw: false` on the refusal).
 *
 * Nothing here reads the store, decides a permission or writes; the services do.
 */
import { parseDocument } from "yaml";
import { colourLiteralIn } from "./story-html.mjs";
import { colourNamesIn, isColourName } from "./colour-names.mjs";
import { RESOLVER_KIND, subjectData } from "./design-resolution.mjs";
import { frontMatterOf } from "./document-inspection.mjs";
import { YAML_WRITE_LIMITS, safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import { StoreError } from "./store-errors.mjs";
import { parsePresentation, walkSlide } from "./story-source.mjs";
import { waitingScreenDocument } from "./story-waiting.mjs";
import {
  COLOUR_KEYS,
  countedColours,
  isColourLiteral,
  readBrand,
} from "../../src/spec/brand-rules.mjs";
import { followsFolder } from "../../src/spec/theme-resolution.mjs";

/** The front-matter key of the brand mode. */
export const BRAND_KEY = "brand";
/** The value that switches an asset off brand. */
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
/** The rule of a save that goes back on brand while custom colours are left (400). */
export const COLOURS_LEFT_RULE = "brand-colours-left";
/** The rule of a brand line that is neither on nor off, where the text must be valid (400). */
export const BRAND_LINE_RULE = "brand-line-invalid";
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

/**
 * A diagram's top level with its YAML aliases read, or null. The design resolver refuses an alias;
 * the dialect accepts one, so a valid diagram may hold it and its brand line still counts. The
 * write bounds hold first: they limit what the aliases may add and refuse one inside itself.
 */
function aliasedDiagram(text) {
  if (yamlWriteProblem(text) !== null) return null;
  try {
    const document = parseDocument(text, {
      uniqueKeys: true,
      prettyErrors: false,
    });
    if (document.errors.length) return null;
    const data = document.toJS({ maxAliasCount: YAML_WRITE_LIMITS.aliases });
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

/** Whether `yaml` is readable and holds nothing (blank, or comments alone). */
function holdsNothing(yaml) {
  if (yamlWriteProblem(yaml) !== null) return false;
  try {
    const read = safeYaml(yaml);
    return read.ok && read.value === null;
  } catch {
    return false;
  }
}

/**
 * What the brand line and the colours of a text are read from: the design resolver's own reading
 * (`subjectData`). Where that has none, `{}` for a text without front matter (on brand) and
 * null for one that cannot be read.
 */
function brandData(kind, text, data = subjectData(kind, text)) {
  if (data !== null) return data;
  if (kind === "diagram") return aliasedDiagram(text);
  if (kind === "story")
    return parsePresentation(text).frontMatter === null ? {} : null;
  const front = frontMatterOf(text);
  if (front === null) return {};
  return front.closed && holdsNothing(front.yaml) ? {} : null;
}

const carriesBrand = (kind, text) =>
  BRAND_KINDS.includes(kind) && typeof text === "string";

/** `readBrand`'s answer for a stored text of `kind`, or null for a kind without a brand mode. */
export const brandReading = (kind, text) =>
  carriesBrand(kind, text) ? readBrand(brandData(kind, text)) : null;

/** "on" or "off", or null: a kind without a brand mode, or a line that says neither. */
export function brandOf(kind, text) {
  const state = brandReading(kind, text)?.state;
  return state === "on" || state === "off" ? state : null;
}

/**
 * The audit action of a revision of `kind` from text `before` (null: new) to `after`. A broken
 * line is no switch. Going off brand from one is written, and going on brand from one is not:
 * the mode before is not known then.
 */
export function brandSwitch(kind, before, after) {
  const now = brandOf(kind, after);
  if (now === null) return null;
  const was = before === null ? "on" : brandOf(kind, before);
  if (was === now || (was === null && now === "on")) return null;
  return BRAND_AUDIT[now];
}

/** Said after the colour sentence when the colours are not all that is wrong. */
export const OTHER_ERRORS = "The diagram has other errors as well.";

/** What stands at an issue's `path` (`nodes[0].children[1].fill`) in parsed text. */
function valueAt(data, path) {
  let value = data;
  for (const [, key, index] of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    const at = key ?? index;
    if (
      value === null ||
      typeof value !== "object" ||
      !Object.hasOwn(value, at)
    )
      return undefined;
    value = value[at];
  }
  return value;
}

/**
 * Why a diagram's text was refused, where that is a colour in `fill` or `titleFill`: problems as
 * `storySaveProblems` gives a story's, each sentence once, at the line of its first colour. The
 * sentence is the dialect's (src/spec/dialect/fill-names.ts `refineFillIssue`): for a colour it
 * holds fill names and how to go on, never the value or the path. Anything else that is wrong is
 * only said to be there, in a fixed sentence; an embedded diagram's errors are such. Empty without
 * a colour error. `errors`: how many errors the refusal counts, those outside the inspection too.
 */
export function fillColourProblems(inspection, errors = 0) {
  const text = inspection?.yamlText;
  const issues = (inspection?.issues ?? []).filter(
    (issue) => issue?.severity === "error",
  );
  const maybe = issues.filter(
    (issue) =>
      issue.stage === "dialect" &&
      issue.code === "not-in-enum" &&
      COLOUR_KEYS.includes(String(issue.path).split(".").at(-1)),
  );
  if (!maybe.length || typeof text !== "string") return [];
  const data = brandData("diagram", text);
  const colours = maybe.filter(({ path }) =>
    isColourLiteral(valueAt(data, path)),
  );
  if (!colours.length) return [];
  const lines = new Map();
  for (const { message, range } of colours)
    if (!lines.has(message)) lines.set(message, range?.start?.line ?? null);
  if (Math.max(issues.length, errors) > colours.length)
    lines.set(OTHER_ERRORS, null);
  return [...lines].map(([message, line]) => ({
    message,
    sceneId: null,
    line,
  }));
}

/** The most colour values a refusal lists, and the most characters of each. */
export const MAX_COLOUR_VALUES = 20;
export const MAX_COLOUR_VALUE_LENGTH = 120;

// A value is looked at, not taken: another attribute may start inside what only looks like one (a
// quote in prose or in code), and is found as well. Each look ends at the next quote of its kind.
const BODY_COLOUR_ATTRIBUTE =
  /\b(?:style|color|bgcolor)\s*=\s*(?:"(?=([^"]*)")|'(?=([^']*)')|([^\s"'=<>`]+))/gi;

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

/**
 * The tag of `text` whose name ends at `from`: `{ end, found }`, where it ends and its attributes
 * that take a colour, in order (`{ at, name, value }`). Null for what never ends: no tag.
 */
function tagFrom(text, from) {
  const found = [];
  let at = from;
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
  return TAG_END.test(text) ? { end: TAG_END.lastIndex, found } : null;
}

/** The attributes of the tags of `text` that take a colour, in order. */
function* tagAttributes(text) {
  const starts = new RegExp(TAG_START);
  while (starts.test(text)) {
    const tag = tagFrom(text, starts.lastIndex);
    if (tag === null) continue;
    // What a tag holds in its quotes is no tag.
    starts.lastIndex = tag.end;
    yield* tag.found;
  }
}

const blanked = (text) => text.replace(/[^\r\n]/g, " ");
/** Text the story compiler reads as HTML, where a backtick is a character like any other. */
const HTML_TEXT = /^\s*<[a-z/!]/i;
/** Where a formula starts (src/spec/document-formulas.mjs `findDirectives`). */
const FORMULA = /:(?:value|calc)\[/;

/**
 * The code spans of one text of a slide, as `[start, end]` in the story; `lines` are its lines
 * (`{ text, start }`). The story's sanitizer pairs backticks over the whole text, its renderer
 * over each list item and each table cell, and neither as CommonMark does. A span is taken only
 * where all of them agree: single backticks that pair up within one line (one cell of it), with
 * every backtick before them paired in the same way. From the first that does not, or the first
 * tag outside a span, the rest of the text counts: a colour reported too often only costs a
 * redraw, one that is missed goes to Public. So does the rest from the first formula: the page is
 * drawn from its result, which may hold other backticks than its text.
 */
function* spansOf(lines) {
  if (!lines.some(({ text }) => text.includes("`"))) return;
  if (HTML_TEXT.test(lines[0].text)) return;
  for (const { text, start } of lines)
    for (const { 0: cell, index } of text.matchAll(/[^|]+/g)) {
      const next = /`+|<[a-z/!]|:(?:value|calc)\[/gi;
      for (let open; (open = next.exec(cell)) !== null;) {
        if (open[0] !== "`") return;
        const close = /`+/g;
        close.lastIndex = next.lastIndex;
        if (close.exec(cell)?.[0] !== "`") return;
        if (FORMULA.test(cell.slice(open.index, close.lastIndex))) return;
        next.lastIndex = close.lastIndex;
        yield [start + index + open.index, start + index + close.lastIndex];
      }
    }
}

/**
 * Story `text` with the Markdown code of its body blanked, every other character in its place.
 * Slides, fences and texts are the ones the story page is drawn from (story-source.mjs
 * `parsePresentation`), so what is no code there is never blanked here. Indented lines and the
 * speaker notes count as they stand.
 */
function withoutCode(text) {
  if (!/`|~~~/.test(text)) return text;
  let slides;
  try {
    ({ slides } = parsePresentation(text));
  } catch {
    return text;
  }
  const code = [];
  // One by one: a text may hold more spans than a call takes arguments.
  const add = (spans) => {
    for (const span of spans) code.push(span);
  };
  for (const slide of slides)
    for (const node of [slide.title, slide.subtitle, ...walkSlide(slide)])
      if (node?.type === "heading")
        add(
          spansOf([
            { text: node.text, start: node.textEnd - node.text.length },
          ]),
        );
      else if (node?.type === "text" && !node.fenced) add(spansOf(node.lines));
      else if (node?.type === "text")
        for (const line of node.lines)
          code.push([line.start, line.start + line.text.length]);
  let out = "",
    done = 0;
  for (const [start, end] of code.sort((a, b) => a[0] - b[0])) {
    out += text.slice(done, start) + blanked(text.slice(start, end));
    done = end;
  }
  return out + text.slice(done);
}

/**
 * Where the body of story `text` starts: behind its front matter, as story-source.mjs
 * `parsePresentation` ends it, or 0 without one.
 */
function bodyStart(text) {
  if (!/^\uFEFF?---\r?\n/.test(text)) return 0;
  const close = /\n---[^\S\n]*(?:\n|$)/.exec(text);
  return close === null ? 0 : close.index + close[0].length;
}

/**
 * Where a colour can stand in a story (see above), each as `{ value, names }` with the colour
 * names found there (`namesIn`): the top-level strings of its front matter `data`, its waiting
 * screen, then its body. A front matter that cannot be read (`data` null) is read as body text.
 */
function* colourPlaces(story, data) {
  for (const value of Object.values(data ?? {}))
    if (typeof value === "string") yield { value, names: [] };
  const waiting = data?.waitingScreen?.source;
  // Read as the document the compiler makes of it, so that its code is the same code.
  if (typeof waiting === "string")
    yield* bodyPlaces(waitingScreenDocument(waiting));
  yield* bodyPlaces(story, data === null ? 0 : bodyStart(story));
}

/** The attributes of story text `story` from `from` on that take a colour, in order. */
function* bodyPlaces(story, from = bodyStart(story)) {
  const text = withoutCode(story).slice(from),
    places = [];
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
    cut = (value) => value.slice(0, MAX_COLOUR_VALUE_LENGTH);
  let literals = 0,
    next = 0;
  if (first !== null)
    for (const match of place.matchAll(COLOUR_VALUES)) {
      literals += 1;
      for (; next < names.length && names[next].at < match.index; next += 1)
        yield cut(names[next].value);
      yield cut(match[0]);
      // A name inside a function (`rgb(from red r g b)`) is part of that function's value.
      const end = match.index + match[0].length;
      while (next < names.length && names[next].at < end) next += 1;
    }
  // Only a guard, should the detector ever know a form that COLOUR_VALUES does not.
  if (first !== null && literals === 0) yield cut(first);
  for (; next < names.length; next += 1) yield cut(names[next].value);
}

/** Every colour that counts in a text of `kind` (see above), in order; `data` is `brandData`'s. */
function* coloursIn(kind, text, data) {
  if (kind === "diagram") yield* countedColours(data);
  else if (kind === "story")
    for (const place of colourPlaces(text, data)) yield* coloursOf(place);
}

/** The first `MAX_COLOUR_VALUES` of `colours`, distinct without case, and whether there are `more`. */
function listed(colours) {
  const found = new Map();
  for (const value of colours) {
    const key = value.toLowerCase();
    if (found.has(key)) continue;
    if (found.size === MAX_COLOUR_VALUES)
      return { values: [...found.values()], more: true };
    found.set(key, value);
  }
  return { values: [...found.values()], more: false };
}

/**
 * What the Public check reads of a text of `kind`: whether it is `off` brand, how its brand line
 * is `broken` (`"invalid"`, `"unreadable"` or false), whether it `follows` the nearest folder's design
 * system (it names no design of its own), and its `colourValues`: the distinct colours that count
 * (compared without case) in order of appearance, at most `MAX_COLOUR_VALUES`, each as written (a
 * function with its arguments) up to `MAX_COLOUR_VALUE_LENGTH`. Null for a kind without a brand
 * mode.
 */
export function brandFacts(kind, text) {
  if (!carriesBrand(kind, text)) return null;
  const own = subjectData(kind, text),
    data = brandData(kind, text, own),
    { state } = readBrand(data);
  return Object.freeze({
    off: state === "off",
    broken: state === "off" || state === "on" ? false : state,
    follows: followsFolder(RESOLVER_KIND[kind], own),
    colourValues: Object.freeze(listed(coloursIn(kind, text, data)).values),
  });
}

/**
 * Refuses text `after` of `kind` when it is on brand, the text `before` it was not, and colours
 * that only an off-brand asset may hold are left in it (`coloursIn`): `invalid-input`, rule
 * `brand-colours-left`, with `brandColours: { values, more }`. A `before` whose line is broken
 * counts as off brand, so breaking it first is no way round. `after` is the text the caller just
 * sent: the values come from it alone, and nothing of `before` is told. A document takes no custom
 * colour, so none is ever left in one.
 */
export function requireColoursGone(kind, before, after) {
  if (!carriesBrand(kind, after)) return;
  const data = brandData(kind, after);
  if (readBrand(data).state !== "on") return;
  const brandColours = listed(coloursIn(kind, after, data));
  if (!brandColours.values.length) return;
  if (brandReading(kind, before)?.state === "on") return;
  throw refusal(COLOURS_LEFT_RULE, { brandColours });
}

/**
 * Refuses `text` of `kind` when its brand line says neither on nor off: `invalid-input`, rule
 * `brand-line-invalid`, with `readBrand`'s message as `brandLine`. YAML that cannot be read at all
 * is the content check's to refuse.
 */
export function requireBrandLine(kind, text) {
  const reading = brandReading(kind, text);
  if (reading?.state === "invalid")
    throw refusal(BRAND_LINE_RULE, { brandLine: reading.message });
}

/**
 * The refusal of `rule` with its `details`. The route layers hand a brand refusal's details on as
 * `brandRefusal`, unread; http.mjs `brandAnswer` writes the answer by the rule, field by field.
 */
const refusal = (rule, details) =>
  Object.assign(new StoreError("invalid-input"), {
    rule,
    ...details,
    brandRefusal: Object.freeze({ ...details }),
  });
