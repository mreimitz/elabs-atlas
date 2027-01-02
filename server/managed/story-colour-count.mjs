/**
 * DG-610: which colours of a story's text only an off-brand story may keep, by one rule for the
 * server (brand-mode.mjs `brandFacts`) and the browser (src/managed/story-colours.ts).
 *
 * A story counts by text: the literal colours (a `#…` hex or a colour function, story-html.mjs
 * `colourLiteralIn`, the detector the story and design checks use) in a top-level string of
 * its front matter, the ones the story compiler refuses a colour in (story-compile.mjs), or
 * in a `style`, `color` or `bgcolor` attribute of its body. Its waiting screen
 * (`waitingScreen.source`) is a slide body too and counts as one; no other nested value of
 * the front matter is drawn or counts. In an HTML tag of a body, `fill` and `stroke` count
 * too, and so does a colour name (`red`, colour-names.mjs), which prose about a colour never
 * does. An attribute's character references (`&#35;`) are read as what they stand for.
 * Markdown code (fences, and spans within one line) draws no colour and does not count; what
 * may not be code on the story's page counts.
 *
 * The browser bundles this module: it reads no store and no design, and imports no Node API.
 */
import { colourLiteralIn } from "./story-html.mjs";
import { colourNamesIn, isColourName } from "./colour-names.mjs";
import { parsePresentation, walkSlide } from "./story-source.mjs";
import { waitingScreenDocument } from "./story-waiting.mjs";

/** The most characters of each colour value a refusal lists. */
export const MAX_COLOUR_VALUE_LENGTH = 120;

// A value is looked at, not taken, quoted or not: another attribute may start inside what only looks
// like one (a quote in prose or in code, a word behind `color=` in prose), and is found as well.
// Linear: each look ends at the next quote of its kind, an unquoted one at the next `=` or space, so
// no two looks of a kind cover the same text; a run of spaces belongs to the one name before it.
const BODY_COLOUR_ATTRIBUTE =
  /\b(?:style|color|bgcolor)\s*=\s*(?:"(?=([^"]*)")|'(?=([^']*)')|(?=([^\s"'=<>`]+)))/gi;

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

/**
 * Every colour of story `text`, in order of appearance, each found as it is asked for; `data` is
 * its front matter's, or null where that cannot be read.
 */
export function* storyColoursIn(text, data) {
  for (const place of colourPlaces(text, data)) yield* coloursOf(place);
}
