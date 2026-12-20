/**
 * DG-609: a design system started from a PDF brand guide. Pure: no I/O, no network, no clock, no
 * model (Atlas calls none). `extractBrandGuide(convertAnswer)` reads the convert service's
 * answer for the PDF (DG-388, convert-service-client.mjs: `{ markdown, pictures, report }`, each
 * picture `{ id, mediaType, width, height }` with its content as `bytes`, the checked answer the
 * client returns, or as `contentBase64`, the protocol's wire form) and answers
 * `{ data, checks, problems, pictures }` (design-import-common.mjs). Every value it fills carries
 * exactly one check: a brand guide is read by rules of thumb, so a person confirms each.
 *
 * What it reads from the Markdown, line by line and always in the same order:
 *
 * - colours: HEX (`#RRGGBB`, `#RGB`, `HEX 0A9646`), and RGB (`RGB 10, 150, 70`, `R 10 G 150 B 70`)
 *   where no HEX stands within three lines of it (a guide that gives both names one colour
 *   twice). A value seen before is not taken again. Its name is the nearest label words: a
 *   table row's first wordy cell, else the words before (or after) the value on its line, else
 *   the closest wordy line above it. Its role is guessed from those words, then the line, then
 *   the section heading (`ROLE_WORDS`: primary, secondary, accent, background, text, ...), each
 *   role taken once; a colour no word places is unassigned (`brand.unassigned-<n>`, in the order
 *   found). Light values only: no dark value is filled;
 * - typefaces: family names next to font words (font, typeface, typography, family, headline,
 *   heading, body), in a table column headed by one, or standing alone as a heading, a bold line
 *   or a short list item in a section about type. Weight words after a family become its
 *   weights. The use is Headings or Text by the words around it, else the first free one;
 * - logos: pictures the Markdown places near logo words (in the picture's alt text, on its
 *   line, on the two lines above, or in its section heading). The first on a dark ground (dark,
 *   inverse, reversed, negative, knockout, white words) is the dark logo; the first other one
 *   the light logo. Other logo pictures are not taken (a guide shows misuse examples), and a
 *   problem counts them.
 *
 * Each line has its whitespace runs collapsed to one space and is cut to `MAX_LINE_CHARS` before
 * any pattern runs. Each pattern costs time in proportion to the line it reads (see
 * `MAX_LINE_CHARS`), and what a line's neighbours, its sections and its table header add is
 * worked out once per line, section or table, not again for each value, picture or row, so a
 * read stays linear in the Markdown's length.
 *
 * `from` says where: `page N` when the Markdown carries page markers (`<!-- page N -->`,
 * `<!-- page break -->`, a form feed, or a line that is only `Page N` or `Page N of M`), and the
 * section heading the value stands under. Name and brand fields are not filled. An answer that
 * is not one (no Markdown text) is refused 422; Markdown or pictures past the protocol's bounds
 * 413 (`DesignImportError`).
 */
import {
  CONVERT_PICTURE_MEDIA_TYPES,
  MAX_CONVERT_MARKDOWN_BYTES,
  MAX_CONVERT_PICTURES,
} from "./convert-service-client.mjs";
import { roleLabel } from "./design-system-roles.mjs";
import {
  cleanText,
  createCollector,
  DesignImportError,
  formatOfMediaType,
  MAX_IMPORT_COLOURS,
  MAX_IMPORT_TYPE,
  SMALL_THEME_ARTWORK_BYTES,
} from "./design-import-common.mjs";

/** The role a colour takes when no word places it: this prefix and its place in the order. */
export const UNASSIGNED_ROLE_PREFIX = "brand.unassigned-";

/**
 * Words that place a colour, in the order they are tried; each names the brand roles it may
 * take, the first one still free wins.
 */
export const ROLE_WORDS = Object.freeze([
  [/\bdark (?:background|surface|ground)s?\b/i, ["surface-dark"]],
  [
    /\b(?:background|surface|paper|canvas)s?\b/i,
    ["surface", "surface-alt", "surface-dark"],
  ],
  [/\b(?:headlines?|headings?|titles?)\b/i, ["ink-strong", "ink"]],
  [/\b(?:text|body|ink|copy|typography)\b/i, ["ink", "ink-strong"]],
  [/\b(?:hyper)?links?\b/i, ["link", "link-visited"]],
  [/\b(?:primary|main|core)\b/i, ["accent", "accent-strong"]],
  [/\bsecondary\b/i, ["accent-2", "contrast"]],
  [
    /\b(?:accents?|highlights?|tertiary)\b/i,
    ["accent", "highlight", "accent-2", "contrast"],
  ],
  [/\b(?:neutral|muted|grey|gray)\b/i, ["muted"]],
  [/\b(?:borders?|rules?|dividers?|outlines?)\b/i, ["rule"]],
]);

/** The most logo pictures looked at before the rest are only counted. */
const MAX_LOGO_CANDIDATES = 50;
const MAX_LABEL_WORDS = 6;

const HEX_CODE = /(^|[^&\w#/])#([0-9a-f]{6}|[0-9a-f]{3})(?![\w-])/gi;
/**
 * The longest line read, in characters; the rest of a longer line is cut off. Every line has its
 * whitespace runs collapsed to one space and is cut to this length before any pattern below
 * runs. That cap alone does not keep a read linear: a pattern that can start at every position
 * of a line and run to its end costs the square of the cap on every line, which over 8 MiB of
 * lines blocks the server for many seconds. So no pattern below puts two quantifiers over the same characters next to
 * or inside each other, a pattern whose start may fall inside a word refuses that start with a
 * lookbehind over every character its words may hold, and the words of a name are bounded
 * (`CAPITAL_WORD`). The readers below look at a line's values, its neighbours, its sections and
 * its table header once per line (or once per section and table), never once per value found.
 */
export const MAX_LINE_CHARS = 4096;

// Spaces in the patterns below are single spaces: lines arrive collapsed (`linesOf`).
const HEX_WORD = /\bhex(?:adecimal)?(?: ?:)? ?#?([0-9a-f]{6})\b/gi;
const RGB_SEPARATOR = String.raw`(?: ?[,;/] ?| )`;
const RGB_TRIPLE = new RegExp(
  String.raw`\bRGB(?: ?:)? ?\(? ?(\d{1,3})(?!\d)${RGB_SEPARATOR}(\d{1,3})(?!\d)${RGB_SEPARATOR}(\d{1,3})\b ?\)?`,
  "gi",
);
const RGB_LETTERS =
  /\bR:? ?(\d{1,3})(?!\d)(?: ?[,;/])? ?G:? ?(\d{1,3})(?!\d)(?: ?[,;/])? ?B:? ?(\d{1,3})\b/g;
/** Codes of other colour systems, removed before a line's words become a name. */
const OTHER_CODES = [
  new RegExp(
    String.raw`\bCMYK(?: ?:)? ?\(? ?\d{1,3}(?!\d)%?(?:${RGB_SEPARATOR}\d{1,3}(?!\d)%?){3} ?\)?`,
    "gi",
  ),
  /\b(?:Pantone|PMS):? ?[\w-]{1,20}(?: (?:C|U|CP|UP|TCX|TPX))?\b/gi,
  /\bRAL:? ?\d{4}\b/gi,
  /\b(?:HEX|RGB|CMYK|RAL|sRGB|Pantone|PMS)\b/gi,
];
const FILLER_START = /^(?:our|the|a|an|this|these|use|uses) /i;
const FILLER_END = / (?:is|are|was|of|in|as|at|to|for|on|and|or|use|uses|=)$/i;

const PAGE_COMMENT = /^ ?<!-- ?page(?:[ _-]?break)? ?:? ?(\d{1,5})? ?--> ?$/i;
const PAGE_LINE = /^ ?page (\d{1,5})(?: of \d{1,5})? ?$/i;
const HEADING = /^ ?(#{1,6}) (.+)$/;
const FENCE = /^ ?(?:```|~~~)/;
const PICTURE_REF = /!\[([^[\]]*)\]\(picture:([a-z0-9-]{1,64})\)/g;

const FONT_WORDS =
  /\b(?:fonts?|typefaces?|typography|type famil(?:y|ies)|font famil(?:y|ies))\b/i;
const HEADING_USE = /\b(?:headlines?|headings?|titles?|display)\b/i;
const TEXT_USE = /\b(?:body|text|copy|paragraphs?)\b/i;
const LOGO_WORDS =
  /\b(?:logos?|logotypes?|wordmarks?|brand ?marks?|emblems?|signets?)\b/i;
const DARK_WORDS =
  /\b(?:dark|inverse|inverted|reversed?|negative|knock-?out|white|on black)\b/i;

/**
 * One word of a family name: a capital or digit and at most 63 word characters, and the word must
 * end there, so a longer word is never half taken and backtracking within a word stays bounded.
 */
const CAPITAL_WORD = String.raw`[A-Z0-9][\w&'.+-]{0,63}(?![\w&'.+-])`;
const CAPITAL_RUN = `${CAPITAL_WORD}(?: ${CAPITAL_WORD}){0,5}`;
/** A word matched in any case, while the rest of its pattern keeps its case (no `i` flag). */
const anyCase = (word) =>
  word.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
const KEYWORDS = [
  "fonts",
  "font",
  "typefaces",
  "typeface",
  "font family",
  "font families",
  "type family",
  "type families",
  "family",
  "families",
  "headlines",
  "headline",
  "headings",
  "heading",
  "body copy",
  "body text",
  "body",
  "display",
  "titles",
  "title",
]
  .map((w) => anyCase(w))
  .join("|");
const AFTER_KEYWORD = new RegExp(
  String.raw`\b(?:${KEYWORDS}) ?(?:is|IS|:|–|—|-|=) ?["“']?(${CAPITAL_RUN})`,
  "g",
);
const BEFORE_KEYWORD = new RegExp(
  // The lookbehind holds every character a word may: a name starts only where a word does.
  String.raw`(?<![\w&'.+-])(${CAPITAL_RUN}) (?:${anyCase("font")}|${anyCase("typeface")})\b`,
  "g",
);
const USE_FOR = new RegExp(
  String.raw`\b[Uu]se (${CAPITAL_RUN}) (?:for|in|on)\b`,
  "g",
);
/** Words a family name never starts with (case ignored). */
const NOT_FIRST = new Set([
  "font",
  "fonts",
  "typeface",
  "typefaces",
  "typography",
  "type",
  "family",
  "families",
  "headline",
  "headlines",
  "heading",
  "headings",
  "title",
  "titles",
  "display",
  "body",
  "copy",
  "text",
  "primary",
  "secondary",
  "tertiary",
  "main",
  "brand",
  "our",
  "the",
  "use",
  "using",
  "for",
  "and",
  "or",
  "a",
  "an",
  "is",
  "it",
  "this",
  "web",
  "print",
  "digital",
  "fallback",
  "alternative",
  "alternate",
  "system",
  "default",
  "corporate",
]);
/** Weight and style words a family name ends in; they become its weights. */
const WEIGHT_WORDS = Object.freeze({
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  book: 400,
  normal: 400,
  roman: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
});
const STYLE_WORDS = new Set(["italic", "oblique"]);
/** Single words that are section names or codes, never a family. */
const NOT_A_FAMILY = new Set([
  "rgb",
  "hex",
  "cmyk",
  "pdf",
  "pantone",
  "pms",
  "ral",
  "pt",
  "px",
  "weights",
  "weight",
  "usage",
  "hierarchy",
  "sizes",
  "size",
  "scale",
  "examples",
  "example",
  "overview",
  "guidelines",
  "rules",
  "spacing",
  "leading",
  "tracking",
  "kerning",
  "alignment",
  "styles",
  "style",
  "specimen",
  "licensing",
  "licence",
  "license",
  "download",
  "pairing",
  "introduction",
  "contents",
  "colour",
  "color",
  "colours",
  "colors",
  "logo",
  "logos",
]);

function refusal(reason, bound) {
  return new DesignImportError(reason, { bound, what: "converted PDF" });
}

/** The characters every replacement in `plain` starts at; a text without them is plain already. */
const MARKS = /[[*_`~\\]/;
/** Markdown emphasis, code and link marks off, as plain words. */
const plain = (text) =>
  !MARKS.test(String(text))
    ? String(text)
    : String(text)
        .replace(PICTURE_REF, " ")
        .replace(/\[([^[\]]*)\]\([^()]*\)/g, "$1")
        .replace(/[*_`~]+/g, "")
        .replace(/\\([!-/:-@[-`{-~])/g, "$1");

/** Words that name something: letters left after codes, numbers and marks are removed. */
function nameWords(text) {
  let rest = plain(text)
    .replace(HEX_CODE, "$1 ")
    .replace(HEX_WORD, " ")
    .replace(RGB_TRIPLE, " ")
    .replace(RGB_LETTERS, " ");
  for (const code of OTHER_CODES) rest = rest.replace(code, " ");
  rest = rest
    .replace(/<[^<>]*>/g, " ")
    .replace(/[\d%]+/g, " ")
    .replace(/[|:;,()[\]{}=•·–—/\\#>+-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  for (let i = 0; i < 3; i += 1)
    rest = rest.replace(FILLER_START, "").replace(FILLER_END, "").trim();
  if ((rest.match(/\p{L}/gu) ?? []).length < 2) return null;
  const words = rest.split(" ");
  if (words.length > MAX_LABEL_WORDS) return null;
  const label = cleanText(words.join(" "), 80);
  return label && label.charAt(0).toUpperCase() + label.slice(1);
}

const channel = (n) => n.toString(16).padStart(2, "0");
const expand = (hex) =>
  hex.length === 3
    ? hex
        .split("")
        .map((c) => c + c)
        .join("")
    : hex;

/** A line cut to `MAX_LINE_CHARS`, never between the two halves of a surrogate pair. */
function capped(line) {
  if (line.length <= MAX_LINE_CHARS) return line;
  const high = /[\uD800-\uDBFF]/.test(line[MAX_LINE_CHARS - 1]);
  return line.slice(0, high ? MAX_LINE_CHARS - 1 : MAX_LINE_CHARS);
}

/** A table row: a line that starts and ends with a pipe. */
function isTableRow(line) {
  const t = line.trim();
  return t.length > 1 && t.startsWith("|") && t.endsWith("|");
}

/** A table's rule row (`| --- | :-: |`): pipes, colons, spaces and dashes, two dashes a cell. */
function isTableRule(line) {
  if (!/^[ |:-]+$/.test(line)) return false;
  const cells = line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|");
  return cells.every((c) => c.includes("--"));
}

/** A heading's words without the closing hashes Markdown allows (`## Colour ##`). */
function headingText(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === " ") end -= 1;
  let hashes = end;
  while (hashes > 0 && text[hashes - 1] === "#") hashes -= 1;
  if (hashes < end && (hashes === 0 || text[hashes - 1] === " ")) end = hashes;
  return text.slice(0, end).trim();
}

/** The lines of the Markdown, each with its page, its section and its table cells. */
function linesOf(markdown) {
  const out = [];
  let page = null;
  let path = [];
  // One array per heading path, shared by its lines, so readers work a section out once.
  let sections = [];
  let fence = false;
  let header = null;
  for (const raw of markdown.split(/\r\n?|\n/)) {
    if (raw.includes("\f")) page = (page ?? 1) + raw.split("\f").length - 1;
    // Before any pattern: whitespace runs (form feeds too) to one space, then the length cap.
    const line = capped(raw.replace(/\s+/g, " "));
    const comment = PAGE_COMMENT.exec(line);
    if (comment) {
      page = comment[1] ? Number(comment[1]) : (page ?? 1) + 1;
      continue;
    }
    if (FENCE.test(line)) {
      fence = !fence;
      continue;
    }
    const pageLine = fence ? null : PAGE_LINE.exec(line);
    if (pageLine) {
      page = Number(pageLine[1]);
      continue;
    }
    const heading = fence ? null : HEADING.exec(line);
    const row = !fence && isTableRow(line);
    const cells = row
      ? line
          .trim()
          .replace(/^\||\|$/g, "")
          .split(/(?<!\\)\|/)
          .map((c) => c.trim())
      : null;
    if (row && isTableRule(line)) {
      // The row above the rule is the table's header.
      const previous = out[out.length - 1];
      if (previous?.cells) {
        previous.header = true;
        header = previous.cells.map((c) => plain(c));
      }
      continue;
    }
    if (!row) header = null;
    if (heading) {
      const level = heading[1].length;
      path = [
        ...path.filter((h) => h.level < level),
        { level, text: cleanText(plain(headingText(heading[2]))) },
      ].filter((h) => h.text);
      sections = path.map((h) => h.text).reverse();
    }
    out.push({
      text: line,
      page,
      section: sections[0] ?? null,
      sections,
      heading: Boolean(heading),
      cells,
      tableHeader: row ? header : null,
      fence,
    });
  }
  return out;
}

function fromOf(line) {
  const parts = [];
  if (line.page) parts.push(`page ${line.page}`);
  if (line.section && !line.heading) parts.push(`section "${line.section}"`);
  else if (line.section) parts.push(`heading "${line.section}"`);
  return parts.length ? parts.join(", ") : "the document";
}

// ---------------------------------------------------------------------------------------------
// Colours

/** The colour values on one line, in the order they stand: `{ hex, at, rgb }`. */
function valuesOn(text) {
  const values = [];
  for (const m of text.matchAll(HEX_CODE))
    values.push({
      hex: `#${expand(m[2]).toLowerCase()}`,
      at: m.index + m[1].length,
      end: m.index + m[0].length,
      rgb: false,
    });
  for (const m of text.matchAll(HEX_WORD))
    values.push({
      hex: `#${m[1].toLowerCase()}`,
      at: m.index,
      end: m.index + m[0].length,
      rgb: false,
    });
  for (const pattern of [RGB_TRIPLE, RGB_LETTERS])
    for (const m of text.matchAll(pattern)) {
      const parts = [m[1], m[2], m[3]].map(Number);
      if (parts.some((n) => n > 255)) continue;
      values.push({
        hex: `#${parts.map(channel).join("")}`,
        at: m.index,
        end: m.index + m[0].length,
        rgb: true,
      });
    }
  // One place, one value: a HEX word and its code overlap. Sorted by start, a value overlaps an
  // earlier one exactly when it starts before the furthest end so far.
  values.sort((a, b) => a.at - b.at || a.end - b.end);
  const kept = [];
  let furthest = -1;
  for (const value of values) {
    if (value.at >= furthest) kept.push(value);
    furthest = Math.max(furthest, value.end);
  }
  return kept;
}

const NO_VALUES = Object.freeze([]);
const hasValue = (line) => valuesOn(plain(line.text)).length > 0;

/** The label of the value at `value` on line `index`. */
function labelOf(lines, index, value) {
  const line = lines[index];
  if (line.cells) {
    for (const cell of line.cells) {
      if (valuesOn(plain(cell)).length) continue;
      const words = nameWords(cell);
      if (words) return words;
    }
    return null;
  }
  const text = plain(line.text);
  const before = nameWords(text.slice(0, value.at));
  if (before) return before;
  const after = nameWords(text.slice(value.end));
  if (after && valuesOn(text.slice(value.end)).length === 0) return after;
  for (let i = index - 1; i >= Math.max(0, index - 3); i -= 1) {
    const above = lines[i];
    if (!above.text.trim()) continue;
    if (hasValue(above)) return null;
    const words = nameWords(above.text);
    if (words) return words;
    if (above.heading) return null;
  }
  return null;
}

function roleFor(sources, free) {
  for (const source of sources) {
    if (!source) continue;
    for (const [pattern, roles] of ROLE_WORDS) {
      if (!pattern.test(source)) continue;
      const role = roles.find((r) => free(`brand.${r}`));
      if (role) return `brand.${role}`;
    }
  }
  return null;
}

function readColours(lines, { data, check, problem }) {
  const seen = new Set();
  const roles = new Set();
  let unassigned = 0;
  let left = 0;
  // Each line's values once; whether a HEX stands within three lines once per line, not per value.
  const valuesByLine = lines.map((line) => {
    const text = plain(line.text);
    // Every value holds a `#`, a digit or the word hex.
    if (!/[#\d]|hex/i.test(text)) return NO_VALUES;
    const values = valuesOn(text);
    return values.length ? values : NO_VALUES;
  });
  const hasHex = valuesByLine.map((values) => values.some((v) => !v.rgb));
  const hexNear = (index) => {
    const last = Math.min(lines.length - 1, index + 3);
    for (let i = Math.max(0, index - 3); i <= last; i += 1)
      if (hasHex[i] && lines[i].section === lines[index].section) return true;
    return false;
  };
  lines.forEach((line, index) => {
    let near = null;
    for (const value of valuesByLine[index]) {
      if (value.rgb && (near ??= hexNear(index))) continue;
      if (seen.has(value.hex)) continue;
      seen.add(value.hex);
      if (data.colours.length >= MAX_IMPORT_COLOURS) {
        left += 1;
        continue;
      }
      const label = labelOf(lines, index, value);
      let role = roleFor(
        [label, plain(line.text), ...line.sections],
        (r) => !roles.has(r),
      );
      if (!role) {
        unassigned += 1;
        role = `${UNASSIGNED_ROLE_PREFIX}${unassigned}`;
      }
      roles.add(role);
      data.colours.push({
        role,
        label: label ?? roleLabel(role),
        light: value.hex,
        dark: null,
      });
      check("colours", role, fromOf(line));
    }
  });
  if (left)
    problem(
      `${left} more colour${left === 1 ? " was" : "s were"} found but not taken: an import takes at most ${MAX_IMPORT_COLOURS}.`,
    );
  if (!data.colours.length)
    problem("No colour values were found in the guide.");
}

// ---------------------------------------------------------------------------------------------
// Typefaces

/** A family name and its weights from a run of capitalised words, or null. */
function familyOf(run) {
  const words = plain(run)
    .replace(/["“”'’]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  while (words.length && NOT_FIRST.has(words[0].toLowerCase())) words.shift();
  // A family's words start with a capital or a digit; the name ends at the first that does not.
  const cut = words.findIndex((w) => !/^[\p{Lu}0-9]/u.test(w));
  if (cut >= 0) words.length = cut;
  const weights = [];
  let italic = false;
  while (words.length) {
    const last = words[words.length - 1].toLowerCase().replace(/[-.]/g, "");
    if (Object.hasOwn(WEIGHT_WORDS, last)) weights.unshift(WEIGHT_WORDS[last]);
    else if (STYLE_WORDS.has(last)) italic = true;
    else if (/^\d{3}$/.test(last) && Number(last) % 100 === 0)
      weights.unshift(Number(last));
    else if (/^(?:fonts?|typefaces?|family)$/.test(last)) {
      /* a trailing font word */
    } else break;
    words.pop();
  }
  if (!words.length || words.length > 5) return null;
  if (words.length === 1 && NOT_A_FAMILY.has(words[0].toLowerCase()))
    return null;
  if (!/\p{L}/u.test(words[0])) return null;
  const family = cleanText(words.join(" "));
  if (!family) return null;
  const style = italic ? "italic" : "normal";
  return {
    family,
    weights: [...new Set(weights)].map((weight) => ({ weight, style })),
  };
}

/** Weight words that follow a family on its line ("Inter: Regular, Medium, Bold"). */
function weightsAfter(text) {
  const out = [];
  for (const word of text.toLowerCase().split(/[^a-z]+/))
    if (Object.hasOwn(WEIGHT_WORDS, word) && !out.includes(WEIGHT_WORDS[word]))
      out.push(WEIGHT_WORDS[word]);
  return out;
}

/** What a table header says about type: whether it names fonts, and the column of the family. */
function typeHeaderOf(header) {
  return {
    context: header.some((c) => FONT_WORDS.test(c) || /famil/i.test(c)),
    column: header.findIndex((c) =>
      /\b(?:fonts?|typefaces?|famil(?:y|ies))\b/i.test(c),
    ),
  };
}

function candidatesOn(line, text, typeSection, column) {
  const runs = [];
  if (line.cells && line.tableHeader) {
    if (column >= 0 && line.cells[column])
      runs.push({ run: line.cells[column], at: 0 });
    if (runs.length) return runs;
  }
  for (const pattern of [AFTER_KEYWORD, BEFORE_KEYWORD, USE_FOR])
    for (const m of text.matchAll(pattern))
      runs.push({ run: m[1], at: m.index });
  if (!runs.length && typeSection) {
    const bare = text
      .replace(/^ ?#{1,6} /, "")
      .replace(/^ ?(?:[-*+]|\d{1,3}[.)]) /, "")
      .trim();
    const whole =
      line.heading ||
      /^ ?(?:\*\*|__)[^*_]+(?:\*\*|__) ?$/.test(line.text) ||
      /^ ?(?:[-*+]|\d{1,3}[.)]) /.test(line.text);
    if (whole && bare && bare.split(" ").length <= 5 && /^[A-Z0-9]/.test(bare))
      runs.push({ run: bare, at: 0 });
  }
  return runs.sort((a, b) => a.at - b.at);
}

function readType(lines, { data, check, problem }) {
  const families = new Set();
  let others = 0;
  let left = 0;
  // A section's and a table header's words are tested once, not again on each of their lines.
  let sections = null;
  let typeSection = false;
  let header = null;
  let typeHeader = null;
  for (const line of lines) {
    if (line.fence) continue;
    if (line.sections !== sections) {
      sections = line.sections;
      typeSection = sections.some((h) => FONT_WORDS.test(h));
    }
    if (line.tableHeader && line.tableHeader !== header) {
      header = line.tableHeader;
      typeHeader = typeHeaderOf(header);
    }
    const text = plain(line.text);
    const context =
      FONT_WORDS.test(text) ||
      typeSection ||
      Boolean(line.tableHeader && typeHeader.context);
    if (!context || line.header) continue;
    const column = line.tableHeader ? typeHeader.column : -1;
    for (const { run } of candidatesOn(line, text, typeSection, column)) {
      const found = familyOf(run);
      if (!found || families.has(found.family.toLowerCase())) continue;
      if (data.type.length >= MAX_IMPORT_TYPE) {
        left += 1;
        continue;
      }
      families.add(found.family.toLowerCase());
      const words = `${text} ${line.sections.join(" ")}`;
      const taken = new Set(data.type.map((t) => t.use));
      let use = HEADING_USE.test(text)
        ? "Headings"
        : TEXT_USE.test(text)
          ? "Text"
          : HEADING_USE.test(words)
            ? "Headings"
            : TEXT_USE.test(words)
              ? "Text"
              : null;
      if (!use || taken.has(use))
        use = !taken.has("Headings")
          ? "Headings"
          : !taken.has("Text")
            ? "Text"
            : null;
      if (!use) {
        others += 1;
        use = others === 1 ? "Other" : `Other ${others}`;
      }
      const weights = found.weights.length
        ? found.weights
        : weightsAfter(text).map((weight) => ({ weight, style: "normal" }));
      data.type.push({
        use,
        family: found.family,
        weights,
        embedding: "missing",
        licence: null,
      });
      check("type", use, fromOf(line));
    }
  }
  if (left)
    problem(
      `${left} more typeface${left === 1 ? " was" : "s were"} found but not taken: an import takes at most ${MAX_IMPORT_TYPE}.`,
    );
  if (!data.type.length) problem("No typefaces were found in the guide.");
}

// ---------------------------------------------------------------------------------------------
// Logos

/** The picture's bytes, or null when they are not there or past `max`. */
function bytesOf(picture, max) {
  if (picture.bytes instanceof Uint8Array)
    return picture.bytes.length <= max ? picture.bytes : null;
  const text = picture.contentBase64;
  // The length first: a picture referenced by many logo lines is not scanned again past `max`.
  if (typeof text !== "string" || Math.floor((text.length * 3) / 4) > max + 2)
    return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  const bytes = Buffer.from(text, "base64");
  return bytes.length <= max ? bytes : null;
}

function readLogos(lines, pictures, { data, check, problem, picture }) {
  const byId = new Map();
  for (const p of pictures)
    if (p && typeof p.id === "string" && !byId.has(p.id)) byId.set(p.id, p);
  let looked = 0;
  let left = 0;
  lines.forEach((line, index) => {
    // The words around a picture (its line, the two above, its sections) once per line, not
    // again for each picture on it; only the alt text differs between them.
    if (!line.text.includes("](picture:")) return;
    let near = null;
    for (const m of line.text.matchAll(PICTURE_REF)) {
      const [, alt, id] = m;
      if (!near) {
        const around = [
          plain(line.text),
          ...lines
            .slice(Math.max(0, index - 2), index)
            .map((l) => plain(l.text)),
        ];
        near = {
          logo:
            around.some((t) => LOGO_WORDS.test(t)) ||
            line.sections.some((h) => LOGO_WORDS.test(h)),
          dark: around.some((t) => DARK_WORDS.test(t)),
        };
      }
      const isLogo = LOGO_WORDS.test(alt) || near.logo;
      if (!isLogo) continue;
      if (looked >= MAX_LOGO_CANDIDATES) {
        left += 1;
        continue;
      }
      looked += 1;
      const ground = DARK_WORDS.test(alt) || near.dark ? "dark" : "light";
      if (data.logos[ground]) {
        left += 1;
        continue;
      }
      const source = byId.get(id);
      const name = cleanText(plain(alt)) ?? "Logo";
      if (!source || !CONVERT_PICTURE_MEDIA_TYPES.includes(source.mediaType)) {
        problem(
          `The logo picture "${name}" is not a PNG or JPEG; it was not taken.`,
        );
        continue;
      }
      const bytes = bytesOf(source, SMALL_THEME_ARTWORK_BYTES);
      if (!bytes) {
        problem(
          `The logo picture "${name}" is missing or larger than a logo may be (512 KB); it was not taken.`,
        );
        continue;
      }
      const slug = picture({
        slug: `logo-${ground}`,
        name,
        mediaType: source.mediaType,
        bytes,
        use: `logo-${ground}`,
        kind: "logo",
      });
      if (!slug) continue;
      data.logos[ground] = {
        slug,
        label: name,
        format: formatOfMediaType(source.mediaType),
      };
      check("logos", ground, fromOf(line));
    }
  });
  if (left)
    problem(
      `${left} more logo picture${left === 1 ? " was" : "s were"} not taken: an import takes one logo for light grounds and one for dark grounds.`,
    );
}

/** Reads a converted PDF brand guide into a design system draft. */
export function extractBrandGuide(convertAnswer) {
  if (
    !convertAnswer ||
    typeof convertAnswer !== "object" ||
    typeof convertAnswer.markdown !== "string"
  )
    throw refusal("not-a-convert-answer", false);
  if (Buffer.byteLength(convertAnswer.markdown) > MAX_CONVERT_MARKDOWN_BYTES)
    throw refusal("markdown-too-large", true);
  const pictures = convertAnswer.pictures ?? [];
  if (!Array.isArray(pictures)) throw refusal("not-a-convert-answer", false);
  if (pictures.length > MAX_CONVERT_PICTURES)
    throw refusal("too-many-pictures", true);
  const collector = createCollector();
  const lines = linesOf(convertAnswer.markdown);
  readColours(lines, collector);
  readType(lines, collector);
  readLogos(lines, pictures, collector);
  return collector.finish();
}
