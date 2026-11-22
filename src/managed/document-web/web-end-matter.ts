/**
 * DG-378 (RS-33 contract 4 section 5, contract 2 section 4): the Web reader's end of the document,
 * arranged on the tree's top level after its blocks are wrapped and before they are grouped into
 * lane groups (`web-layout-extension.tsx`). Pure: what each new node draws is the renderer's
 * (`web-end-matter-view.tsx`), from what the page knows (`WebEndMatterContext`).
 *
 * Footnotes. Each top-level block that refers to a note first is followed by a copy of its notes
 * on the margin track (`footnoteCopies`), so the lane groups (`laneGroups`) stand it beside that
 * block where the frame has a lane; the copy carries no block id or offset, so the section menu,
 * the section editing and the comment anchors keep addressing the authored blocks. Without a lane
 * the copy is not drawn and a reference opens its note in a popover; the list at the end is drawn
 * at every width. Each reference carries its note's content (`atlasWebFootnoteRef`); a reference
 * inside a copied note is a plain number (`atlasWebFootnoteMark`), so no id is drawn twice and a
 * note that refers to itself cannot draw itself.
 *
 * End matter (a page only, never an include). In this order on the text track: the notes, the
 * assets the page is built from (in the lane beside the notes), then the closing band (the run of
 * bands that ends the text, drawn after the notes), then the previous and next documents of the
 * folder and the colophon, on the text track too (contract 4 section 5: "In this order, on the text
 * track with the lane beside it"; the prototype's wide colophon gives way to the contract).
 */
import type { MarkdownNode } from "../../documentation/documentation-markdown";
import type { WebPlacement } from "./web-layout";

/** The end matter's parts, in drawing order (`data-web-end`). */
export type EndPart = "assets" | "neighbours" | "colophon";

/** A block wrapper the arrangement adds (`atlasWebBlock` in `web-layout-extension.tsx`). */
export interface EndBlockNode extends MarkdownNode {
  type: "atlasWebBlock";
  placement: WebPlacement;
  laneTrack?: "margin";
  laneLayoutTrack?: string;
  /** An end matter part: drawn without a block id or offset. */
  end?: EndPart;
  /** A lane copy of notes: drawn without a block id or offset, only in an active lane stack. */
  copy?: true;
}

export interface FootnoteRefNode extends MarkdownNode {
  type: "atlasWebFootnoteRef";
  number: number;
  occurrence: number;
  scope: string;
}

interface NoteContent {
  number: number;
  scope: string;
  children: MarkdownNode[];
}

const isBlock = (node: MarkdownNode): node is EndBlockNode =>
  node.type === "atlasWebBlock";

/** A note's content as a copy draws it: no way back, its own references plain numbers. */
function copied(nodes: readonly MarkdownNode[]): MarkdownNode[] {
  const out: MarkdownNode[] = [];
  for (const node of nodes) {
    if (node.type === "atlasFootnoteBack") continue;
    if (node.type === "atlasFootnoteRef") {
      out.push({
        type: "atlasWebFootnoteMark",
        number: (node as MarkdownNode & { number: number }).number,
      } as MarkdownNode);
      continue;
    }
    out.push(
      node.children ? { ...node, children: copied(node.children) } : node,
    );
  }
  // A paragraph that held only the way back is gone.
  return out.filter(
    (node) => node.type !== "paragraph" || (node.children?.length ?? 0) > 0,
  );
}

/** The notes of the list, by number. */
function notesOf(list: MarkdownNode | undefined): Map<number, NoteContent> {
  const notes = new Map<number, NoteContent>();
  for (const item of list?.children ?? []) {
    if (item.type !== "atlasFootnote") continue;
    const { number, scope } = item as MarkdownNode & {
      number: number;
      scope: string;
    };
    notes.set(number, { number, scope, children: copied(item.children ?? []) });
  }
  return notes;
}

/** `node` with its references carrying their notes, and the notes it refers to first. */
function withNotes(
  node: MarkdownNode,
  notes: Map<number, NoteContent>,
  first: number[],
): MarkdownNode {
  if (node.type === "atlasFootnoteRef") {
    const ref = node as MarkdownNode & {
      number: number;
      occurrence: number;
      scope: string;
    };
    const note = notes.get(ref.number);
    if (!note) return node;
    if (ref.occurrence === 1) first.push(ref.number);
    return {
      type: "atlasWebFootnoteRef",
      number: ref.number,
      occurrence: ref.occurrence,
      scope: ref.scope,
      children: note.children,
    } as FootnoteRefNode;
  }
  if (!node.children) return node;
  return {
    ...node,
    children: node.children.map((child) => withNotes(child, notes, first)),
  };
}

const marginPlacement = (block: string, offset: number): WebPlacement => ({
  block,
  role: "footnotes",
  offset,
  track: "body",
  rule: "fallback",
  flags: [],
});

/**
 * The top level with each reference carrying its note and, after each block that refers to notes
 * first, a lane copy of them (contract 2 section 4: notes beside the paragraph that refers to
 * them). Nodes keep their order; `atlasFootnotes` is left where it is.
 */
export function footnoteCopies(nodes: readonly MarkdownNode[]): MarkdownNode[] {
  const list = nodes.find((node) => node.type === "atlasFootnotes");
  const notes = notesOf(list);
  if (notes.size === 0) return [...nodes];
  const out: MarkdownNode[] = [];
  let copies = 0;
  for (const node of nodes) {
    if (node === list) {
      out.push(node);
      continue;
    }
    const first: number[] = [];
    const next = withNotes(node, notes, first);
    out.push(next);
    if (first.length === 0) continue;
    const offset =
      (isBlock(node) ? node.placement.offset : node.position?.start?.offset) ??
      0;
    const scope = notes.get(first[0]!)!.scope;
    out.push({
      type: "atlasWebBlock",
      placement: marginPlacement(`footnote-copy#${copies}`, offset),
      laneTrack: "margin",
      laneLayoutTrack: "margin",
      copy: true,
      children: [
        {
          type: "atlasWebFootnoteCopy",
          scope,
          children: first.map((number) => ({
            type: "atlasWebFootnoteCopyItem",
            number,
            scope,
            children: notes.get(number)!.children,
          })),
        } as MarkdownNode,
      ],
    } as EndBlockNode);
    copies += 1;
  }
  return out;
}

/** A band, or a node drawn out of the flow (a decoration): what a closing band is made of. */
const closing = (node: MarkdownNode): boolean =>
  isBlock(node) &&
  (node.placement.role === "band" ||
    node.placement.track === "none" ||
    node.placement.track === "positioned");

const endBlock = (
  part: EndPart,
  offset: number,
  track: "body",
  lane: boolean,
): EndBlockNode => ({
  type: "atlasWebBlock",
  placement: {
    block: `end:${part}`,
    role: `end-${part}`,
    offset,
    track,
    rule: lane ? "fallback" : "role",
    flags: [],
  },
  ...(lane ? { laneTrack: "margin" as const, laneLayoutTrack: "margin" } : {}),
  ...(!lane ? { laneLayoutTrack: track } : {}),
  end: part,
  children: [{ type: `atlasWebEnd`, part } as MarkdownNode],
});

/**
 * A page's top level with its end matter (contract 4 section 5): the notes list (`atlasFootnotes`,
 * marked `endNotes`) and the assets after the text, before the closing band; the folder's
 * previous and next and the colophon after it, all on the text track. `offset` is the end of the
 * text.
 */
export function arrangeEndMatter(
  nodes: readonly MarkdownNode[],
  offset: number,
): MarkdownNode[] {
  const listAt = nodes.findIndex((node) => node.type === "atlasFootnotes");
  const list = listAt >= 0 ? nodes[listAt] : undefined;
  const rest = nodes.filter((_, i) => i !== listAt);
  let band = rest.length;
  while (band > 0 && closing(rest[band - 1]!)) band -= 1;
  // A text that is nothing but bands has no closing band of its own.
  if (band === 0) band = rest.length;
  const notes: MarkdownNode[] = list
    ? [{ ...list, endNotes: true } as MarkdownNode]
    : [];
  return [
    ...rest.slice(0, band),
    ...notes,
    // In the lane beside the notes; with no notes, on the text track after the text.
    endBlock("assets", offset, "body", Boolean(list)),
    ...rest.slice(band),
    endBlock("neighbours", offset, "body", false),
    endBlock("colophon", offset, "body", false),
  ];
}
