/**
 * Atlas's own include expansion (DG-142 steps 1 and 2; RS-10 §5): the
 * section rule, heading re-levelling and the in-place expansion of
 * `::include` directives, from a document's text and the resolver's
 * resolved embeds (document-resolution.mjs). Pure: it imports only
 * document-references.mjs and research-bundle.mjs (DG-146, equally pure)
 * and uses no Node APIs and no I/O, so the hosted
 * preview runs it in the browser exactly as the server's MCP flattened read
 * (DG-144) and the flattened export (DG-141) do. Offsets are JavaScript
 * string indices (UTF-16 code units), as in document-references.mjs.
 *
 * Exports
 * - `sectionRange(text, id, parsed?)` `{ start, end, level, internal }` or
 *   null (`internal` the heading's own parser flag: it stands in internal
 *   text). The
 *   section of the heading whose id is `id` (a heading inside fenced code,
 *   a list or a quote is no heading; front matter holds none): from the
 *   start of the heading's line to the start of the line of the next heading
 *   with the same `parent` (the same container nesting) whose level is the
 *   same or higher (a smaller number), else to the end of the heading's
 *   container body, else to the end of the text. DG-146: in a research
 *   bundle (a text with part boundaries) "the end of the text" is the end
 *   of the topic or part holding the heading, so a section never runs over
 *   a `::part` marker or a part's front matter. `parsed` is optional: the
 *   text's own `parseDocumentBody(text, documentBodyStart(text))` (with its
 *   `parts`), so a caller that has it does not parse twice. This is the
 *   contract DG-147's `ws/<doc>#section:<id>` reuses.
 * - `relevel(markdown, by)` the document `markdown` with every heading
 *   shifted by `by` levels (a whole number, may be negative), clamped to
 *   1..6, using the parser's heading ranges (a `#` the parser does not read
 *   as a heading stays). An ATX heading gets a new `#` run and keeps the rest
 *   of its line byte for byte; a setext heading becomes an ATX heading on one
 *   line, its `{#id}` kept as written. A heading whose level does not change
 *   stays byte for byte, and front matter is never touched.
 * - `includedPart(text, { section, part, under = 0, embeds = [], parsed })`
 *   `{ markdown, embeds, level, internal }` or null (`section` or `part`
 *   given and not found, or both given; DG-146: or a cut no closer can
 *   close, which `expandIncludes` shows as the `unbalanced` note).
 *   `parsed` is optional: `text`'s own `parseDocumentBody(text,
 *   documentBodyStart(text))`, so a caller that has it (the preview keeps one
 *   per included part) does not parse the whole text again.
 *   The included stretch of document `text`: its body after the front matter
 *   with every heading shifted by `under` (a `#` becomes level `under + 1`),
 *   or the section `sectionRange` names, its heading at level `under + 1` and
 *   the headings below it at the same distance. DG-146, research bundles:
 *   `part` (a part path) cuts that part's body only (after its marker and
 *   its front matter, up to its end), every heading shifted by `under` as a
 *   whole document's; null when the text has no part of that path (a
 *   document that is not a bundle has none). Without `section` and `part`, a
 *   text with part boundaries gives its topic body and then every part body
 *   in reading order (`bundlePartsInReadingOrder`: null-path and repeated
 *   parts left out), each cut and sealed on its own, `INCLUDE_JOIN` (one
 *   blank line) between two, blank bodies left out; no marker and no part front matter is ever
 *   in the cut. A text without a `::part` line is cut exactly as before.
 *   `embeds` are the resolved
 *   embeds of `text` (`directive` an index into the parsed directives of the
 *   whole `text`); only those whose directive lies in the stretch are
 *   returned, `directive` re-indexed to the returned `markdown`'s own
 *   directive list (parse it as a whole document), nested `embeds` as they
 *   are. `level` is the level the stretch's top heading got (`under + 1`,
 *   at most 6). A stretch that opens with a `---` line gets a blank line
 *   before it, so it never reads as front matter; one that ends inside an
 *   open fence or container gets the closing line its own document's end
 *   implies, so it cannot swallow the text after it where it is placed. A
 *   section of internal text (`internal` true) is returned wrapped in an
 *   `:::internal` container (its opening line, the stretch, a closing `:::`
 *   line), so it never loses its mark (D22); the wrapper is then directive 0
 *   of `markdown`. A whole document is never wrapped: its own blocks stay.
 * - DG-377 M1, the Web view only: `includedPart`'s internal `droppedTitles`
 *   (a list of words) leaves out a whole untitled document's opening heading
 *   when DG-185 would read it as the title against one of them, its other top
 *   headings at `under + 1`; `droppedOpener(text, droppedTitles, parsed?)` is
 *   that heading, or null. The expansion (the Pages view, the PDF, the MCP
 *   read) never passes it.
 * - `includedStretches(text, { section, part }, parsed?)` (DG-146) the
 *   `[start, end]` stretches of `text` that `includedPart` cuts, in the order
 *   it places them, or null; the resolver counts the same stretches and
 *   `INCLUDE_JOIN` once between two of them.
 * - `INCLUDE_NOTES` the fixed one-line wording of an include that is not
 *   expanded, by status: `restricted` (identical for an unknown and an
 *   unreadable part), `cycle`, `too-deep`, `over-budget`, `missing-section`,
 *   `missing-part` (DG-146: the include's `part=` names no part of its
 *   document), `unreadable` (the part reader returned no text or threw),
 *   `unbalanced` (inside a container, a line of the part would close that
 *   container early; DG-146: or no closer closes the cut) and `unresolved` (no resolved entry). They name no
 *   part.
 * - `expandIncludes({ text, embeds, readPart, under = 0, embed, documentId })`
 *   resolves to `{ markdown, placeholders, sources }`: `text` with each
 *   `::include` of a `ws/` document expanded in place, recursively. The
 *   resolved entry of a directive is the embed with its directive index,
 *   name and written reference (as in src/managed/document-embeds.ts);
 *   anything else is `unresolved`. An include (no `part`, any `part` other
 *   than `documentation`, or `part=documentation` whose entry names a `doc`)
 *   whose entry is `published`, `draft` or `withdrawn` with a `doc` target
 *   is read with `await readPart({ documentId, revisionId, publicationId })`,
 *   exactly the resolver's ids, cut with `includedPart` (its `section` or
 *   `part` attribute; `under` the level of the nearest heading above the directive in the
 *   text holding it, else the call's `under`), expanded with the entry's
 *   nested `embeds`, and put in place of the directive's line between blank
 *   lines. `restricted`, `cycle`, `too-deep`, `over-budget`, no entry, a
 *   missing section and an unreadable part put their `INCLUDE_NOTES` line
 *   there instead (a missing part: `missing-part`) and list a placeholder
 *   `{ status, path, start, end }` (`path` the directive indices from the root, each into the whole text of
 *   the document holding it, as the resolver's `directive`; `start`/`end`
 *   the note's offsets in `markdown`). `readPart` is never called for an
 *   include that is not expanded for its status. Whatever the input says, an
 *   include inside a document at depth 3 (`DOCUMENT_BUDGETS.includeDepth`;
 *   the root is 0) is `too-deep`, one of a document already on its include
 *   path (with `documentId`, the root's id, when given) is `cycle`, and one
 *   that would take the root text plus the included stretches past
 *   `DOCUMENT_BUDGETS.resolvedBytes` UTF-8 bytes is `over-budget`. Every
 *   other directive, and an include with `part=documentation` whose entry
 *   does not name a `doc` (a diagram's documentation), stays as written
 *   unless `embed(context)` (may be async) returns a string, which replaces the
 *   directive's range (a container's through its closing line); null keeps
 *   it. `context` is `{ directive, entry, under, depth, source }`: the
 *   parsed directive (offsets into the text holding it), its resolved entry
 *   or null, the `under` above, the depth of the document holding it and
 *   that document's resolved target (null in the root). `sources` lists one
 *   entry per expanded include, outer before inner: `{ start, end,
 *   documentId, kind, title, revisionId, publicationId, section?, part?,
 *   owner?, publicationNumber?, depth }`, `start`/`end` the included
 *   stretch's offsets in `markdown`, `owner` and `publicationNumber` copied from the
 *   target when present, `depth` the included document's (1 under the
 *   root), `internal` true when the stretch is internal text (its include
 *   or an enclosing one is internal, or it is a wrapped internal section).
 *   An include written with `internal=true` gets its expansion wrapped in an
 *   `:::internal` container, unless the part already is one. An include
 *   that ends up inside a container (the host's, an enclosing stretch's or
 *   its own wrapper) is first probed in a container of its own: if a line of
 *   it would close that container early (a stray `:::`, or a fence holding
 *   a `:::` line, which inside a container closes it), the `unbalanced` note
 *   stands there instead. A top-level include is not probed. Within one
 *   call each `{ documentId, revisionId, publicationId }` is read and parsed
 *   once, however many sections of it are included. The root keeps its own
 *   front matter and heading levels.
 * - `includeTitle({ title, heading }, documentTitle)` (DG-185) the title
 *   heading's words of a whole-document include: null for
 *   `heading="false"`, else the include's own `title`, else the document's.
 *
 * DG-185, a whole document read as a chapter: `expandIncludes` puts its
 * title heading at `under + 1` and its body one level further (a body that
 * opens with a top-level heading of the same words takes that heading as the
 * title), leaves out its closing page (a last top-level
 * `:::band{page="true"}`; a section running to the end leaves it out too)
 * and puts a `::pagebreak` before it unless it opens the text (inside the
 * wrapper of an internal=true include). A section or a part gets none of these.
 *
 * The byte budget here counts the expanded output (the root text plus each
 * cut, re-levelled and possibly wrapped stretch), while the resolver counts
 * the raw text of each section or document; near the limit the two may
 * differ by a few bytes per heading. The resolver decides what is resolved;
 * this count only refuses to build more than the budget, whatever the input.
 *
 * DG-146, bytes of a research bundle: both sides count the same stretches
 * and the same joins. A part include counts that part's body; a whole
 * include of a bundle counts the topic and every non-blank part body in
 * reading order, joined by `INCLUDE_JOIN` (one blank line), never a marker,
 * a part's front matter or a part left out of the reading order (the
 * resolver also counts the document's own front matter, as it does for
 * every whole include since DG-142). The resolver counts those raw bytes;
 * this module counts its re-levelled, sealed output, so near the limit a
 * flattened text may be over budget where saving did not warn, exactly as
 * for a section. Each piece is sealed on its own; a piece no closer
 * settles, or joined pieces whose end leaves a fence or container open,
 * are not placed: the `unbalanced` note stands instead.
 *
 * Known limit (DG-146): a piece is joined after the one before it as it
 * is, so a part body whose first lines are indented may continue a list or
 * quote the previous body ends with; such a line is then read inside that
 * list or quote (a directive there may stay as written) while the resolver
 * resolved it from the bundle's own text.
 */
import {
  DOCUMENT_BUDGETS,
  decodeDirectiveValue,
  documentBodyStart,
  includeStartsPage,
  isBundlePartPath,
  parseDocumentBody,
} from "./document-references.mjs";
import { bundlePart, bundlePartsInReadingOrder } from "./research-bundle.mjs";

/** The meaning of the preview's placeholder labels (src/managed/figures/embed-placeholder.tsx). */
export const INCLUDE_NOTES = Object.freeze({
  restricted: "This part is restricted.",
  cycle: "This part includes the document itself, so it is not shown.",
  "too-deep": `Includes nest at most ${DOCUMENT_BUDGETS.includeDepth} levels, so this part is not shown.`,
  "over-budget":
    "A document shows at most 60 parts and 2,000,000 bytes, so this part is not shown.",
  "missing-section":
    "The section this part names is no longer in its document, so it is not shown.",
  "missing-part":
    "The part this include names is not in its document, so it is not shown.",
  unreadable: "This part could not be loaded, so it is not shown.",
  unbalanced:
    "This part would close the block it is placed in, so it is not shown.",
  unresolved: "The status of this part shows after saving, or while loading.",
});

const RESOLVED = new Set(["published", "draft", "withdrawn"]);
const UNEXPANDED = new Set(["restricted", "cycle", "too-deep", "over-budget"]);
const SENTINEL = "::atlas-include-end";
const INTERNAL_OPEN = ":::internal\n";
const INTERNAL_CLOSE = ":::";
const MAX_DIRECTIVES = 2000;
/** DG-146: what joins the pieces of a whole bundle; the resolver counts it too. */
export const INCLUDE_JOIN = "\n\n";
/** DG-185: the line before a whole document's expansion, so it starts on a new page. */
const PAGE_BREAK = `::pagebreak${INCLUDE_JOIN}`;
/** cutPart's answer for a cut that cannot be closed: shown as the `unbalanced` note. */
const UNSEALED = Object.freeze({ unsealed: true });

const clampLevel = (level) => Math.min(6, Math.max(1, level));
const lineStartOf = (text, at) =>
  at <= 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;
/** The end of the line holding `at`, before its line ending. */
function lineEndOf(text, at) {
  const nl = text.indexOf("\n", at);
  const end = nl === -1 ? text.length : nl;
  return end > at && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
}
const isBlank = (line) => /^[ \t]*$/.test(line);
const isBlankText = (text) => /^[ \t\r\n]*$/.test(text);
/** Whether the line before the line starting at `lineStart` is blank or absent. */
const blankBefore = (text, lineStart) =>
  lineStart === 0 ||
  isBlank(
    text.slice(
      lineStartOf(text, lineStart - 1),
      lineEndOf(text, lineStartOf(text, lineStart - 1)),
    ),
  );
/** Whether the line after the line ending at `lineEnd` is blank or absent. */
function blankAfter(text, lineEnd) {
  const nl = text.indexOf("\n", lineEnd);
  return nl === -1 || isBlank(text.slice(nl + 1, lineEndOf(text, nl + 1)));
}
/** UTF-8 length, as Buffer.byteLength (a lone surrogate is 3 bytes). */
function utf8Length(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (
      c >= 0xd800 &&
      c <= 0xdbff &&
      (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00
    ) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}
const checkUnder = (under) => {
  if (!Number.isInteger(under) || under < 0)
    throw new TypeError("under is a heading level: a whole number from 0.");
};

/**
 * DG-146: the end of the topic or part of a bundle that holds offset `at`
 * (`parts` the parser's boundaries, in text order): the first boundary for
 * the topic, else the part's own end. `fallback` for a text without parts.
 */
function partEndAt(parts, at, fallback) {
  if (!parts.length) return fallback;
  let low = 0,
    high = parts.length - 1,
    holder = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (parts[mid].start <= at) {
      holder = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return holder === -1 ? parts[0].start : parts[holder].end;
}

export function sectionRange(text, id, parsed) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  if (typeof id !== "string") return null;
  const bodyStart = documentBodyStart(text);
  const {
    headings,
    directives,
    parts = [],
  } = parsed ?? parseDocumentBody(text, bodyStart);
  const at = headings.findIndex((heading) => heading.id === id);
  if (at === -1) return null;
  const heading = headings[at];
  let end =
    heading.parent === undefined
      ? text.length
      : directives[heading.parent].bodyRange[1];
  // DG-146: in a bundle "the end of the text" is the end of the topic or part holding the heading.
  end = Math.min(end, partEndAt(parts, heading.range[0], text.length));
  for (let k = at + 1; k < headings.length; k++) {
    const next = headings[k];
    if (next.range[0] >= end) break;
    if (next.parent === heading.parent && next.level <= heading.level) {
      end = lineStartOf(text, next.range[0]);
      break;
    }
  }
  return {
    start: Math.max(bodyStart, lineStartOf(text, heading.range[0])),
    end,
    level: heading.level,
    internal: heading.internal,
  };
}

/** `[start, end, replacement]` per heading of `text` whose level `by` changes, in order. */
function levelEdits(text, headings, by) {
  const edits = [];
  if (by === 0) return edits;
  for (const heading of headings) {
    const level = clampLevel(heading.level + by);
    if (level === heading.level) continue;
    const marks = "#".repeat(level);
    if (!heading.setext) {
      edits.push([heading.range[0], heading.range[0] + heading.level, marks]);
      continue;
    }
    const last = heading.idRange ? heading.idRange[1] : heading.textRange[1];
    let line = text
      .slice(heading.range[0], last)
      .replace(/[ \t]*\r?\n[ \t]*/g, " ");
    // A trailing `#` run would read as an ATX closing sequence: close it explicitly.
    if (!heading.idRange && line.endsWith("#")) line += " #";
    edits.push([heading.range[0], heading.range[1], `${marks} ${line}`]);
  }
  return edits;
}
function applyEdits(text, edits) {
  let out = "",
    at = 0;
  for (const [start, end, value] of edits) {
    out += text.slice(at, start) + value;
    at = end;
  }
  return out + text.slice(at);
}
/** Maps ascending offsets outside every edit to where they land after the edits. */
function shifter(edits) {
  let k = 0,
    delta = 0;
  return (at) => {
    while (k < edits.length && edits[k][1] <= at) {
      delta += edits[k][2].length - (edits[k][1] - edits[k][0]);
      k++;
    }
    return at + delta;
  };
}

export function relevel(markdown, by) {
  if (typeof markdown !== "string")
    throw new TypeError("Markdown must be a string.");
  if (!Number.isInteger(by))
    throw new TypeError("by is a whole number of heading levels.");
  if (by === 0) return markdown;
  const { headings } = parseDocumentBody(markdown, documentBodyStart(markdown));
  return applyEdits(markdown, levelEdits(markdown, headings, by));
}

/** Where a sentinel directive after `markdown` lands: hidden (in a fence), or its open containers. */
function sentinelState(markdown) {
  const probe = `${markdown}\n\n${SENTINEL}\n`;
  const { directives } = parseDocumentBody(probe, documentBodyStart(probe));
  const last = directives.at(-1);
  if (!last || last.range[0] !== markdown.length + 2)
    // Past the parser's directive bound the sentinel is never recorded: leave the text as it is.
    return directives.length >= MAX_DIRECTIVES
      ? { settled: true }
      : { fenced: true };
  let open = 0;
  for (let p = last.parent; p !== undefined; p = directives[p].parent) open++;
  return { open, settled: open === 0 };
}
const longestRun = (text, char) => {
  let best = 0,
    run = 0;
  for (let i = 0; i < text.length; i++) {
    run = text[i] === char ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
};
/**
 * `markdown` with the fence and container closers its end implies, so it is
 * self-contained; null when no closer settles it (DG-146), so open text is
 * never placed.
 */
function sealed(markdown) {
  let out = markdown;
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = sentinelState(out);
    if (state.settled) return out;
    if (!state.fenced) {
      out += "\n:::".repeat(state.open);
      continue;
    }
    const closers = [
      "`".repeat(Math.max(3, longestRun(out, "`") + 1)),
      "~".repeat(Math.max(3, longestRun(out, "~") + 1)),
      ":::",
    ];
    const closed = closers
      .map((closer) => `${out}\n${closer}`)
      .find((candidate) => !sentinelState(candidate).fenced);
    if (!closed) return null;
    out = closed;
  }
  return sentinelState(out).settled ? out : null;
}

/**
 * DG-185 (owner decision 2026-10-20): where a document's closing page starts,
 * the start of the line of a `:::band{page="true"}` that is the body's last
 * block (only blank lines after it) and sits in no other block; null when the
 * document ends otherwise. A document shown on its own ends with that page;
 * placed inside another one it does not.
 */
function closingPageStart(text, parsed) {
  const last = parsed.directives.at(-1);
  const band = parsed.directives.findLast(
    (d) => d.name === "band" && d.container && d.parent === undefined,
  );
  if (!band || band.attributes.page !== "true") return null;
  // Nothing after it: no later block outside it, and only blank lines.
  if (last !== band && last.range[0] >= band.range[1]) return null;
  if (!/^[ \t\r\n]*$/.test(text.slice(band.range[1]))) return null;
  return lineStartOf(text, band.range[0]);
}

/**
 * The stretches of `text` an include takes, in the order they are placed,
 * with the shift of their headings and their internal flag; null when the
 * named section or part is not there. A whole document is its body; a whole
 * bundle (DG-146) its topic body and then every part body in reading order
 * (`bundlePartsInReadingOrder`), never a marker or part front matter; a part
 * (DG-146) its body only. `section` and `part` together name nothing (the
 * parser refuses the pair).
 */
function stretchesOf(text, { section, part, under }, bodyStart, parsed) {
  const hasSection = section !== null && section !== undefined;
  const hasPart = part !== null && part !== undefined;
  if (hasSection && hasPart) return null;
  if (hasPart) {
    const found = bundlePart(text, part, parsed);
    return (
      found && {
        stretches: [[found.bodyStart, found.end]],
        shift: under,
        internal: false,
      }
    );
  }
  if (hasSection) {
    const range = sectionRange(text, section, parsed);
    // A section that runs to the end of a document leaves its closing page there too.
    const closing =
      range && range.end === text.length && !parsed.parts?.length
        ? closingPageStart(text, parsed)
        : null;
    return (
      range && {
        stretches: [
          [
            range.start,
            closing !== null && closing >= range.start ? closing : range.end,
          ],
        ],
        shift: under + 1 - range.level,
        internal: range.internal,
      }
    );
  }
  if (!parsed.parts?.length)
    return {
      stretches: [[bodyStart, closingPageStart(text, parsed) ?? text.length]],
      shift: under,
      internal: false,
    };
  return {
    stretches: bundlePartsInReadingOrder(text, parsed)
      .map((p) => [p.bodyStart, p.end])
      // A blank topic or part body adds nothing but blank lines.
      .filter(([from, to]) => !/^[ \t\r\n]*$/.test(text.slice(from, to))),
    shift: under,
    internal: false,
  };
}

/**
 * DG-146: the stretches of `text` an include with `section` or `part` (or
 * neither: the whole document) takes, as `[start, end]` pairs in the order
 * they are placed, or null when the named section or part is not there.
 * `includedPart` cuts exactly these and the resolver
 * (document-resolution.mjs) counts exactly these, so both sides of the
 * byte budget measure the same text.
 */
export function includedStretches(text, { section, part } = {}, parsed) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  const bodyStart = documentBodyStart(text);
  const cut = stretchesOf(
    text,
    { section, part, under: 0 },
    bodyStart,
    parsed ?? parseDocumentBody(text, bodyStart),
  );
  return cut && cut.stretches;
}

/**
 * includedPart plus what the expansion needs: the own parse and each own
 * directive's index in `text`. `parsed` is `text`'s own parse when the caller
 * has it.
 */
function cutPart(text, options, parsed = null) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  const {
    section = null,
    part = null,
    under = 0,
    embeds = [],
    title = null,
    droppedTitles = null,
  } = options ?? {};
  checkUnder(under);
  const bodyStart = documentBodyStart(text);
  parsed ??= parseDocumentBody(text, bodyStart);
  const cut = stretchesOf(text, { section, part, under }, bodyStart, parsed);
  if (!cut) return null;
  // DG-185: a whole document comes under its title, one level below `under`,
  // and its own headings one level further down.
  const whole =
    (section === null || section === undefined) &&
    (part === null || part === undefined);
  const { internal } = cut;
  let { stretches } = cut;
  const opener =
    whole && typeof title === "string"
      ? titleHeading(text, parsed, stretches, title)
      : null;
  const words =
    whole && typeof title === "string" && !opener ? headingWords(title) : "";
  // DG-377 M1 (the Web view only): with no title, an opener that is the title
  // (its words one of `droppedTitles`) is not drawn, and the body's top
  // headings stand at `under + 1`.
  const dropped =
    whole && !opener && !words
      ? openerOf(text, parsed, stretches, droppedTitles)
      : null;
  if (dropped) stretches = [[dropped.range[1], stretches[0][1]]];
  // A document that opens with its title as its top heading keeps that one in
  // the title's place; any other gets the title, its own headings below it.
  const shift = opener
    ? under + 1 - opener.level
    : words
      ? cut.shift + 1
      : dropped
        ? under + 1 - topLevel(parsed, stretches[0], dropped.level + 1)
        : cut.shift;
  // Each stretch is cut, re-levelled and sealed on its own, then placed after
  // the one before it with INCLUDE_JOIN between them (a bundle's parts).
  const pieces = [];
  let body = "";
  for (const [start, end] of stretches) {
    const raw = text.slice(start, end);
    // A body that opens with a `---` line would read as front matter on its own.
    const lead = !internal && documentBodyStart(raw) > 0 ? "\n" : "";
    const local = lead + raw;
    const edits = levelEdits(local, parseDocumentBody(local).headings, shift);
    const piece = sealed(applyEdits(local, edits));
    if (piece === null) return UNSEALED;
    if (pieces.length) body += INCLUDE_JOIN;
    pieces.push({ start, end, lead, at: body.length, move: shifter(edits) });
    body += piece;
  }
  // Joined pieces must still leave nothing open after them.
  if (pieces.length > 1 && !sentinelState(body).settled) return UNSEALED;
  if (words) {
    // The title line, then a blank line before the body (a blank body: the title alone).
    const heading = `${"#".repeat(clampLevel(under + 1))} ${words}`;
    const empty = /^[ \t\r\n]*$/.test(body);
    const head = empty ? `${heading}\n` : `${heading}${INCLUDE_JOIN}`;
    body = empty ? head : head + body;
    for (const piece of pieces) piece.at += head.length;
  }
  // A section of internal text stays internal wherever it is placed (D22).
  const opening = internal ? INTERNAL_OPEN : "";
  const markdown = internal
    ? `${opening}${body}${body.endsWith("\n") ? "" : "\n"}${INTERNAL_CLOSE}\n`
    : body;
  const own = parseDocumentBody(markdown, documentBodyStart(markdown));
  const byOffset = new Map(own.directives.map((d, i) => [d.range[0], i]));
  // The stretches in text order, to find a directive's stretch as offsets rise.
  const ordered = [...pieces].sort((a, b) => a.start - b.start);
  const index = new Map();
  const origin = [];
  let k = 0;
  parsed.directives.forEach((directive, i) => {
    const at = directive.range[0];
    while (k < ordered.length && ordered[k].end <= at) k++;
    const piece = ordered[k];
    if (!piece || at < piece.start) return;
    const j = byOffset.get(
      piece.at +
        piece.move(at - piece.start + piece.lead.length) +
        opening.length,
    );
    if (j === undefined) return;
    index.set(i, j);
    origin[j] = i;
  });
  const kept = [];
  for (const embed of Array.isArray(embeds) ? embeds : []) {
    const j = index.get(embed?.directive);
    if (j !== undefined) kept.push({ ...embed, directive: j });
  }
  return {
    markdown,
    embeds: kept,
    level: clampLevel(under + 1),
    internal,
    parsed: own,
    origin,
  };
}

/**
 * DG-185: what would make Markdown, an Atlas heading id or a closing `#` run
 * of a title's words: escaped with a backslash, which every CommonMark reader
 * shows as the mark itself (as a research bundle's export writes part titles,
 * src/managed/document-export/bundle-export.ts). `:` only before a letter (a
 * text directive), `&` only before a letter or `#` (an entity).
 */
const HEADING_MARKS = /[\\`*_[\]<~{}#]|:(?=[A-Za-z])|&(?=[#A-Za-z])/g;

/** Words compared case-blind, with every run of spaces one space. */
const plainWords = (value) =>
  value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/**
 * DG-185: the heading a whole document opens with when it is its title: the
 * first thing in its only stretch, in no block, no heading in the stretch
 * above its level, its words the title's; null otherwise (a bundle too).
 */
function titleHeading(text, parsed, stretches, title) {
  if (stretches.length !== 1 || parsed.parts?.length) return null;
  const [start, end] = stretches[0];
  const inside = parsed.headings.filter(
    (h) => h.range[0] >= start && h.range[0] < end,
  );
  const first = inside[0];
  if (!first || first.parent !== undefined) return null;
  if (!/^[ \t\r\n]*$/.test(text.slice(start, first.range[0]))) return null;
  if (inside.some((h) => h.level < first.level)) return null;
  return plainWords(first.text) === plainWords(title) ? first : null;
}

/** The opener `titleHeading` finds against one of `titles` (a list of words), or null. */
function openerOf(text, parsed, stretches, titles) {
  if (!Array.isArray(titles)) return null;
  for (const title of titles) {
    const found =
      typeof title === "string" && title.trim()
        ? titleHeading(text, parsed, stretches, title)
        : null;
    if (found) return found;
  }
  return null;
}

/**
 * DG-377 M1 (the Web view only): the opening heading of whole document `text`
 * that `includedPart` leaves out with `droppedTitles` (its heading parse:
 * `range`, `level`, `text`), or null when it leaves out none.
 */
export function droppedOpener(text, droppedTitles, parsed) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  const bodyStart = documentBodyStart(text);
  parsed ??= parseDocumentBody(text, bodyStart);
  const cut = stretchesOf(text, { under: 0 }, bodyStart, parsed);
  return cut ? openerOf(text, parsed, cut.stretches, droppedTitles) : null;
}

/** The lowest heading level in the stretch `[start, end]`; `none` without a heading. */
function topLevel(parsed, [start, end], none) {
  let top = Infinity;
  for (const h of parsed.headings)
    if (h.range[0] >= start && h.range[0] < end) top = Math.min(top, h.level);
  return Number.isFinite(top) ? top : none;
}

/** A title as one line of heading text; "" when it has no words. */
function headingWords(title) {
  return title
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(HEADING_MARKS, "\\$&");
}

/**
 * DG-185 (owner decision 2026-10-20): the title a whole-document include is
 * placed under. The include's own `title` (its words, character references
 * decoded) when written, else the document's; null with `heading` false (or
 * "false", as written).
 */
export function includeTitle({ title, heading } = {}, documentTitle) {
  if (heading === false || heading === "false") return null;
  if (typeof title === "string" && title.trim()) return title;
  return typeof documentTitle === "string" && documentTitle.trim()
    ? documentTitle
    : null;
}

export function includedPart(text, options = {}) {
  const part = cutPart(text, options, options?.parsed ?? null);
  if (!part || part.unsealed) return null;
  return {
    markdown: part.markdown,
    embeds: part.embeds,
    level: part.level,
    internal: part.internal,
  };
}

/** Whether `block` sits inside a container as one whole: no line of it closes the container early. */
function balanced(block) {
  const probe = `${INTERNAL_OPEN}${block}\n${INTERNAL_CLOSE}\n`;
  const wrapper = parseDocumentBody(probe, documentBodyStart(probe))
    .directives[0];
  const closing = probe.length - INTERNAL_CLOSE.length - 1;
  return (
    wrapper?.name === "internal" &&
    wrapper.container === true &&
    wrapper.bodyRange?.[1] === closing &&
    wrapper.range[1] === closing + INTERNAL_CLOSE.length
  );
}

export async function expandIncludes({
  text,
  embeds = [],
  readPart,
  under = 0,
  embed = null,
  documentId = null,
} = {}) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  if (typeof readPart !== "function")
    throw new TypeError("readPart must be a function.");
  if (embed !== null && embed !== undefined && typeof embed !== "function")
    throw new TypeError("embed must be a function.");
  checkUnder(under);
  const run = {
    readPart,
    hook: embed ?? null,
    bytes: utf8Length(text),
    // One read and one parse per resolved revision within this call.
    reads: new Map(),
    parses: new Map(),
  };
  return expandText(run, {
    text,
    parsed: parseDocumentBody(text, documentBodyStart(text)),
    embeds,
    under,
    depth: 0,
    path: [],
    origin: null,
    onPath: typeof documentId === "string" ? [documentId] : [],
    source: null,
    contained: false,
    internal: false,
  });
}

/** One document's text with its includes expanded; offsets relative to its own output. */
async function expandText(run, level) {
  const { text, parsed, depth, path, origin, onPath, source, contained } =
    level;
  const entries = Array.isArray(level.embeds) ? level.embeds : [];
  const pieces = [];
  let skipUntil = -1,
    h = 0,
    above = level.under;
  for (const [index, directive] of parsed.directives.entries()) {
    const [from, to] = directive.range;
    if (from < skipUntil) continue;
    while (h < parsed.headings.length && parsed.headings[h].range[0] < from)
      above = parsed.headings[h++].level;
    const written = directive.attributes.ref;
    const entry =
      entries.find(
        (e) =>
          e?.directive === index &&
          e.name === directive.name &&
          e.reference === written,
      ) ?? null;
    if (
      directive.name === "include" &&
      directive.ref?.form === "ws" &&
      !takesDocumentation(directive, entry)
    ) {
      const outcome = await includeOne(run, {
        directive,
        entry,
        under: above,
        depth,
        onPath,
        path: [...path, origin?.[index] ?? index],
        contained: contained || directive.parent !== undefined,
        internal: level.internal || directive.internal,
        // Nothing above it on its page: no page break needed before it.
        top: isBlankText(text.slice(documentBodyStart(text), from)),
      });
      pieces.push({
        start: lineStartOf(text, from),
        end: lineEndOf(text, to),
        ...outcome,
      });
      skipUntil = to;
      continue;
    }
    if (!run.hook) continue;
    const value = await run.hook({
      directive,
      entry,
      under: above,
      depth,
      source,
    });
    if (typeof value === "string") {
      pieces.push({ start: from, end: to, value });
      skipUntil = to;
    }
  }
  let markdown = "",
    at = 0;
  const sources = [],
    placeholders = [];
  for (const piece of pieces) {
    markdown += text.slice(at, piece.start);
    at = piece.end;
    if (piece.block === undefined) {
      markdown += piece.value;
      continue;
    }
    // A blank line on each side keeps the block apart from a neighbouring paragraph.
    if (!blankBefore(text, piece.start)) markdown += "\n";
    const start = markdown.length;
    markdown += piece.block;
    if (!blankAfter(text, piece.end)) markdown += "\n";
    const end = start + piece.block.length;
    if (piece.placeholder)
      placeholders.push({ ...piece.placeholder, start, end });
    // The page break before a whole document is the host's, not the included stretch.
    if (piece.source)
      sources.push({ start: start + (piece.lead ?? 0), end, ...piece.source });
    const inner = start + (piece.offset ?? 0);
    for (const s of piece.inner?.sources ?? [])
      sources.push({ ...s, start: s.start + inner, end: s.end + inner });
    for (const p of piece.inner?.placeholders ?? [])
      placeholders.push({ ...p, start: p.start + inner, end: p.end + inner });
  }
  markdown += text.slice(at);
  return { markdown, placeholders, sources };
}

/**
 * Whether an include with `part=` stays for the hook, as every one did
 * before DG-146: one whose resolved target is a diagram or component (DG-137:
 * `part=documentation` takes its documentation), or, with no target, one
 * whose `part` is no bundle path. An include of a document with `part=`
 * names a part of a research bundle (DG-146), so `part=documentation` of a
 * document is a missing part.
 */
const takesDocumentation = (directive, entry) => {
  const part = directive.attributes.part;
  if (part === undefined) return false;
  const target = entry?.target;
  return target ? target.kind !== "doc" : !isBundlePartPath(part);
};

/** One `::include` of a `ws/` document: its expanded block, or its note. */
async function includeOne(
  run,
  { directive, entry, under, depth, onPath, path, contained, internal, top },
) {
  const note = (status) => ({
    block: INCLUDE_NOTES[status],
    placeholder: { status, path },
  });
  if (!entry) return note("unresolved");
  if (UNEXPANDED.has(entry.status)) return note(entry.status);
  const target = entry.target;
  if (
    !RESOLVED.has(entry.status) ||
    target === null ||
    typeof target !== "object" ||
    target.kind !== "doc" ||
    typeof target.documentId !== "string" ||
    typeof target.revisionId !== "string"
  )
    return note("unresolved");
  if (depth >= DOCUMENT_BUDGETS.includeDepth) return note("too-deep");
  if (onPath.includes(target.documentId)) return note("cycle");
  const ids = {
    documentId: target.documentId,
    revisionId: target.revisionId,
    publicationId: target.publicationId ?? null,
  };
  const key = JSON.stringify([
    ids.documentId,
    ids.revisionId,
    ids.publicationId,
  ]);
  if (!run.reads.has(key)) run.reads.set(key, readOnce(run.readPart, ids));
  const content = await run.reads.get(key);
  if (typeof content !== "string") return note("unreadable");
  if (!run.parses.has(key))
    run.parses.set(key, parseDocumentBody(content, documentBodyStart(content)));
  const section = directive.attributes.section;
  // DG-258: a product's documentation (`via`) is its document, whole.
  const partPath = entry.via ? undefined : directive.attributes.part;
  const whole = section === undefined && partPath === undefined;
  const written = directive.attributes.title;
  const title = whole
    ? includeTitle(
        {
          title:
            written === undefined ? undefined : decodeDirectiveValue(written),
          heading: directive.attributes.heading,
        },
        target.title,
      )
    : null;
  const part = cutPart(
    content,
    { section, part: partPath, under, embeds: entry.embeds, title },
    run.parses.get(key),
  );
  if (!part)
    return note(partPath !== undefined ? "missing-part" : "missing-section");
  if (part.unsealed) return note("unbalanced");
  const size = utf8Length(part.markdown);
  if (run.bytes + size > DOCUMENT_BUDGETS.resolvedBytes)
    return note("over-budget");
  const before = run.bytes;
  run.bytes += size;
  // `internal=true` on the include marks what it brings in, once.
  const wrap = directive.attributes.internal === "true" && !part.internal;
  const boxed = contained || wrap || part.internal;
  const inner = await expandText(run, {
    text: part.markdown,
    parsed: part.parsed,
    embeds: part.embeds,
    under,
    depth: depth + 1,
    path,
    origin: part.origin,
    onPath: [...onPath, target.documentId],
    source: target,
    contained: boxed,
    internal: internal || part.internal,
  });
  let end = inner.markdown.length;
  while (end > 0 && /[\r\n]/.test(inner.markdown[end - 1])) end--;
  const text = inner.markdown.slice(0, end);
  // Inside a container, a part whose lines would close it early is not placed.
  if (boxed && !balanced(text)) {
    run.bytes = before;
    return note("unbalanced");
  }
  const described = {
    documentId: target.documentId,
    kind: target.kind,
    title: target.title,
    revisionId: target.revisionId,
    publicationId: target.publicationId ?? null,
    ...(section !== undefined ? { section } : {}),
    ...(partPath !== undefined ? { part: partPath } : {}),
    internal: internal || wrap || part.internal,
    ...(target.owner !== undefined && target.owner !== null
      ? { owner: target.owner }
      : {}),
    ...(target.publicationNumber !== undefined &&
    target.publicationNumber !== null
      ? { publicationNumber: target.publicationNumber }
      : {}),
    depth: depth + 1,
  };
  // DG-185: a whole document starts on a new page, as the paged view and the
  // PDF place it, unless nothing stands above it. Inside an internal=true wrapper the break is
  // part of what a customer copy removes, so none is left behind. Owner request 2026-10-21:
  // `newpage` on the include decides when written.
  const lead =
    includeStartsPage(directive.attributes) && !top ? PAGE_BREAK : "";
  return wrap
    ? {
        block: `${INTERNAL_OPEN}${lead}${text}\n${INTERNAL_CLOSE}`,
        offset: INTERNAL_OPEN.length + lead.length,
        lead: 0,
        source: described,
        inner,
      }
    : {
        block: `${lead}${text}`,
        offset: lead.length,
        lead: lead.length,
        source: described,
        inner,
      };
}

/** The part reader's text, or null when it returns none or throws. */
async function readOnce(readPart, ids) {
  try {
    const content = await readPart(ids);
    return typeof content === "string" ? content : null;
  } catch {
    return null;
  }
}
