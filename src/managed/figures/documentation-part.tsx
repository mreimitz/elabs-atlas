/**
 * DG-138 step 7: `::include{ref part=documentation}`, a diagram's (or component's) documentation
 * drawn inline as safe Markdown (`DocumentationMarkdown`: raw HTML stays text, no media is
 * fetched). Its headings are shifted to sit under the heading the include stands under: a `#` in
 * the documentation becomes one level below that heading (capped at 6). The documentation is
 * read from the part's snapshot (`part-content.ts`) when the embed nears the viewport; until
 * then the status placeholder stands in its place. A part without documentation, or one that
 * cannot be read, keeps the placeholder with a short note. `section=…` and other parts are
 * DG-142's and stay placeholders (`document-embed.tsx`).
 */
import { useMemo, useRef } from "react";
import { SurfaceLink } from "../../interaction/surface-link";
import {
  DocumentationMarkdown,
  type MarkdownExtension,
  type MarkdownNode,
} from "../../documentation/documentation-markdown";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { FIGURE_LABELS, figureHref } from "./diagram-figure";
import {
  EmbedPlaceholder,
  NotedPlaceholder,
  embedLabel,
} from "./embed-placeholder";
import { usePartContent } from "./part-content";
import { StatusMarks } from "./story-figure";

export const DOCUMENTATION_PART_LABELS = {
  none: "This part has no documentation.",
  couldNotRead: "This documentation could not be shown here.",
} as const;

/**
 * Moves every heading `under` levels down (a `#` under a `##` becomes a `###`), capped at 6.
 * Returns a new tree; the given one is never changed.
 */
export function shiftedHeadings(under: number): MarkdownExtension {
  const by = Math.max(0, Math.min(6, Math.trunc(under)));
  const shift = (node: MarkdownNode): MarkdownNode => {
    const children = node.children?.map(shift);
    if (node.type === "heading")
      return {
        ...node,
        depth: Math.min(6, (node.depth ?? 1) + by),
        ...(children ? { children } : {}),
      };
    return children ? { ...node, children } : node;
  };
  return { transform: shift };
}

/** Status wording, the changed flag and the way to the part, under a drawn card. */
export function PartFooter({ entry }: { entry: EmbedEntry }) {
  const href = figureHref(entry);
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
      <StatusMarks entry={entry} />
      {href ? (
        <SurfaceLink href={href}>{FIGURE_LABELS.openInAtlas}</SurfaceLink>
      ) : null}
    </div>
  );
}

export function DocumentationPart({
  entry,
  under = 0,
}: {
  entry: EmbedEntry;
  /** The level of the heading the include stands under (0: none). */
  under?: number;
}) {
  const target = useRef<HTMLDivElement>(null);
  const state = usePartContent(entry.part ?? null, target);
  const extensions = useMemo(() => [shiftedHeadings(under)], [under]);
  const documentation =
    state.status === "ready" ? state.content.documentation : undefined;
  // Until the part is read, exactly the placeholder (observed through its own element).
  return state.status === "failed" || documentation === null ? (
    <NotedPlaceholder
      entry={entry}
      note={DOCUMENTATION_PART_LABELS.couldNotRead}
    />
  ) : documentation === undefined ? (
    <EmbedPlaceholder entry={entry} ref={target} />
  ) : !documentation.trim() ? (
    <NotedPlaceholder entry={entry} note={DOCUMENTATION_PART_LABELS.none} />
  ) : (
    // The same named group as the placeholder it replaces.
    <div
      ref={target}
      role="group"
      aria-label={embedLabel(entry)}
      data-slot="document-embed"
      {...embedDataProps(entry)}
      data-state={entry.state}
      data-part="documentation"
      className="flex min-w-0 flex-col gap-3 border-s-2 border-border ps-4"
    >
      <DocumentationMarkdown text={documentation} extensions={extensions} />
      <PartFooter entry={entry} />
    </div>
  );
}
