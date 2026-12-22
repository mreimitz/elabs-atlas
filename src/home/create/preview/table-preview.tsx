/**
 * DG-587: a new table as the sheet it will be, or how several connect. The rows drawn are the ones
 * Create would make; example rows that stay out are faded.
 */
import { useMemo } from "react";
import { cn } from "@elabs-ai/components-ui";
import {
  CellView,
  ColumnLabel,
} from "../../../managed/tables/table-cell-editors";
import {
  readTableDefinition,
  type TableColumn,
} from "../../../managed/tables/table-client";
import { TableMap } from "../../../managed/tables/table-map";
import {
  exampleValues,
  readTables,
  type ExampleRow,
} from "../../../spec/table-templates.mjs";
import {
  listsOf,
  tablePointedAt,
  withLists,
} from "../../../spec/table-workbook.mjs";
import { readTableMake } from "../table-draft";
import { PreviewPicture, useSize, type PreviewProps } from "./picture";

/** The lines a sheet shows: more than fit, so that it runs on below the picture. */
const LINES = 24;
/** Around the map, in pixels. */
const MARGIN = 16;

interface Shown {
  key: string;
  title: string;
  columns: readonly { column: TableColumn; drawn: TableColumn }[];
  all: readonly TableColumn[];
  rows: readonly ExampleRow[];
}

/** `column` as its values are drawn: one read from another table looks as it does there. */
function drawnAs(
  column: TableColumn,
  columns: readonly TableColumn[],
  tables: ReadonlyMap<string, readonly TableColumn[]>,
): TableColumn {
  const from =
    column.type === "lookup"
      ? columns.find(({ key }) => key === column.via)
      : column.type === "rollup" &&
          /^(largest|smallest)$/.test(column.agg ?? "")
        ? column
        : null;
  const there = from && tables.get(tablePointedAt(from) ?? "");
  const shown = there?.find(({ key }) => key === column.column);
  return shown ? { ...shown, key: column.key, label: column.label } : column;
}

function shownTables(text: string): { tables: Shown[]; faded: boolean } | null {
  try {
    const make = readTableMake(text);
    const lists = listsOf(make.workbook);
    const given = make.tables.map(({ key, yaml }) => ({
      key,
      yaml: withLists(yaml, lists),
    }));
    const values = exampleValues(readTables(given));
    const read = given.map(({ key, yaml }) => ({
      key,
      definition: readTableDefinition(yaml),
    }));
    const columnsOf = new Map(
      read.map(({ key, definition }) => [key, definition?.columns ?? []]),
    );
    const tables = read.map(({ key, definition }) => {
      if (!definition) throw new Error("A table that cannot be read");
      const { columns, views } = definition;
      const hidden = views[0]?.hidden ?? [];
      return {
        key,
        title: definition.title,
        all: columns,
        columns: columns
          .filter((column) => !hidden.includes(column.key))
          .map((column) => ({
            column,
            drawn: drawnAs(column, columns, columnsOf),
          })),
        rows: make.rows ?? values.get(key) ?? [],
      };
    });
    return tables.length > 0 ? { tables, faded: !make.withRows } : null;
  } catch {
    return null;
  }
}

/** An example's person is whoever creates the table. */
const personName = (id: string) => (id === "@me" ? "You" : null);

function SheetOf({ table, faded }: { table: Shown; faded: boolean }) {
  const { columns, rows } = table;
  const right = (key: string, type: string) =>
    type === "number" || rows.some((row) => typeof row[key] === "number");
  return (
    <div
      className="absolute inset-0 overflow-hidden mask-[linear-gradient(to_right,black_88%,transparent)]"
      data-faded={faded || undefined}
    >
      <table className="w-max border-separate border-spacing-0 text-xs whitespace-nowrap">
        <thead>
          <tr>
            {columns.map(({ column, drawn }) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  "h-7 border-e border-b px-2 font-medium",
                  right(column.key, drawn.type) ? "text-end" : "text-start",
                )}
                style={{
                  minWidth: Math.min(column.width ?? 110, 170) * 0.85,
                }}
              >
                <ColumnLabel column={column} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={faded ? "opacity-55" : undefined}>
          {Array.from({ length: LINES }, (_, line) => (
            <tr key={line}>
              {columns.map(({ column, drawn }) => (
                <td
                  key={column.key}
                  className={cn(
                    "h-7 max-w-44 truncate border-e border-b px-2",
                    right(column.key, drawn.type) && "text-end tabular-nums",
                  )}
                >
                  {rows[line] ? (
                    <CellView
                      column={drawn}
                      raw={rows[line][column.key] ?? null}
                      personName={personName}
                    />
                  ) : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FittedMap({ tables, faded }: { tables: Shown[]; faded: boolean }) {
  const [frame, room] = useSize<HTMLDivElement>();
  const [map, drawn] = useSize<HTMLDivElement>();
  const cards = useMemo(
    () =>
      tables.map(({ key, title, all, rows }) => ({
        id: key,
        title,
        rows: faded ? 0 : rows.length,
        columns: all.map((column) => ({
          key: column.key,
          label: column.label,
          type: column.type,
          to: column.type === "link" ? tablePointedAt(column) : null,
        })),
      })),
    [tables, faded],
  );
  const scale =
    drawn.width > 0 && drawn.height > 0
      ? Math.min(
          1,
          (room.width - MARGIN * 2) / drawn.width,
          (room.height - MARGIN * 2) / drawn.height,
        )
      : 0;
  return (
    <div ref={frame} className="absolute inset-0">
      <div
        ref={map}
        className="absolute top-1/2 left-1/2 w-max"
        style={{
          transform: `translate(-50%, -50%) scale(${Math.max(scale, 0)})`,
        }}
      >
        <TableMap tables={cards} />
      </div>
    </div>
  );
}

export default function TablePreview({ text, look, onSettled }: PreviewProps) {
  const shown = useMemo(() => shownTables(text), [text]);
  const table =
    shown?.tables.length === 1
      ? shown.tables[0]
      : shown?.tables.find(({ key }) => key === look);
  return (
    <PreviewPicture
      type="table"
      text={text}
      failed={!shown}
      settled={shown !== null}
      onSettled={onSettled}
      className="bg-card"
    >
      {!shown ? null : table ? (
        <SheetOf table={table} faded={shown.faded} />
      ) : (
        <FittedMap tables={shown.tables} faded={shown.faded} />
      )}
    </PreviewPicture>
  );
}
