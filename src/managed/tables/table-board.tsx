/**
 * DG-585 (V9, V10): a board view. The rows the page shows (the view's filter and sort, Find, the
 * pages read so far) stand as cards in lanes by the board's choice or person column
 * (`table-board-lanes.ts`). A card is a button with the row's name ("Untitled" when it has none)
 * and up to four of its other values that are not text, not empty, not hidden and not the lane's
 * own; a click or Enter opens the row. An editor moves a card to another lane by dragging it or
 * with the Left and Right arrows: the move writes the row's cell through the grid's write path
 * (`useTableEditing().setCell`), one step of the person's history (Ctrl/Cmd+Z undoes it), and the
 * focus stays on the card. A reader's cards only open. Each lane ends with "Add", which makes a row with the lane's value. More rows are read as the end comes into
 * view, as the grid and the phone list do.
 */
import { Button, Input, Skeleton } from "@elabs-ai/components-ui";
import { Plus } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type UIEvent,
} from "react";
import { noGroupLabel, TABLE_LABELS, VIEW_LABELS } from "./labels";
import { boardLanes, laneBeside, laneOf } from "./table-board-lanes";
import { ChoicePill, type PersonName } from "./table-cell-editors";
import { rowTone, type ColourOf } from "./table-colour";
import type { TableColumn, TableRow } from "./table-client";
import { gestureOfKey } from "./table-grid";
import { rowTitle } from "./table-row-panel";
import { RowValues } from "./table-row-list";

/** How many values a card shows under its name (V9). */
export const CARD_VALUES = 4;
/** More rows are read when the end of the board is this close (px). */
const NEAR_END = 240;

const noNames: PersonName = () => null;
const nearEnd = (el: HTMLElement) =>
  el.scrollTop + el.clientHeight >= el.scrollHeight - NEAR_END;

export interface TableBoardProps {
  /** DG-586: the colour rule that holds for a row; without it no row has a colour. */
  readonly colourOf?: ColourOf | undefined;
  readonly columns: readonly TableColumn[];
  readonly rows: readonly TableRow[];
  /** The board's column (a choice or person column). */
  readonly group: string;
  /** The server's count per stored value, over the whole view, when it has one. */
  readonly groupTotals?: ReadonlyMap<string | null, number>;
  readonly hidden?: readonly string[];
  readonly personName?: PersonName;
  readonly canEdit: boolean;
  readonly openRowId?: string | null;
  readonly onOpenRow: (rowId: string) => void;
  /** V10: the row's cell in the board's column takes the lane's value (null: no value). */
  readonly onMove: (rowId: string, value: string | null) => void;
  /** A new row named `name` with the lane's value; false when it was refused. */
  readonly onAdd?: (name: string, value: string | null) => Promise<boolean>;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly loading?: boolean;
  readonly hasMore?: boolean;
  readonly loadingMore?: boolean;
  readonly onLoadMore?: () => void;
}

export function TableBoard({
  colourOf,
  columns,
  rows,
  group,
  groupTotals,
  hidden = [],
  personName = noNames,
  canEdit,
  openRowId = null,
  onOpenRow,
  onMove,
  onAdd,
  onUndo,
  onRedo,
  loading = false,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: TableBoardProps) {
  const column = columns.find((c) => c.key === group);
  const lanes = useMemo(
    () =>
      column
        ? boardLanes(
            rows,
            column,
            { none: noGroupLabel },
            groupTotals,
            personName,
          )
        : [],
    [rows, column, groupTotals, personName],
  );
  // The lane's own column says nothing on its cards.
  const cardHidden = useMemo(() => [...hidden, group], [hidden, group]);
  const box = useRef<HTMLDivElement>(null);
  // The card that has the focus: a move or an undo draws it in another lane, and it keeps the focus.
  const focused = useRef<string | null>(null);
  const dragged = useRef<string | null>(null);
  const [over, setOver] = useState<string | null | undefined>(undefined);

  useLayoutEffect(() => {
    const id = focused.current;
    const active = document.activeElement;
    if (id === null || (active !== null && active !== document.body)) return;
    box.current
      ?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`)
      ?.focus();
  });

  const wantMore = hasMore && !loadingMore && !loading;
  useEffect(() => {
    const el = box.current;
    if (el && wantMore && nearEnd(el)) onLoadMore?.();
  }, [wantMore, rows.length, onLoadMore]);
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    if (wantMore && nearEnd(event.currentTarget)) onLoadMore?.();
  };

  const move = (row: TableRow, value: string | null) => {
    if (!canEdit || laneOf(row, group) === value) return;
    focused.current = row.id;
    onMove(row.id, value);
  };
  const onCardKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    row: TableRow,
  ) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (!canEdit) return;
      const target = laneBeside(
        lanes,
        laneOf(row, group),
        event.key === "ArrowLeft" ? -1 : 1,
      );
      event.preventDefault();
      if (target !== undefined) move(row, target);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      // Up and Down walk the cards of the lane.
      const item = event.currentTarget.closest("li");
      const next =
        event.key === "ArrowUp"
          ? item?.previousElementSibling
          : item?.nextElementSibling;
      const card = next?.querySelector<HTMLElement>("[data-card-id]");
      if (card) {
        event.preventDefault();
        card.focus();
      }
    }
  };
  const onBoardKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const gesture = gestureOfKey(event);
    if (gesture !== "undo" && gesture !== "redo") return;
    if (!canEdit) return;
    event.preventDefault();
    if (gesture === "undo") onUndo?.();
    else onRedo?.();
  };
  const dropOn = (event: DragEvent<HTMLElement>, value: string | null) => {
    const id = dragged.current;
    dragged.current = null;
    setOver(undefined);
    if (id === null) return;
    event.preventDefault();
    const row = rows.find((r) => r.id === id);
    if (row) move(row, value);
  };

  if (loading || !column)
    return (
      <div
        data-slot="table-board"
        data-state="loading"
        aria-busy="true"
        className="flex gap-4 p-4"
      >
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-72 w-80 shrink-0" />
        ))}
      </div>
    );

  return (
    <div
      ref={box}
      data-slot="table-board"
      data-state="ready"
      data-group={group}
      aria-label={VIEW_LABELS.lanes}
      role="region"
      onScroll={onScroll}
      onKeyDown={onBoardKey}
      onFocus={(event) => {
        const card =
          event.target instanceof HTMLElement
            ? event.target.closest<HTMLElement>("[data-card-id]")
            : null;
        focused.current = card?.dataset.cardId ?? null;
      }}
      onBlur={(event) => {
        const to = event.relatedTarget;
        if (to instanceof Node && !event.currentTarget.contains(to))
          focused.current = null;
      }}
      className="min-h-0 flex-1 overflow-auto"
    >
      <div className="flex min-h-full w-max min-w-full items-start gap-4 p-4">
        {lanes.map((lane) => {
          const laneId = `lane-${group}-${lane.value ?? ""}`;
          return (
            <section
              key={lane.value ?? "\u0000none"}
              data-slot="table-board-lane"
              data-lane={lane.value ?? ""}
              data-over={over === lane.value ? "true" : undefined}
              aria-labelledby={laneId}
              onDragOver={(event) => {
                if (dragged.current === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (over !== lane.value) setOver(lane.value);
              }}
              onDragLeave={(event) => {
                if (
                  !(event.relatedTarget instanceof Node) ||
                  !event.currentTarget.contains(event.relatedTarget)
                )
                  setOver(undefined);
              }}
              onDrop={(event) => dropOn(event, lane.value)}
              className="flex max-w-[22.5rem] min-w-64 flex-1 basis-64 flex-col gap-2 rounded-md bg-surface-muted p-3 data-[over=true]:inset-ring-2 data-[over=true]:inset-ring-primary"
            >
              <h3
                id={laneId}
                data-slot="table-board-lane-heading"
                className="flex min-h-6 min-w-0 items-center gap-2.5 text-body font-semibold"
              >
                {lane.value !== null && column.type === "choice" ? (
                  <ChoicePill column={column} value={lane.label} />
                ) : (
                  <span
                    className={
                      lane.value === null
                        ? "min-w-0 truncate text-muted-foreground"
                        : "min-w-0 truncate"
                    }
                  >
                    {lane.label}
                  </span>
                )}
                <span
                  data-slot="table-board-lane-count"
                  className="font-normal tabular-nums text-muted-foreground"
                >
                  {lane.count.toLocaleString("en")}
                </span>
              </h3>
              <ul className="flex flex-col gap-2">
                {lane.rows.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      data-card-id={row.id}
                      draggable={canEdit}
                      aria-current={row.id === openRowId ? "true" : undefined}
                      aria-keyshortcuts={
                        canEdit ? "ArrowLeft ArrowRight" : undefined
                      }
                      title={canEdit ? VIEW_LABELS.moveHint : undefined}
                      onClick={() => onOpenRow(row.id)}
                      onKeyDown={(event) => onCardKey(event, row)}
                      onDragStart={(event) => {
                        dragged.current = row.id;
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", row.id);
                      }}
                      onDragEnd={() => {
                        dragged.current = null;
                        setOver(undefined);
                      }}
                      className={`flex w-full flex-col items-start gap-2 rounded-sm border border-border bg-card p-3 text-start focus-ring hover:border-border-strong aria-[current=true]:border-border-strong aria-[current=true]:bg-accent ${rowTone(colourOf?.(row))}`}
                    >
                      <strong
                        data-slot="table-board-card-title"
                        className="w-full truncate text-body font-semibold"
                      >
                        {rowTitle(row, columns, personName)}
                      </strong>
                      <RowValues
                        row={row}
                        columns={columns}
                        hidden={cardHidden}
                        personName={personName}
                        limit={CARD_VALUES}
                        rule={colourOf?.(row)}
                      />
                    </button>
                  </li>
                ))}
              </ul>
              {canEdit && onAdd ? (
                <LaneAdd
                  lane={lane.label}
                  onAdd={(name) => onAdd(name, lane.value)}
                />
              ) : null}
            </section>
          );
        })}
      </div>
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

/**
 * The end of a lane: "Add" opens a field for a new card's name (RS-45 prototype). Enter adds it with
 * the lane's value and leaves the field open for the next; Escape, or leaving it empty, closes it.
 * A refused name stays typed.
 */
function LaneAdd({
  lane,
  onAdd,
}: {
  readonly lane: string;
  readonly onAdd: (name: string) => Promise<boolean>;
}) {
  const [name, setName] = useState<string | null>(null);
  const busy = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useLayoutEffect(() => {
    if (name !== null || !back.current) return;
    back.current = false;
    button.current?.focus();
  }, [name]);
  if (name === null)
    return (
      <Button
        ref={button}
        type="button"
        variant="ghost"
        size="sm"
        data-slot="table-board-add"
        aria-label={VIEW_LABELS.addCardTo(lane)}
        className="self-start"
        onClick={() => setName("")}
      >
        <Plus aria-hidden />
        {VIEW_LABELS.addCard}
      </Button>
    );
  const add = async () => {
    const text = name.trim();
    if (text === "" || busy.current) return;
    busy.current = true;
    const ok = await onAdd(text);
    busy.current = false;
    // Only what was sent is cleared: a name typed meanwhile stays.
    if (ok) setName((now) => (now !== null && now.trim() === text ? "" : now));
  };
  return (
    <Input
      autoFocus
      value={name}
      data-slot="table-board-add-name"
      aria-label={VIEW_LABELS.addCardTo(lane)}
      placeholder={VIEW_LABELS.addCardHint}
      className="bg-card"
      onChange={(event) => setName(event.target.value)}
      onBlur={() => {
        if (name.trim() === "") setName(null);
      }}
      onKeyDown={(event) => {
        // The board's own keys (undo, the arrows) stay in the field.
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          void add();
        } else if (event.key === "Escape") {
          event.preventDefault();
          back.current = true;
          setName(null);
        }
      }}
    />
  );
}
