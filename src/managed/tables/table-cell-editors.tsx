/**
 * DG-585: the grid's columns: what each cell shows, which cells a person may edit, and the editor
 * each type opens. Text, number, date, check, choice and person cells are editable; the rest
 * (worked-out columns, links) are read-only. A choice or person cell opens the picker
 * (`table-cell-picker.tsx`) instead of the library's text editor. A value that does not fit its
 * column is shown as typed with a question-mark icon whose tooltip says why; a person cell shows
 * the person's name, or "Unknown person", marked, when the page named no one for the id.
 */
import {
  createSelectionColumn,
  type ColumnDef,
} from "@elabs-ai/components-data";
import { CircleHelp, Clock } from "lucide-react";
import { TABLE_LABELS } from "./labels";
import type { TableColumn, TableRow } from "./table-client";
import {
  isMarkedCell,
  markedReason,
  parseCellText,
  type ParseMode,
} from "./table-paste";

const UNSAVED_REASON = "Not saved yet. It is sent when you are back online.";

const EDITABLE_TYPES = new Set([
  "text",
  "number",
  "date",
  "check",
  "choice",
  "person",
]);

/** Whether a person can type into cells of this column. */
export function isEditableColumn(column: TableColumn): boolean {
  return EDITABLE_TYPES.has(column.type);
}

/** Whether a cell of this column opens the picker (a choice or a person) rather than text. */
export function isPickerColumn(column: TableColumn): boolean {
  return column.type === "choice" || column.type === "person";
}

/**
 * The text a key opens the picker with: "" for Enter or F2, the character for a printable key
 * (it seeds the filter), null for any other key (Space ticks, modifiers are the grid's gestures).
 */
export function pickerSeed(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}): string | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.key === "Enter" || event.key === "F2") return "";
  if (event.key.length === 1 && event.key !== " ") return event.key;
  return null;
}

/** A person's display name from the page, or null when the page named no one for the id. */
export type PersonName = (id: string) => string | null;

const noNames: PersonName = () => null;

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

/**
 * A question-mark icon with its reason as the tooltip, and the text beside it. When the reason is
 * the text itself ("Unknown person"), the icon is not read out, so the words are heard once.
 */
function Marked({
  reason,
  text,
}: {
  readonly reason: string;
  readonly text: string;
}) {
  const said = reason === text;
  return (
    <span
      data-slot="table-marked-cell"
      className="inline-flex items-center gap-1"
    >
      <CircleHelp
        className="size-4 shrink-0 text-muted-foreground"
        {...(said
          ? { "aria-hidden": true }
          : { "aria-label": reason, role: "img" })}
      >
        <title>{reason}</title>
      </CircleHelp>
      <span>{text}</span>
    </span>
  );
}

export function CellView({
  column,
  raw,
  unsaved = false,
  personName = noNames,
}: {
  readonly column: TableColumn;
  readonly raw: unknown;
  /** Kept on this screen only: it was typed offline and has not been sent. */
  readonly unsaved?: boolean;
  /** The page's names for person ids (never an email). */
  readonly personName?: PersonName;
}) {
  // A person cell holds a subject id: it shows the name, never the id; an id the page did not
  // name is a person no longer known, marked like any value that does not fit.
  const person =
    column.type === "person" && typeof raw === "string" && raw !== ""
      ? personName(raw)
      : undefined;
  const text =
    person === undefined
      ? cellText(raw)
      : (person ?? TABLE_LABELS.unknownPerson);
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
  if (person === null)
    return (
      <Marked
        reason={TABLE_LABELS.unknownPerson}
        text={TABLE_LABELS.unknownPerson}
      />
    );
  if (!isMarkedCell(raw)) return <span>{text}</span>;
  return <Marked reason={markedReason(column)} text={text} />;
}

function editorOf(column: TableColumn): {
  editor: "text" | "checkbox";
} {
  if (column.type === "check") return { editor: "checkbox" };
  // A choice or a person is picked in the grid's own picker (typing, Enter, F2 and double-click
  // open it before the library sees them); the library's text editor and `parseCellText` still
  // read a paste. Its select editor has no filter, so it is never used.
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
  personName: PersonName = noNames,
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
          personName={personName}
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
