import {
  documentBodyStart,
  parseDocumentBody,
} from "./document-references.mjs";

/**
 * DG-379 (RS-33 contract 3 section 4): which sections of a Markdown document
 * differ between the revision a reader last read and the one shown. Pure: no
 * I/O, no DOM; it reads headings with the one document grammar every other
 * reader uses (document-references.mjs), so a heading id here is the `{#id}`
 * the Web view links to.
 *
 * A section is a heading with an id and its text up to the next heading of
 * any level, or to the end of the text: the block of document-sections.mjs.
 * In a research document a part boundary (a `::part` marker, the end of the
 * recorded parts) ends a section too, so a part's front matter is never read
 * as the text of the section before it.
 * A heading without an id ends the section before it and starts none, so a
 * change below it names nothing (the hosted save gives every heading an id,
 * DG-137). The text before the first heading has no heading id and is never
 * named. When an id is written twice, its first heading counts.
 *
 * Two sections are the same when their source text is the same after line
 * endings are made `\n` and the whitespace at the section's end is dropped
 * (blank lines before the next heading are not a change a reader sees). The
 * heading line is part of its section, so a retitled heading is changed.
 * Both steps are linear in the text (`trimEnd`, never a backtracking
 * whitespace pattern): a revision may be 2 MB and any reader may ask.
 *
 * Exports
 * - `sectionTexts(text)` a `Map` from each heading id to its section's text,
 *   in document order; empty when the text is not a string.
 * - `changedSections(before, after)` the heading ids of `after`, in its
 *   document order, whose section is new or differs from `before`'s. A heading
 *   only `before` has cannot be linked in `after` and is left out.
 */
const normalized = (value) => value.replace(/\r\n?/g, "\n").trimEnd();

/** The start of every part boundary of `parts`, ascending. */
function partBoundaries(parts) {
  const at = new Set();
  for (const part of parts ?? []) {
    at.add(part.start);
    at.add(part.end);
  }
  return [...at].sort((a, b) => a - b);
}

export function sectionTexts(text) {
  const sections = new Map();
  if (typeof text !== "string") return sections;
  const body = parseDocumentBody(text, documentBodyStart(text));
  const headings = [...body.headings].sort((a, b) => a.range[0] - b.range[0]);
  const boundaries = partBoundaries(body.parts);
  let next = 0;
  headings.forEach((heading, index) => {
    const start = heading.range[0];
    while (next < boundaries.length && boundaries[next] <= start) next += 1;
    if (heading.id === null || sections.has(heading.id)) return;
    const end = Math.min(
      headings[index + 1]?.range[0] ?? text.length,
      boundaries[next] ?? text.length,
    );
    sections.set(heading.id, normalized(text.slice(start, end)));
  });
  return sections;
}

export function changedSections(before, after) {
  const was = sectionTexts(before);
  const changed = [];
  for (const [id, section] of sectionTexts(after))
    if (was.get(id) !== section) changed.push(id);
  return changed;
}
