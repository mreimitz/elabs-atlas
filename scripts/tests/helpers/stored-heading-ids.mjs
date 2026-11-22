import assert from "node:assert/strict";
import { addMissingHeadingIds } from "../../../server/managed/document-heading-ids.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";

/**
 * DG-317: every server write stores a Markdown document's headings with ids. `stored` must be
 * exactly `sent` with ` {#…}` inserted after each heading that had none (the ids `stored` holds,
 * given back in order), every other character as sent, and every heading of `stored` must have
 * an id. Fails for a text stored as sent while it has an id-less heading. Returns `stored`.
 */
export function assertStoredWithIds(stored, sent, message) {
  assert.equal(typeof stored, "string", message);
  const headings = parseDocumentBody(
    stored,
    documentBodyStart(stored),
  ).headings;
  assert.deepEqual(
    headings.filter((h) => !h.id).map((h) => h.text),
    [],
    message ?? "every stored heading has an id",
  );
  assert.equal(addMissingHeadingIds(sent, stored).text, stored, message);
  return stored;
}

/** The heading ids of `text`, in order. */
export function headingIds(text) {
  return parseDocumentBody(text, documentBodyStart(text)).headings.map(
    (h) => h.id,
  );
}
