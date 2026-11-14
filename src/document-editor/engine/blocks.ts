/**
 * DG-158: a text's top-level Markdown blocks with their offsets, for the write-back merge. The
 * shared parser (`parseMarkdown`, the preview's) keeps positions, so a block is exactly the
 * source text it came from. A block without a position (never from this parser) is skipped. A
 * link reference definition (`[id]: address`) is marked: the editor has no node for it.
 */
import { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
import type { SourceBlock } from "./write-back";

interface Positioned {
  type?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
}

export function blocksOf(text: string): SourceBlock[] {
  const tree = parseMarkdown(text) as { children?: Positioned[] };
  const blocks: SourceBlock[] = [];
  for (const node of tree.children ?? []) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) continue;
    blocks.push(
      node.type === "definition"
        ? { start, end, definition: true }
        : { start, end },
    );
  }
  return blocks;
}
