/**
 * DG-585: the footer under the grid: the row count, the person's own look in words
 * (`TableLookLine`), the columns' totals and what rows they cover, the saving
 * indicator that says "Saving" then "Saved" around real writes, and what is wrong with a later
 * page (the rows read stay).
 */
import type { ReactNode } from "react";
import { CircleCheck } from "lucide-react";
import { Button } from "@elabs-ai/components-ui";
import {
  COLUMN_LABELS,
  PUBLIC_MARK_LABELS,
  TABLE_LABELS,
  rowCountLabel,
} from "./labels";
import type { FooterTotal } from "./table-totals";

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
  /** DG-588: the day a published fixed copy's rows were taken. */
  readonly fixedOn?: string | null;
  /** More pages wait on the server. */
  readonly hasMore?: boolean;
  /** A later page could not be read: the rows already read stay, and this offers a retry. */
  readonly moreFailed?: boolean;
  readonly onRetryMore?: () => void;
  /** DG-585: the totalled columns' sums and averages (table-totals.ts). */
  readonly totals?: readonly FooterTotal[];
  /** What rows the totals are over, when that is not every row; null: nothing to say. */
  readonly totalsNote?: string | null;
  /** The person's own look in words (`TableLookLine`), right of the row count. */
  readonly children?: ReactNode;
}

export function TableFooter({
  loaded,
  total,
  saving = "idle",
  fixedOn = null,
  hasMore = false,
  moreFailed = false,
  onRetryMore,
  totals = [],
  totalsNote = null,
  children,
}: TableFooterProps) {
  return (
    <footer
      data-slot="table-footer"
      className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-card px-4 py-0.5 text-caption text-muted-foreground"
    >
      <span data-slot="table-row-count">
        {rowCountLabel(loaded, total, hasMore)}
      </span>
      {fixedOn ? (
        <span
          data-slot="table-fixed-on"
          title={PUBLIC_MARK_LABELS.fixedTitle(fixedOn)}
        >
          {PUBLIC_MARK_LABELS.fixed(fixedOn)}
        </span>
      ) : null}
      <SavingIndicator state={saving} />
      {children}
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
      <span aria-hidden className="flex-1" />
      {totalsNote ? (
        <span data-slot="table-totals-note">{totalsNote}</span>
      ) : null}
      {totals.length > 0 ? (
        <span
          data-slot="table-totals"
          className="inline-flex flex-wrap items-center gap-x-4"
        >
          {totals.map((t) => (
            <span key={t.key} data-total={t.key} data-kind={t.kind}>
              {t.label}
              {t.kind === "average"
                ? ` ${COLUMN_LABELS.totals.average.toLowerCase()}`
                : ""}{" "}
              <b className="font-semibold tabular-nums text-foreground">
                {t.value}
              </b>
            </span>
          ))}
        </span>
      ) : null}
    </footer>
  );
}
