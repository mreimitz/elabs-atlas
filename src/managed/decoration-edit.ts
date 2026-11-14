/**
 * DG-178: the paged view's edits of a document's own `::decoration` directives, as text. The edit
 * layer (`design-edit-layer.tsx`) knows a painted picture by its directive's start offset
 * (`data-offset`, from the body renderer's marker); a move writes `x` and `y` (the picture's
 * centre as shares of the page box) into that directive, a removal deletes its line. The text
 * then goes through the same path as typing, so it saves like an edit and the pages lay out
 * again. Pure, so it is unit tested without a browser.
 */
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { snapShare } from "./design-edit";

const POSITION = { min: -0.5, max: 1.5 } as const;
const clamp = (value: number) =>
  Math.min(POSITION.max, Math.max(POSITION.min, value));
/** A share written to four places, as the layout stores it (`-0.1`, `0.5`, `1.25`). */
const share = (value: number) =>
  String(Math.round(clamp(snapShare(value)) * 10000) / 10000);

interface Leaf {
  range: readonly [number, number];
  attributes: Readonly<Record<string, string>>;
}

/** The leaf `::decoration` whose head starts at `offset`, or null. */
function decorationAt(text: string, offset: number): Leaf | null {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  for (const directive of parsed.directives)
    if (
      directive.name === "decoration" &&
      !directive.container &&
      directive.range[0] === offset
    )
      return directive as Leaf;
  return null;
}

/** A directive head with these attributes, each written `key="value"` in the given order. */
function head(attributes: Readonly<Record<string, string>>): string {
  const parts = Object.entries(attributes).map(
    ([key, value]) => `${key}="${value.replace(/["\\]/g, "")}"`,
  );
  return `::decoration{${parts.join(" ")}}`;
}

/**
 * `text` with the decoration at `offset` centred at `x`, `y` (shares of the page box, clamped to
 * -0.5 to 1.5); null when no decoration starts there. The other attributes keep their order.
 */
export function movedDecorationText(
  text: string,
  offset: number,
  at: { x: number; y: number },
): string | null {
  const leaf = decorationAt(text, offset);
  if (!leaf) return null;
  const attributes: Record<string, string> = { ...leaf.attributes };
  delete attributes.x;
  delete attributes.y;
  attributes.x = share(at.x);
  attributes.y = share(at.y);
  return (
    text.slice(0, leaf.range[0]) + head(attributes) + text.slice(leaf.range[1])
  );
}

/**
 * DG-285 (RS-24 "Artwork editing"): `text` with the decoration at `offset` back at its authored
 * place: its `x` and `y` go, so `at` places it again. Null when no decoration starts there or it
 * has no position of its own (nothing to reset). The other attributes keep their order.
 */
export function resetDecorationText(
  text: string,
  offset: number,
): string | null {
  const leaf = decorationAt(text, offset);
  if (
    !leaf ||
    (leaf.attributes.x === undefined && leaf.attributes.y === undefined)
  )
    return null;
  const attributes: Record<string, string> = { ...leaf.attributes };
  delete attributes.x;
  delete attributes.y;
  return (
    text.slice(0, leaf.range[0]) + head(attributes) + text.slice(leaf.range[1])
  );
}

/**
 * `text` without the decoration at `offset`: its line goes, with the line break after it (or
 * before it, on the last line); null when no decoration starts there.
 */
export function removedDecorationText(
  text: string,
  offset: number,
): string | null {
  const leaf = decorationAt(text, offset);
  if (!leaf) return null;
  let start = leaf.range[0];
  let end = leaf.range[1];
  // The head's range ends before its trailing spaces; take the rest of the line.
  while (end < text.length && (text[end] === " " || text[end] === "\t")) end++;
  if (text.startsWith("\r\n", end)) end += 2;
  else if (text[end] === "\n") end += 1;
  else if (start > 0 && text[start - 1] === "\n") {
    start -= 1;
    if (start > 0 && text[start - 1] === "\r") start -= 1;
  }
  return text.slice(0, start) + text.slice(end);
}
