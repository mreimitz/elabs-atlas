/**
 * DG-200: the one page grid Home, Reviews and Trash sit in, and the one empty state their lists
 * and the administrator's handover lists (Users › Folders to hand over, Hand over folders) share. The grid is Home's own column: a
 * padded scroll region holding a content column centred at `max-w-7xl`, so the three pages
 * share a left edge and a maximum width at every window size.
 */
import type { ComponentProps, ReactNode } from "react";
import { cn, EmptyListIllustration, StatePanel } from "@elabs-ai/components-ui";

/** Tailwind width of the content column; Home's width, taken as the page standard. */
export const PAGE_GRID_COLUMN = "max-w-7xl";

export function PageGrid({
  className,
  columnClassName,
  children,
  ...rest
}: ComponentProps<"div"> & { columnClassName?: string }) {
  return (
    <div
      data-page-grid=""
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain p-3 sm:p-4",
        className,
      )}
      {...rest}
    >
      <div
        data-page-grid-column=""
        className={cn(
          "@container mx-auto flex w-full flex-col",
          PAGE_GRID_COLUMN,
          columnClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** An empty list: an icon, one sentence and, when there is something to do, an action. */
export function PageEmptyState({
  title,
  description,
  icon,
  action,
}: {
  title: string;
  description?: string;
  /** Defaults to the list illustration. */
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <StatePanel
      kind="empty"
      illustration={icon ?? <EmptyListIllustration />}
      title={title}
      description={description}
      actions={action}
    />
  );
}
