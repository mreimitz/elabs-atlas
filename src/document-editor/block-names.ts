/**
 * DG-193: the name a block goes by in the visual editor, shown by the block handle's tooltip and
 * in the Block panel's header (the blocks no longer carry a label bar). A whitepaper block, brand
 * block or decoration has its own name; other blocks the kind of text they hold.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { WHITEPAPER_LABELS } from "../managed/blocks/whitepaper-blocks";
import { BRAND_BLOCK, BRAND_BLOCK_LABELS } from "./blocks/editor-node";
import { isBrandBlockName } from "./blocks/brand-blocks";
import { CONTAINER, LEAF } from "./engine/schema";

export const BLOCK_NAME_LABELS = {
  paragraph: "Paragraph",
  heading: (level: number) => `Heading ${level}`,
  bulletList: "Bullet list",
  orderedList: "Numbered list",
  quote: "Quote",
  codeBlock: "Code block",
  rule: "Horizontal rule",
  table: "Table",
  html: "HTML",
  columns: "Column grid",
  column: "Column",
  decoration: "Decoration",
  image: "Picture",
  pagebreak: "Page break",
  diagram: "Diagram",
  story: "Story",
  element: "Element",
  chart: "Chart",
  catalog: "Catalog",
  include: "Included document",
  part: "Part",
  internal: "Internal",
  guidance: "Guidance",
  // DG-540: a board placed with `::whiteboard`.
  whiteboard: "Whiteboard",
  block: "Block",
} as const;

const L = BLOCK_NAME_LABELS;

const DIRECTIVE_NAMES: Record<string, string> = {
  columns: L.columns,
  column: L.column,
  decoration: L.decoration,
  image: L.image,
  pagebreak: L.pagebreak,
  diagram: L.diagram,
  story: L.story,
  element: L.element,
  // DG-557: a saved chart reads like one written in the text.
  "chart-asset": L.chart,
  catalog: L.catalog,
  include: L.include,
  part: L.part,
  internal: L.internal,
  guidance: L.guidance,
  whiteboard: L.whiteboard,
};

/** The directive name of an Atlas block node, or null for any other node. */
export function directiveNameOf(node: ProseNode): string | null {
  const type = node.type.name;
  return type === CONTAINER || type === LEAF || type === BRAND_BLOCK
    ? String(node.attrs.name)
    : null;
}

/** The name of a directive block (not a brand block) as a person reads it: `Diagram`, `Picture`. */
export function directiveName(directive: string): string {
  const whitepaper = (WHITEPAPER_LABELS.names as Record<string, string>)[
    directive
  ];
  return whitepaper ?? DIRECTIVE_NAMES[directive] ?? L.block;
}

/** The block's name as a person reads it; null for an inline node. */
export function blockName(node: ProseNode): string | null {
  if (node.isInline) return null;
  const directive = directiveNameOf(node);
  if (directive !== null) {
    if (node.type.name === BRAND_BLOCK && isBrandBlockName(directive))
      return BRAND_BLOCK_LABELS[directive];
    return directiveName(directive);
  }
  switch (node.type.name) {
    case "paragraph":
      return L.paragraph;
    case "heading":
      return L.heading(Number(node.attrs.level) || 1);
    case "bullet_list":
      return L.bulletList;
    case "ordered_list":
      return L.orderedList;
    case "blockquote":
      return L.quote;
    case "code_block":
      return L.codeBlock;
    case "hr":
      return L.rule;
    case "table":
      return L.table;
    case "html":
      return L.html;
    default:
      return L.block;
  }
}
