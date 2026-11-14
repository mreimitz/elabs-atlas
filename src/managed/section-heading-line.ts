/**
 * DG-147: where a document's heading with a given id sits, so the page can open a plain document
 * at a section (`#m/doc/<id>&section=<heading>`, which "Open document" on a linked section
 * opens). The line is the 1-based line of the heading in `text`, the number the preview's
 * `data-heading-line` carries. Headings in fenced code are not headings (the parser skips them).
 * Whether the heading is drawn is the page's lookup by `data-heading-line`.
 */
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

/** The line of the heading whose id is `id`, or null when `text` holds no such drawn heading. */
export function headingLineOfId(text: string, id: string): number | null {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const heading = parsed.headings.find((h) => h.id === id);
  if (!heading) return null;
  let line = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < heading.range[0];) {
    line++;
    i = text.indexOf("\n", i + 1);
  }
  return line;
}
