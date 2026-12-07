/**
 * DG-153 (owner 2026-10-17): what an explorer card's cover shows of a Markdown document, as pure
 * data. The text is read with the document preview's own parser (`parseMarkdown`, the same
 * dialect), so an image in a code block or an HTML comment is not an image here either.
 *
 * - `markdownCardImages`: the body's images whose destination is an Atlas picture, in document
 *   order: an attached image (`asset:<uuid>`) or an Image asset (`ws/<uuid>`). A plain web address
 *   is never one: the document preview draws those as their alt text, so the card does too.
 * - `markdownExcerpt`: the first lines of the body as plain text (no Markdown marks, no code,
 *   HTML, embeds or images), for the cover's page miniature when there is no picture.
 *
 * Only the first `PREVIEW_SCAN_CHARS` of the body are read: a cover never needs more.
 */
import { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
import { documentBodyStart } from "../../server/managed/document-references.mjs";
import { assetIdOfUrl, imageAssetIdOfUrl } from "../managed/document-assets";

/** How much of a document's body a card reads. */
export const PREVIEW_SCAN_CHARS = 65_536;
/** How many picture candidates a card considers (the first that resolves is shown). */
export const MAX_IMAGE_CANDIDATES = 8;
/** How long the page miniature's text may be. */
export const EXCERPT_CHARS = 320;

/** A Markdown image that names an Atlas picture. */
export type CardImageRef =
  | { kind: "asset"; assetId: string }
  /** An Image asset; `reference` is the destination as written (`ws/<uuid>`). */
  | { kind: "workspace"; reference: string; alt: string };

interface Node {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  children?: Node[];
}

/** Block types whose text is never shown in a miniature. */
const SKIPPED = new Set([
  "code",
  "html",
  "yaml",
  "leafDirective",
  "textDirective",
  "image",
  "imageReference",
  "definition",
  "footnoteDefinition",
  "thematicBreak",
]);

/** Blocks that are one line of the miniature each. */
const LINES = new Set(["heading", "paragraph", "tableCell"]);

/** The id a save writes at a heading's end (`## Next {#s-a1b}`): an address, not words. */
const HEADING_ID = /\s*\{#[a-z][a-z0-9-]{0,63}\}\s*$/;

function bodyOf(text: string): string {
  let start = 0;
  try {
    start = documentBodyStart(text);
  } catch {
    return "";
  }
  return text.slice(start, start + PREVIEW_SCAN_CHARS);
}

function parse(text: string): Node | null {
  const body = bodyOf(text);
  if (body.trim() === "") return null;
  try {
    return parseMarkdown(body) as unknown as Node;
  } catch {
    // The parser overflows the stack on absurd nesting: such a text gets no miniature.
    return null;
  }
}

/** Every node of `root` in document order (pre-order), without recursion. */
function* walk(root: Node): Generator<Node> {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as Node;
    yield node;
    const children = node.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }
}

function imagesOf(root: Node): CardImageRef[] {
  const out: CardImageRef[] = [];
  for (const node of walk(root)) {
    if (node.type !== "image") continue;
    const assetId = assetIdOfUrl(node.url);
    if (assetId !== null) out.push({ kind: "asset", assetId });
    else if (imageAssetIdOfUrl(node.url) !== null)
      out.push({
        kind: "workspace",
        reference: node.url as string,
        alt: typeof node.alt === "string" ? node.alt : "",
      });
    if (out.length >= MAX_IMAGE_CANDIDATES) break;
  }
  return out;
}

/** The Atlas pictures of a Markdown document's body, in document order (at most eight). */
export function markdownCardImages(text: string): CardImageRef[] {
  const root = parse(text);
  return root ? imagesOf(root) : [];
}

/** The first Atlas picture of a Markdown document's body, or null. */
export function firstCardImage(text: string): CardImageRef | null {
  return markdownCardImages(text)[0] ?? null;
}

/** The plain text of an inline subtree, without recursion; skipped nodes add nothing. */
function inlineText(node: Node): string {
  const parts: string[] = [];
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const next = stack.pop() as Node;
    if (next !== node && SKIPPED.has(next.type)) continue;
    if (next.type === "break") parts.push(" ");
    else if (typeof next.value === "string") parts.push(next.value);
    const children = next.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

interface Line {
  text: string;
  heading: boolean;
}

function linesOf(root: Node, max: number): Line[] {
  const lines: Line[] = [];
  let length = 0;
  const stack: Node[] = [...(root.children ?? [])].reverse();
  while (stack.length > 0 && length < max) {
    const node = stack.pop() as Node;
    if (SKIPPED.has(node.type)) continue;
    if (LINES.has(node.type)) {
      const end = node.children?.at(-1);
      if (node.type === "heading" && end?.type === "text")
        end.value = end.value?.replace(HEADING_ID, "");
      const line = inlineText(node);
      if (line) {
        lines.push({ text: line, heading: node.type === "heading" });
        length += line.length;
      }
      continue;
    }
    const children = node.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }
  return lines;
}

/**
 * The first lines of a Markdown document's body as plain text, one per heading, paragraph or
 * table cell, joined by line breaks and cut at `max` characters (with an ellipsis). A first
 * line that only repeats `title` is left out: the miniature shows the title above it.
 */
export function markdownExcerpt(
  text: string,
  options: { title?: string; max?: number } = {},
): string {
  return markdownExcerptLines(text, options).text;
}

/** `markdownExcerpt` with the numbers of its lines that are headings. */
export function markdownExcerptLines(
  text: string,
  { title, max = EXCERPT_CHARS }: { title?: string; max?: number } = {},
): { text: string; headings: number[] } {
  const root = parse(text);
  if (!root) return { text: "", headings: [] };
  const lines = linesOf(root, max + (title?.length ?? 0) + 1);
  const same = (a: string, b: string) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;
  if (title && lines[0] !== undefined && same(lines[0].text, title.trim()))
    lines.shift();
  const headings = lines.flatMap((line, i) => (line.heading ? [i] : []));
  const joined = lines.map((line) => line.text).join("\n");
  if (joined.length <= max) return { text: joined, headings };
  const cut = `${joined.slice(0, max).trimEnd()}…`;
  const last = cut.split("\n").length;
  return { text: cut, headings: headings.filter((line) => line < last) };
}
