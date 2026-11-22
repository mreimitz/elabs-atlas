/**
 * DG-377 (RS-33 contract 4 section 2): what the Web view draws of a document's lists and tables:
 * which are directories or routes, on which track, their rows and cards, the one column template
 * the directories share, and the headings that name a directory (they show its row count; their
 * text is never rewritten). The model `directory.expected.json` pins.
 */
import { DIRECTORY_COLUMNS, type DirectoryForm } from "./directory";
import { readWebBody, readWebDirectories, type WebBlock } from "./web-blocks";
import { layoutWebBody, type WebPlacement } from "./web-layout";

export interface HubBlock {
  /** The block's id (`table#0`, `list#1`). */
  block: string;
  form: "directory" | "routes" | "table" | "list";
  track: string | undefined;
  offset: number;
  rows?: { title: string; target: string; purpose: string }[];
  cards?: { label: string; links: number; first: string }[];
}

export interface HubGroupHeading {
  /** The heading's id, or null when it has none. */
  id: string | null;
  text: string;
  /** Where the heading starts in the text. */
  offset: number;
  /** The rows of the directory right under it. */
  count: number;
}

export interface HubModel {
  directoryBlocks: number;
  blocks: HubBlock[];
  template: { columns: string; sharedBy: string[] };
  groupHeadings: HubGroupHeading[];
}

/** A heading's words as written on its line (`## 01 Governance {#gov}` gives `01 Governance`). */
export function headingWords(text: string, offset: number): string {
  const end = text.indexOf("\n", offset);
  const line = text.slice(offset, end === -1 ? text.length : end);
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/\s*\{#[^}]*\}\s*$/, "")
    .replace(/\s+#+\s*$/, "")
    .trim();
}

function placementsByOffset(placements: readonly WebPlacement[]) {
  const out = new Map<number, WebPlacement>();
  const visit = (list: readonly WebPlacement[]) => {
    for (const p of list) {
      out.set(p.offset, p);
      if (p.children) visit(p.children);
    }
  };
  visit(placements);
  return out;
}

/** The hub model of `text` (a whole document, front matter included). */
export function readHub(text: string): HubModel {
  const body = readWebBody(text);
  const shapes = readWebDirectories(text);
  const placed = placementsByOffset(layoutWebBody(body.blocks).placements);
  const blocks: HubBlock[] = [];
  const groupHeadings: HubGroupHeading[] = [];
  const visit = (list: readonly WebBlock[]) => {
    list.forEach((block, i) => {
      if (block.role === "list" || block.role === "table") {
        const shape: DirectoryForm | undefined = shapes.get(block.offset);
        const entry: HubBlock = {
          block: block.id,
          form:
            shape?.form === "directory" || shape?.form === "routes"
              ? shape.form
              : (block.role as "list" | "table"),
          track: placed.get(block.offset)?.track,
          offset: block.offset,
        };
        if (shape?.form === "directory")
          entry.rows = shape.rows.map(({ title, target, purpose }) => ({
            title,
            target,
            purpose,
          }));
        if (shape?.form === "routes")
          entry.cards = shape.cards.map((card) => ({
            label: card.label,
            links: card.links.length,
            first: card.links[0]!.target,
          }));
        blocks.push(entry);
        const above = list[i - 1];
        if (shape?.form === "directory" && above?.role === "heading")
          groupHeadings.push({
            id: above.id.startsWith("heading ")
              ? above.id.slice("heading ".length)
              : null,
            text: headingWords(text, above.offset),
            offset: above.offset,
            count: shape.rows.length,
          });
      }
      visit(block.children);
    });
  };
  visit(body.blocks);
  const sharedBy = blocks
    .filter((b) => b.form === "directory")
    .map((b) => b.block);
  return {
    directoryBlocks: sharedBy.length,
    blocks,
    template: { columns: DIRECTORY_COLUMNS, sharedBy },
    groupHeadings,
  };
}
