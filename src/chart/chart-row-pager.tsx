/**
 * DG-559: the rows of a large chart, a page at a time, under the reader's table and the editor's
 * grid. A table that fits one page has no pager. The list of pages goes to any row in one choice,
 * the two arrows to the rows before and after. It stays in view while the rows scroll.
 */
import {
  cn,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef } from "react";
import type { RowPage } from "./chart-frame.mjs";

const count = (value: number) => value.toLocaleString("en-US");

export function RowPager({
  at,
  rows,
  onRow,
  className,
}: {
  at: RowPage;
  rows: number;
  /** Goes to the page that starts with this row. */
  onRow: (row: number) => void;
  /** Where the scrolling box has a padding: that much lower, so no row shows under the bar. */
  className?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  if (at.pages < 2) return null;
  const range = (page: number) =>
    `${count(page * at.size + 1)} to ${count(Math.min(rows, (page + 1) * at.size))}`;
  const go = (page: number) => {
    onRow(page * at.size);
    // The new rows are read from their first one.
    bar.current?.parentElement?.scrollIntoView({ block: "start" });
  };
  return (
    <div
      ref={bar}
      data-part="chart-row-pager"
      role="group"
      aria-label="Rows shown"
      className={cn(
        "sticky bottom-0 z-10 flex items-center justify-end gap-2 bg-card py-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <span>Rows</span>
      <Select
        value={String(at.page)}
        onValueChange={(page) => go(Number(page))}
      >
        <SelectTrigger
          aria-label="Rows shown"
          data-row-page={at.page}
          className="h-8 w-auto gap-2 tabular-nums"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Array.from({ length: at.pages }, (_, page) => (
            <SelectItem key={page} value={String(page)}>
              {range(page)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="tabular-nums">of {count(rows)}</span>
      <IconButton
        label="Previous rows"
        icon={<ChevronLeft aria-hidden="true" />}
        variant="ghost"
        size="icon-sm"
        data-row-go="previous"
        disabled={at.page === 0}
        onClick={() => go(at.page - 1)}
      />
      <IconButton
        label="Next rows"
        icon={<ChevronRight aria-hidden="true" />}
        variant="ghost"
        size="icon-sm"
        data-row-go="next"
        disabled={at.page === at.pages - 1}
        onClick={() => go(at.page + 1)}
      />
    </div>
  );
}
