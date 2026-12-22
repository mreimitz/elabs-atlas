/**
 * DG-587: how the tables of a workbook connect: a card for each table with its columns, and a line
 * from every link column to the table its names come from. The Create window draws it as a picture;
 * on a workbook's page a card's name opens its table, and a text column dragged onto another card
 * connects to it.
 */
import { useMemo, useState, type DragEvent } from "react";
import { Table2 } from "lucide-react";
import { cn } from "@elabs-ai/components-ui";
import { WORKBOOK_LABELS } from "./labels";
import { TypeIcon } from "./table-cell-editors";
import {
  CARD_HEAD,
  CARD_ROW,
  CARD_WIDTH,
  placeTables,
  type MapCard,
  type MapTable,
} from "./table-map-place";

/** What a person does not type: it is read from another table or worked out. */
const WORKED_OUT: ReadonlySet<string> = new Set([
  "formula",
  "lookup",
  "rollup",
]);

interface Dragged {
  readonly table: string;
  readonly key: string;
}
export interface TableMapProps {
  readonly tables: readonly MapTable[];
  readonly onOpen?: (tableId: string) => void;
  /** A text column of `tableId` was dropped on the card of `targetId`. */
  readonly onConnect?: (tableId: string, key: string, targetId: string) => void;
}

function Card({
  card,
  onOpen,
  drag,
}: {
  readonly card: MapCard;
  readonly onOpen?: (tableId: string) => void;
  /** Absent where columns cannot be connected. */
  readonly drag?: {
    readonly over: boolean;
    readonly start: (key: string) => void;
    readonly end: () => void;
    /** True when what is dragged can be dropped here. */
    readonly enter: () => boolean;
    readonly leave: () => void;
    readonly drop: () => void;
  };
}) {
  const { table, shown, more, x, y, height } = card;
  return (
    <section
      data-slot="table-map-card"
      data-table={table.id}
      aria-label={onOpen ? table.title : undefined}
      className={cn(
        "absolute overflow-hidden rounded-md border bg-card text-[13px]",
        drag?.over && "outline-2 outline-ring",
      )}
      style={{ left: x, top: y, width: CARD_WIDTH, height }}
      onDragOver={(event) => {
        if (drag?.enter()) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          drag?.leave();
      }}
      onDrop={(event) => {
        if (!drag) return;
        event.preventDefault();
        drag.drop();
      }}
    >
      <header
        className="flex items-center gap-2 border-b bg-muted px-2.5"
        style={{ height: CARD_HEAD }}
      >
        {onOpen ? (
          <button
            type="button"
            title={WORKBOOK_LABELS.openTable}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-start outline-none hover:underline hover:underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onOpen(table.id)}
          >
            <Table2 aria-hidden className="size-3.5 shrink-0" />
            <b className="min-w-0 truncate font-semibold">{table.title}</b>
          </button>
        ) : (
          <>
            <Table2 aria-hidden className="size-3.5 shrink-0" />
            <b className="min-w-0 flex-1 truncate font-semibold">
              {table.title}
            </b>
          </>
        )}
        {table.rows === null ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">
            {table.rows.toLocaleString("en")}
          </span>
        )}
      </header>
      <div className="py-1">
        {shown.map((column) => (
          <div
            key={column.key}
            data-type={column.type}
            data-column={column.key}
            // The first column names the row: it stays the table's own.
            {...(drag &&
            column.type === "text" &&
            column.key !== table.columns[0]?.key
              ? {
                  draggable: true,
                  title: WORKBOOK_LABELS.drag,
                  onDragStart: (event: DragEvent) => {
                    event.dataTransfer.effectAllowed = "link";
                    event.dataTransfer.setData("text/plain", column.label);
                    drag.start(column.key);
                  },
                  onDragEnd: drag.end,
                }
              : {})}
            className={cn(
              "flex items-center gap-2 px-2.5",
              column.type === "link" && "font-semibold",
              WORKED_OUT.has(column.type) && "text-muted-foreground",
              drag &&
                "[&[draggable=true]]:cursor-grab [&[draggable=true]]:hover:bg-secondary",
            )}
            style={{ height: CARD_ROW }}
          >
            <TypeIcon
              type={column.type}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="truncate">{column.label}</span>
          </div>
        ))}
        {more > 0 ? (
          <div
            className="flex items-center px-2.5 text-muted-foreground"
            style={{ height: CARD_ROW }}
          >
            {more} more
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function TableMap({ tables, onOpen, onConnect }: TableMapProps) {
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const stop = () => {
    setDragged(null);
    setOver(null);
  };
  const { cards, lines, width, height } = useMemo(
    () => placeTables(tables),
    [tables],
  );
  return (
    <div
      data-slot="table-map"
      className="relative shrink-0"
      style={{ width, height }}
    >
      {cards.map((card) => (
        <Card
          key={card.table.id}
          card={card}
          {...(onOpen ? { onOpen } : {})}
          {...(onConnect
            ? {
                drag: {
                  over: over === card.table.id,
                  start: (key: string) =>
                    setDragged({ table: card.table.id, key }),
                  end: stop,
                  enter: () => {
                    if (!dragged || dragged.table === card.table.id)
                      return false;
                    setOver(card.table.id);
                    return true;
                  },
                  leave: () => setOver(null),
                  drop: () => {
                    if (dragged && dragged.table !== card.table.id)
                      onConnect(dragged.table, dragged.key, card.table.id);
                    stop();
                  },
                },
              }
            : {})}
        />
      ))}
      <svg
        width={width}
        height={height}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-visible"
      >
        {lines.map(({ id, path, from, to }) => (
          <g key={id} data-line={id}>
            <path
              d={path}
              className="fill-none stroke-(--primary-text)"
              strokeWidth={1.75}
            />
            <circle
              cx={from[0]}
              cy={from[1]}
              r={3}
              className="fill-card stroke-(--primary-text)"
              strokeWidth={1.5}
            />
            <circle
              cx={to[0]}
              cy={to[1]}
              r={3}
              className="fill-(--primary-text)"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
