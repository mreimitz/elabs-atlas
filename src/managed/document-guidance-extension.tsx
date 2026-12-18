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
import { formulaExtensionFor } from "./document-formula-extension";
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

const byToday = new Map<number, readonly MarkdownExtension[]>();

/**
 * The extensions a document body is drawn with: one stable array (per day), so the text is
 * parsed once. DG-596: `today` is the day a publication was published, for its `TODAY()`.
 */
export function documentBodyExtensions(
  today?: number,
): readonly MarkdownExtension[] {
  const kept = today === undefined ? undefined : byToday.get(today);
  if (kept) return kept;
  const list: readonly MarkdownExtension[] = [
    // DG-596: `:value` and `:calc`; first, so it reads the whole tree before anything is cut.
    formulaExtensionFor(today),
    guidanceExtension,
    headingIdsExtension,
    // DG-194: `:mark[text]`.
    highlightExtension,
  ];
  if (today !== undefined) byToday.set(today, list);
  return list;
}

/** The extensions of a head's body (the real day). */
export const DOCUMENT_BODY_EXTENSIONS: readonly MarkdownExtension[] =
  documentBodyExtensions();
