/**
 * DG-585: the grid's columns: what each cell shows, which cells a person may edit, and the editor
 * each type opens. Text, number, date, check and choice cells are editable; the rest (worked-out
 * columns, links, people) are read-only in this slice. A value that does not fit its column is
 * shown as typed with a question-mark icon whose tooltip says why.
 */
import {
  createSelectionColumn,
  type ColumnDef,
} from "@elabs-ai/components-data";
import { CircleHelp, Clock } from "lucide-react";
import type { TableColumn, TableRow } from "./table-client";
import {
  isMarkedCell,
  markedReason,
  parseCellText,
  type ParseMode,
} from "./table-paste";

const UNSAVED_REASON = "Not saved yet. It is sent when you are back online.";

const EDITABLE_TYPES = new Set(["text", "number", "date", "check", "choice"]);

/** Whether a person can type into cells of this column. */
export function isEditableColumn(column: TableColumn): boolean {
  return EDITABLE_TYPES.has(column.type);
}

/** One cell as plain text: a check as Yes or No, a list joined, nothing as empty. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (isMarkedCell(value)) return cellText(value.v);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map(cellText).join(", ");
  if (typeof value === "object") return "";
  return String(value);
}

/** The value the grid reads from a stored cell: typed for numbers and checks, else text. */
export function gridValue(column: TableColumn, raw: unknown): unknown {
  if (raw === null || raw === undefined) return "";
  if (isMarkedCell(raw)) return String(raw.v ?? "");
  if (column.type === "check" && typeof raw === "boolean") return raw;
  if (column.type === "number" && typeof raw === "number") return raw;
  return cellText(raw);
}

export function CellView({
  column,
  raw,
  unsaved = false,
}: {
  readonly column: TableColumn;
  readonly raw: unknown;
  /** Kept on this screen only: it was typed offline and has not been sent. */
  readonly unsaved?: boolean;
}) {
  const text = cellText(raw);
  if (unsaved)
    return (
      <span
        data-slot="table-unsaved-cell"
        className="inline-flex items-center gap-1"
      >
        <Clock
          className="size-4 shrink-0 text-muted-foreground"
          aria-label={UNSAVED_REASON}
          role="img"
        >
          <title>{UNSAVED_REASON}</title>
        </Clock>
        <span>{text}</span>
      </span>
    );
  if (!isMarkedCell(raw)) return <span>{text}</span>;
  const reason = markedReason(column);
  return (
    <span
      data-slot="table-marked-cell"
      className="inline-flex items-center gap-1"
    >
      <CircleHelp
        className="size-4 shrink-0 text-muted-foreground"
        aria-label={reason}
        role="img"
      >
        <title>{reason}</title>
      </CircleHelp>
      <span>{text}</span>
    </span>
  );
}

function editorOf(column: TableColumn): {
  editor: "text" | "checkbox";
} {
  if (column.type === "check") return { editor: "checkbox" };
  // A choice is typed, not picked from the library's list: its select editor has no filter, and
  // the typed text is matched to the first option by `parseCellText`.
  return { editor: "text" };
}

const NO_CELLS: ReadonlySet<string> = new Set();

/** The grid's column definitions; `canEdit` false (a reader) makes every cell read-only. */
export function gridColumns(
  columns: readonly TableColumn[],
  canEdit = false,
  unsaved: ReadonlySet<string> = NO_CELLS,
  /** Whether the grid is reading a paste right now (else a key-in); asked when text is parsed. */
  modeOf: () => ParseMode = () => "typed",
): ColumnDef<TableRow, unknown>[] {
  const defs: ColumnDef<TableRow, unknown>[] = columns.map((column) => {
    const editable = canEdit && isEditableColumn(column);
    return {
      id: column.key,
      header: column.label,
      accessorFn: (row: TableRow) => gridValue(column, row.cells[column.key]),
      cell: (context) => (
        <CellView
          column={column}
          raw={context.row.original.cells[column.key]}
          unsaved={unsaved.has(`${context.row.original.id}:${column.key}`)}
        />
      ),
      meta: {
        numeric: column.type === "number",
        editable,
        ...(editable
          ? {
              ...editorOf(column),
              // A value that does not fit stays as typed and is marked, never skipped.
              parse: (text: string) => parseCellText(column, text, modeOf()),
            }
          : {}),
      },
    };
  });
  return canEdit ? [createSelectionColumn<TableRow>(), ...defs] : defs;
}
