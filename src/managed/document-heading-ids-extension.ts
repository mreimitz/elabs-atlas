/**
 * DG-137: a heading id (`## Parts of this design {#s-vmc}`) is part of the saved text, not of
 * the heading's words, so the safe renderer does not draw it. Rendering only: no element id,
 * anchor or link is drawn in its place. Validated metadata lets native print retain that identity;
 * the source and the saved text are never changed.
 *
 * The parser (`parseDocumentBody`) reads an id as a trailing `{#…}` at the very end of the
 * heading line, and the id counts when it matches `HEADING_ID_PATTERN`. The same rule applies
 * here to the heading's last text: an id inside emphasis or code is not at the end of the line
 * (the markers follow it), so it stays as typed, as does an invalid id or one mid-heading.
 */
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../documentation/documentation-markdown";
import { HEADING_ID_PATTERN } from "../../server/managed/document-references.mjs";

const TRAILING_ID = /[ \t]*\{#([^{}]*)\}$/;

/** The heading with its trailing id removed, or the same heading when it has none. */
function withoutId(heading: MarkdownNode): MarkdownNode {
  const children = heading.children;
  const last = children?.[children.length - 1];
  if (!children || last?.type !== "text" || typeof last.value !== "string")
    return heading;
  const match = TRAILING_ID.exec(last.value);
  if (!match || !HEADING_ID_PATTERN.test(match[1] ?? "")) return heading;
  const value = last.value.slice(0, match.index);
  const rest = children.slice(0, -1);
  return {
    ...heading,
    headingId: match[1],
    children: value ? [...rest, { ...last, value }] : rest,
  };
}

function walk(node: MarkdownNode): MarkdownNode {
  if (!node.children) return node;
  const base = node.type === "heading" ? withoutId(node) : node;
  let changed = base !== node;
  const children = (base.children ?? []).map((child) => {
    const next = walk(child);
    if (next !== child) changed = true;
    return next;
  });
  return changed ? { ...base, children } : node;
}

export const headingIdsExtension: MarkdownExtension = {
  // Returns a new tree where a heading changed; the parsed one is left as it was.
  transform: walk,
};
