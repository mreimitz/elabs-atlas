/** Only the documentation value changes; unrelated YAML bytes remain untouched. */
import { Document, isMap, isScalar, parseDocument, Scalar } from "yaml";
import { setEntryKeys } from "../spec/dialect/write-back";
export const DOCUMENTATION_LIMIT = 100000;
export function documentationFromText(text: string): string {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents))
    throw Error("Fix the YAML errors before editing documentation.");
  const value = doc.get("documentation");
  if (value != null && typeof value !== "string")
    throw Error("Documentation must be Markdown text.");
  return typeof value === "string" ? value : "";
}
export function patchDocumentation(
  text: string,
  documentation: string,
): string {
  if (new TextEncoder().encode(documentation).length > DOCUMENTATION_LIMIT)
    throw Error("Documentation is too large. Keep it under 100 KB.");
  if (documentationFromText(text) === documentation) return text;
  const existing = parseDocument(text);
  const previous = existing.get("documentation", true);
  // Generic scalar write-back trims the old range. In a block scalar those
  // trailing spaces/newlines are content: retaining them changes the Markdown
  // and creates a feedback loop in a controlled editor. Replace the full range.
  if (
    documentation.trim() &&
    isMap(existing.contents) &&
    !existing.contents.flow &&
    isScalar(previous) &&
    previous.range
  ) {
    const field = new Document();
    const value = new Scalar(documentation);
    const [start, , end] = previous.range;
    // Keep-chomping would absorb an unrelated blank separator after this field.
    // Quoting this uncommon form preserves both the exact prose and that separator.
    value.type =
      documentation.endsWith("\n\n") && /^\r?\n/.test(text.slice(end))
        ? Scalar.QUOTE_DOUBLE
        : Scalar.BLOCK_LITERAL;
    value.comment = previous.comment;
    field.set("documentation", value);
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    let literal = field
      .toString({ lineWidth: 0 })
      .slice("documentation: ".length);
    if (
      end === text.length &&
      !text.endsWith("\n") &&
      (value.type === Scalar.QUOTE_DOUBLE || !documentation.endsWith("\n"))
    )
      literal = literal.replace(/\n$/, "");
    if (eol === "\r\n") literal = literal.replaceAll("\n", eol);
    const gap = text[start - 1] === ":" ? " " : "";
    return text.slice(0, start) + gap + literal + text.slice(end);
  }
  const next = setEntryKeys(text, "", {
    documentation: documentation.trim() ? documentation : undefined,
  });
  if (next === null)
    throw Error(
      "Documentation could not be changed without rewriting the file.",
    );
  if (!documentation.trim()) return next;
  const doc = parseDocument(next);
  // Flow mappings stay quoted; multiline literal scalars belong to block mappings.
  if (!isMap(doc.contents) || doc.contents.flow) return next;
  const scalar = doc.get("documentation", true);
  if (!isScalar(scalar) || !scalar.range) return next;
  const field = new Document();
  const value = new Scalar(documentation);
  value.type = Scalar.BLOCK_LITERAL;
  field.set("documentation", value);
  const literal = field
    .toString({ lineWidth: 0 })
    .slice("documentation: ".length)
    .replace(/\n$/, "");
  const [start, end] = scalar.range;
  return (
    next.slice(0, start) +
    literal +
    next.slice(end) +
    (end === next.length ? "\n" : "")
  );
}
