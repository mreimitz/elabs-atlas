/**
 * DG-159: how the preview, the published view and the PDF draw a structure directive. A page
 * break is a labelled rule that only the visual editor shows (`src/index.css`, owner
 * 2026-10-21) and a page break in print (`print.css`); a column grid
 * lays its columns out by its ratio (equal when none is written) and stacks them on a phone;
 * a column is one cell. The visual editor draws the same shapes with its own views, so what
 * the author sees while editing is what the page shows. DG-167: a whitepaper block (callout,
 * quote, features, feature, steps, band, lead, cta) is drawn by `WhitepaperBlock`.
 *
 * Owner request 2026-10-19: a grid written with `divider="true"` draws a 1px line in the
 * border colour in the middle of each gap between its columns (a line between stacked cells
 * on a phone). The line is drawn by `src/index.css` from `data-divider`, so the editor, the
 * preview, the published view and the PDF draw the same line.
 *
 * Owner request 2026-10-21: `::space` (an empty line of the visual editor) is one line of
 * empty space, the height of a line of body text, on screen and on paper.
 */
import { AuthoredContentsBlock } from "../document-export/contents";
import { cn } from "@elabs-ai/components-ui";
import type { ReactNode } from "react";
import type { StructureBlock } from "../document-embeds";
import {
  WhitepaperBlock,
  isWhitepaperBlock,
} from "../blocks/whitepaper-blocks";

export const STRUCTURE_LABELS = {
  pageBreak: "Page break",
} as const;

/** 2-4 whole numbers from 1 to 12 joined by colons, as the grammar reads `ratio`. */
const RATIO = /^(?:[1-9]|1[0-2])(?::(?:[1-9]|1[0-2])){1,3}$/;

/** The gap between a grid's columns (`gap-6`), which the editor's boundary handles sit in. */
export const GRID_GAP = "1.5rem";

/** Whether a grid's attributes ask for a line between its columns. */
export const hasDivider = (attributes: Record<string, string | undefined>) =>
  attributes.divider === "true";

/** The CSS grid template for a grid of `count` columns with the written `ratio`. */
export function gridTemplate(ratio: string | undefined, count: number): string {
  const parts =
    ratio && RATIO.test(ratio) && ratio.split(":").length === count
      ? ratio.split(":")
      : Array.from({ length: Math.max(count, 1) }, () => "1");
  return parts.map((part) => `minmax(0, ${part}fr)`).join(" ");
}

export function PageBreakMark({ className }: { className?: string }) {
  return (
    <div
      role="separator"
      aria-label={STRUCTURE_LABELS.pageBreak}
      data-slot="atlas-pagebreak"
      className={cn(
        "atlas-pagebreak my-6 flex items-center gap-3 text-caption text-muted-foreground",
        className,
      )}
    >
      <span className="h-px flex-1 border-t border-dashed border-border-strong" />
      <span className="print:hidden">{STRUCTURE_LABELS.pageBreak}</span>
      <span className="h-px flex-1 border-t border-dashed border-border-strong" />
    </div>
  );
}

export function SpaceMark() {
  return (
    <div
      aria-hidden="true"
      data-slot="atlas-space"
      className="atlas-space h-[1lh]"
    />
  );
}

export function ColumnsGrid({
  ratio,
  count,
  divider = false,
  size,
  className,
  children,
}: {
  ratio?: string;
  count: number;
  /** A line between the columns (`divider="true"`). */
  divider?: boolean;
  /** DG-179: the text one step smaller or larger (`size="small"` or `"large"`). */
  size?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="atlas-columns"
      data-ratio={ratio}
      data-divider={divider ? "true" : undefined}
      data-size={size === "small" || size === "large" ? size : undefined}
      className={cn("atlas-columns my-4 grid gap-6", className)}
      style={{ gridTemplateColumns: gridTemplate(ratio, count) }}
    >
      {children}
    </div>
  );
}

/** The structure block of the drawn tree: `children` are the drawn children of its directive. */
export function StructureBlockView({
  block,
  count,
  children,
}: {
  block: StructureBlock;
  /** A grid's column count. */
  count: number;
  children: ReactNode;
}) {
  if (block.name === "pagebreak") return <PageBreakMark />;
  if (block.name === "space") return <SpaceMark />;
  if (block.name === "contents")
    return <AuthoredContentsBlock attributes={block.attributes} />;
  if (isWhitepaperBlock(block.name))
    return (
      <WhitepaperBlock name={block.name} attributes={block.attributes}>
        {children}
      </WhitepaperBlock>
    );
  if (block.name === "column")
    return (
      <div
        data-slot="atlas-column"
        className="atlas-column flex min-w-0 flex-col gap-4"
      >
        {children}
      </div>
    );
  return (
    <ColumnsGrid
      ratio={block.attributes.ratio}
      count={count}
      divider={hasDivider(block.attributes)}
      size={block.attributes.size}
    >
      {children}
    </ColumnsGrid>
  );
}
