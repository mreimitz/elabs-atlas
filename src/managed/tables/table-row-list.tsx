/**
 * DG-585 (phone): the rows as a list. On a phone-width screen the table page shows its rows as a
 * list instead of the grid (RS-45 prototype `RowList`, mockup `editor-02-phone`): each row is one
 * button, at least 44 px high, with the row's name (its first column) in bold and up to three of
 * its other values that are not text and not empty (a choice, a person's name, a date, a number).
 * One tap opens the row full width (the opened row, `table-row-panel.tsx`), which shows every
 * column. A phone is read-only (`tableCanEdit`), so the list has no editing and no new-row line.
 *
 * The list follows the rows the page shows (the view's filter, sort and group, and Find). More
 * rows are read as the end of the list comes into view, as the grid does; nothing is added to the
 * tools bar.
 */
import { Skeleton } from "@elabs-ai/components-ui";
import { EyeOff } from "lucide-react";
import { useEffect, useRef, type UIEvent } from "react";
import { INTERNAL_LABELS, TABLE_LABELS } from "./labels";
import { CellView, type PersonName } from "./table-cell-editors";
import { rowTone, valueTone, type ColourOf } from "./table-colour";
import type { ColourRule } from "../../spec/table-colours.mjs";
import type { TableColumn, TableRow } from "./table-client";
import { drawnColumn } from "./table-links";
import { LeftOutMark } from "./table-public-marks";
import { rowTitle } from "./table-row-panel";

/** How many values a row shows under its name (the prototype's three). */
export const LIST_VALUES = 3;
/** More rows are read when the end of the list is this close (px). */
const NEAR_END = 240;

/** The types whose value is shown with its column's name in front. */
const NAMED_VALUES = new Set(["number", "check", "formula", "rollup"]);

const noNames: PersonName = () => null;

/** Whether the end of the list is in view, or close to it. */
const nearEnd = (el: HTMLElement) =>
  el.scrollTop + el.clientHeight >= el.scrollHeight - NEAR_END;

function isBlank(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

/**
 * The columns a row shows under its name: not the first (the name), not hidden in the view, not
 * text, not empty; at most three, in the table's order.
 */
export function listColumns(
  row: TableRow,
  columns: readonly TableColumn[],
  hidden: readonly string[] = [],
  limit: number = LIST_VALUES,
): TableColumn[] {
  return columns
    .slice(1)
    .filter(
      (c) =>
        !hidden.includes(c.key) &&
        drawnColumn(c).type !== "text" &&
        !isBlank(row.cells[c.key]),
    )
    .slice(0, limit);
}

export interface TableRowListProps {
  /** DG-586: the colour rule that holds for a row; without it no row has a colour. */
  readonly colourOf?: ColourOf | undefined;
  /** Every column, in order; the first names the row, as in the opened row. */
  readonly columns: readonly TableColumn[];
  /** The view's hidden column keys: their values are not shown under the name. */
  readonly hidden?: readonly string[];
  readonly rows: readonly TableRow[];
  readonly personName?: PersonName;
  /** The opened row, marked as current. */
  readonly openRowId?: string | null;
  readonly onOpenRow: (rowId: string) => void;
  readonly loading?: boolean;
  readonly hasMore?: boolean;
  readonly loadingMore?: boolean;
  readonly onLoadMore?: () => void;
}

export function TableRowList({
  colourOf,
  columns,
  hidden = [],
  rows,
  personName = noNames,
  openRowId = null,
  onOpenRow,
  loading = false,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: TableRowListProps) {
  const box = useRef<HTMLDivElement>(null);
  const wantMore = hasMore && !loadingMore && !loading;
  // A list shorter than the screen never scrolls: read the next page at once.
  useEffect(() => {
    const el = box.current;
    if (el && wantMore && nearEnd(el)) onLoadMore?.();
  }, [wantMore, rows.length, onLoadMore]);
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    if (wantMore && nearEnd(event.currentTarget)) onLoadMore?.();
  };

  if (loading)
    return (
      <div
        data-slot="table-row-list"
        data-state="loading"
        aria-busy="true"
        className="flex flex-col gap-2"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    );

  return (
    <div
      ref={box}
      data-slot="table-row-list"
      data-state="ready"
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-y-auto"
    >
      {rows.length === 0 ? (
        <p className="px-1 py-4 text-body text-muted-foreground">
          {TABLE_LABELS.listEmpty}
        </p>
      ) : (
        <ul
          aria-label={TABLE_LABELS.rowList}
          className="flex flex-col border-b border-border bg-card"
        >
          {rows.map((row) => (
            <li key={row.id} className="border-b border-border last:border-b-0">
              <button
                type="button"
                data-row-id={row.id}
                aria-current={row.id === openRowId ? "true" : undefined}
                onClick={() => onOpenRow(row.id)}
                className={`flex min-h-11 w-full flex-col items-start gap-1.5 px-4 py-3 text-start focus-ring hover:bg-muted aria-[current=true]:bg-muted ${rowTone(colourOf?.(row))}`}
              >
                <strong
                  data-slot="table-row-list-title"
                  className="w-full truncate text-body font-semibold"
                >
                  {rowTitle(row, columns, personName)}
                </strong>
                <RowValues
                  row={row}
                  columns={columns}
                  hidden={hidden}
                  personName={personName}
                  rule={colourOf?.(row)}
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {loadingMore ? (
        <p
          role="status"
          className="px-1 py-3 text-caption text-muted-foreground"
        >
          {TABLE_LABELS.loadingMore}
        </p>
      ) : null}
    </div>
  );
}

/** A row's values under its name (the list's, and a board card's with its own limit). */
export function RowValues({
  row,
  columns,
  hidden,
  personName,
  limit = LIST_VALUES,
  rule,
}: {
  readonly row: TableRow;
  readonly columns: readonly TableColumn[];
  readonly hidden: readonly string[];
  readonly personName: PersonName;
  readonly limit?: number;
  /** The row's colour rule: one for its cell only colours that value. */
  readonly rule?: ColourRule | null | undefined;
}) {
  const shown = listColumns(row, columns, hidden, limit);
  if (shown.length === 0) return null;
  return (
    <span className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.8125rem] text-foreground">
      {shown.map((column) => (
        <span
          key={column.key}
          data-column={column.key}
          className={`min-w-0 truncate ${valueTone(rule, column.key)}`}
        >
          {/* A bare number or tick says nothing without its column's name; a choice, a person and a
              date do, so their name is only read out. */}
          {NAMED_VALUES.has(
            column.type === "rollup" ? "rollup" : drawnColumn(column).type,
          ) ? (
            <span className="text-muted-foreground">{column.label} </span>
          ) : (
            <span className="sr-only">{column.label}: </span>
          )}
          <CellView
            column={column}
            raw={row.cells[column.key]}
            personName={personName}
          />
          {column.internal ? (
            // "Only for us", marked as the grid's header marks the column.
            <span
              title={INTERNAL_LABELS.iconTitle}
              className="ms-1 inline-flex align-middle"
            >
              <EyeOff
                role="img"
                aria-label={INTERNAL_LABELS.icon}
                data-slot="table-row-list-internal"
                className="size-3 shrink-0"
              />
            </span>
          ) : null}
          {column.leftOut ? " " : null}
          <LeftOutMark column={column} slot="table-row-list-left-out" small />
        </span>
      ))}
    </span>
  );
}
