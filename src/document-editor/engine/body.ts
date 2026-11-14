/**
 * DG-158: what the visual editor edits. A document's text is its front matter (the fields panel
 * and the source pane own it) and its body (the Markdown after it). The visual editor is given
 * the body alone and hands a body back; the head (a byte order mark, the front matter and the
 * line that ends it) is kept byte for byte around it. The split is the shared grammar's
 * (`documentBodyStart`), so the editor and the server agree on where the body starts.
 */
import { documentBodyStart } from "../../../server/managed/document-references.mjs";

export interface SplitText {
  /** Everything before the body, kept verbatim. */
  head: string;
  body: string;
}

/** The document split at the body start the grammar reads (an unclosed front matter has no body). */
export function splitBody(text: string): SplitText {
  const start = documentBodyStart(text);
  return { head: text.slice(0, start), body: text.slice(start) };
}

/** The document with `body` in place of its body. */
export function joinBody(head: string, body: string): string {
  return head + body;
}
