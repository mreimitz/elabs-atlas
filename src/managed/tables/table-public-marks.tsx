/**
 * DG-588: the two marks publishing puts on a column, the same wherever the column's name stands
 * (header, opened row, phone list): a lock for one Public does not show, and the day its values
 * were fixed for one that shows another table as it was when the table was published.
 */
import { Lock } from "lucide-react";
import { PUBLIC_MARK_LABELS } from "./labels";
import { dayText } from "./table-cell-editors";
import type { TableColumn } from "./table-client";
import { fixedAt } from "./table-worked-out";

/** The day a fixed column's values are of, as a date cell writes days. */
export function fixedDay(asOf: string | undefined | null): string | null {
  if (!asOf) return null;
  const at = new Date(asOf);
  if (Number.isNaN(at.getTime())) return null;
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    dayText(
      `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`,
    )?.short ?? null
  );
}

/** The lock of a column that Public does not show; nothing for any other. */
export function LeftOutMark({
  column,
  slot,
  small = false,
}: {
  readonly column: TableColumn;
  readonly slot: string;
  readonly small?: boolean;
}) {
  if (!column.leftOut) return null;
  return (
    <span
      title={PUBLIC_MARK_LABELS.leftOutTitle}
      className="inline-flex shrink-0 align-middle"
    >
      <Lock
        role="img"
        aria-label={PUBLIC_MARK_LABELS.leftOut}
        data-slot={slot}
        className={`${small ? "size-3" : "size-3.5"} shrink-0 text-muted-foreground`}
      />
    </span>
  );
}

/** The day a column's values were fixed; nothing for a live one. */
export function FixedMark({ column }: { readonly column: TableColumn }) {
  const day = fixedDay(fixedAt(column));
  if (!day) return null;
  return (
    <span
      title={PUBLIC_MARK_LABELS.fixedTitle(day)}
      data-slot="table-header-fixed"
      className="shrink-0 text-xs font-normal text-muted-foreground"
    >
      {day}
    </span>
  );
}
