/**
 * DG-585: the opened row (decision 9) and restore from the screen (DG-594's API).
 *
 * The opened row slides over the grid from the side: every column of the row with its value, the
 * row's last changes (who, when, what was before and after), and previous and next in the order
 * the grid shows. Space on a row or the open icon in its first cell opens it (`table-grid.tsx`).
 * It does not dim or block the grid: clicking in the grid keeps it open, Escape in it or its close
 * button closes it, and focus goes back to the row's cell.
 *
 * Restore: from a change, one cell or the whole row goes back to how it was before that change
 * (the state right after the change before it, `seq - 1`); from the row's foot, the whole table
 * goes back to a moment of the last 90 days, or (the same window's second tab) one row deleted in
 * the last 90 days comes back. Each first asks the server for the list of what
 * changes (`dryRun`) and shows it; only "Restore" writes, with the list's `basedOn`, so a table
 * changed since is refused and the list is shown again. A reader sees the row and its changes but
 * no restore offer; the server refuses a reader's restore anyway.
 */
import type { ColumnDef } from "@elabs-ai/components-data";
import { tonedPart, type ColourOf } from "./table-colour";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Label,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from "@elabs-ai/components-ui";
import {
  ChevronDown,
  ChevronUp,
  History,
  Maximize2,
  RotateCcw,
  Table2,
  Trash2,
  ArrowLeft,
  Undo2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { OpenLinked, RowLinkedFrom } from "./table-row-visit";
import {
  answerLine,
  changeAuthor,
  LINK_LABELS,
  ROW_LABELS,
  TABLE_LABELS,
  deleteRowsLabel,
  moreRowsLabel,
  restoreCellLabel,
  restoreDeletedLabel,
} from "./labels";
import {
  cellText,
  ColumnLabel,
  dayText,
  isEditableColumn,
  type PersonName,
} from "./table-cell-editors";
import { drawnColumn } from "./table-links";
import { RowField, type RowFieldEditing } from "./table-row-field";
import {
  fetchRowChanges,
  isTableApiError,
  listDeletedRows,
  restoreRows,
  type DeletedRow,
  type RestoreAnswer,
  type RestoreTarget,
  type RowChange,
  type TableColumn,
  type TableRow,
  type TableTransport,
} from "./table-client";
import { FixedMark, LeftOutMark } from "./table-public-marks";

/** How far back a table can be restored, in days (the changes kept, decision 6). */
export const RESTORE_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const CHANGES_PAGE = 20;
const DELETED_PAGE = 20;
/** At most this many rows of a restore's list are drawn; the rest are counted. */
const LIST_SHOWN = 50;

const noNames: PersonName = () => null;

/**
 * The first shown column's cell with the open icon beside its value. The icon shows on hover and
 * on focus; it is out of the grid's Tab order, since Space on the row does the same by keyboard.
 */
export function withOpenButton(
  def: ColumnDef<TableRow, unknown>,
  onOpen: (rowId: string) => void,
): ColumnDef<TableRow, unknown> {
  const draw = def.cell;
  return {
    ...def,
    cell: (context) => (
      <span
        data-slot="table-open-cell"
        className="relative flex min-w-0 items-center"
      >
        <span className="min-w-0 flex-1 truncate">
          {typeof draw === "function"
            ? (draw(context) as ReactNode)
            : (draw ?? null)}
        </span>
        <IconButton
          data-slot="table-open-row"
          label={ROW_LABELS.openRowHint}
          icon={<Maximize2 />}
          variant="ghost"
          size="icon-sm"
          type="button"
          tabIndex={-1}
          className="absolute end-0 size-6"
          // The grid selects a cell on the pointer going down; the icon opens the row instead.
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onOpen(context.row.original.id);
          }}
        />
      </span>
    ),
  };
}

/** A row's name: its first column's text, or "Untitled". */
export function rowTitle(
  row: TableRow | null,
  columns: readonly TableColumn[],
  personName: PersonName = noNames,
): string {
  const first = columns[0];
  if (!row || !first) return ROW_LABELS.untitledRow;
  return (
    valueText(first, row.cells[first.key], personName) || ROW_LABELS.untitledRow
  );
}

/**
 * A stored value as words: a person by name ("Someone" when nobody can name them, never empty),
 * anything else as the cell shows it.
 */
export function valueText(
  column: TableColumn | undefined,
  value: unknown,
  personName: PersonName = noNames,
): string {
  const type = column ? drawnColumn(column).type : undefined;
  if (type === "person" && typeof value === "string" && value !== "")
    return personName(value) ?? ROW_LABELS.someone;
  if (type === "date") return dayText(value)?.short ?? cellText(value);
  return cellText(value);
}

/** When a change was made, in the reader's own clock. */
export function changeTime(at: string): string {
  const time = new Date(at);
  return Number.isNaN(time.getTime())
    ? at
    : time.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
}

/** The previous and next row in the order the grid shows (null at either end or when absent). */
export function neighbours(
  rows: readonly TableRow[],
  rowId: string,
): { readonly previous: string | null; readonly next: string | null } {
  const at = rows.findIndex((r) => r.id === rowId);
  if (at < 0) return { previous: null, next: null };
  return {
    previous: at > 0 ? (rows[at - 1]?.id ?? null) : null,
    next: at < rows.length - 1 ? (rows[at + 1]?.id ?? null) : null,
  };
}

/** Where a key was pressed in the opened row, as far as the arrow keys care. */
export interface RowStepKey {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * DG-585: which way a key moves the opened row. Alt+ArrowUp / Alt+ArrowDown go to the previous /
 * next row anywhere in it; plain ArrowUp / ArrowDown do the same only when the focus is not in an
 * editable field. A picker's open list (`inList`) keeps both: its arrows move its own choice.
 * -1 previous, 1 next, 0 not a row step.
 */
export function rowStepOfKey(
  event: RowStepKey,
  inField: boolean,
  inList = false,
): -1 | 0 | 1 {
  if (inList || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
  if (step === 0) return 0;
  return event.altKey || !inField ? step : 0;
}

const FIELD_SELECTOR =
  "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='combobox'], [role='textbox'], [aria-haspopup='listbox']";
const LIST_SELECTOR =
  "[role='listbox'], [role='option'], [role='menu'], [role='menuitem']";

/**
 * Whether a moment can be restored to: within the last 90 days and not in the future. Answers
 * null when it can, else the words that say why not.
 */
export function momentProblem(
  moment: Date,
  now: Date = new Date(),
): string | null {
  if (Number.isNaN(moment.getTime())) return ROW_LABELS.momentTooOld;
  if (moment.getTime() > now.getTime()) return ROW_LABELS.momentInFuture;
  if (now.getTime() - moment.getTime() > RESTORE_DAYS * DAY_MS)
    return ROW_LABELS.momentTooOld;
  return null;
}

/** A local `datetime-local` value, to the second, for a time. */
function localInput(time: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}T${pad(time.getHours())}:${pad(time.getMinutes())}:${pad(time.getSeconds())}`;
}

export interface TableRowPanelProps {
  /** DG-586: the colour rule that holds for a row; without it no row has a colour. */
  readonly colourOf?: ColourOf | undefined;
  readonly tableId: string;
  /** The table's name, said above the row's title. */
  readonly tableTitle: string;
  readonly columns: readonly TableColumn[];
  /** The rows in the order the grid shows them: previous and next follow it. */
  readonly rows: readonly TableRow[];
  /** The opened row; null: closed. */
  readonly rowId: string | null;
  readonly onRowChange: (rowId: string | null) => void;
  /** False for a reader: no restore offers. */
  readonly canEdit: boolean;
  readonly personName?: PersonName;
  /** After a restore was written: the page reads its rows again. */
  readonly onRestored?: () => void;
  readonly transport?: TableTransport;
  /**
   * The grid's one-cell write: with it, someone who may change the table edits the values in the
   * opened row (`table-row-field.tsx`); without it, or for a reader, the values are shown only.
   */
  readonly editing?: RowFieldEditing;
  /** The page's own delete, which offers Undo; absent: no delete here. */
  readonly onDelete?: (rowId: string) => void;
  /** DG-586: the opened row when `rows` does not hold it: shown, but not edited here. */
  readonly visited?: TableRow | null;
  /** DG-586: back to the row this one was opened from. */
  readonly onBack?: () => void;
  /** DG-586: opens a linked row; without it, links are shown only. */
  readonly onVisit?: (tableId: string, rowId: string) => void;
  /** Where the panel starts, in pixels from the window's top; absent, it fills the height. */
  readonly top?: number;
}

export function TableRowPanel({
  colourOf,
  tableId,
  tableTitle,
  columns,
  rows,
  rowId,
  onRowChange,
  canEdit,
  personName = noNames,
  onRestored,
  transport,
  editing,
  onDelete,
  visited = null,
  onBack,
  onVisit,
  top,
}: TableRowPanelProps) {
  // The row as last seen: while the page reads its rows again (after a restore) the panel keeps
  // showing it instead of going blank.
  const found =
    rowId === null ? null : (rows.find((r) => r.id === rowId) ?? null);
  // The grid's write goes through the rows the page holds; any other row is shown only.
  const outside = found === null && visited !== null && visited.id === rowId;
  const [kept, setKept] = useState<TableRow | null>(null);
  if (found && found !== kept) setKept(found);
  const row = found ?? (outside ? visited : kept?.id === rowId ? kept : null);
  const { previous, next } =
    rowId === null ? { previous: null, next: null } : neighbours(rows, rowId);
  const [restoring, setRestoring] = useState<RestoreTarget | null>(null);
  // The table to a moment, offered at the row's foot (RS-45: every restore sits in the opened row).
  const [momentOpen, setMomentOpen] = useState(false);
  const [reloads, setReloads] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const descriptionId = useId();

  // The first column names the row: its text is the title and not listed a second time below it.
  // Where it can be typed into, the title is where the name is edited.
  const first = columns[0];
  const titled =
    canEdit &&
    !outside &&
    editing &&
    first?.type === "text" &&
    isEditableColumn(first)
      ? first
      : null;
  const listed = first?.type === "text" ? columns.slice(1) : columns;
  // What gives the row its colour in the sheet stands out here as well.
  const rule = row ? colourOf?.(row) : null;

  const close = () => onRowChange(null);
  const restored = () => {
    setReloads((n) => n + 1);
    onRestored?.();
  };

  return (
    <>
      <Sheet
        // Not modal: the grid stays readable and usable beside it (decision 9, "slides over").
        modal={false}
        open={rowId !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <SheetContent
          ref={contentRef}
          side="right"
          data-slot="table-row-panel"
          aria-describedby={descriptionId}
          {...(top === undefined ? {} : { style: { top, height: "auto" } })}
          // On a phone its close button is a 44 px target too, in the header row's corner.
          className="flex w-full max-w-none flex-col gap-0 p-0 outline-none motion-reduce:animate-none [&>[data-slot=sheet-close]]:text-foreground [&>[data-slot=sheet-close]]:opacity-100 md:[&>[data-slot=sheet-close]]:top-3 sm:max-w-md max-md:[&>[data-slot=sheet-close]]:end-1 max-md:[&>[data-slot=sheet-close]]:top-0.5 max-md:[&>[data-slot=sheet-close]]:inline-flex max-md:[&>[data-slot=sheet-close]]:size-11 max-md:[&>[data-slot=sheet-close]]:items-center max-md:[&>[data-slot=sheet-close]]:justify-center"
          // A click in the grid, or in the restore window, leaves the row open.
          onInteractOutside={(event) => event.preventDefault()}
          // Escape closes it only from inside it: in the grid, Escape leaves a cell's editor. In a
          // field with changed text, Escape first puts the stored text back.
          onEscapeKeyDown={(event) => {
            if (
              !(event.target instanceof Node) ||
              !contentRef.current?.contains(event.target) ||
              (event.target instanceof Element &&
                event.target.closest("[data-dirty]") !== null)
            )
              event.preventDefault();
          }}
          // Alt+ArrowUp / Alt+ArrowDown step the row from anywhere in it; plain arrows only off a
          // field (`rowStepOfKey`). The key is kept (default prevented) only when the row moves.
          onKeyDown={(event) => {
            if (event.defaultPrevented) return;
            const target =
              event.target instanceof Element ? event.target : null;
            const step = rowStepOfKey(
              event,
              target?.closest(FIELD_SELECTOR) != null,
              target?.closest(LIST_SELECTOR) != null,
            );
            const to = step < 0 ? previous : step > 0 ? next : null;
            if (!to) return;
            event.preventDefault();
            // A field writes on blur. Leaving the row unmounts it with no blur, so the typed text
            // is written first (to this row, which the field captured), then the row steps.
            const active = document.activeElement;
            if (
              active instanceof HTMLElement &&
              contentRef.current?.contains(active)
            ) {
              active.blur();
              // The blur left the focus on the page: it goes back to the panel, so the next
              // Alt+Arrow (or plain arrow) still reaches this handler.
              contentRef.current?.focus({ preventScroll: true });
            }
            onRowChange(to);
          }}
          // The panel itself takes the focus, so the arrow keys step rows at once and no button
          // opens its tooltip.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            contentRef.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            // Back on the row's first cell, if the grid still draws it; on a phone, on the row in
            // the list.
            const id = rowId ?? kept?.id;
            const cell = id
              ? ([
                  ...document.querySelectorAll<HTMLElement>(
                    '[data-grid-row][data-grid-col]:not([data-grid-col="select"])',
                  ),
                ].find((c) => c.getAttribute("data-grid-row") === id) ??
                [
                  ...document.querySelectorAll<HTMLElement>(
                    '[data-slot="table-row-list"] button[data-row-id]',
                  ),
                ].find((b) => b.getAttribute("data-row-id") === id) ??
                null)
              : null;
            if (cell) {
              event.preventDefault();
              cell.focus({ preventScroll: true });
            }
          }}
        >
          <div className="flex min-h-12 items-center gap-0.5 px-2 pe-12">
            <IconButton
              data-slot="table-row-previous"
              label={ROW_LABELS.previousRow}
              icon={<ChevronUp />}
              variant="ghost"
              className="max-md:size-11"
              type="button"
              disabled={previous === null}
              onClick={() => previous && onRowChange(previous)}
            />
            <IconButton
              data-slot="table-row-next"
              label={ROW_LABELS.nextRow}
              icon={<ChevronDown />}
              variant="ghost"
              className="max-md:size-11"
              type="button"
              disabled={next === null}
              onClick={() => next && onRowChange(next)}
            />
            {onBack ? (
              <IconButton
                data-slot="table-row-back"
                label={LINK_LABELS.back}
                icon={<ArrowLeft />}
                variant="ghost"
                className="max-md:size-11"
                type="button"
                onClick={onBack}
              />
            ) : null}
            <span className="flex-1" />
            {canEdit && onDelete && row && !outside ? (
              <IconButton
                data-slot="table-row-delete"
                label={deleteRowsLabel(1)}
                icon={<Trash2 />}
                variant="ghost"
                className="max-md:size-11"
                type="button"
                onClick={() => {
                  close();
                  onDelete(row.id);
                }}
              />
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
            <SheetHeader className="gap-1 px-0 pb-3">
              <SheetDescription
                id={descriptionId}
                className="flex items-center gap-1.5 text-[0.8125rem]"
              >
                <Table2 aria-hidden="true" className="size-4 shrink-0" />
                {tableTitle}
              </SheetDescription>
              <SheetTitle
                data-slot="table-row-title"
                className={titled ? "sr-only" : "text-title font-semibold"}
              >
                {rowTitle(row, columns, personName)}
              </SheetTitle>
              {row?.answer ? (
                <p
                  data-slot="table-row-answer"
                  className="text-caption text-muted-foreground"
                >
                  {answerLine(row.answer)}, {changeTime(row.answer.at)}
                </p>
              ) : null}
              {titled && row ? (
                <div data-slot="table-row-name" className="-mx-2">
                  <RowField
                    key={`${row.id}\u0000${titled.key}`}
                    rowId={row.id}
                    column={titled}
                    raw={row.cells[titled.key] ?? null}
                    personName={personName}
                    editing={editing}
                    asTitle
                  />
                </div>
              ) : null}
            </SheetHeader>
            {row ? (
              <dl
                data-slot="table-row-values"
                className="flex flex-col gap-0.5"
              >
                {listed.map((column) => (
                  <div
                    key={column.key}
                    data-column={column.key}
                    className={`grid min-h-9 grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-2 ${rule?.key === column.key ? `-mx-2 rounded-sm px-2 ${tonedPart(rule.tone)}` : ""}`}
                  >
                    <dt className="flex min-w-0 items-center gap-1 text-[0.8125rem] text-muted-foreground">
                      <ColumnLabel column={column} />
                      <LeftOutMark column={column} slot="table-row-left-out" />
                      <FixedMark column={column} />
                    </dt>
                    <dd
                      // A value shown only lines up with the ones in fields.
                      className="min-w-0 break-words text-body [&:not(:has([data-slot=table-row-field]))]:px-[9px] [&:has([role=checkbox])]:px-[9px]"
                    >
                      <div className="flex items-center gap-1">
                        <div className="min-w-0 flex-1">
                          <RowField
                            key={`${row.id}\u0000${column.key}`}
                            rowId={row.id}
                            column={column}
                            raw={row.cells[column.key] ?? null}
                            personName={personName}
                            editing={canEdit && !outside ? editing : undefined}
                          />
                        </div>
                        {onVisit ? (
                          <OpenLinked
                            column={column}
                            raw={row.cells[column.key]}
                            onVisit={onVisit}
                          />
                        ) : null}
                      </div>
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {rowId !== null && onVisit ? (
              <RowLinkedFrom
                key={`${rowId}\u0000${reloads}`}
                tableId={tableId}
                rowId={rowId}
                transport={transport}
                onVisit={onVisit}
              />
            ) : null}
            {rowId !== null ? (
              <RowChanges
                key={`${rowId}\u0000${reloads}\u0000${row?.version ?? 0}`}
                tableId={tableId}
                rowId={rowId}
                columns={columns}
                canEdit={canEdit}
                personName={personName}
                transport={transport}
                onRestore={setRestoring}
              />
            ) : null}
          </div>
          {canEdit ? (
            <div
              data-slot="table-row-foot"
              className="flex border-t border-border px-5 py-3"
            >
              <Button
                type="button"
                variant="secondary"
                data-slot="table-restore-table"
                onClick={() => setMomentOpen(true)}
              >
                <History aria-hidden="true" />
                {ROW_LABELS.restoreTable}
              </Button>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
      {canEdit ? (
        <RestoreDialog
          tableId={tableId}
          target={restoring}
          moment={momentOpen && restoring === null}
          columns={columns}
          rows={rows}
          personName={personName}
          transport={transport}
          onClose={() => {
            setRestoring(null);
            setMomentOpen(false);
          }}
          onRestored={restored}
        />
      ) : null}
    </>
  );
}

type ChangesState =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | {
      readonly status: "ready";
      readonly changes: readonly RowChange[];
      readonly nextBefore: number | null;
      readonly more: "idle" | "loading" | "failed";
    };

/** The row's last changes, newest first, with older ones on request. */
function RowChanges({
  tableId,
  rowId,
  columns,
  canEdit,
  personName,
  transport,
  onRestore,
}: {
  readonly tableId: string;
  readonly rowId: string;
  readonly columns: readonly TableColumn[];
  readonly canEdit: boolean;
  readonly personName: PersonName;
  readonly transport?: TableTransport;
  readonly onRestore: (target: RestoreTarget) => void;
}) {
  const [state, setState] = useState<ChangesState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    fetchRowChanges(tableId, rowId, {
      limit: CHANGES_PAGE,
      signal: controller.signal,
      transport,
    })
      .then((page) => {
        if (controller.signal.aborted) return;
        setState({
          status: "ready",
          changes: page.changes,
          nextBefore: page.nextBefore,
          more: "idle",
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "failed" });
      });
    return () => controller.abort();
  }, [tableId, rowId, transport, attempt]);

  const older = () => {
    if (state.status !== "ready" || state.nextBefore === null) return;
    const before = state.nextBefore;
    setState({ ...state, more: "loading" });
    fetchRowChanges(tableId, rowId, {
      before,
      limit: CHANGES_PAGE,
      transport,
    })
      .then((page) =>
        setState((now) =>
          now.status === "ready"
            ? {
                status: "ready",
                changes: [...now.changes, ...page.changes],
                nextBefore: page.nextBefore,
                more: "idle",
              }
            : now,
        ),
      )
      .catch(() =>
        setState((now) =>
          now.status === "ready" ? { ...now, more: "failed" } : now,
        ),
      );
  };

  return (
    <section
      data-slot="table-row-changes"
      aria-label={ROW_LABELS.changesKept}
      className="mt-6 flex flex-col gap-3 border-t border-border pt-4"
    >
      <h3 className="text-label font-medium">{ROW_LABELS.changes}</h3>
      {state.status === "loading" ? (
        <p
          role="status"
          className="text-caption text-muted-foreground"
          aria-busy="true"
        >
          {ROW_LABELS.loadingChanges}
        </p>
      ) : state.status === "failed" ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-caption text-muted-foreground">
            {ROW_LABELS.changesFailed}
          </p>
          <Button
            size="sm"
            variant="secondary"
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
          >
            {TABLE_LABELS.retry}
          </Button>
        </div>
      ) : state.changes.length === 0 ? (
        <p className="text-caption text-muted-foreground">
          {ROW_LABELS.noChanges}
        </p>
      ) : (
        <>
          <ol className="flex flex-col gap-3">
            {state.changes.map((change) => (
              <ChangeEntry
                key={change.seq}
                change={change}
                rowId={rowId}
                columns={columns}
                canEdit={canEdit}
                personName={personName}
                onRestore={onRestore}
              />
            ))}
          </ol>
          {state.nextBefore !== null ? (
            <div className="flex flex-col items-start gap-1">
              {state.more === "failed" ? (
                <p role="alert" className="text-caption text-muted-foreground">
                  {ROW_LABELS.changesFailed}
                </p>
              ) : null}
              <Button
                size="sm"
                variant="secondary"
                type="button"
                disabled={state.more === "loading"}
                onClick={older}
              >
                {ROW_LABELS.olderChanges}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

/** One change: who, when, how; each cell before and after; the restore offers for an editor. */
function ChangeEntry({
  change,
  rowId,
  columns,
  canEdit,
  personName,
  onRestore,
}: {
  readonly change: RowChange;
  readonly rowId: string;
  readonly columns: readonly TableColumn[];
  readonly canEdit: boolean;
  readonly personName: PersonName;
  readonly onRestore: (target: RestoreTarget) => void;
}) {
  const { who, how } = changeAuthor(change, personName);
  // Before this change: the state right after the change before it. A row made by this change
  // did not exist before it, so it offers nothing.
  const back = change.seq - 1;
  const offers = canEdit && change.kind === "change" && back >= 0;
  const keys = columns.filter(
    (c) =>
      (change.before && Object.hasOwn(change.before, c.key)) ||
      (change.after && Object.hasOwn(change.after, c.key)),
  );
  return (
    <li
      data-slot="table-row-change"
      data-seq={change.seq}
      className="flex flex-col gap-1"
    >
      <div className="flex items-center gap-1">
        <p className="min-w-0 flex-1 text-caption text-muted-foreground">
          <span className="font-medium text-foreground">{who}</span>
          {how ? ` ${how}` : ""}, {changeTime(change.at)}
        </p>
        {offers ? (
          <IconButton
            data-slot="table-restore-row"
            label={ROW_LABELS.restoreRow}
            icon={<RotateCcw />}
            variant="ghost"
            size="icon-sm"
            type="button"
            onClick={() => onRestore({ scope: "row", rowId, seq: back })}
          />
        ) : null}
      </div>
      {change.kind === "add" ? (
        <p className="text-body">{ROW_LABELS.added}</p>
      ) : change.kind === "delete" ? (
        <p className="text-body">{ROW_LABELS.removed}</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {keys.map((column) => {
            const was = valueText(
              column,
              change.before?.[column.key] ?? null,
              personName,
            );
            const now = valueText(
              column,
              change.after?.[column.key] ?? null,
              personName,
            );
            return (
              <li
                key={column.key}
                data-column={column.key}
                className="flex items-center gap-1 text-body"
              >
                <span className="min-w-0 flex-1 break-words">
                  <span className="text-muted-foreground">
                    {column.label}:{" "}
                  </span>
                  <Value text={was} /> {"→"} <Value text={now} />
                </span>
                {offers ? (
                  <IconButton
                    data-slot="table-restore-cell"
                    label={restoreCellLabel(column.label, was)}
                    icon={<Undo2 />}
                    variant="ghost"
                    size="icon-sm"
                    type="button"
                    onClick={() =>
                      onRestore({
                        scope: "cell",
                        rowId,
                        key: column.key,
                        seq: back,
                      })
                    }
                  />
                ) : null}
              </li>
            );
          })}
          {change.moved ? (
            <li className="text-body text-muted-foreground">
              {ROW_LABELS.moved}
            </li>
          ) : null}
        </ul>
      )}
    </li>
  );
}

function Value({ text }: { readonly text: string }) {
  return text === "" ? (
    <span className="text-muted-foreground italic">{ROW_LABELS.empty}</span>
  ) : (
    <span>{`“${text}”`}</span>
  );
}

/** A list on screen keeps the target it was asked for: Restore writes that target, never another. */
type ReviewState =
  | { readonly status: "idle" }
  | { readonly status: "checking" }
  | {
      readonly status: "listed";
      readonly answer: RestoreAnswer;
      readonly target: RestoreTarget;
    }
  | {
      readonly status: "writing";
      readonly answer: RestoreAnswer;
      readonly target: RestoreTarget;
    }
  | { readonly status: "failed"; readonly message: string };

/**
 * The restore window: the list of what changes first (the `dryRun` answer), then "Restore" writes
 * it. For the table at a moment it starts with the moment to go back to.
 */
export function RestoreDialog({
  tableId,
  target,
  moment = false,
  columns,
  rows,
  personName = noNames,
  transport,
  onClose,
  onRestored,
  now = () => new Date(),
}: {
  readonly tableId: string;
  /** The cell or row to restore; null and `moment` false: closed. */
  readonly target: RestoreTarget | null;
  /** The table to a moment: the window asks for the moment first. */
  readonly moment?: boolean;
  readonly columns: readonly TableColumn[];
  /** The loaded rows, to name the rows of the list. */
  readonly rows: readonly TableRow[];
  readonly personName?: PersonName;
  readonly transport?: TableTransport;
  readonly onClose: () => void;
  readonly onRestored: () => void;
  readonly now?: () => Date;
}) {
  const open = target !== null || moment;
  const [state, setState] = useState<ReviewState>({ status: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const [when, setWhen] = useState("");
  // The table's window has two views of the same window: the table at a moment, or one deleted
  // row back. The deleted row picked is kept to name it in the list of what changes.
  const [view, setView] = useState<"moment" | "deleted">("moment");
  const [picked, setPicked] = useState<DeletedRow | null>(null);
  const [deletedReads, setDeletedReads] = useState(0);
  const inputId = useId();
  const hintId = useId();
  const reviewRef = useRef<HTMLDivElement>(null);
  // Each request takes the next number; an answer whose number is no longer the latest (a newer
  // list was asked for, the moment changed, the window closed) is dropped.
  const latest = useRef(0);
  const forget = () => {
    latest.current += 1;
  };

  /**
   * A refused list or restore. For a deleted row: gone from the deleted rows meanwhile (404) reads
   * the list again and says so; someone else's row for a person limited to their own (403) says
   * that in plain words.
   */
  const refuse = useCallback((error: unknown, fromDeleted: boolean) => {
    if (fromDeleted && isTableApiError(error)) {
      if (error.code === "not-found") {
        setState({ status: "idle" });
        setPicked(null);
        setNotice(ROW_LABELS.noLongerDeleted);
        setDeletedReads((n) => n + 1);
        return;
      }
      if (error.code === "forbidden") {
        setState({ status: "failed", message: ROW_LABELS.onlyOwnRows });
        return;
      }
    }
    setState({ status: "failed", message: refusalText(error) });
  }, []);

  const check = useCallback(
    (what: RestoreTarget, fromDeleted = false) => {
      const mine = ++latest.current;
      setState({ status: "checking" });
      restoreRows(tableId, what, { dryRun: true, transport })
        .then((answer) => {
          if (mine === latest.current)
            setState({ status: "listed", answer, target: what });
        })
        .catch((error: unknown) => {
          if (mine === latest.current) refuse(error, fromDeleted);
        });
    },
    [tableId, transport, refuse],
  );

  // A cell or a row: the list is asked for as the window opens. Closing drops any answer still due.
  useEffect(() => {
    setNotice(null);
    setView("moment");
    setPicked(null);
    if (target !== null) check(target);
    else {
      forget();
      setState({ status: "idle" });
      if (moment) setWhen(localInput(now()));
    }
    // `now` is read when the window opens only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, moment, check]);

  // A deleted row's list shows under the deleted rows: brought into view (no smooth scroll).
  const listedDeleted = view === "deleted" && state.status === "listed";
  useEffect(() => {
    if (listedDeleted)
      reviewRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [listedDeleted]);

  const writing = state.status === "writing";
  const switchView = (next: string) => {
    if (writing || (next !== "moment" && next !== "deleted")) return;
    forget();
    setView(next);
    setPicked(null);
    setNotice(null);
    setState({ status: "idle" });
  };
  const restoreDeleted = (row: DeletedRow) => {
    setNotice(null);
    setPicked(row);
    // Back to the state right before the delete: the row as it was.
    check({ scope: "row", rowId: row.rowId, seq: row.seq - 1 }, true);
  };
  const deletedFailed = (message: string) =>
    setState((now) =>
      now.status === "writing" ? now : { status: "failed", message },
    );

  const chosen = when === "" ? null : new Date(when);
  const problem = moment && chosen ? momentProblem(chosen, now()) : null;
  const showChanges = () => {
    if (!chosen) return;
    if (momentProblem(chosen, now()) !== null) return;
    setNotice(null);
    check({ scope: "table", at: chosen.toISOString() });
  };

  const write = () => {
    if (state.status !== "listed") return;
    // The list on screen and the target it was made for, never a later request's.
    const { answer, target: shown } = state;
    const fromDeleted = moment && target === null && view === "deleted";
    const mine = ++latest.current;
    setState({ status: "writing", answer, target: shown });
    restoreRows(tableId, shown, {
      dryRun: false,
      basedOn: answer.basedOn,
      transport,
    })
      .then(() => {
        toast(ROW_LABELS.restored);
        onClose();
        onRestored();
      })
      .catch((error: unknown) => {
        if (mine !== latest.current) return;
        if (isTableApiError(error) && error.code === "cell-changed") {
          // The table changed since the list was made: the list again, never a blind write.
          setNotice(ROW_LABELS.changedSince);
          check(shown, fromDeleted);
          return;
        }
        refuse(error, fromDeleted);
      });
  };

  const answer =
    state.status === "listed" || state.status === "writing"
      ? state.answer
      : null;
  const title = !moment
    ? ROW_LABELS.restoreTitle
    : view === "deleted"
      ? ROW_LABELS.restoreDeletedTitle
      : ROW_LABELS.restoreTableTitle;
  // The picked deleted row is not among the loaded rows: it names its own entry in the list.
  const named = useMemo(
    () =>
      picked
        ? [...rows, { id: picked.rowId, version: 0, cells: picked.cells }]
        : rows,
    [rows, picked],
  );
  const momentForm = (
    <form
      data-slot="table-restore-moment"
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        showChanges();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={inputId}>{ROW_LABELS.moment}</Label>
        <Input
          id={inputId}
          name="moment"
          type="datetime-local"
          step={1}
          value={when}
          disabled={writing}
          min={localInput(new Date(now().getTime() - RESTORE_DAYS * DAY_MS))}
          max={localInput(now())}
          aria-invalid={problem !== null || undefined}
          aria-describedby={hintId}
          onChange={(event) => {
            forget();
            setWhen(event.target.value);
            setState({ status: "idle" });
          }}
        />
      </div>
      <Button
        type="submit"
        variant="secondary"
        disabled={chosen === null || problem !== null || writing}
      >
        {ROW_LABELS.showChanges}
      </Button>
      <p
        id={hintId}
        className="w-full text-caption text-muted-foreground"
        {...(problem ? { role: "alert" } : {})}
      >
        {problem ?? ROW_LABELS.momentHint}
      </p>
    </form>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent data-slot="table-restore" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{ROW_LABELS.whatChanges}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex max-h-[60dvh] flex-col gap-3 overflow-y-auto">
          {moment ? (
            <Tabs
              value={view}
              onValueChange={switchView}
              className="flex flex-col gap-3"
            >
              <TabsList
                aria-label={ROW_LABELS.restoreViews}
                className="self-start"
              >
                <TabsTrigger value="moment" disabled={writing}>
                  {ROW_LABELS.momentTab}
                </TabsTrigger>
                <TabsTrigger value="deleted" disabled={writing}>
                  {ROW_LABELS.deletedTab}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="moment" className="mt-0">
                {momentForm}
              </TabsContent>
              <TabsContent value="deleted" className="mt-0">
                <DeletedRows
                  key={deletedReads}
                  tableId={tableId}
                  columns={columns}
                  personName={personName}
                  transport={transport}
                  busy={writing}
                  picked={picked?.rowId ?? null}
                  onRestore={restoreDeleted}
                  onFailed={deletedFailed}
                />
              </TabsContent>
            </Tabs>
          ) : null}
          <div ref={reviewRef} className="flex flex-col gap-3 empty:hidden">
            {notice ? (
              <p role="status" className="text-caption text-muted-foreground">
                {notice}
              </p>
            ) : null}
            {state.status === "checking" ? (
              <p
                role="status"
                aria-busy="true"
                className="text-caption text-muted-foreground"
              >
                {ROW_LABELS.checking}
              </p>
            ) : null}
            {state.status === "failed" ? (
              <p
                role="alert"
                data-slot="table-restore-failed"
                className="text-body"
              >
                {state.message}
              </p>
            ) : null}
            {answer ? (
              <RestoreList
                answer={answer}
                columns={columns}
                rows={named}
                personName={personName}
              />
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            {ROW_LABELS.cancel}
          </Button>
          {answer && answer.rows.length > 0 ? (
            <Button
              type="button"
              data-slot="table-restore-confirm"
              disabled={writing}
              aria-busy={writing || undefined}
              onClick={write}
            >
              {writing ? ROW_LABELS.restoring : ROW_LABELS.restore}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type DeletedState =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | {
      readonly status: "ready";
      readonly rows: readonly DeletedRow[];
      readonly nextBefore: number | null;
      readonly more: "idle" | "loading";
    };

/**
 * The rows deleted in the last 90 days, newest delete first: each row's name, who deleted it and
 * when, and its restore offer; older ones on request. A list that cannot be read says so in the
 * window's own error place.
 */
function DeletedRows({
  tableId,
  columns,
  personName,
  transport,
  busy,
  picked,
  onRestore,
  onFailed,
}: {
  readonly tableId: string;
  readonly columns: readonly TableColumn[];
  readonly personName: PersonName;
  readonly transport?: TableTransport;
  /** A restore is being written: nothing else can be picked. */
  readonly busy: boolean;
  /** The row whose list of what changes is shown. */
  readonly picked: string | null;
  readonly onRestore: (row: DeletedRow) => void;
  readonly onFailed: (message: string) => void;
}) {
  const [state, setState] = useState<DeletedState>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    listDeletedRows(tableId, {
      limit: DELETED_PAGE,
      signal: controller.signal,
      transport,
    })
      .then((page) => {
        if (controller.signal.aborted) return;
        setState({
          status: "ready",
          rows: page.rows,
          nextBefore: page.nextBefore,
          more: "idle",
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setState({ status: "failed" });
        onFailed(ROW_LABELS.deletedFailed);
      });
    return () => controller.abort();
    // `onFailed` only reports; the list is read once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableId, transport]);

  const older = () => {
    if (state.status !== "ready" || state.nextBefore === null) return;
    const before = state.nextBefore;
    setState({ ...state, more: "loading" });
    listDeletedRows(tableId, { before, limit: DELETED_PAGE, transport })
      .then((page) =>
        setState((now) =>
          now.status === "ready"
            ? {
                status: "ready",
                // A row deleted again since the first page is listed once.
                rows: [
                  ...now.rows,
                  ...page.rows.filter(
                    (r) => !now.rows.some((s) => s.rowId === r.rowId),
                  ),
                ],
                nextBefore: page.nextBefore,
                more: "idle",
              }
            : now,
        ),
      )
      .catch(() => {
        setState((now) =>
          now.status === "ready" ? { ...now, more: "idle" } : now,
        );
        onFailed(ROW_LABELS.deletedFailed);
      });
  };

  if (state.status === "loading")
    return (
      <p
        role="status"
        aria-busy="true"
        className="text-caption text-muted-foreground"
      >
        {ROW_LABELS.loadingDeleted}
      </p>
    );
  if (state.status === "failed") return null;
  if (state.rows.length === 0)
    return (
      <p
        data-slot="table-deleted-empty"
        className="text-body text-muted-foreground"
      >
        {ROW_LABELS.noDeletedRows}
      </p>
    );
  return (
    <section
      data-slot="table-deleted-rows"
      aria-label={ROW_LABELS.deletedRowsKept}
      className="flex flex-col gap-3"
    >
      <ul className="flex flex-col gap-2">
        {state.rows.map((row) => {
          const name = rowTitle(
            { id: row.rowId, version: 0, cells: row.cells },
            columns,
            personName,
          );
          const { who, how } = changeAuthor(row, personName);
          return (
            <li
              key={row.rowId}
              data-slot="table-deleted-row"
              data-row={row.rowId}
              data-picked={picked === row.rowId || undefined}
              className="flex items-center gap-1"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-label font-medium">{name}</p>
                <p className="text-caption text-muted-foreground">
                  <span className="font-medium text-foreground">{who}</span>
                  {how ? ` ${how}` : ""}, {changeTime(row.at)}
                </p>
              </div>
              <IconButton
                data-slot="table-restore-deleted"
                label={restoreDeletedLabel(name)}
                icon={<RotateCcw />}
                variant="ghost"
                size="icon-sm"
                type="button"
                disabled={busy}
                onClick={() => onRestore(row)}
              />
            </li>
          );
        })}
      </ul>
      {state.nextBefore !== null ? (
        <Button
          size="sm"
          variant="secondary"
          type="button"
          className="self-start"
          disabled={busy || state.more === "loading"}
          onClick={older}
        >
          {ROW_LABELS.loadMore}
        </Button>
      ) : null}
    </section>
  );
}

/** What a refused restore says: the server's own words, or that nothing was restored. */
function refusalText(error: unknown): string {
  if (!isTableApiError(error) || error.message === "")
    return ROW_LABELS.restoreFailed;
  const said = /[.!?]$/.test(error.message)
    ? error.message
    : `${error.message}.`;
  return /Nothing was saved\.$/.test(said)
    ? said
    : `${said} ${ROW_LABELS.restoreFailed}`;
}

/** The list of what a restore changes, row by row: each cell now and then. */
function RestoreList({
  answer,
  columns,
  rows,
  personName,
}: {
  readonly answer: RestoreAnswer;
  readonly columns: readonly TableColumn[];
  readonly rows: readonly TableRow[];
  readonly personName: PersonName;
}) {
  const byKey = useMemo(
    () => new Map(columns.map((c) => [c.key, c])),
    [columns],
  );
  if (answer.rows.length === 0)
    return (
      <p data-slot="table-restore-nothing" className="text-body">
        {ROW_LABELS.nothingChanges}
      </p>
    );
  const first = columns[0];
  const nameOf = (entry: RestoreAnswer["rows"][number]) => {
    const loaded = rows.find((r) => r.id === entry.rowId) ?? null;
    if (loaded) return rowTitle(loaded, columns, personName);
    const cell = first ? entry.cells[first.key] : undefined;
    const text = cell
      ? valueText(first, cell.then ?? cell.now, personName)
      : "";
    return text || ROW_LABELS.untitledRow;
  };
  const shown = answer.rows.slice(0, LIST_SHOWN);
  return (
    <>
      <ul data-slot="table-restore-list" className="flex flex-col gap-3">
        {shown.map((entry) => (
          <li
            key={entry.rowId}
            data-row={entry.rowId}
            data-action={entry.action}
            className="flex flex-col gap-0.5"
          >
            <p className="text-label font-medium">{nameOf(entry)}</p>
            {entry.action === "add" ? (
              <p className="text-body">{ROW_LABELS.rowComesBack}</p>
            ) : entry.action === "delete" ? (
              <p className="text-body">{ROW_LABELS.rowGoes}</p>
            ) : null}
            {entry.action === "change"
              ? Object.entries(entry.cells).map(([key, pair]) => {
                  const column = byKey.get(key);
                  return (
                    <p key={key} data-column={key} className="text-body">
                      <span className="text-muted-foreground">
                        {column?.label ?? key}:{" "}
                      </span>
                      <Value text={valueText(column, pair.now, personName)} />{" "}
                      {"→"}{" "}
                      <Value text={valueText(column, pair.then, personName)} />
                    </p>
                  );
                })
              : null}
            {entry.moved ? (
              <p className="text-body text-muted-foreground">
                {ROW_LABELS.rowMovesBack}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {answer.rows.length > shown.length ? (
        <p className="text-caption text-muted-foreground">
          {moreRowsLabel(answer.rows.length - shown.length)}
        </p>
      ) : null}
    </>
  );
}
