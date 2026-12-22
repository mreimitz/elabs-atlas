/**
 * DG-585: one value of the opened row, editable in place (decision 9, "edit there").
 *
 * Someone who may change the table edits each editable column of the opened row by its type:
 * text, number and date in a text field (the grid's own reading of typed text, `parseCellText`,
 * so a value that does not fit stays as typed and is marked, as in the grid); a check as a
 * checkbox; a choice or a person in the grid's picker (`table-cell-picker.tsx`), opened from a
 * field-like trigger by a click, Enter, F2 or typing. Every change is the grid's one write for one
 * cell (`setCell`): the same write, the same version check and one step of the person's own undo
 * history, never spread to the ticked rows.
 *
 * A text field writes when it is left or on Enter, only when its text changed, and then shows the
 * written value in the grid's form; Escape puts the
 * stored text back (the opened row stays open: `data-dirty` tells the panel's Escape to wait). A
 * reader, and a column no one types into (worked out, links), shows the value only.
 */
import { Checkbox, Input, Textarea, cn } from "@elabs-ai/components-ui";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  CellView,
  cellText,
  dayText,
  isEditableColumn,
  pickerSeed,
  type PersonName,
} from "./table-cell-editors";
import { ROW_LABELS } from "./labels";
import { TableCellPicker, type PickerOutcome } from "./table-cell-picker";
import { ClashQuestion, type CellClashes } from "./table-clash";
import type { TableColumn, TablePerson } from "./table-client";
import { drawnColumn } from "./table-links";
import { isMarkedCell, parseCellText } from "./table-paste";
import { sameCell } from "./table-writes";

/** What the opened row needs to write: the grid's own one-cell write and its person search. */
export interface RowFieldEditing {
  /** One cell of one row: one write, one step of undo; null clears. */
  readonly setCell: (rowId: string, key: string, value: unknown) => void;
  readonly searchPeople?: (
    q: string,
    signal: AbortSignal,
  ) => Promise<readonly TablePerson[]>;
  /** A person picked: the page names them from now on. */
  readonly onPersonPicked?: (person: TablePerson) => void;
  /** DG-589: typed values that met someone else's change, and who made that change. */
  readonly clash?: CellClashes;
  readonly authorOf?: (rowId: string, key: string) => string | null | undefined;
  readonly me?: string | null;
}

export interface RowFieldProps {
  readonly rowId: string;
  readonly column: TableColumn;
  readonly raw: unknown;
  readonly personName: PersonName;
  /** Absent for a reader: the value only. */
  readonly editing?: RowFieldEditing;
  /** The row's name at the head of the opened row: large, and as many lines as it needs. */
  readonly asTitle?: boolean;
}

export function RowField({
  rowId,
  column,
  raw,
  personName,
  editing,
  asTitle = false,
}: RowFieldProps) {
  if (!editing || !isEditableColumn(column)) {
    // The same date an editor's field reads: here there is room for the year.
    const day =
      drawnColumn(column).type === "date" && !isMarkedCell(raw)
        ? dayText(raw)
        : null;
    if (day) return <time dateTime={cellText(raw)}>{day.full}</time>;
    return <CellView column={column} raw={raw} personName={personName} />;
  }
  // DG-589: a value of this field was refused because the cell changed since: asked here.
  const met = editing.clash?.open.find(
    (c) => c.rowId === rowId && c.key === column.key,
  );
  const asked =
    met && editing.clash ? (
      <ClashBox>
        <ClashQuestion
          column={column}
          theirs={raw}
          mine={met.mine}
          author={met.author}
          personName={personName}
          onAnswer={(keepMine) => {
            editing.clash?.drop(met);
            if (keepMine) editing.setCell(rowId, column.key, met.mine);
          }}
        />
      </ClashBox>
    ) : null;
  return (
    <>
      <RowValue
        rowId={rowId}
        column={column}
        raw={raw}
        personName={personName}
        editing={editing}
        asTitle={asTitle}
      />
      {asked}
    </>
  );
}

/** The question under a value of the opened row. */
function ClashBox({ children }: { readonly children: ReactNode }) {
  return (
    <div className="mt-1 rounded-md bg-surface-muted p-3 font-normal">
      {children}
    </div>
  );
}

function RowValue({
  rowId,
  column,
  raw,
  personName,
  editing,
  asTitle,
}: Omit<Required<RowFieldProps>, "editing"> & {
  readonly editing: RowFieldEditing;
}) {
  if (column.type === "check")
    return (
      <Checkbox
        data-slot="table-row-field"
        aria-label={column.label}
        // A value that is not Yes or No shows unticked; ticking stores Yes.
        checked={raw === true}
        onCheckedChange={(value) =>
          editing.setCell(rowId, column.key, value === true)
        }
      />
    );
  if (
    column.type === "choice" ||
    column.type === "person" ||
    column.type === "link"
  )
    return (
      <PickerField
        rowId={rowId}
        column={column}
        raw={raw}
        personName={personName}
        editing={editing}
      />
    );
  return (
    <TextField
      rowId={rowId}
      column={column}
      raw={raw}
      personName={personName}
      editing={editing}
      asTitle={asTitle}
    />
  );
}

function TextField({
  rowId,
  column,
  raw,
  personName,
  editing,
  asTitle,
}: {
  readonly rowId: string;
  readonly column: TableColumn;
  readonly raw: unknown;
  readonly personName: PersonName;
  readonly editing: RowFieldEditing;
  readonly asTitle: boolean;
}) {
  const stored = cellText(raw);
  const [draft, setDraft] = useState(stored);
  const [shown, setShown] = useState(stored);
  const [focused, setFocused] = useState(false);
  // The text this field last wrote, until the stored value changes: leaving the field after Enter
  // wrote it is no second write while that write is on its way back.
  const sent = useRef<string | null>(null);
  // DG-589: who changed the stored value while the person was typing another one here. Nothing is
  // written until they say which one stays.
  const [asked, setAsked] = useState<{ readonly author: string | null } | null>(
    null,
  );
  // The stored value changed (a write came back, someone else changed it, another row opened):
  // the field follows it unless the person is typing in it.
  if (stored !== shown) {
    setShown(stored);
    const typing = draft !== shown && draft !== stored;
    const author = editing.authorOf?.(rowId, column.key);
    if (asked !== null) {
      // The same value from both: nothing is left to ask.
      if (draft === stored) setAsked(null);
      else setAsked({ author: author ?? null });
    } else if (
      focused &&
      typing &&
      draft !== sent.current &&
      author !== undefined &&
      (author === null || author !== editing.me)
    )
      setAsked({ author });
    // Not typed in: leaving the field must not write the older value back over the new one.
    else if (!focused || !typing) setDraft(stored);
    sent.current = null;
  }
  const answer = (keepMine: boolean) => {
    setAsked(null);
    if (keepMine) {
      const parsed = parseCellText(column, draft, "typed");
      sent.current = cellText(parsed);
      setDraft(sent.current);
      editing.setCell(rowId, column.key, parsed);
    } else setDraft(stored);
  };
  // The opened row closes, or shows another row, with the question still open: it is asked at the
  // cell instead, so what was typed is not lost.
  const open = useRef<(() => void) | null>(null);
  open.current =
    asked === null
      ? null
      : () =>
          editing.clash?.ask({
            rowId,
            key: column.key,
            mine: parseCellText(column, draft, "typed"),
            author: asked.author,
          });
  useEffect(() => () => open.current?.(), []);
  const question =
    asked === null ? null : (
      <ClashBox>
        <ClashQuestion
          column={column}
          theirs={raw}
          author={asked.author}
          personName={personName}
          onAnswer={answer}
        />
      </ClashBox>
    );
  const write = () => {
    if (asked !== null) return;
    if (draft === stored || draft === sent.current) return;
    const parsed = parseCellText(column, draft, "typed");
    editing.setCell(rowId, column.key, parsed);
    // The field shows what was written, as the grid will (20.12.2026 is 2026-12-20, 1e3 is
    // 1000), so it is not left marked changed while the focus stays in it.
    sent.current = cellText(parsed);
    setDraft(sent.current);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      write();
    } else if (event.key === "Escape" && draft !== stored) {
      setAsked(null);
      setDraft(stored);
    }
  };
  if (asTitle)
    return (
      <>
        <Textarea
          data-slot="table-row-field"
          data-dirty={draft !== stored ? "" : undefined}
          aria-label={column.label}
          aria-invalid={isMarkedCell(raw) || undefined}
          rows={1}
          placeholder={ROW_LABELS.untitledRow}
          className="field-sizing-content min-h-0 resize-none border-transparent bg-transparent px-2 py-1 text-title font-semibold shadow-none hover:bg-surface-muted focus-visible:bg-card"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            write();
          }}
          onKeyDown={onKeyDown}
        />
        {question}
      </>
    );
  return (
    <>
      <Input
        data-slot="table-row-field"
        data-dirty={draft !== stored ? "" : undefined}
        aria-label={column.label}
        aria-invalid={isMarkedCell(raw) || undefined}
        inputMode={column.type === "number" ? "decimal" : undefined}
        // A date is typed as the grid takes it: 2026-12-20 or 20.12.2026.
        placeholder={column.type === "date" ? "YYYY-MM-DD" : undefined}
        className={cn(
          "border-transparent bg-transparent px-2 shadow-none hover:bg-surface-muted focus-visible:bg-card",
          column.type === "number" && "tabular-nums",
        )}
        // At rest a date reads as a date ("14 Jan 2027"); in use it is the text one types.
        value={
          !focused && column.type === "date" && !isMarkedCell(raw)
            ? (dayText(draft)?.full ?? draft)
            : draft
        }
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
          write();
        }}
        onKeyDown={onKeyDown}
      />
      {question}
    </>
  );
}

function PickerField({
  rowId,
  column,
  raw,
  personName,
  editing,
}: {
  readonly rowId: string;
  readonly column: TableColumn;
  readonly raw: unknown;
  readonly personName: PersonName;
  readonly editing: RowFieldEditing;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [seed, setSeed] = useState<string | null>(null);
  const open = (text: string) => {
    editing.clash?.noteTyping(rowId, column.key);
    setSeed(text);
  };
  const done = (outcome: PickerOutcome) => {
    setSeed(null);
    if (outcome.picked) {
      if (outcome.person) editing.onPersonPicked?.(outcome.person);
      // DG-589: the value changed while the list was open.
      const over = editing.clash?.typedOver(
        { rowId, key: column.key, value: outcome.value, previous: raw },
        editing.me ?? null,
      );
      if (over && !sameCell(outcome.value, raw)) editing.clash?.ask(over);
      else editing.setCell(rowId, column.key, outcome.value);
    }
    if (outcome.refocus) trigger.current?.focus();
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-slot="table-row-field"
        aria-haspopup="listbox"
        aria-expanded={seed !== null}
        aria-label={`${column.label}: ${
          column.type === "person" && typeof raw === "string" && raw !== ""
            ? (personName(raw) ?? cellText(raw))
            : cellText(raw)
        }`}
        // A field, not a button: like the text fields it shows its box when pointed at or in use.
        className={cn(
          "flex w-full min-w-0 items-center rounded-md border border-transparent bg-transparent px-2 text-start text-body outline-none hover:bg-surface-muted aria-expanded:bg-surface-muted focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
          // Several linked rows take as many lines as they need.
          column.type === "link" ? "min-h-9 py-1" : "h-9",
        )}
        onClick={() => open("")}
        onKeyDown={(event) => {
          const opened = pickerSeed(event);
          if (opened === null) return;
          event.preventDefault();
          open(opened);
        }}
      >
        <span className={column.type === "link" ? "min-w-0" : "truncate"}>
          <CellView column={column} raw={raw} personName={personName} />
        </span>
      </button>
      {seed !== null && trigger.current ? (
        <TableCellPicker
          column={column}
          value={raw}
          seed={seed}
          anchor={trigger.current}
          search={column.type === "person" ? editing.searchPeople : undefined}
          onDone={done}
        />
      ) : null}
    </>
  );
}
