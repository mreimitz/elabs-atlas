/**
 * DG-585: the group of the table's tools (Find, Filter, View options). It sits in the asset bar's
 * actions, on a phone in the page; it draws nothing while it holds nothing.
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
