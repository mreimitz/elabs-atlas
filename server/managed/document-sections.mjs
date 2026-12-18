import {
  decodeDirectiveValue,
  documentBodyStart,
  HEADING_ID_PATTERN,
  parseBlockCsv,
  parseDocumentBody,
  splitChartBody,
} from "./document-references.mjs";

/**
 * DG-208: the parts of a Markdown document a comment can sit on, read from
 * its source by the document grammar (document-references.mjs). Pure: no
 * imports beyond that grammar, no Node APIs, so the browser locates a quote
 * the same way the server checks it.
 *
 * Blocks. Only headings carry an id (`{#id}`), so a block is a heading's
 * section (plan §3: "the `{#id}` anchors the MCP already requires give stable
 * block ids"): from the heading to the next heading of any level, or to the
 * end of the text. A heading without an id ends the section before it and
 * starts none. Owner decision 2026-10-27 (5): the text before the first
 * heading (after the front matter; the whole body when it has no heading) is
 * a block too, named `OPENING_BLOCK_ID` ("_opening"), which no heading id can
 * be (`HEADING_ID_PATTERN` starts with a letter), so the Markdown is never
 * changed to make it commentable. It is a block only while it holds words, a
 * chart or a figure.
 *
 * Text. A quote is found in a section by its words: `normalizeQuote` keeps
 * letters and digits, lower-cased, and turns every run of anything else
 * (markup, punctuation, line breaks) into one space, so `*bold* text` in the
 * source matches the selected words `bold text`. A link's address, a
 * picture's address, a heading id, directive lines and a chart's CSV are left
 * out of the section's words: none of them is text a reader selects.
 *
 * Charts. A `:::chart` block's CSV header names its series (every column but
 * the first) and its records name its categories (the first field). DG-268
 * (owner decision 2026-11-02): a chart is named by its `id` attribute, its
 * hidden name, when it has a valid one, and otherwise by its place among the
 * block's charts (`index`, from 1, counting every chart of the block).
 *
 * Figures. A `::diagram`, `::story`, `::element` or `::chart-asset` directive
 * with a `ws/` reference is an embedded figure
 * (src/interaction/document-targets.ts `FIGURE_DIRECTIVES`), named by that
 * reference. DG-557: a `::chart-asset` is a placed chart, whose series and
 * categories a comment can name too; they are the chart's, not this text's.
 *
 * Exports
 * - `FIGURE_DIRECTIVES` the directive names of an embedded figure.
 * - `OPENING_BLOCK_ID` the block id of the text before the first heading.
 * - `normalizeQuote(text)` the words of a text, as above.
 * - `documentAnchorsOf(text)` a `Map` from each block id to `{ words,
 *   charts: [{ id, index, start, series: Set, categories: Set }], figures:
 *   Set, placedCharts: Set }` (a chart without a CSV header left out, `start`
 *   its offset in the text; `words` the section's normalized text, `figures`
 *   the `ref`s written in it, `placedCharts` those of its placed charts).
 * - `quoteInWords(words, quote)` whether a quote is in a section's words.
 * - `locatePlainQuote(text, anchor)` where a text anchor's quote is written
 *   as plain words in the source (`{ start, end }` offsets), or null.
 * - `applySuggestion(text, patch)` the text with a suggestion's quote
 *   replaced, or null when the quote is no longer there as plain words.
 *
 * Suggestions (DG-209, owner decision 2026-10-27). A suggestion replaces
 * exactly the words a reader selected, so it is offered only on a quote that
 * is written as plain words in the source: the quote's characters appear
 * there verbatim (a run of spaces may be a line break inside the paragraph),
 * outside every masked part above. A selection that crosses bold, italic,
 * code or a link has markup between its words and is not found, so it gets
 * Comment and Question only; a quote wholly inside one keeps that formatting
 * when replaced. Of several occurrences, the one whose words before and
 * after match the anchor's prefix and suffix best counts (the first on a
 * tie), as the browser places the mark. The replacement is plain words too:
 * the Markdown punctuation that would turn it into markup is escaped, so it
 * reads exactly as typed.
 */
const PLACED_CHART = "chart-asset";
export const FIGURE_DIRECTIVES = Object.freeze([
  "diagram",
  "story",
  "element",
  PLACED_CHART,
]);
export const OPENING_BLOCK_ID = "_opening";

export function normalizeQuote(text) {
  return String(text)
    .normalize("NFC")
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, " $1 ")
    .replace(/\]\([^)\n]*\)/g, " ")
    .replace(/\{#[a-z][a-z0-9-]{0,63}\}/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

/** Whether `quote` (any text) is among `words` (a section's normalized text). */
export function quoteInWords(words, quote) {
  const wanted = normalizeQuote(quote);
  return wanted !== "" && ` ${words} `.includes(wanted);
}

/** The series and categories of a chart body, or null when it has no CSV header. */
function chartPartsOf(body) {
  const { header, rows } = parseBlockCsv(splitChartBody(body).csv);
  if (header.length === 0) return null;
  return {
    series: new Set(header.slice(1)),
    categories: new Set(rows.map((fields) => fields[0])),
  };
}

/**
 * The blocks of a document: `{ id, start, end, idRange, masked }` in order
 * (`masked` the offset ranges a reader never selects, sorted), or [] when the
 * text cannot be read.
 */
function sectionsOf(text) {
  if (typeof text !== "string") return [];
  let parsed;
  let bodyStart;
  try {
    bodyStart = documentBodyStart(text);
    parsed = parseDocumentBody(text, bodyStart);
  } catch {
    return [];
  }
  const headings = [...parsed.headings].sort((a, b) => a.range[0] - b.range[0]);
  const sectionOf = (id, start, end, idRange) => {
    const directives = parsed.directives.filter(
      (d) => d.range[0] >= start && d.range[0] < end,
    );
    const masked = [];
    for (const directive of directives) {
      masked.push(directive.headRange);
      if (directive.name === "chart" && directive.bodyRange)
        masked.push(directive.bodyRange);
    }
    if (idRange) masked.push(idRange);
    // A link's or picture's address.
    for (const link of text.slice(start, end).matchAll(/\]\([^)\n]*\)/g))
      masked.push([
        start + link.index + 1,
        start + link.index + link[0].length,
      ]);
    masked.sort((a, b) => a[0] - b[0]);
    return { id, start, end, directives, masked };
  };
  const sections = [
    sectionOf(
      OPENING_BLOCK_ID,
      bodyStart,
      headings[0]?.range[0] ?? text.length,
    ),
  ];
  const seen = new Set([OPENING_BLOCK_ID]);
  headings.forEach((heading, index) => {
    if (heading.id === null || seen.has(heading.id)) return;
    seen.add(heading.id);
    sections.push(
      sectionOf(
        heading.id,
        heading.range[0],
        headings[index + 1]?.range[0] ?? text.length,
        heading.idRange,
      ),
    );
  });
  return sections;
}

export function documentAnchorsOf(text) {
  const blocks = new Map();
  for (const section of sectionsOf(text)) {
    const charts = [];
    const figures = new Set();
    const placedCharts = new Set();
    let index = 0;
    for (const directive of section.directives) {
      if (directive.name === "chart") index++;
      if (directive.name === "chart" && directive.bodyRange) {
        const parts = chartPartsOf(text.slice(...directive.bodyRange));
        const id = directive.attributes?.id;
        if (parts)
          charts.push({
            id:
              typeof id === "string" && HEADING_ID_PATTERN.test(id) ? id : null,
            index,
            start: directive.range[0],
            ...parts,
          });
      }
      const ref = directive.attributes?.ref;
      if (FIGURE_DIRECTIVES.includes(directive.name) && typeof ref === "string")
        figures.add(decodeDirectiveValue(ref));
      if (directive.name === PLACED_CHART && typeof ref === "string")
        placedCharts.add(decodeDirectiveValue(ref));
    }
    let words = "";
    let at = section.start;
    for (const [from, to] of section.masked) {
      if (from > at) words += text.slice(at, from);
      words += " ";
      at = Math.max(at, to);
    }
    if (section.end > at) words += text.slice(at, section.end);
    const block = {
      words: normalizeQuote(words),
      charts,
      figures,
      placedCharts,
    };
    // The opening text is a block only while it holds something.
    if (
      section.id === OPENING_BLOCK_ID &&
      block.words === "" &&
      charts.length === 0 &&
      figures.size === 0
    )
      continue;
    blocks.set(section.id, block);
  }
  return blocks;
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function locatePlainQuote(text, anchor) {
  const quote = typeof anchor?.quote === "string" ? anchor.quote.trim() : "";
  if (normalizeQuote(quote) === "") return null;
  const section = sectionsOf(text).find((s) => s.id === anchor.blockId);
  if (!section) return null;
  // A run of spaces in the quote is a run of spaces or tabs with at most one
  // line break in the source: a soft break inside a paragraph, never a blank
  // line between two.
  const pattern = new RegExp(
    quote
      .split(/\s+/u)
      .map(escapeRegExp)
      .join("(?:[ \\t]+\\r?\\n?[ \\t]*|\\r?\\n[ \\t]*)"),
    "gu",
  );
  const body = text.slice(section.start, section.end);
  const before = anchor.prefix ? normalizeQuote(anchor.prefix) : "";
  const after = anchor.suffix ? normalizeQuote(anchor.suffix) : "";
  let best = null;
  for (const match of body.matchAll(pattern)) {
    const start = section.start + match.index;
    const end = start + match[0].length;
    if (section.masked.some(([from, to]) => start < to && end > from)) continue;
    const score =
      (before !== "" &&
      normalizeQuote(text.slice(section.start, start)).endsWith(before)
        ? 1
        : 0) +
      (after !== "" &&
      normalizeQuote(text.slice(end, section.end)).startsWith(after)
        ? 1
        : 0);
    if (!best || score > best.score) best = { start, end, score };
  }
  return best && { start: best.start, end: best.end };
}

// Markdown punctuation that turns words into markup anywhere in a line, and
// what does so only where a line starts (a heading, quote, list item, rule,
// table row or directive).
const INLINE_MARKUP = /[\\`*_{}[\]<>|~]|&(?=#?[A-Za-z0-9]+;)/g;
const LINE_START_MARKUP = /^(?:[#>+=:-]|\d+(?=[.)]))/;

export function applySuggestion(text, patch) {
  const at = locatePlainQuote(text, patch);
  if (at === null) return null;
  let replacement = patch.replacement.replace(INLINE_MARKUP, "\\$&");
  const lineStart = /(?:^|\n)[ \t]*$/.test(text.slice(0, at.start));
  if (lineStart)
    replacement = replacement.replace(LINE_START_MARKUP, (found) =>
      /^\d/.test(found) ? `${found}\\` : `\\${found}`,
    );
  return text.slice(0, at.start) + replacement + text.slice(at.end);
}
