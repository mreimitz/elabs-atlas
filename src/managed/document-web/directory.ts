/**
 * DG-377 (RS-33 contract 4 section 2): directory and routes blocks, read from the parsed Markdown
 * block, in every archetype. Fixture: `tests/fixtures/document-reader/archetypes/directory.md`
 * and `directory.expected.json`.
 *
 * - Directory: a list of at least 2 items in which every item starts with one asset link (a `ws/`
 *   document link, `parseDocumentLink`), or a two-column table in which every body row's first
 *   cell is exactly one asset link. Each item or row is drawn as a row: title (the link), purpose
 *   (the rest of the item, its separator dropped, or the second cell), meta (the resolved asset's
 *   state and date, `directory-meta.ts`).
 * - Routes: a list in which every item is a bold label, a colon, and at least two asset links
 *   joined by arrows. Each item is drawn as a card: the label, "N documents", the first link as
 *   the card's target, the chain inside.
 * - Anything else is drawn as today.
 *
 * A list item counts only when it is one paragraph (a nested list or a second paragraph would
 * have no place in a row), so such a list stays a list. Every directory block of a document uses
 * one column template (`DIRECTORY_COLUMNS`). Nodes are the Markdown parser's (mdast); a link the
 * document-links extension already drew (`atlasDocumentLink`) keeps its `url` and counts the same.
 */
import { parseDocumentLink } from "../../../server/managed/research-bundle.mjs";

/** The column template every directory block of a document shares (title, purpose, meta). */
export const DIRECTORY_COLUMNS = "minmax(0, 5fr) minmax(0, 7fr) 132px";

/** A Markdown node as the parser gives it (only what detection reads). */
export interface DirectoryNode {
  type: string;
  value?: string;
  url?: string;
  ordered?: boolean | null;
  children?: DirectoryNode[];
  position?: { start?: { offset?: number } };
}

/** One row of a directory: the link and what follows it. */
export interface DirectoryRow {
  /** The link's words. */
  title: string;
  /** The link as written (`ws/<id>`, maybe with a part or section). */
  target: string;
  /** The linked document's id. */
  documentId: string;
  /** The rest of the item (its separator dropped) or the second cell, as plain words. */
  purpose: string;
  /** The link node itself and the nodes of the purpose, for drawing. */
  link: DirectoryNode;
  purposeNodes: DirectoryNode[];
}

/** One card of a routes block. */
export interface RouteCard {
  label: string;
  /** The chain's links, in order; the first is the card's target. */
  links: { title: string; target: string; documentId: string }[];
}

export type DirectoryForm =
  | { form: "directory"; rows: DirectoryRow[] }
  | { form: "routes"; cards: RouteCard[] }
  | { form: "table" | "list" | "other" };

/** The words of `node`. */
export function plainText(node: DirectoryNode): string {
  if (typeof node.value === "string") return node.value;
  return (node.children ?? []).map(plainText).join("");
}

const isLink = (node: DirectoryNode | undefined): node is DirectoryNode =>
  !!node &&
  (node.type === "link" || node.type === "atlasDocumentLink") &&
  parseDocumentLink(node.url) !== null;

const blank = (node: DirectoryNode) =>
  node.type === "text" && (node.value ?? "").trim() === "";

/** The separator between a directory item's link and its purpose (` - `, ` – `, ` — `, `: `). */
const SEPARATOR = /^\s*(?:[-–—:]\s*)?/;

/** The arrows that join a route's links (`→`, `->`, `⟶`, `➜`). */
const ARROWS = /^\s*(?:→|->|⟶|➜)\s*$/;

/** Drops the separator from the start of the purpose's first text node. */
function trimSeparator(nodes: DirectoryNode[]): DirectoryNode[] {
  const out = [...nodes];
  while (out[0] && out[0].type === "text") {
    const value = (out[0].value ?? "").replace(SEPARATOR, "");
    if (value === "") {
      out.shift();
      continue;
    }
    out[0] = { ...out[0], value };
    break;
  }
  return out;
}

function rowOf(link: DirectoryNode, rest: DirectoryNode[]): DirectoryRow {
  const target = link.url!;
  return {
    title: plainText(link).trim(),
    target,
    documentId: parseDocumentLink(target)!.documentId,
    purpose: rest.map(plainText).join("").trim(),
    link,
    purposeNodes: rest,
  };
}

/** The only paragraph of a list item, or null. */
function onlyParagraph(item: DirectoryNode): DirectoryNode | null {
  const kids = item.children ?? [];
  return kids.length === 1 && kids[0]!.type === "paragraph" ? kids[0]! : null;
}

function directoryItem(item: DirectoryNode): DirectoryRow | null {
  const paragraph = onlyParagraph(item);
  const inline = paragraph?.children ?? [];
  if (!isLink(inline[0])) return null;
  return rowOf(inline[0], trimSeparator(inline.slice(1)));
}

function routeItem(item: DirectoryNode): RouteCard | null {
  const paragraph = onlyParagraph(item);
  const inline = (paragraph?.children ?? []).filter(
    (n, i) => i > 0 || !blank(n),
  );
  const strong = inline[0];
  if (strong?.type !== "strong") return null;
  let label = plainText(strong).trim();
  let rest = inline.slice(1);
  // The colon is inside the bold label (`**Business:**`) or right after it (`**Business**:`).
  if (label.endsWith(":")) label = label.slice(0, -1).trim();
  else {
    const first = rest[0];
    if (first?.type !== "text" || !/^\s*:/.test(first.value ?? "")) return null;
    const value = (first.value ?? "").replace(/^\s*:/, "");
    rest =
      value.trim() === ""
        ? rest.slice(1)
        : [{ ...first, value }, ...rest.slice(1)];
  }
  if (!label) return null;
  while (rest[0] && blank(rest[0])) rest = rest.slice(1);
  while (rest.length && blank(rest[rest.length - 1]!)) rest = rest.slice(0, -1);
  const links: RouteCard["links"] = [];
  for (let i = 0; i < rest.length; i += 1) {
    const node = rest[i]!;
    if (i % 2 === 0) {
      if (!isLink(node)) return null;
      links.push({
        title: plainText(node).trim(),
        target: node.url!,
        documentId: parseDocumentLink(node.url)!.documentId,
      });
    } else if (node.type !== "text" || !ARROWS.test(node.value ?? ""))
      return null;
  }
  if (rest.length % 2 === 0 || links.length < 2) return null;
  return { label, links };
}

/** The form of a parsed list or table (any other node is `other`). */
export function directoryForm(node: DirectoryNode): DirectoryForm {
  if (node.type === "list") {
    const items = node.children ?? [];
    if (items.length === 0) return { form: "list" };
    const cards = items.map(routeItem);
    if (cards.every((card) => card !== null))
      return { form: "routes", cards: cards as RouteCard[] };
    if (items.length >= 2) {
      const rows = items.map(directoryItem);
      if (rows.every((row) => row !== null))
        return { form: "directory", rows: rows as DirectoryRow[] };
    }
    return { form: "list" };
  }
  if (node.type === "table") {
    const [header, ...body] = node.children ?? [];
    const cols = (header?.children ?? []).length;
    if (cols !== 2 || body.length === 0) return { form: "table" };
    const rows: DirectoryRow[] = [];
    for (const row of body) {
      const [first, second] = row.children ?? [];
      const inline = (first?.children ?? []).filter((n) => !blank(n));
      if (inline.length !== 1 || !isLink(inline[0])) return { form: "table" };
      rows.push(rowOf(inline[0], second?.children ?? []));
    }
    return { form: "directory", rows };
  }
  return { form: "other" };
}
