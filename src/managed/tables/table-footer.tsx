/**
 * DG-585: the footer under the grid: the row count, what rows the totals line covers, the saving
 * indicator that says "Saving" then "Saved" around real writes, and what is wrong with a later
 * page (the rows read stay).
 */
import { CircleCheck } from "lucide-react";
import { Button } from "@elabs-ai/components-ui";
import { TABLE_LABELS, rowCountLabel } from "./labels";

export type SavingState = "idle" | "saving" | "saved";

export function SavingIndicator({ state }: { readonly state: SavingState }) {
  if (state === "idle") return null;
  return (
    <span
      data-slot="table-saving"
      data-state={state}
      role="status"
      className="inline-flex items-center gap-1 text-caption text-muted-foreground"
    >
      {state === "saved" ? (
        <CircleCheck className="size-4" aria-hidden />
      ) : null}
      {state === "saved" ? TABLE_LABELS.saved : TABLE_LABELS.saving}
    </span>
  );
}

export interface TableFooterProps {
  readonly loaded: number;
  /** The table's row count when the server told it; null while only pages are known. */
  readonly total: number | null;
  readonly saving?: SavingState;
  /** More pages wait on the server. */
  readonly hasMore?: boolean;
  /** A later page could not be read: the rows already read stay, and this offers a retry. */
  readonly moreFailed?: boolean;
  readonly onRetryMore?: () => void;
  /** DG-585: what rows the line at the bottom of the grid totals (table-totals.ts); null: none. */
  readonly totalsNote?: string | null;
}

export function TableFooter({
  loaded,
  total,
  saving = "idle",
  hasMore = false,
  moreFailed = false,
  onRetryMore,
  totalsNote = null,
}: TableFooterProps) {
  return (
    <footer
      data-slot="table-footer"
      className="flex items-center justify-between gap-3 border-t border-border px-3 py-1.5 text-caption text-muted-foreground"
    >
      <span data-slot="table-row-count">
        {rowCountLabel(loaded, total, hasMore)}
      </span>
      {totalsNote ? (
        <span data-slot="table-totals-note">{totalsNote}</span>
      ) : null}
      {moreFailed ? (
        <span
          data-slot="table-more-failed"
          role="alert"
          className="inline-flex items-center gap-2"
        >
          {TABLE_LABELS.loadMoreFailed}
          {onRetryMore ? (
            <Button size="sm" variant="secondary" onClick={onRetryMore}>
              {TABLE_LABELS.retry}
            </Button>
          ) : null}
        </span>
      ) : null}
      <SavingIndicator state={saving} />
    </footer>
  );
}
