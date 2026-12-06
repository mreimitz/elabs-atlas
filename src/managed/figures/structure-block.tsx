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
 * DG-568: in a document's Web view a grid stands on the 632 px text track, and whether its
 * columns stack is judged per column: side by side while every column keeps a readable width
 * (`READABLE_COLUMN`), stacked below it. A grid sets `data-stacked` on itself from its own width
 * (`columnsStack`), which `web-grid.css` reads; elsewhere (the Pages view, the PDF, the editor)
 * the grid keeps its phone rule.
 *
 * Owner request 2026-10-21: `::space` (an empty line of the visual editor) is one line of
 * empty space, the height of a line of body text, on screen and on paper.
 */
import { AuthoredContentsBlock } from "../document-export/contents";
import { cn } from "@elabs-ai/components-ui";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { StructureBlock } from "../document-embeds";
import { useWebBlock } from "../document-web/web-block-context";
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

/** The shares of a grid of `count` columns with the written `ratio` (equal when none fits). */
export function gridParts(ratio: string | undefined, count: number): number[] {
  return ratio && RATIO.test(ratio) && ratio.split(":").length === count
    ? ratio.split(":").map(Number)
    : Array.from({ length: Math.max(count, 1) }, () => 1);
}

/** The CSS grid template for a grid of `count` columns with the written `ratio`. */
export function gridTemplate(ratio: string | undefined, count: number): string {
  return gridParts(ratio, count)
    .map((part) => `minmax(0, ${part}fr)`)
    .join(" ");
}

/** DG-568: the narrowest column a Web reader keeps side by side (12rem at 16 px). */
export const READABLE_COLUMN = 192;

/**
 * DG-568: whether a grid `width` px wide, with these column shares and `gap` px between columns,
 * stacks its columns: when its narrowest column would fall under `minColumn` px. On the 632 px
 * text track two equal columns, 2:1 and three equal columns stand side by side; 1:3, 1:2:1 and
 * four columns stack.
 */
export function columnsStack(
  width: number,
  parts: readonly number[],
  gap: number,
  minColumn: number = READABLE_COLUMN,
): boolean {
  if (parts.length < 2) return false;
  const total = parts.reduce((sum, part) => sum + part, 0);
  const room = width - gap * (parts.length - 1);
  const narrowest = (room * Math.min(...parts)) / total;
  return narrowest < minColumn;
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
  const web = useWebBlock() !== null;
  const ref = useRef<HTMLDivElement>(null);
  const key = gridParts(ratio, count).join(":");
  useLayoutEffect(() => {
    const element = ref.current;
    if (!web || !element) return;
    const parts = key.split(":").map(Number);
    // Set on the element itself, not through state: no second render, no flash of side-by-side
    // columns before they stack.
    const judge = () => {
      const gap = Number.parseFloat(getComputedStyle(element).columnGap);
      const stacked = columnsStack(
        element.getBoundingClientRect().width,
        parts,
        Number.isFinite(gap) ? gap : 24,
      );
      element.dataset.stacked = stacked ? "true" : "false";
    };
    judge();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(judge);
    observer.observe(element);
    return () => observer.disconnect();
  }, [web, key]);
  return (
    <div
      ref={ref}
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
