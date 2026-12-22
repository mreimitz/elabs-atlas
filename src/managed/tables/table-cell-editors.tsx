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
import {
  CalendarDays,
  CircleChevronDown,
  CircleHelp,
  Clock,
  Hash,
  Link2,
  Sigma,
  Square,
  SquareCheck,
  Type,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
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

const DAY = 24 * 60 * 60 * 1000;
const SHORT_DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const FULL_DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * A stored day as people write it: "8 Jan", with the year when it is more than 200 days away
 * (nearer than that the year is never in doubt), and `full` with the year always. Null for text
 * that is no stored day. The stored form stays what is typed, edited, copied and exported.
 */
export function dayText(
  value: unknown,
  now: Date = new Date(),
): { readonly short: string; readonly full: string } | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return null;
  const day = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return null;
  const full = FULL_DAY.format(day);
  const near = Math.abs(day.getTime() - now.getTime()) <= 200 * DAY;
  return { short: near ? SHORT_DAY.format(day) : full, full };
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

const TYPE_ICONS: Readonly<Record<string, LucideIcon>> = {
  text: Type,
  number: Hash,
  date: CalendarDays,
  check: SquareCheck,
  choice: CircleChevronDown,
  person: UserRound,
  formula: Sigma,
  link: Link2,
  lookup: Link2,
  rollup: Sigma,
};

/** The icon of a column's type, the same in a header, the opened row and the column card. */
export function TypeIcon({
  type,
  className,
}: {
  readonly type: string;
  readonly className?: string;
}) {
  const Icon = TYPE_ICONS[type] ?? Type;
  return <Icon aria-hidden className={className} />;
}

/** A column's name behind the icon of its type; the icon is a hint and is not read out. */
export function ColumnLabel({ column }: { readonly column: TableColumn }) {
  return (
    <span
      data-slot="table-header-label"
      data-type={column.type}
      className="inline-flex min-w-0 items-center gap-1.5"
    >
      <TypeIcon
        type={column.type}
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="truncate">{column.label}</span>
    </span>
  );
}

/** The first letters of a person's first and last name. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const ends = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return ends.map((w) => [...(w ?? "")][0]?.toUpperCase() ?? "").join("");
}

/** How many colours choices take in turn (table-sheet.css). */
const CHOICE_COLOURS = 6;

/**
 * A choice as a pill, coloured by its place among the column's options, so the same word has the
 * same colour in the grid, the picker, a card and the opened row. Nothing is stored; a word that is
 * no option of the column (or a column that names a shared list) is gray.
 */
export function ChoicePill({
  column,
  value,
}: {
  readonly column: TableColumn;
  readonly value: string;
}) {
  const at = column.options?.indexOf(value) ?? -1;
  return (
    <span
      data-slot="table-choice"
      data-n={at < 0 ? undefined : (at % CHOICE_COLOURS) + 1}
      className="inline-block max-w-full truncate rounded-full px-2 align-middle text-[13px] leading-5"
    >
      {value}
    </span>
  );
}

/** A value that fits its column, drawn as its type: a choice, a person and a check have a form. */
function TypedValue({
  column,
  raw,
  text,
}: {
  readonly column: TableColumn;
  readonly raw: unknown;
  readonly text: string;
}) {
  if (text === "") return <span />;
  if (column.type === "choice")
    return <ChoicePill column={column} value={text} />;
  const day = column.type === "date" ? dayText(raw) : null;
  if (day)
    return (
      <time dateTime={text} title={day.full} className="block truncate">
        {day.short}
      </time>
    );
  if (column.type === "person")
    return (
      <span className="inline-flex max-w-full items-center gap-1.5">
        {/* Drawn by the style, so a copy or a search of the cell reads the name alone. */}
        <span
          aria-hidden
          data-initials={initials(text)}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[0.625rem] leading-none font-medium text-muted-foreground before:content-[attr(data-initials)]"
        />
        <span className="truncate">{text}</span>
      </span>
    );
  if (column.type === "check" && typeof raw === "boolean") {
    const Icon = raw ? SquareCheck : Square;
    return (
      <span className="inline-flex items-center align-middle">
        <Icon
          aria-hidden
          className={`size-4 shrink-0 ${raw ? "" : "text-muted-foreground"}`}
        />
        <span className="sr-only">{text}</span>
      </span>
    );
  }
  return <span>{text}</span>;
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
  if (!isMarkedCell(raw))
    return <TypedValue column={column} raw={raw} text={text} />;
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
      header: () => <ColumnLabel column={column} />,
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
        // The name the library uses for the column in its menu, find and status bar.
        label: column.label,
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
  return canEdit ? [numberedTicks(), ...defs] : defs;
}

/**
 * The library's tick column with the row's number in it (drawn by the style, so it is not read out
 * or copied); the tick box takes its place on the row pointed at. Grouped, the numbers are
 * hidden: the rows are out of their order.
 */
function numberedTicks(): ColumnDef<TableRow, unknown> {
  const ticks = createSelectionColumn<TableRow>() as ColumnDef<
    TableRow,
    unknown
  >;
  const draw = ticks.cell;
  return {
    ...ticks,
    size: 44,
    cell: (context) => (
      <span data-slot="table-row-number" data-number={context.row.index + 1}>
        {typeof draw === "function" ? (draw(context) as ReactNode) : null}
      </span>
    ),
  };
}
