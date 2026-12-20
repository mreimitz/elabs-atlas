/**
 * DG-585: the tools bar of the table page, built as a slot. Later slices put find, filter, sort,
 * group, columns, colour and density into it as children; this slice fills nothing, so it shows
 * no button that does not work, and the bar itself does not show while it holds nothing.
 */
import type { ReactNode } from "react";
import { TABLE_LABELS } from "./labels";

export function TableToolbar({ children }: { readonly children?: ReactNode }) {
  if (children === undefined || children === null || children === false)
    return null;
  return (
    <div
      data-slot="table-toolbar"
      role="toolbar"
      aria-label={TABLE_LABELS.toolsLabel}
      className="flex min-w-0 flex-wrap items-center gap-1"
    >
      {children}
    </div>
  );
}
