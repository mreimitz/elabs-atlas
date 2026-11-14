/**
 * DG-140: a document's guidance blocks (`:::guidance` … `:::`) in the safe Markdown renderer.
 * Guidance shows, styled as guidance, while its section has no content of its own, and is gone
 * once the section has text (`presentGuidance`); the source keeps it. Every place a document body
 * is drawn uses this one extension, so the reading page and a reviewer see what the editor's
 * preview shows.
 */
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../documentation/documentation-markdown";
import { headingIdsExtension } from "./document-heading-ids-extension";
import { highlightExtension } from "./document-highlight-extension";
import { GuidanceBlock } from "./document-guidance-block";
import { presentGuidance, type MdNode } from "./document-guidance";

export const guidanceExtension: MarkdownExtension = {
  // `presentGuidance` returns a new tree and leaves the parsed one as it was.
  transform: (tree: MarkdownNode) =>
    presentGuidance(tree as unknown as MdNode) as unknown as MarkdownNode,
  nodes: {
    atlasGuidance: (_node, children, key) => (
      <GuidanceBlock key={key}>{children}</GuidanceBlock>
    ),
  },
};

/** The extensions a document body is drawn with: one stable array, so the text is parsed once. */
export const DOCUMENT_BODY_EXTENSIONS: readonly MarkdownExtension[] = [
  guidanceExtension,
  headingIdsExtension,
  // DG-194: `:mark[text]`.
  highlightExtension,
];
