/**
 * DG-585: the editable grid and everything around it: the keyboard gestures the library does not
 * name (Ctrl+Z and Ctrl+Y are the person's own history, not the library's), the writes, the ticked
 * rows and their bar, and the new-row line.
 *
 * What the library (`@elabs-ai/components-data` 6.0.0) does: selecting and ranges, typing,
 * Enter, F2, Tab, arrows, Escape, the editors, paste of a grid of cells, one value filling a
 * selected range, Delete, Ctrl+D, and the sum of a selected range in its status bar. Everything
 * it changes arrives here as one batch (`onCellEdit`), which this module writes through the rows
 * API under each row's version. Left out because 6.0.0 lacks it (the library adds it later): a
 * draggable fill handle. The row grip (6.1.0, `enableRowReorder`) cannot run under the library's
 * virtualization, so a list whose rows can be moved (at most 80, `table-row-move.ts`) is drawn in
 * full and every other list stays virtualized.
 *
 * A choice or person cell opens the grid's own picker (`table-cell-picker.tsx`): typing a
 * character, Enter, F2 and a double-click on such a cell are caught here in the capture phase,
 * before the library would open its text editor. The pick goes through `onCellEdit`, the same
 * batch a typed value makes: one write, one entry in the person's own history, spread to ticked
 * rows. Paste, Delete and Ctrl+D on those cells stay the library's. A word picked in a choice cell
 * that lies inside a selected range of several cells goes, as that one batch, into every cell of
 * that column in the range (pick once for a range); the range then wins over the ticked rows.
 *
 * Also caught here (DG-585): Shift+Enter on a row makes an empty row right below it; Duplicate in
 * the ticked bar copies each ticked row right below it; a paste that has values for no column
 * (past the last drawn one, or onto a computed column) says how many; and a cell's context menu
 * offers "Show only" its value.
 */
import {
  DataGrid,
  parseTsv,
  type DataTableCellChange,
  type RowSelectionState,
} from "@elabs-ai/components-data";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  IconButton,
  LocaleProvider,
  toast,
  useLocale,
} from "@elabs-ai/components-ui";
import { Plus, Trash2 } from "lucide-react";
import { AddColumnButton } from "./table-add-column";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { managedErrorMessage } from "../client";
import {
  TABLE_LABELS,
  conflictMessage,
  forbiddenMessage,
  groupHeading,
  noColumnMessage,
  noGroupLabel,
  ownChangeMessage,
  rangePickMessage,
  rowConflictMessage,
  ROW_MOVE_LABELS,
  rowsAddedBeforeRefusal,
  rowsDuplicated,
  showOnlyFull as showOnlyFullWords,
  deleteRowsLabel,
  rowsDeleted,
  DELETE_ROWS_ASK,
  showOnlyLabel,
  tickedLabel,
} from "./labels";
import {
  gridColumns,
  isEditableColumn,
  isPickerColumn,
  pickerSeed,
  type PersonName,
} from "./table-cell-editors";
import { TableCellPicker, type PickerOutcome } from "./table-cell-picker";
import { offerFor, withConnectMark } from "./table-connect";
import { drawnColumn, isShownFrom } from "./table-links";
import { rowTitle, withOpenButton } from "./table-row-panel";
import type { ColumnMenuItem } from "./table-column-card";
import { columnMenuEntries } from "./table-column-menu";
import { internalMenuItem, withInternalMark } from "./table-column-internal";
import {
  DEFAULT_ROW_HEIGHT,
  buildHeadings,
  collapsedFrom,
  expandedRecord,
  groupValue,
  type ViewFilter,
  type ViewSort,
} from "./table-view-state";
import {
  createRows,
  deleteRows,
  fetchRowsByIds,
  isTableApiError,
  patchRows,
  refuseOffline,
  searchTablePeople,
  tableTransport,
  undeleteRows,
  type ConflictRow,
  type TableColumn,
  type TableOffer,
  type TablePerson,
  type TableRow,
  type TableTransport,
} from "./table-client";
import {
  batchMessage,
  MAX_ROWS_PER_REQUEST,
  cellFits,
  parseCellText,
  pasteOverflow,
  pasteWithoutColumn,
  type PasteOverflow,
  storedCell,
  type BatchKind,
} from "./table-paste";
import { withTotal } from "./table-totals";
import { withCellTone, type ColourOf } from "./table-colour";
import { NO_HELD, placeCells, type HeldCells } from "./table-row-hold";
import {
  cellsOfSelection,
  copiedCells,
  drawnRowIds,
  filterToValue,
  positionBelow,
  rangePick,
  selectsMany,
  type GridRange,
  type RangePick,
} from "./table-grid-actions";
import {
  createUndoHome,
  nextHome,
  openUndoHome,
  type TableBeside,
  type UndoHome,
} from "./table-undo-home";
import {
  entryOf,
  groupOf,
  remapEntry,
  reverseEdits,
  type UndoEntry,
  type UndoRow,
} from "./table-undo";
import {
  deleteInChunks,
  deletedRows,
  filterDefaults,
  needsDeleteAsk,
  placeOf,
  placeRows,
  rowsForMenu,
  withDefaults,
  type RowPlace,
} from "./table-row-delete";
import {
  createInChunks,
  createWriteQueue,
  sameCell,
  settleOutcome,
  showEdits,
  spreadToTicked,
  writeEdits,
  type CellEdit,
  type SavingPhase,
  type WriteOutcome,
} from "./table-writes";
import {
  aboveOf,
  moveKeyStep,
  moveOf,
  moveRefusalMessage,
  placeAfter,
  rowMoveWords,
  stepOf,
} from "./table-row-move";
import {
  arrangedKeys,
  arrangeProps,
  personOrder,
  columnSizeFor,
  defaultWidth,
  NO_ORDER,
  NO_WIDTHS,
  RESIZE_GRIP_CLASS,
  shownInOrder,
  type ColumnWidths,
} from "./table-grid-arrange";
import {
  formulaReread,
  mergeReread,
  type WrittenCell,
} from "./table-formula-reread";
import { clashOf, useCellClashes } from "./table-clash";
import {
  undeleteAndRead,
  undoRefusedWords,
  undoRowDelete,
  undoWords,
  type BackRow,
  type RowDeleteUndo,
} from "./table-undelete";

export interface TableEditingOptions {
  readonly tableId: string;
  readonly columns: readonly TableColumn[];
  readonly rows: readonly TableRow[];
  readonly setRows: (rows: readonly TableRow[]) => void;
  readonly canEdit: boolean;
  readonly onSaving: (phase: SavingPhase) => void;
  /** The server's row count moved by this much (a row made or taken back). */
  readonly onRowCount?: (delta: number) => void;
  readonly transport?: TableTransport;
  /** Says a subject id as a name; absent or null reads "someone else". */
  readonly nameOf?: (actor: string) => string | null;
  /** The signed-in person's subject id: their own change made elsewhere is said as theirs. */
  readonly me?: string | null;
  readonly notify?: (message: string, undo?: () => void) => void;
  /**
   * The person's own column order (`table-grid-arrange.ts`): a paste's rows past the last one and
   * the paste's anchor follow the columns as the grid draws them, not as they were authored.
   */
  readonly order?: readonly string[];
  /**
   * DG-585: the view's conditions as the person sees them. A row added by typing, a paste or
   * Shift+Enter takes the value of each "is" condition on a text or choice column, so it stays in
   * view (`filterDefaults`).
   */
  readonly filters?: readonly ViewFilter[];
  /** DG-589: shows rows changed by other people; without it `setRows` takes them. */
  readonly setLiveRows?: (rows: readonly TableRow[]) => void;
  /** DG-589: cells of this page landed, with each written row's new version. */
  readonly onLanded?: (
    cells: readonly CellEdit[],
    versions: ReadonlyMap<string, number>,
  ) => void;
  /** DG-589: who last changed a cell while this page was open, when someone did. */
  readonly authorOf?: (rowId: string, key: string) => string | null | undefined;
  /**
   * DG-587: the tables that belong together with this one, by id and name. Undo and redo then reach
   * across them; without it they stay within this table.
   */
  readonly beside?: () => readonly TableBeside[];
  /** A table that is not on the page: its history, and its name for the message (`UndoBeside`). */
  readonly away?: { readonly home: UndoHome; readonly title: string };
}

/** One undo or redo in a table beside the open one, under way. */
export interface AwayStep {
  readonly id: number;
  readonly home: UndoHome;
  readonly title: string;
  readonly entry: UndoEntry;
  readonly direction: "undo" | "redo";
}

/** A made row as its undo entry keeps it: with its place, so a redo puts it back there. */
const undoRow = (row: TableRow, place: RowPlace | undefined) => ({
  rowId: row.id,
  cells: row.cells,
  ...(place?.position ? { position: place.position } : {}),
  ...(place?.after ? { after: place.after } : {}),
  ...(place?.first ? { first: true } : {}),
});

const defaultNotify = (message: string, undo?: () => void) =>
  toast(
    message,
    undo ? { action: { label: TABLE_LABELS.undo, onClick: undo } } : undefined,
  );

/** Runs `fn` once the next frame is drawn (soon after, where there are no frames). */
const afterPaint = (fn: () => void) => {
  if (typeof requestAnimationFrame === "function")
    requestAnimationFrame(() => fn());
  else setTimeout(fn, 0);
};

/** Puts the focus on the grid's cell of this row and column, when it is drawn. */
function focusCell(
  root: HTMLElement | null,
  rowId: string,
  columnId: string,
): void {
  const cell = [
    ...(root?.querySelectorAll<HTMLElement>("[data-grid-row][data-grid-col]") ??
      []),
  ].find(
    (el) =>
      el.getAttribute("data-grid-row") === rowId &&
      el.getAttribute("data-grid-col") === columnId,
  );
  if (cell && document.activeElement !== cell) cell.focus();
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  Boolean(target.closest("input, textarea, select, [contenteditable='true']"));

/** Half a pixel: below a scroll's real step, above the sub-pixel rounding a layout pass can give. */
const PICKER_CELL_MOVED_PX = 0.5;

/** The words a finished write says: the gesture's own, then what stayed or was refused. */
export function outcomeMessages(
  outcome: WriteOutcome,
  columns: readonly TableColumn[],
  gesture: BatchKind,
  nameOf: (actor: string) => string | null = () => null,
  extra: { readonly cells: number; readonly marked: number } | null = null,
  me: string | null = null,
): string[] {
  const said: string[] = [];
  const type = new Map(columns.map((c) => [c.key, c]));
  const marked = outcome.applied.filter((e) => {
    const c = type.get(e.key);
    return c !== undefined && !cellFits(c, e.value);
  }).length;
  const gestureMessage = batchMessage(
    gesture,
    outcome.applied.length + (extra?.cells ?? 0),
    marked + (extra?.marked ?? 0),
  );
  if (gestureMessage) said.push(gestureMessage);
  const byAuthor = new Map<string | null, number>();
  for (const c of outcome.conflicts)
    byAuthor.set(c.author, (byAuthor.get(c.author) ?? 0) + 1);
  for (const [author, count] of byAuthor)
    said.push(
      author !== null && author === me
        ? ownChangeMessage(count, "cell")
        : conflictMessage(count, author === null ? null : nameOf(author)),
    );
  if (outcome.forbidden.length > 0)
    said.push(forbiddenMessage(outcome.forbidden.length));
  if (outcome.gone.length > 0) said.push(TABLE_LABELS.rowGone);
  if (outcome.error) said.push(managedErrorMessage(outcome.error));
  return said;
}

/**
 * What a key does to the person's history or to the next batch the grid hands over: Ctrl/Cmd+Z
 * undoes, Ctrl/Cmd+Y or Shift+Z redoes, Ctrl+D is a fill, Delete, Backspace and Ctrl+X clear; null
 * for any other key (the grid's own typing, arrows, Tab, Enter and Escape are the library's). With
 * Alt, Delete and Backspace are not a clear: the grid clears only without Alt.
 */
export function gestureOfKey(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey?: boolean;
}): "undo" | "redo" | "fill" | "clear" | null {
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (mod && key === "z") return event.shiftKey ? "redo" : "undo";
  if (mod && key === "y") return "redo";
  if (mod && key === "d") return "fill";
  if (mod && key === "x") return "clear";
  if (
    !mod &&
    !event.altKey &&
    (event.key === "Delete" || event.key === "Backspace")
  )
    return "clear";
  return null;
}

/**
 * DG-585 (gap G3): what an undo or redo key does in the new-row line. While the line is empty,
 * Ctrl/Cmd+Z runs the person's undo and Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y their redo, the same steps
 * those keys take in a grid cell; null while the line holds any text (spaces too), so the field
 * keeps its own undo of the typing.
 */
export function newRowUndoKey(
  event: Parameters<typeof gestureOfKey>[0],
  lineEmpty: boolean,
): "undo" | "redo" | null {
  if (!lineEmpty) return null;
  const action = gestureOfKey(event);
  return action === "undo" || action === "redo" ? action : null;
}

let awayCount = 0;
const NO_ROWS: readonly TableRow[] = [];
const ignore = () => {};

/**
 * DG-587: carries out undo and redo steps in tables beside the open one, one after the other. Each
 * runs through that table's own editing with no rows on the page, so versions, refusals and rows
 * made again behave as they do where the change was made.
 */
export function UndoBeside({
  steps,
  onDone,
  ...page
}: AwayPage & {
  readonly steps: readonly AwayStep[];
  readonly onDone: (id: number) => void;
}) {
  const next = steps[0];
  return next ? (
    <AwayUndo key={next.id} step={next} onDone={onDone} {...page} />
  ) : null;
}

type AwayPage = Pick<
  TableEditingOptions,
  "me" | "onSaving" | "transport" | "notify"
>;

function AwayUndo({
  step,
  onDone,
  ...page
}: AwayPage & {
  readonly step: AwayStep;
  readonly onDone: (id: number) => void;
}) {
  const { reverse } = useTableEditing({
    ...page,
    tableId: step.home.tableId,
    columns: step.home.columns,
    rows: NO_ROWS,
    setRows: ignore,
    canEdit: true,
    away: { home: step.home, title: step.title },
  });
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void reverse(step.entry, step.direction).finally(() => onDone(step.id));
  });
  return null;
}

export function useTableEditing(options: TableEditingOptions) {
  const { tableId, columns, canEdit } = options;
  const transport = options.transport ?? tableTransport();
  const notify = options.notify ?? defaultNotify;
  const nameOf = options.nameOf ?? (() => null);
  const me = options.me ?? null;
  const rowsRef = useRef(options.rows);
  rowsRef.current = options.rows;
  const homeRef = useRef<UndoHome | null>(options.away?.home ?? null);
  if (homeRef.current?.tableId !== tableId)
    homeRef.current = options.beside
      ? openUndoHome(tableId, options.beside())
      : createUndoHome(tableId);
  const home = homeRef.current;
  if (!options.away) home.columns = columns;
  const [awaySteps, setAwaySteps] = useState<readonly AwayStep[]>([]);
  // `written`: the version each row had right after this page last wrote it. Undo and redo write under it,
  // never under a later read: a colleague's change since then is a clash the server refuses, even
  // when a re-read already shows it, and a row that is not loaded now is still found.
  const gesture = useRef<BatchKind>("edit");
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  // Edits typed offline: shown, marked as not saved, sent when the browser is back or with the
  // next edit. Keyed by row and column; the first `previous` is kept so undo goes back to it.
  const pending = useRef(new Map<string, CellEdit>());
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<{ rowId: string; columnId: string } | null>(null);
  // The grid's cell selection as it last reported it: a pick inside a range of several cells
  // writes the whole range's cells of its column (`pickCell`).
  const selection = useRef<readonly GridRange[]>([]);
  // A pick over a range on its way through `onCellEdit`: the cells it left alone, for its message.
  const rangePicked = useRef<RangePick | null>(null);
  const pasteExtra = useRef<PasteOverflow | null>(null);
  const queue = useRef(createWriteQueue(options.onSaving));
  /** DG-585 (row move): per row with a move on its way, the place the server last agreed to. */
  const moving = useRef(
    new Map<
      string,
      { settled: string | null; inFlight: number; refused: boolean }
    >(),
  );
  const optionsRef = useRef(options);
  optionsRef.current = options;
  // `columnList` is for finding a column by key; `drawnKeys` is the column keys in the order the
  // grid draws them (the person's own order), which a paste's anchor follows. The paste itself
  // runs over the grid's `shownList` (`shownInOrder`), handed to `notePaste`.
  const columnList = columns;
  const columnOrder = options.order ?? NO_ORDER;
  const drawnKeys = useMemo(
    () => arrangedKeys(columns, columnOrder),
    [columns, columnOrder],
  );
  // DG-585: the values a new row takes from the view's "is" conditions, so it stays in view.
  const takeView = (cellsList: readonly Record<string, unknown>[]) => {
    const defaults = filterDefaults(optionsRef.current.filters, columnList, me);
    return cellsList.map((cells) => withDefaults(cells, defaults));
  };
  // DG-589: typed values that met someone else's change; the person says which one stays.
  const clash = useCellClashes(rowsRef, (rowId, key) =>
    optionsRef.current.authorOf?.(rowId, key),
  );
  const [deleteAsk, setDeleteAsk] = useState<readonly string[] | null>(null);

  const update = useCallback((next: readonly TableRow[]) => {
    rowsRef.current = next;
    optionsRef.current.setRows(next);
  }, []);

  /**
   * DG-585 (gap G1): after a write batch, the rows whose formula cells it changed are read again
   * (`GET …/rows?ids=`, at most 100 ids a read, up to four reads at once), so a formula cell
   * follows the edit: a write answers only each row's new version. A formula over every row
   * (ALLROWS) re-reads every loaded row the same way. Only the formula cells are laid in, and
   * only from a row at least as new as the loaded one (`mergeReread`), and a written link with
   * what is shown through it (DG-586). Nothing is read when neither changed. A failed re-read says nothing: the cell keeps its old value
   * until the next read.
   */
  const reread = useCallback(
    (written: readonly WrittenCell[]) => {
      const need = formulaReread(columnList, written);
      if (!need) return;
      const ids = need.wholeTable
        ? rowsRef.current.map((r) => r.id)
        : need.rowIds;
      if (ids.length === 0) return;
      void fetchRowsByIds(tableId, ids, { transport })
        .then((page) =>
          update(
            mergeReread(rowsRef.current, page.rows, need.formulas, need.links),
          ),
        )
        .catch(() => undefined);
    },
    [columnList, tableId, transport, update],
  );

  const ticked = useMemo(
    () =>
      new Set(
        Object.entries(rowSelection)
          .filter(([, on]) => on)
          .map(([id]) => id),
      ),
    [rowSelection],
  );

  /** Keeps edits that could not be sent as not saved; the first `previous` stays for undo. */
  const hold = useCallback((edits: readonly CellEdit[]) => {
    for (const edit of edits) {
      const id = `${edit.rowId}:${edit.key}`;
      const held = pending.current.get(id);
      pending.current.set(
        id,
        held ? { ...edit, previous: held.previous } : edit,
      );
    }
    setUnsaved(new Set(pending.current.keys()));
  }, []);
  const sending = useRef(false);
  const sendHeldRef = useRef<() => Promise<void>>(async () => {});

  /**
   * Writes edits, shows them at once, settles on the answer, and returns what landed. `undoing`
   * writes under the versions this page last wrote (an undo or redo), not under what is loaded.
   */
  const perform = useCallback(
    async (edits: readonly CellEdit[], kind: BatchKind, undoing = false) => {
      if (edits.length === 0) return null;
      update(showEdits(rowsRef.current, edits, columnList));
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        // What was typed stays in the cell, marked as not saved; nothing is sent until the
        // browser is back online or the person edits again.
        hold(edits);
        refuseOffline(null, (message) => notify(message));
        return null;
      }
      // Edits held from offline go first, as their own write and their own undo step.
      if (!sending.current && pending.current.size > 0)
        await sendHeldRef.current();
      const outcome = await queue.current.run(async () => {
        const index = new Map(rowsRef.current.map((r) => [r.id, r]));
        const done = await writeEdits({
          edits,
          rowOf: (id) => {
            const version = undoing ? home.written.get(id) : undefined;
            return version === undefined ? index.get(id) : { version };
          },
          send: (rows) => patchRows(tableId, rows, transport),
        });
        // Recorded inside the job: the queue starts the next write before this caller resumes,
        // and a second quick undo (deleting the row this write changed) reads these versions.
        for (const [id, version] of done.versions)
          home.written.set(id, version);
        optionsRef.current.onLanded?.(done.applied, done.versions);
        return done;
      });
      if (
        isTableApiError(outcome.error) &&
        outcome.error.code === "network" &&
        outcome.failed.length > 0
      ) {
        // The connection dropped while the browser still said it was online: same as offline.
        // What was typed stays in the cell, marked as not saved, and is sent when the browser
        // is back online or the person edits again.
        const lost = outcome.failed;
        const settled = { ...outcome, failed: [] };
        update(
          showEdits(settleOutcome(rowsRef.current, settled), lost, columnList),
        );
        hold(lost);
        refuseOffline(null, (message) => notify(message));
        reread(settled.applied);
        return { outcome: settled, kind };
      }
      update(settleOutcome(rowsRef.current, outcome));
      reread(outcome.applied);
      // DG-589: one typed value that met someone else's is asked about, not only said.
      const met = undoing || kind !== "edit" ? null : clashOf(edits, outcome);
      if (met && met.author !== me) {
        clash.ask(met);
        return { outcome: { ...outcome, conflicts: [] }, kind };
      }
      return { outcome, kind };
    },
    [
      clash,
      columnList,
      hold,
      home,
      me,
      notify,
      reread,
      tableId,
      transport,
      update,
    ],
  );

  // The held edits go as one write of their own with their own undo entry. `writeEdits` does not
  // throw (a refused or failed send comes back in the outcome); a throw from anywhere else, and
  // edits the send could not deliver, are held again with their not-saved mark.
  sendHeldRef.current = async () => {
    const held = [...pending.current.values()];
    if (held.length === 0 || sending.current) return;
    pending.current = new Map();
    setUnsaved(new Set());
    sending.current = true;
    try {
      const result = await perform(held, "edit");
      if (!result) return;
      const entry = entryOf(result.outcome.applied);
      if (entry) home.stack.record(entry);
      if (result.outcome.failed.length > 0) {
        update(showEdits(rowsRef.current, result.outcome.failed, columnList));
        hold(result.outcome.failed);
      }
      for (const m of outcomeMessages(
        result.outcome,
        columnList,
        "edit",
        nameOf,
        null,
        me,
      ))
        notify(m);
    } catch (error) {
      update(showEdits(rowsRef.current, held, columnList));
      hold(held);
      notify(managedErrorMessage(error));
    } finally {
      sending.current = false;
    }
  };

  /**
   * DG-585 (row move): puts `rowId` right after the row `after` (null: first) in the table's own
   * order at once, and writes it as one change (`after`, under the row's version; `undoing` uses
   * the version this page last wrote, as an undo of cells does). Refused, the row goes back right
   * after the row it followed and the refusal is said. Resolves to whether the move landed.
   *
   * Review F1: the version is read, and the answer settled, inside the queued job, as `writeEdits`'
   * `rowOf` does: a move or a cell edit of the same row queued before this one has written its
   * version by then, so two quick moves both land; every queued move is sent (`after` names a
   * place, not a step). Round 2: each row with a move on its way keeps the place the server last
   * agreed to (`settled`: where the row stood before its first move in flight, then each landed
   * move's `after`). A refusal puts the row back there, and the row's moves still queued behind it
   * go unsent (they were made under the version that was refused) and leave it where it is.
   * Review N1: the refusal also ends the row's entry, so a move made after it (seen by the person
   * where the row went back to) starts afresh and is sent.
   */
  async function sendMove(
    rowId: string,
    after: string | null,
    undoing: boolean,
  ): Promise<boolean> {
    if (
      !rowsRef.current.some((r) => r.id === rowId) &&
      !(undoing && home.written.has(rowId))
    ) {
      notify(TABLE_LABELS.rowGone);
      return false;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      notify(ROW_MOVE_LABELS.offline);
      return false;
    }
    let track = moving.current.get(rowId);
    if (!track) {
      track = {
        settled: aboveOf(rowsRef.current, rowId) ?? null,
        inFlight: 0,
        refused: false,
      };
      moving.current.set(rowId, track);
    }
    const mine = track;
    update(placeAfter(rowsRef.current, rowId, after));
    const putBack = () => {
      if (rowsRef.current.some((r) => r.id === rowId))
        update(placeAfter(rowsRef.current, rowId, mine.settled));
    };
    // The job answers `error` when the move did not land, so the footer is left idle, not Saved.
    // Review N2: counted in flight right where the job is queued and its `finally` attached.
    mine.inFlight += 1;
    const result = await queue.current
      .run(async () => {
        if (mine.refused) return { landed: false, error: "refused-before" };
        const row = rowsRef.current.find((r) => r.id === rowId);
        const version =
          (undoing ? home.written.get(rowId) : undefined) ?? row?.version;
        if (version === undefined) {
          notify(TABLE_LABELS.rowGone);
          return { landed: false, error: "gone" };
        }
        try {
          const versions = await patchRows(
            tableId,
            [{ rowId, version, after }],
            transport,
          );
          mine.settled = after;
          const next = versions.get(rowId);
          if (next !== undefined) {
            home.written.set(rowId, next);
            update(
              rowsRef.current.map((r) =>
                r.id === rowId ? { ...r, version: next } : r,
              ),
            );
          }
          return { landed: true, error: null };
        } catch (error) {
          mine.refused = true;
          if (moving.current.get(rowId) === mine) moving.current.delete(rowId);
          putBack();
          notify(moveRefusalMessage(error, nameOf, me));
          return { landed: false, error };
        }
      })
      .finally(() => {
        mine.inFlight -= 1;
        if (mine.inFlight === 0 && moving.current.get(rowId) === mine)
          moving.current.delete(rowId);
      });
    return result.landed;
  }

  const reverseRef = useRef(reverse);
  reverseRef.current = reverse;
  const step = useCallback(async (direction: "undo" | "redo") => {
    const own = homeRef.current as UndoHome;
    const tables = optionsRef.current.beside?.() ?? [];
    const there = nextHome(own, tables, direction);
    const entry =
      direction === "undo" ? there?.stack.takeUndo() : there?.stack.takeRedo();
    if (!there || !entry) {
      (optionsRef.current.notify ?? defaultNotify)(
        direction === "undo"
          ? TABLE_LABELS.nothingToUndo
          : TABLE_LABELS.nothingToRedo,
      );
      return;
    }
    if (there === own) {
      await reverseRef.current(entry, direction);
      return;
    }
    const title = tables.find(({ id }) => id === there.tableId)?.title ?? "";
    const id = ++awayCount;
    setAwaySteps((steps) => [
      ...steps,
      { id, home: there, title, entry, direction },
    ]);
  }, []);
  const undo = useCallback(() => step("undo"), [step]);
  const redo = useCallback(() => step("redo"), [step]);
  const awayDone = useCallback(
    (id: number) => setAwaySteps((steps) => steps.filter((s) => s.id !== id)),
    [],
  );

  /**
   * Reverses or reapplies one part of an entry. `kept` is what the opposite stack keeps (null
   * when nothing landed); `held` means the part was not carried out and stays where it was.
   */
  async function reversePart(
    entry: Exclude<UndoEntry, { kind: "group" }>,
    direction: "undo" | "redo",
  ): Promise<{
    kept: UndoEntry | null;
    held: boolean;
    said: string[];
    failed?: boolean;
    /** Rows made again under new ids: old id to new id (review A2). */
    renamed?: ReadonlyMap<string, string>;
    /** Rows elsewhere that still name a row just deleted (DG-586). */
    linked?: number;
  }> {
    if (entry.kind === "deleted" && direction === "undo")
      return bringBack(entry.rows);
    if (entry.kind === "move") {
      // Undo puts the row back after the row it followed; redo after the row it was moved after.
      const landed = await sendMove(
        entry.rowId,
        direction === "undo" ? entry.from : entry.to,
        true,
      );
      return landed
        ? { kept: entry, held: false, said: [] }
        : { kept: null, held: true, said: [], failed: true };
    }
    if (entry.kind === "deleted") {
      // DG-585: the mirror of made rows. Redo deletes them again under the version this page
      // wrote. What landed is kept as a deleted entry again.
      const part = await reversePart(
        { kind: "rows", rows: entry.rows },
        direction === "undo" ? "redo" : "undo",
      );
      return {
        ...part,
        kept:
          part.kept?.kind === "rows"
            ? { kind: "deleted", rows: part.kept.rows }
            : part.kept,
      };
    }
    if (entry.kind === "rows") {
      if (direction === "undo") {
        // Each row goes under the version this page last wrote: a row someone changed since
        // stays (the server refuses the whole delete and names it), and the rest go once more.
        const versionOf = (id: string) =>
          home.written.get(id) ??
          rowsRef.current.find((r) => r.id === id)?.version;
        // At most 500 rows go per request (DG-585: a long delete or paste goes in several).
        let done: Awaited<ReturnType<typeof deleteInChunks>>;
        try {
          done = await queue.current.run(() =>
            deleteInChunks(
              entry.rows.map((r) => r.rowId),
              versionOf,
              (rows) => deleteRows(tableId, rows, transport),
            ),
          );
        } catch (error) {
          done = { gone: [], stayed: [], linked: 0, error };
        }
        const stayed: ConflictRow[] = done.stayed;
        if (done.error !== null) notify(managedErrorMessage(done.error));
        if (done.error !== null && done.gone.length === 0)
          return { kept: null, held: true, said: [], failed: true };
        const gone = new Set(done.gone);
        for (const id of gone) home.written.delete(id);
        if (gone.size > 0) {
          update(rowsRef.current.filter((r) => !gone.has(r.id)));
          optionsRef.current.onRowCount?.(-gone.size);
        }
        const byAuthor = new Map<string | null, number>();
        for (const r of stayed)
          byAuthor.set(r.updatedBy, (byAuthor.get(r.updatedBy) ?? 0) + 1);
        const said = [...byAuthor].map(([author, count]) =>
          author !== null && author === me
            ? ownChangeMessage(count, "row")
            : rowConflictMessage(
                count,
                author === null ? null : nameOf(author),
              ),
        );
        const left = entry.rows.filter((r) => gone.has(r.rowId));
        return {
          kept: left.length > 0 ? { kind: "rows", rows: left } : null,
          held: false,
          said,
          linked: done.linked,
        };
      }
      const placed = entry.rows.map(placeOf);
      const made = await makeRows(
        entry.rows.map((r) => r.cells),
        placed,
      );
      // DG-585 (review A2): the rows come back under new ids; every entry that names an old id,
      // in both stacks and in the rest of this step, names the new one from now on.
      const renamed = new Map<string, string>();
      (made ?? []).forEach((row, i) => {
        const was = entry.rows[i]?.rowId;
        if (was !== undefined && was !== row.id) renamed.set(was, row.id);
      });
      home.stack.remap(renamed);
      return {
        renamed,
        kept: made
          ? {
              kind: "rows",
              rows: made.map((row, i) => undoRow(row, placed[i])),
            }
          : null,
        held: false,
        said: [],
      };
    }
    const result = await perform(reverseEdits(entry), "edit", true);
    // Offline: the typed value stays; keep the entry where it was.
    if (!result) return { kept: null, held: true, said: [], failed: true };
    return {
      kept: entryOf(result.outcome.applied),
      held: false,
      said: outcomeMessages(
        result.outcome,
        columnList,
        "edit",
        nameOf,
        null,
        me,
      ),
    };
  }

  /**
   * Undo of a delete (tables follow-up "undelete rows by id"): the server brings the same rows back
   * by id, with their places, comments, history and the links other tables hold to them, and the
   * page shows them where they were. When the server refuses for a reason other than rights (a
   * row that cannot come back, a limit, an older server), the rows are made again from their
   * values under new ids, every entry naming an old id is renamed (review A2), and a toast says
   * what did not come back. A rights refusal, or a failure that is not an answer, stays held. A yes
   * whose answer could not be read reads the rows back by id (`undeleteAndRead`), so they show.
   */
  async function bringBack(
    rows: readonly UndoRow[],
  ): ReturnType<typeof reversePart> {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      refuseOffline(null, (message) => notify(message));
      return { kept: null, held: true, said: [], failed: true };
    }
    const subset = (ids: readonly string[]) => {
      const want = new Set(ids);
      return rows.filter((r) => want.has(r.rowId));
    };
    /** The rows that came back by id, in the order asked. */
    const back: UndoRow[] = [];
    let remade: Awaited<ReturnType<typeof reversePart>> | null = null;
    let outcome: RowDeleteUndo;
    try {
      outcome = await undoRowDelete(
        rows.map((r) => r.rowId),
        {
          undelete: async (ids) => {
            // A yes whose answer could not be read: the rows are back, read again by id.
            const answer = new Map(
              (
                await queue.current.run(() =>
                  undeleteAndRead(ids, {
                    undelete: (want) =>
                      undeleteRows(tableId, want, { transport }),
                    reread: async (want) =>
                      (await fetchRowsByIds(tableId, want, { transport })).rows,
                  }),
                )
              ).map((r) => [r.rowId, r]),
            );
            // A row the re-read no longer finds was deleted again since: not shown.
            const asked = subset(ids).filter((r) => answer.has(r.rowId));
            const shown: TableRow[] = asked.map((r) => {
              const row = answer.get(r.rowId) as BackRow;
              const position = row.position ?? r.position;
              return {
                id: r.rowId,
                version: row.version,
                ...(position ? { position } : {}),
                cells: row.cells ?? r.cells,
              };
            });
            for (const row of shown) home.written.set(row.id, row.version);
            update(placeRows(rowsRef.current, shown, asked.map(placeOf)));
            optionsRef.current.onRowCount?.(shown.length);
            // Formula cells are the server's: every column of a row back counts as written.
            reread(
              shown.flatMap((row) =>
                columnList.map((c) => ({ rowId: row.id, key: c.key })),
              ),
            );
            back.push(...asked);
          },
          recreate: async (ids) => {
            remade = await reversePart(
              { kind: "rows", rows: subset(ids) },
              "redo",
            );
            return remade.renamed ?? new Map<string, string>();
          },
        },
      );
    } catch (error) {
      notify(undoRefusedWords(error) ?? managedErrorMessage(error));
      return { kept: null, held: true, said: [], failed: true };
    }
    // Rows someone else brought back are the server's as they are now: shown, never made again.
    const live = outcome.live.filter(
      (id) => !rowsRef.current.some((r) => r.id === id),
    );
    if (live.length > 0)
      void fetchRowsByIds(tableId, live, { transport })
        .then((page) => {
          const fresh = page.rows.filter(
            (r) => !rowsRef.current.some((had) => had.id === r.id),
          );
          if (fresh.length === 0) return;
          update(
            placeRows(
              rowsRef.current,
              fresh,
              fresh.map((r) =>
                placeOf(rows.find((u) => u.rowId === r.id) as UndoRow),
              ),
            ),
          );
          optionsRef.current.onRowCount?.(fresh.length);
        })
        .catch(() => undefined);
    const said = undoWords(outcome);
    const part = remade as Awaited<ReturnType<typeof reversePart>> | null;
    // What redo deletes again: the rows back by id and the rows made anew (never the live ones).
    const kept = [
      ...back,
      ...(part?.kept?.kind === "rows" ? part.kept.rows : []),
    ];
    return {
      ...(part?.renamed ? { renamed: part.renamed } : {}),
      kept: kept.length > 0 ? { kind: "deleted", rows: kept } : null,
      held: false,
      said: [...said, ...(part?.said ?? [])],
    };
  }

  async function reverse(entry: UndoEntry, direction: "undo" | "redo") {
    const keepSame = (e: UndoEntry) =>
      direction === "undo"
        ? home.stack.keepForUndo(e)
        : home.stack.keepForRedo(e);
    const keepOther = (e: UndoEntry) =>
      direction === "undo"
        ? home.stack.keepForRedo(e)
        : home.stack.keepForUndo(e);
    const did =
      direction === "undo" ? TABLE_LABELS.undone : TABLE_LABELS.redone;
    // In a table that is not on the page the message says which one it was.
    const away = optionsRef.current.away;
    const label = away
      ? `${did} in ${away.title || TABLE_LABELS.untitled}`
      : did;
    // A group is one gesture: undo takes its parts newest first, redo oldest first.
    const parts = entry.kind === "group" ? entry.parts : [entry];
    const order = direction === "undo" ? [...parts].reverse() : [...parts];
    let done: UndoEntry[] = [];
    const said: string[] = [];
    let stoppedAt = -1;
    for (let i = 0; i < order.length; i++) {
      const part = await reversePart(
        order[i] as Exclude<UndoEntry, { kind: "group" }>,
        direction,
      );
      // Rows made again under new ids: the parts still to come and those done name them too.
      const renamed = part.renamed;
      if (renamed && renamed.size > 0) {
        for (let j = i + 1; j < order.length; j++)
          order[j] = remapEntry(order[j] as UndoEntry, renamed);
        done = done.map((e) => remapEntry(e, renamed));
      }
      said.push(...part.said);
      if (part.kept) done.push(part.kept);
      if (part.held) {
        stoppedAt = i;
        break;
      }
    }
    if (stoppedAt >= 0) {
      // A refused part, and the parts after it, stay where they were; what was done goes on.
      const rest = order.slice(stoppedAt);
      const back = direction === "undo" ? [...rest].reverse() : rest;
      const left = groupOf(back);
      if (left) keepSame(left);
    }
    const kept = groupOf(direction === "undo" ? [...done].reverse() : done);
    if (kept) keepOther(kept);
    if (stoppedAt >= 0 && done.length === 0) return;
    // Redoing rows alone has always been silent.
    if (entry.kind === "rows" && direction === "redo" && !away) return;
    notify([away && said.length > 0 ? `${label}.` : label, ...said].join(" "));
  }

  /** What the library hands over: one batch from a typed value, a paste, a fill or a clear. */
  const onCellEdit = useCallback(
    (changes: DataTableCellChange[]) => {
      const picked = rangePicked.current;
      rangePicked.current = null;
      if (!canEdit) return;
      const kind = gesture.current;
      gesture.current = "edit";
      const index = new Map(rowsRef.current.map((r) => [r.id, r]));
      const edits: CellEdit[] = [];
      // Cells that already held the value: a pick over a range counts them as set.
      let unchanged = 0;
      for (const change of changes) {
        const row = index.get(change.rowId);
        if (!row) continue;
        const previous = row.cells[change.columnId] ?? null;
        const value =
          change.value === "" || change.value === undefined
            ? null
            : change.value;
        if (sameCell(previous, value)) {
          unchanged += 1;
          continue;
        }
        edits.push({
          rowId: change.rowId,
          key: change.columnId,
          value,
          previous,
        });
      }
      // A pick over a range writes that range only, never the ticked rows too.
      let all = picked ? edits : spreadToTicked(edits, ticked, rowsRef.current);
      // DG-589: the cell shows another value than when the typing started: that one is asked about.
      const over =
        kind === "edit" && !picked && edits.length === 1
          ? clash.typedOver(edits[0] as CellEdit, me)
          : null;
      if (over) {
        clash.ask(over);
        all = all.filter((e) => e.rowId !== over.rowId || e.key !== over.key);
        if (all.length === 0) return;
      }
      const pickedSaid = (set: number) =>
        picked
          ? rangePickMessage(set, picked.notChoice, picked.otherChoice)
          : null;
      const overflow = kind === "paste" ? pasteExtra.current : null;
      pasteExtra.current = null;
      void (async () => {
        const result = await perform(all, kind);
        // The lines of a paste below the last row become rows; the one message counts them too.
        const made = overflow
          ? await makeRows(takeView(overflow.cellsList))
          : null;
        const madeEntry: UndoEntry | null =
          made && made.length > 0
            ? {
                kind: "rows",
                rows: made.map((r) => ({ rowId: r.id, cells: r.cells })),
              }
            : null;
        // Only a complete set of rows is counted in the paste message; a refusal said its own.
        const extra =
          made && overflow && made.length === overflow.cellsList.length
            ? overflow
            : null;
        if (!result) {
          if (madeEntry) home.stack.record(madeEntry);
          // A paste that only made rows still says what it pasted.
          const only = extra
            ? batchMessage("paste", extra.cells, extra.marked)
            : null;
          if (only) notify(only, () => void undo());
          // A pick over a range that changed no cell (each held the word already) still says so.
          const same = all.length === 0 ? pickedSaid(unchanged) : null;
          if (same) notify(same);
          return;
        }
        const entry = entryOf(result.outcome.applied);
        // One gesture, one entry: the cells and the rows the paste made undo together.
        const whole = groupOf([entry, madeEntry]);
        if (whole) home.stack.record(whole);
        const said = outcomeMessages(
          result.outcome,
          columnList,
          kind,
          nameOf,
          extra,
          me,
        );
        // A pick over a range says how many cells it set and how many it left alone first.
        const rangeSaid = pickedSaid(result.outcome.applied.length + unchanged);
        if (rangeSaid) said.unshift(rangeSaid);
        said.forEach((message, i) =>
          notify(
            message,
            i === 0 && (kind !== "edit" || rangeSaid !== null) && whole
              ? () => void undo()
              : undefined,
          ),
        );
      })();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, columnList, perform, ticked],
  );

  /**
   * Called with the text of a paste before the grid takes it: lines that fall below the last
   * loaded row are kept to become rows. When the paste changes no loaded cell the grid hands over
   * no batch, so the rows are made on the next tick. `shown` is the columns as the grid shows
   * them, in its order (the paste runs over those): values no column takes are counted and said
   * (prototype check P8), never dropped in silence.
   */
  const notePaste = useCallback(
    (text: string, shown: readonly TableColumn[] = columnList) => {
      const lost = pasteWithoutColumn(
        text,
        rowsRef.current,
        shown,
        anchor.current,
        isEditableColumn,
      );
      if (lost > 0) setTimeout(() => notify(noColumnMessage(lost)), 0);
      const found = pasteOverflow(
        text,
        rowsRef.current,
        shown,
        anchor.current,
        isEditableColumn,
      );
      pasteExtra.current = found;
      if (!found) return;
      setTimeout(() => {
        if (pasteExtra.current !== found) return;
        pasteExtra.current = null;
        void makeRows(takeView(found.cellsList)).then((made) => {
          if (!made) return;
          home.stack.record({
            kind: "rows",
            rows: made.map((r) => ({ rowId: r.id, cells: r.cells })),
          });
          const message = batchMessage("paste", found.cells, found.marked);
          if (message) notify(message, () => void undo());
        });
      }, 0);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnList],
  );

  /**
   * The selected cell the next paste starts from: the top-left corner of the last range. The whole
   * selection is kept for a pick over a range.
   */
  const onCellSelectionChange = useCallback(
    (ranges: readonly GridRange[]) => {
      selection.current = ranges;
      const last = ranges[ranges.length - 1];
      if (!last) {
        anchor.current = null;
        return;
      }
      const order = rowsRef.current.map((r) => r.id);
      const [first] = [last.anchorRowId, last.focusRowId].sort(
        (a, b) => order.indexOf(a) - order.indexOf(b),
      );
      const keys = drawnKeys;
      const [left] = [last.anchorColumnId, last.focusColumnId].sort(
        (a, b) => keys.indexOf(a) - keys.indexOf(b),
      );
      anchor.current = first && left ? { rowId: first, columnId: left } : null;
    },
    [drawnKeys],
  );

  // Back online: what was typed offline is sent.
  useEffect(() => {
    if (!canEdit || typeof window === "undefined") return;
    const send = () => void sendHeldRef.current();
    window.addEventListener("online", send);
    return () => window.removeEventListener("online", send);
  }, [canEdit]);

  /**
   * Creates rows from cells typed or pasted into the new-row line, or made below a row. `places`
   * (one per row, optional) gives a row its position and the loaded row it is shown right after;
   * a row without one goes after the last row, and is shown at the end.
   */
  async function makeRows(
    cellsList: readonly Record<string, unknown>[],
    places: readonly (RowPlace | undefined)[] = [],
  ): Promise<readonly TableRow[] | null> {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      refuseOffline(null, (message) => notify(message));
      return null;
    }
    try {
      // One request takes at most 500 rows; a longer paste goes in several, one after the other.
      const asked = cellsList.map((cells, i) => {
        const position = places[i]?.position;
        return position ? { cells, position } : { cells };
      });
      const { made, error } = await queue.current.run(() =>
        createInChunks(
          asked,
          (chunk) => createRows(tableId, chunk, transport),
          MAX_ROWS_PER_REQUEST,
        ),
      );
      const type = new Map(columnList.map((c) => [c.key, c]));
      const rows: TableRow[] = made.map((row, i) => ({
        id: row.id,
        version: row.version,
        ...((row.position ?? places[i]?.position)
          ? { position: row.position ?? places[i]?.position }
          : {}),
        cells: Object.fromEntries(
          Object.entries(cellsList[i] ?? {})
            .map(([key, value]) => {
              const c = type.get(key);
              return [key, c ? storedCell(c, value) : value] as const;
            })
            .filter(([, value]) => value !== null),
        ),
      }));
      for (const row of rows) home.written.set(row.id, row.version);
      if (rows.length > 0) {
        // A row with a place is shown right after its row (or at the top); the rest at the end.
        update(placeRows(rowsRef.current, rows, places));
        optionsRef.current.onRowCount?.(rows.length);
        // A new row's formula cells are the server's: every column of it counts as written.
        reread(
          rows.flatMap((row) =>
            columnList.map((c) => ({ rowId: row.id, key: c.key })),
          ),
        );
      }
      // A later chunk was refused: the rows made before it stay, are shown and can be undone.
      if (error !== null)
        notify(
          rows.length > 0
            ? `${rowsAddedBeforeRefusal(rows.length)} ${managedErrorMessage(error)}`
            : managedErrorMessage(error),
        );
      return error !== null && rows.length === 0 ? null : rows;
    } catch (error) {
      notify(managedErrorMessage(error));
      return null;
    }
  }

  /** The new-row line: text for the first text column, or a pasted grid across the columns. */
  const addRowFromText = useCallback(
    async (
      text: string,
      // A board's lane: its value, in every row made.
      given: Readonly<Record<string, unknown>> = {},
    ): Promise<boolean> => {
      const editable = columnList.filter(isEditableColumn);
      const first = columnList.find((c) => c.type === "text") ?? editable[0];
      if (!first || text.trim() === "") return false;
      const grid = parseTsv(text);
      const spread =
        grid.length > 1 || (grid[0]?.length ?? 0) > 1
          ? grid.map((line) =>
              Object.fromEntries(
                editable.flatMap((c, i) =>
                  line[i] !== undefined && line[i].trim() !== ""
                    ? [[c.key, parseCellText(c, line[i], "pasted")]]
                    : [],
                ),
              ),
            )
          : [{ [first.key]: parseCellText(first, text, "typed") }];
      const rows = await makeRows(
        takeView(spread).map((cells) => ({ ...cells, ...given })),
      );
      if (!rows) return false;
      home.stack.record({
        kind: "rows",
        rows: rows.map((r) => ({ rowId: r.id, cells: r.cells })),
      });
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnList],
  );

  /** Where a row made right below `source` goes; none when the server gave the rows no position. */
  const placeBelow = (source: TableRow): RowPlace | undefined => {
    const position = positionBelow(source, rowsRef.current);
    return position === null ? undefined : { position, after: source.id };
  };

  /**
   * DG-585: Shift+Enter on a row makes an empty row right below it, as one step of the person's
   * history. Grouped, the new row takes the group's value so it stays under the same heading.
   * Answers the new row's id (null when none was made).
   */
  const addRowBelow = useCallback(
    async (rowId: string, group: string | null = null) => {
      if (!canEdit) return null;
      const source = rowsRef.current.find((r) => r.id === rowId);
      if (!source) return null;
      const column =
        group === null ? undefined : columnList.find((c) => c.key === group);
      const cells =
        column && isEditableColumn(column) ? copiedCells(source, [column]) : {};
      const place = placeBelow(source);
      const made = await makeRows(takeView([cells]), [place]);
      const row = made?.[0];
      if (!row) return null;
      home.stack.record({ kind: "rows", rows: [undoRow(row, place)] });
      return row.id;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, columnList],
  );

  /**
   * DG-585: Duplicate in the ticked-row bar: a copy of each ticked row (its editable cells) right
   * below it, as one step of the person's history; the toast offers Undo and the ticks clear.
   */
  const duplicateTicked = useCallback(
    async () => {
      if (!canEdit) return;
      const sources = rowsRef.current.filter((r) => ticked.has(r.id));
      if (sources.length === 0) return;
      const places = sources.map(placeBelow);
      const made = await makeRows(
        sources.map((r) => copiedCells(r, columnList)),
        places,
      );
      if (!made || made.length === 0) return;
      home.stack.record({
        kind: "rows",
        rows: made.map((row, i) => undoRow(row, places[i])),
      });
      setRowSelection({});
      notify(rowsDuplicated(made.length), () => void undo());
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, columnList, ticked],
  );

  /**
   * DG-585: deletes rows as one step of the person's history (undo brings the same rows back,
   * `bringBack`). A row someone changed since this page saw it stays, and is said.
   */
  async function deleteNow(ids: readonly string[]) {
    if (!canEdit) return;
    const rows = deletedRows(rowsRef.current, ids, columnList);
    if (rows.length === 0) return;
    const part = await reversePart({ kind: "rows", rows }, "undo");
    // Only the rows that went lose their ticks: a refused delete keeps them ticked (review minor).
    const out = new Set(
      part.kept?.kind === "rows" ? part.kept.rows.map((r) => r.rowId) : [],
    );
    if (out.size > 0)
      setRowSelection((was) =>
        Object.fromEntries(Object.entries(was).filter(([id]) => !out.has(id))),
      );
    if (part.kept?.kind === "rows") {
      home.stack.record({ kind: "deleted", rows: part.kept.rows });
      notify(
        rowsDeleted(part.kept.rows.length, part.linked),
        () => void undo(),
      );
    }
    for (const m of part.said) notify(m);
  }

  return {
    /**
     * DG-585: deletes rows from the ticked-row bar or a cell's menu; above 20 rows it asks once
     * first (`deleteAsk` holds them until the answer).
     */
    deleteRows: (ids: readonly string[]) => {
      if (!canEdit || ids.length === 0) return;
      if (needsDeleteAsk(ids.length)) setDeleteAsk(ids);
      else void deleteNow(ids);
    },
    /** The rows a cell's menu deletes: the ticked rows when its row is ticked, else that row. */
    menuRows: (rowId: string) => rowsForMenu(rowId, ticked),
    deleteAsk,
    answerDelete: (yes: boolean) => {
      const ids = deleteAsk;
      setDeleteAsk(null);
      if (yes && ids) void deleteNow(ids);
    },
    onCellEdit,
    onCellSelectionChange,
    notePaste,
    addRowBelow,
    duplicateTicked,
    unsaved,
    undo,
    redo,
    /** Undo and redo steps in the tables beside this one, for `UndoBeside`. */
    awaySteps,
    awayDone,
    reverse,
    gesture,
    rowSelection,
    setRowSelection,
    ticked,
    addRowFromText,
    /** Sets one column in every ticked row (the bar's offer). */
    setForTicked: (key: string, text: string) => {
      const column = columnList.find((c) => c.key === key);
      if (!column) return;
      const value = parseCellText(column, text, "typed");
      const edits = [...ticked].flatMap((rowId) => {
        const row = rowsRef.current.find((r) => r.id === rowId);
        return row
          ? [{ rowId, key, value, previous: row.cells[key] ?? null }]
          : [];
      });
      void perform(edits, "edit").then((result) => {
        if (!result) return;
        const entry = entryOf(result.outcome.applied);
        if (entry) home.stack.record(entry);
        for (const m of outcomeMessages(
          result.outcome,
          columnList,
          "edit",
          nameOf,
          null,
          me,
        ))
          notify(m);
      });
    },
    /**
     * DG-585 (V10): one cell of one row, as one write and one step of the person's history (a
     * board's card moved to another lane). Never spread to the ticked rows. Null clears.
     */
    setCell: (rowId: string, key: string, value: unknown) => {
      if (!canEdit) return;
      const row = rowsRef.current.find((r) => r.id === rowId);
      const previous = row?.cells[key] ?? null;
      if (!row || sameCell(previous, value)) return;
      void perform([{ rowId, key, value, previous }], "edit").then((result) => {
        if (!result) return;
        const entry = entryOf(result.outcome.applied);
        if (entry) home.stack.record(entry);
        for (const m of outcomeMessages(
          result.outcome,
          columnList,
          "edit",
          nameOf,
          null,
          me,
        ))
          notify(m);
      });
    },
    clearTicks: () => setRowSelection({}),
    /** DG-589: the clash asked about now, and who is asked what. */
    clash,
    /** DG-589: the rows as they are now, with every edit; and other people's changes laid in. */
    rowsNow: () => rowsRef.current,
    layRows: (next: readonly TableRow[]) => {
      rowsRef.current = next;
      (optionsRef.current.setLiveRows ?? optionsRef.current.setRows)(next);
    },
    /** DG-589: whether the row holds an edit that waits for the connection. */
    unsentRow: (rowId: string) =>
      [...pending.current.values()].some((e) => e.rowId === rowId),
    /**
     * DG-585 (row move): moves a row right after the row `after` (null: first), as one write and
     * one step of the person's history. Resolves to whether it landed.
     */
    moveRow: async (rowId: string, after: string | null): Promise<boolean> => {
      if (!canEdit) return false;
      const from = aboveOf(rowsRef.current, rowId);
      if (from === undefined || from === after || after === rowId) return false;
      const landed = await sendMove(rowId, after, false);
      if (landed) home.stack.record({ kind: "move", rowId, from, to: after });
      return landed;
    },
    /**
     * A value taken in a cell's picker: the same batch a typed value makes (one write, one entry
     * in the person's own history, spread to the ticked rows). Null clears. `drawn` is the grid's
     * row and column order as drawn: with it, a word picked in a choice cell inside a selected
     * range of several cells goes into every cell of that column in the range, still as that one
     * batch (one write, one entry), and not to the ticked rows; the message says how many cells
     * were set and how many of the range's cells were left alone.
     */
    pickCell: (
      rowId: string,
      key: string,
      value: unknown,
      drawn?: () => {
        readonly rows: readonly string[];
        readonly columns: readonly string[];
      },
    ) => {
      const row = rowsRef.current.find((r) => r.id === rowId);
      if (!row) return;
      gesture.current = "edit";
      const order = drawn && selectsMany(selection.current) ? drawn() : null;
      const range = order
        ? rangePick(
            cellsOfSelection(selection.current, order.rows, order.columns),
            { rowId, key },
            value,
            columnList,
            rowsRef.current,
          )
        : null;
      if (range) {
        rangePicked.current = range;
        onCellEdit([...range.changes]);
        return;
      }
      onCellEdit([
        { rowId, columnId: key, value, previousValue: row.cells[key] ?? null },
      ]);
    },
    /** The people a person cell can name (row writers only; the server checks). */
    searchPeople: (q: string, signal: AbortSignal) =>
      searchTablePeople(tableId, q, { signal, transport }),
  };
}

const NO_KEYS: readonly string[] = Object.freeze([]);
const NO_OFFERS: readonly TableOffer[] = Object.freeze([]);

export interface TableGridProps {
  /** DG-586: the colour rule that holds for a row; without it no row has a colour. */
  readonly colourOf?: ColourOf | undefined;
  readonly columns: readonly TableColumn[];
  readonly rows: readonly TableRow[];
  readonly canEdit: boolean;
  readonly editing: ReturnType<typeof useTableEditing>;
  readonly loading: boolean;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly onLoadMore: () => void;
  /** The person's own look (tools bar): hidden column keys, the group column and the row height. */
  readonly hidden?: readonly string[];
  readonly group?: string | null;
  readonly rowHeight?: number;
  /** Rows per group over the whole view (null key: no value), from the server. */
  readonly groupTotals?: ReadonlyMap<string | null, number>;
  /**
   * A person's display name from the stored id, from the rows answers (never an email); null: no
   * name, and the cell says "Unknown person".
   */
  readonly personName?: PersonName;
  /** A person just picked in a cell: the name is known at once, before any reload. */
  readonly onPersonPicked?: (person: TablePerson) => void;
  /** DG-585: adds a typed word to a choice column and sets the cell; given only to someone who may change the table. */
  readonly addChoice?: (
    column: TableColumn,
    word: string,
    rowId: string,
  ) => void;
  /** Opens a row (Space on it, or the open icon in its first cell); readers too. */
  readonly onOpenRow?: (rowId: string) => void;
  /**
   * DG-585 "Only for us": marks a column (or takes the mark off) from its header menu. Given only
   * to someone who may change the table; without it the header has no menu.
   */
  readonly onToggleInternal?: (column: TableColumn, internal: boolean) => void;
  /** An editor's column menu offers Filter (a condition on that column) and Group, as the tools do. */
  readonly onFilterBy?: (column: TableColumn) => void;
  readonly onGroupBy?: (key: string | null) => void;
  /** Hides a column in the person's own look. */
  readonly onHide?: (key: string) => void;
  /**
   * DG-585 column card: its header menu entries for a column ("Edit column", "Add column after",
   * "Delete"; `first` is the table's first column, which names the row). Given only to someone
   * who may change the table.
   */
  /** DG-585: adds a column after `afterKey`: the plus at the end of the header; editors only. */
  readonly onAddColumn?: (afterKey: string) => void;
  /** DG-586: someone typed into a value that comes from another table. */
  readonly onShownFrom?: (
    column: TableColumn,
    row: TableRow | undefined,
  ) => void;
  /** DG-586: text columns whose words name rows of another table, marked in their headers. */
  readonly offers?: readonly TableOffer[];
  readonly onConnect?: (key: string) => void;
  readonly columnCard?: (
    column: TableColumn,
    first: boolean,
  ) => ColumnMenuItem[];
  /**
   * DG-585: the view's sort, which the server applies to the whole table. With `onSort` the
   * header (a click, or its menu) sets that sort, as the tools bar does, instead of sorting only
   * the rows loaded so far; a column in `unsortable` (a formula column of a table too large to
   * sort) cannot be sorted there, and its menu says why.
   */
  readonly sort?: ViewSort | null;
  readonly onSort?: (sort: ViewSort | null) => void;
  readonly unsortable?: readonly string[];
  /**
   * DG-585 (L27): the rows being worked in, by the cells they had before: each keeps its group
   * heading until the person leaves it (`table-row-hold.ts`).
   */
  readonly held?: HeldCells;
  /**
   * DG-585 (grips and widths): the person's own column order and widths (`table-grid-arrange.ts`).
   * With `onOrder` a header drags (or Shift+Left/Right) to move its column; with `onWidths` its
   * edge drags (or Alt+Left/Right) to size it. Both are the person's own look, for readers too.
   */
  readonly order?: readonly string[];
  readonly widths?: ColumnWidths;
  readonly onOrder?: (order: readonly string[]) => void;
  readonly onWidths?: (widths: ColumnWidths) => void;
  /**
   * DG-585: "Show only" in a cell's context menu narrows the view to that cell's value (the
   * person's own look); left out, the grid offers no context menu.
   */
  readonly onShowOnly?: (filter: ViewFilter) => void;
  /** The person holds the most conditions (10): Show only is offered off, with the reason. */
  readonly showOnlyFull?: boolean;
  /**
   * DG-585 (row move): the rows can be moved in the table's own order (`rowMoveAllowed`: an
   * editor, wider than a phone, no sort or group, every row loaded and at most 80). The grid then
   * draws the library's row grip (drag, or Space and the arrows on it) and Alt+Shift+Up/Down on a
   * cell moves its row one place; the rows are drawn in full, not virtualized.
   */
  readonly rowMove?: boolean;
}

/**
 * The row Space opens: a body cell of a loaded row. Space keeps the grid's own meaning in the
 * tick-box column (it ticks) and, for someone who may edit, in a check cell (it toggles).
 */
export function rowToOpen(
  event: {
    readonly key: string;
    readonly target: EventTarget | null;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly altKey: boolean;
    readonly shiftKey: boolean;
  },
  columns: readonly TableColumn[],
  rows: readonly TableRow[],
  canEdit: boolean,
): string | null {
  if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey)
    return null;
  if (event.shiftKey || !(event.target instanceof Element)) return null;
  const cell = event.target.closest("[data-grid-row][data-grid-col]");
  if (!cell) return null;
  const rowId = cell.getAttribute("data-grid-row") ?? "";
  const key = cell.getAttribute("data-grid-col");
  if (key === "select" || !rows.some((r) => r.id === rowId)) return null;
  if (canEdit && columns.find((c) => c.key === key)?.type === "check")
    return null;
  return rowId;
}

/**
 * DG-585: the row Shift+Enter makes a new row below: a body cell of a loaded row (never the
 * tick-box column), with the column the focus goes back to in the new row.
 */
export function rowToAddBelow(
  event: {
    readonly key: string;
    readonly target: EventTarget | null;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly altKey: boolean;
    readonly shiftKey: boolean;
  },
  rows: readonly TableRow[],
): { readonly rowId: string; readonly columnId: string } | null {
  if (event.key !== "Enter" || !event.shiftKey) return null;
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (!(event.target instanceof Element)) return null;
  const cell = event.target.closest("[data-grid-row][data-grid-col]");
  if (!cell) return null;
  const rowId = cell.getAttribute("data-grid-row") ?? "";
  const columnId = cell.getAttribute("data-grid-col") ?? "";
  if (columnId === "" || columnId === "select") return null;
  if (!rows.some((r) => r.id === rowId)) return null;
  return { rowId, columnId };
}

/**
 * DG-585: makes a drawn body cell the grid's active cell, as a click on it does. Focus alone
 * leaves the grid's own selection where it was: its ring and its tab stop stay on the old cell,
 * and a paste or an arrow key starts from there. A press on the cell (the grid selects on
 * mousedown) moves the selection; the release ends the press so no range drag follows; then the
 * cell takes the focus. Used after Shift+Enter makes a row and after Add makes a column.
 */
export function activateCell(cell: HTMLElement, scroll = false): void {
  const press = { bubbles: true, cancelable: true, button: 0 };
  cell.dispatchEvent(new window.MouseEvent("mousedown", press));
  cell.ownerDocument.dispatchEvent(new window.MouseEvent("mouseup", press));
  cell.focus({ preventScroll: !scroll });
}

/**
 * DG-585: a cell menu's Show only entry for the cell's condition. While the person holds the most
 * conditions (10) it is offered off, with the reason beside its words.
 */
export function showOnlyItem(
  filter: ViewFilter,
  full: boolean,
  onShowOnly: (filter: ViewFilter) => void,
) {
  const words = showOnlyLabel(filter.value);
  return {
    id: "show-only",
    label: full ? (
      <>
        {words}
        <span className="ms-auto ps-3 text-xs text-muted-foreground">
          {showOnlyFullWords}
        </span>
      </>
    ) : (
      words
    ),
    disabled: full,
    onSelect: () => onShowOnly(filter),
  };
}

/** The cell a picker is open on. */
interface PickerAt {
  readonly rowId: string;
  readonly columnId: string;
  readonly seed: string;
  readonly cell: HTMLElement;
}

/** The body cell an event started in, when it is a choice or person cell of a loaded row. */
export function pickerCellOf(
  target: EventTarget | null,
  columns: readonly TableColumn[],
  rows: readonly TableRow[],
  /** Which columns count: those with a picker, unless said otherwise. */
  counts: (column: TableColumn) => boolean = isPickerColumn,
): {
  readonly rowId: string;
  readonly column: TableColumn;
  readonly cell: HTMLElement;
} | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest("[data-grid-row][data-grid-col]");
  if (!(cell instanceof HTMLElement)) return null;
  const rowId = cell.getAttribute("data-grid-row") ?? "";
  const column = columns.find(
    (c) => c.key === cell.getAttribute("data-grid-col"),
  );
  if (!column || !counts(column) || !rows.some((r) => r.id === rowId))
    return null;
  return { rowId, column, cell };
}

/**
 * How a group heading names a stored value: a person column's id by the page's name for it, or
 * "Unknown person" when the page named no one (never the id); any other column by its value.
 */
export function groupNameOf(
  column: TableColumn | undefined,
  personName: PersonName | undefined,
): ((value: string) => string | null) | undefined {
  if (!column || drawnColumn(column).type !== "person") return undefined;
  return (id) => personName?.(id) ?? TABLE_LABELS.unknownPerson;
}

/**
 * The group column keeps its stored value as its accessor (edits, fill-down, copy and the cell's
 * flash all read it); only the group's key and heading come from `getGroupingValue`.
 */
export function withGroupHeading<D extends { id?: string }>(
  def: D,
  group: string | null,
  headings: ReadonlyMap<string | null, string>,
  held: HeldCells = NO_HELD,
): D {
  if (group === null || def.id !== group) return def;
  return {
    ...def,
    // A row being worked in stays under its heading until the person leaves it (L27).
    getGroupingValue: (row: TableRow) =>
      headings.get(groupValue(placeCells(row, held)[group])) ?? "",
  };
}

/**
 * What draws a row at the chosen height. The library's `rowHeight` is only the scroll estimate, so
 * the drawn row gets a fixed class (static, so Tailwind finds it). Cells carry no padding of their
 * own (table-sheet.css), so the height chosen is the height drawn.
 */
const ROW_HEIGHT_CLASS: Readonly<Record<number, string>> = Object.freeze({
  24: "h-6",
  28: "h-7",
  44: "h-11",
});

/**
 * A group heading row is as tall as every other row: the grid scrolls by the fixed `rowHeight`
 * and never measures a row (measuring costs the 100k-row path), so a heading of another height
 * would shift every row below it. The library draws a 24 px expander, which overflows Short and
 * fills Medium edge to edge: both draw a 20 px one and caption-size words. Tall fits as drawn.
 * Static strings, so Tailwind finds them.
 */
const SMALL_HEADING =
  "[&>td]:py-0 [&_[data-slot=data-table-row-expander]]:size-5 [&_[data-slot=data-table-group-label]]:text-caption";
export const GROUP_HEADING_FIT: Readonly<Record<number, string>> =
  Object.freeze({ 24: SMALL_HEADING, 28: SMALL_HEADING, 44: "" });

/** Every row but a group's heading is a `table-sheet-row`: its number and name stay in view. */
export function rowHeightProps(height: number, colourOf?: ColourOf) {
  const rowClass = ROW_HEIGHT_CLASS[height] ?? "h-7";
  const headingClass = [rowClass, GROUP_HEADING_FIT[height] ?? ""]
    .join(" ")
    .trim();
  const sheetClass = `${rowClass} table-sheet-row`;
  return {
    rowHeight: height,
    density: height <= 28 ? ("compact" as const) : ("default" as const),
    rowClassName: (row?: {
      getIsGrouped?: () => boolean;
      original?: TableRow;
    }): string => {
      if (row?.getIsGrouped?.() === true) return headingClass;
      // DG-586: a rule that colours the whole row (table-tones.css).
      const rule = row?.original && colourOf?.(row.original);
      return rule && rule.scope === "row"
        ? `${sheetClass} table-toned table-tone-${rule.tone}`
        : sheetClass;
    },
  };
}

export function TableGrid({
  colourOf,
  columns,
  rows,
  canEdit,
  editing,
  loading,
  hasMore,
  loadingMore,
  onLoadMore,
  hidden = [],
  group = null,
  rowHeight = DEFAULT_ROW_HEIGHT,
  groupTotals,
  personName,
  onPersonPicked,
  addChoice,
  onOpenRow,
  onToggleInternal,
  onFilterBy,
  onGroupBy,
  onHide,
  onShownFrom,
  offers = NO_OFFERS,
  onConnect,
  columnCard,
  onAddColumn,
  sort = null,
  onSort,
  unsortable = NO_KEYS,
  held = NO_HELD,
  order = NO_ORDER,
  widths = NO_WIDTHS,
  onOrder,
  onWidths,
  onShowOnly,
  showOnlyFull = false,
  rowMove = false,
}: TableGridProps) {
  const { gesture, undo, redo, unsaved } = editing;
  // DG-585 (row move): never for a reader, nor while the rows are sorted or grouped.
  const movable = rowMove && canEdit && group === null && sort === null;
  // What a move by the keys said (the library says its own grip's moves in its own live region).
  const [moveSaid, setMoveSaid] = useState("");
  const locale = useLocale();
  // The library's words for its grip are Atlas's (`rowMoveWords`); every other key stays its own.
  const translate = useCallback(
    (key: string, vars?: Record<string, string | number>) =>
      rowMoveWords(key, vars) ?? locale.t(key, vars),
    [locale],
  );
  // The text a group is keyed and drawn by (the library draws "Column: <text> (n)"): unique per
  // stored value, and the group of rows with no value is one group.
  const headings = useMemo(
    () =>
      group === null
        ? new Map<string | null, string>()
        : buildHeadings(
            held.size === 0
              ? rows
              : rows.map((r) => ({ cells: placeCells(r, held) })),
            group,
            String(columns.find((c) => c.key === group)?.label ?? group),
            { none: noGroupLabel, heading: groupHeading },
            groupTotals,
            groupNameOf(
              columns.find((c) => c.key === group),
              personName,
            ),
          ),
    [columns, group, groupTotals, rows, personName, held],
  );
  // The columns drawn, in the person's own order as the grid draws them: a paste lands only in
  // these, and its count of values with no column follows that order.
  const shownList = useMemo(
    () =>
      shownInOrder(
        columns,
        order,
        hidden.filter((k) => k !== group),
      ),
    [columns, order, hidden, group],
  );
  const defs = useMemo(
    () =>
      gridColumns(
        shownList,
        canEdit,
        unsaved,
        () => (gesture.current === "paste" ? "pasted" : "typed"),
        personName,
      ).map((def, at, all) => {
        // Hiding and grouping are entries of Atlas's own in the header menu (table-column-menu.tsx),
        // for the person's look is kept by the page, not by the library.
        const plain = withInternalMark(
          {
            ...def,
            ...columnSizeFor(def.id, columns),
            ...(onToggleInternal || columnCard
              ? {
                  enableHiding: false,
                  enablePinning: false,
                  enableGrouping: false,
                }
              : {}),
            ...(def.id !== undefined && unsortable.includes(def.id)
              ? { enableSorting: false }
              : {}),
          },
          columns,
        );
        const offered = onConnect
          ? withConnectMark(
              plain,
              offerFor(offers, plain.id),
              columns,
              onConnect,
            )
          : plain;
        const shown = withTotal(
          withGroupHeading(offered, group, headings, held),
          columns.find((c) => c.key === def.id),
          hasMore,
        );
        // The open icon goes into the first column after the tick boxes.
        const first = all.findIndex((d) => d.id !== "select");
        return withCellTone(
          onOpenRow && at === first ? withOpenButton(shown, onOpenRow) : shown,
          colourOf,
        );
      }),
    [
      // The person's own column order: the open icon follows the column drawn first.
      shownList,
      columns,
      group,
      headings,
      canEdit,
      unsaved,
      gesture,
      personName,
      onOpenRow,
      onToggleInternal,
      columnCard,
      offers,
      onConnect,
      unsortable,
      hasMore,
      held,
      colourOf,
    ],
  );
  const columnMenuItems = useMemo(
    () =>
      onToggleInternal || columnCard
        ? (column: { id: string }) => {
            const found = columns.find((c) => c.key === column.id);
            if (!found) return [];
            return columnMenuEntries({
              column: found,
              shown: shownList.map((c) => c.key),
              first: columns[0]?.key === found.key,
              sort,
              group,
              unsortable: unsortable.includes(found.key),
              filtersFull: showOnlyFull,
              card: columnCard?.(found, columns[0]?.key === found.key) ?? [],
              internal: onToggleInternal
                ? internalMenuItem(found, onToggleInternal)
                : null,
              onSort,
              onFilter: onFilterBy,
              onGroup: onGroupBy,
              onMove: onOrder
                ? (next) => onOrder(personOrder(next, columns, order))
                : undefined,
              onHide,
            });
          }
        : undefined,
    [
      columns,
      onToggleInternal,
      onFilterBy,
      onGroupBy,
      onHide,
      onSort,
      onOrder,
      order,
      sort,
      shownList,
      showOnlyFull,
      group,
      columnCard,
      unsortable,
    ],
  );
  const sorting = useMemo(
    () => (sort ? [{ id: sort.key, desc: sort.desc }] : []),
    [sort],
  );
  const sortProps = onSort
    ? {
        sorting,
        manualSorting: true,
        onSortingChange: (
          next:
            | readonly { id: string; desc: boolean }[]
            | ((
                old: { id: string; desc: boolean }[],
              ) => readonly { id: string; desc: boolean }[]),
        ) => {
          const [first] =
            typeof next === "function" ? next([...sorting]) : next;
          onSort(first ? { key: first.id, desc: first.desc } : null);
        },
      }
    : {};

  // The picker of a choice or person cell; only someone who may change rows ever opens it.
  const [picker, setPicker] = useState<PickerAt | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const openPicker = (target: EventTarget | null, seed: string): boolean => {
    if (!canEdit) return false;
    const at = pickerCellOf(target, columns, rows);
    if (!at) {
      const from = pickerCellOf(target, columns, rows, isShownFrom);
      if (!from || !onShownFrom) return false;
      onShownFrom(
        from.column,
        rows.find((row) => row.id === from.rowId),
      );
      return true;
    }
    editing.clash.noteTyping(at.rowId, at.column.key);
    setPicker({
      rowId: at.rowId,
      columnId: at.column.key,
      seed,
      cell: at.cell,
    });
    return true;
  };
  const closePicker = (at: PickerAt, outcome: PickerOutcome) => {
    setPicker(null);
    if (outcome.picked) {
      if (outcome.person) onPersonPicked?.(outcome.person);
      // The grid's order as drawn, read only when the pick lands inside a range of several cells.
      editing.pickCell(at.rowId, at.columnId, outcome.value, () => {
        const by = group;
        return {
          rows: drawnRowIds(
            rows,
            by === null
              ? null
              : {
                  key: by,
                  valueOf: (r) => groupValue(placeCells(r, held)[by]),
                  headingOf: (value) => headings.get(value) ?? "",
                  closed: closedNow,
                },
          ),
          columns: ["select", ...shownList.map((c) => c.key)],
        };
      });
    }
    if (!outcome.refocus) return;
    // Back on the cell (found again: the grid may have drawn it anew), then on to the next or
    // previous one with the grid's own arrow keys, as its text editor does after Tab.
    setTimeout(() => {
      const selector = `[data-grid-row="${CSS.escape(at.rowId)}"][data-grid-col="${CSS.escape(at.columnId)}"]`;
      const cell =
        wrapper.current?.querySelector<HTMLElement>(selector) ??
        (at.cell.isConnected ? at.cell : null);
      if (!cell) return;
      cell.focus({ preventScroll: true });
      if (outcome.move !== 0)
        cell.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: outcome.move > 0 ? "ArrowRight" : "ArrowLeft",
            bubbles: true,
            cancelable: true,
          }),
        );
    }, 0);
  };
  // The grid body scrolls under an open picker: the picker closes without a change (its cell may
  // leave the page), and focus goes back to the cell if it is still drawn. The picker's own list
  // is in a portal, outside this wrapper, so its scrolling never closes it. Only a scroll that
  // moves the cell closes it: the browser sends a scroll event on the next frame, so the scroll
  // that brought the cell into view just before the picker opened (a click on a cell half out of
  // view, then Enter) arrives after the picker is open and must not close it.
  const closeRef = useRef(closePicker);
  closeRef.current = closePicker;
  // The row or column left the page under an open picker (a reload, a filter, another change), or
  // the person may no longer edit: the picker is gone, and stays gone when they come back.
  const pickerGone =
    picker !== null &&
    (!canEdit ||
      !columns.some((c) => c.key === picker.columnId) ||
      !rows.some((r) => r.id === picker.rowId));
  useEffect(() => {
    if (pickerGone) setPicker(null);
  }, [pickerGone]);
  useEffect(() => {
    const box = wrapper.current;
    if (!picker || !box) return;
    const start = picker.cell.getBoundingClientRect();
    const onScroll = () => {
      const now = picker.cell.getBoundingClientRect();
      const moved =
        !picker.cell.isConnected ||
        Math.abs(now.top - start.top) > PICKER_CELL_MOVED_PX ||
        Math.abs(now.left - start.left) > PICKER_CELL_MOVED_PX;
      if (!moved) return;
      box.removeEventListener("scroll", onScroll, { capture: true });
      closeRef.current(picker, {
        picked: false,
        value: null,
        person: null,
        move: 0,
        refocus: true,
      });
    };
    box.addEventListener("scroll", onScroll, { capture: true });
    return () => box.removeEventListener("scroll", onScroll, { capture: true });
  }, [picker]);

  // Groups stay as the person left them while counts change the heading text: what is closed is
  // remembered by stored value, and the grid's own record (keyed by heading) is rebuilt from it.
  const [closed, setClosed] = useState<{
    readonly group: string | null;
    readonly values: ReadonlySet<string | null>;
  }>({ group, values: new Set() });
  const closedNow =
    closed.group === group ? closed.values : new Set<string | null>();
  const expanded = useMemo(
    () => (group === null ? {} : expandedRecord(group, headings, closedNow)),
    [headings, group, closedNow],
  );
  const onExpandedChange = (next: unknown) => {
    if (group !== null)
      setClosed({ group, values: collapsedFrom(group, headings, next) });
  };

  // DG-585 (row move): one place up or down in the shown list. The move is said at once in the
  // live region; the focus goes back to the same cell once the row is drawn in its new place.
  const moveByKey = (rowId: string, step: -1 | 1, columnId: string | null) => {
    const move = stepOf(rows, rowId, step);
    if (!move) return;
    const row = rows.find((r) => r.id === rowId) ?? null;
    setMoveSaid(
      ROW_MOVE_LABELS.moved(
        rowTitle(row, columns, personName),
        move.place,
        move.total,
      ),
    );
    void editing.moveRow(move.rowId, move.after);
    if (columnId !== null)
      afterPaint(() => focusCell(wrapper.current, rowId, columnId));
  };
  // The library's grip dropped a row: `from` and `to` are places in the rows it was given.
  const onRowReorder = (from: number, to: number) => {
    const move = moveOf(rows, from, to);
    if (move) void editing.moveRow(move.rowId, move.after);
  };

  // Ctrl+Z and Ctrl+Y are the person's own history; the grid's own is never reached.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTyping(event.target)) return;
    // Space on a row opens it, for a reader too.
    const open = onOpenRow ? rowToOpen(event, columns, rows, canEdit) : null;
    if (open !== null) {
      event.preventDefault();
      event.stopPropagation();
      onOpenRow?.(open);
      return;
    }
    if (!canEdit) return;
    // Shift+Enter makes an empty row right below, and the same column in it becomes the active
    // cell: a paste or an arrow key then starts there, not on the row above.
    const below = rowToAddBelow(event, rows);
    if (below !== null) {
      event.preventDefault();
      event.stopPropagation();
      void editing.addRowBelow(below.rowId, group).then((id) => {
        if (id === null) return;
        setTimeout(() => {
          const selector = `[data-grid-row="${CSS.escape(id)}"][data-grid-col="${CSS.escape(below.columnId)}"]`;
          const cell = wrapper.current?.querySelector<HTMLElement>(selector);
          if (cell) activateCell(cell, true);
        }, 0);
      });
      return;
    }
    // DG-585 (row move): Alt+Shift+Up/Down on a cell moves its row one place; the cell stays
    // selected and focused. Nothing in the grid or the page uses these keys.
    const step = movable ? moveKeyStep(event) : null;
    if (step !== null) {
      const cell =
        event.target instanceof Element
          ? event.target.closest("[data-grid-row][data-grid-col]")
          : null;
      const rowId = cell?.getAttribute("data-grid-row") ?? null;
      if (rowId !== null) {
        event.preventDefault();
        event.stopPropagation();
        moveByKey(rowId, step, cell?.getAttribute("data-grid-col") ?? null);
      }
      return;
    }
    // Typing, Enter or F2 on a choice or person cell opens its picker, not the text editor.
    const seed = pickerSeed(event);
    if (seed !== null && openPicker(event.target, seed)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const action = gestureOfKey(event);
    gesture.current = "edit";
    if (action === "undo" || action === "redo") {
      event.preventDefault();
      event.stopPropagation();
      void (action === "undo" ? undo() : redo());
    } else if (action !== null) gesture.current = action;
  };
  const onDoubleClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (canEdit && !isTyping(event.target) && openPicker(event.target, "")) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const onPasteCapture = (event: ClipboardEvent<HTMLDivElement>) => {
    if (canEdit && !event.defaultPrevented && !isTyping(event.target)) {
      gesture.current = "paste";
      editing.notePaste(event.clipboardData.getData("text/plain"), shownList);
    }
  };

  const plus = canEdit && !loading && !!onAddColumn && shownList.length > 0;

  return (
    <div
      ref={wrapper}
      data-slot="table-grid"
      // The footer (table-footer.tsx) already shows the row count, with the server total. Hide
      // the library status bar's own counts (the ticked bar says how many rows are ticked); a range's
      // sum shows over the end of the footer (table-sheet.css).
      // Grouped, the library indents the first cell of each row to line it up under its heading;
      // with ticks that first cell is the tick column, so the box was pushed onto the name. The
      // tick cell keeps no indent (its inline padding needs the important mark).
      // The resize grip stays inside the header's end padding (RESIZE_GRIP_CLASS).
      // The library's box draws a border and round corners of its own: the grid is the sheet, edge
      // to edge, so both go (SHEET_CLASS).
      data-grouped={group === null ? undefined : ""}
      data-grip={movable ? "" : undefined}
      // What table-sheet.css goes by; it must not search the rows for it (see its header).
      data-ticks={canEdit ? "" : undefined}
      data-ticked={canEdit && editing.ticked.size > 0 ? "" : undefined}
      data-plus={plus ? "" : undefined}
      // A cell reached by keyboard scrolls clear of the first column, which stays in view.
      style={{
        ...sheetFirstStyle(columns, shownList[0]?.key, widths),
        // A coloured cell fills its row down to the line under it (table-tones.css).
        ...({ "--sheet-cell-height": `${rowHeight - 1}px` } as CSSProperties),
      }}
      className={`flex min-h-0 min-w-0 flex-1 flex-col [&_td[data-column=select]>div]:ps-0! ${RESIZE_GRIP_CLASS} ${SHEET_CLASS}`}
      onKeyDownCapture={onKeyDownCapture}
      onDoubleClickCapture={onDoubleClickCapture}
      onPasteCapture={onPasteCapture}
      onFocusCapture={(event) => {
        // DG-589: what the cell held when its typing started.
        const cell = isTyping(event.target)
          ? event.target.closest("[data-grid-row][data-grid-col]")
          : null;
        if (canEdit && cell)
          editing.clash.noteTyping(
            cell.getAttribute("data-grid-row") ?? "",
            cell.getAttribute("data-grid-col") ?? "",
          );
      }}
    >
      {canEdit && editing.ticked.size > 0 ? (
        <TickedBar editing={editing} columns={columns} />
      ) : null}
      {/* The library's words, through a locale of their own; no box drawn. */}
      <div className="contents [&>div]:contents">
        <LocaleProvider
          locale={locale.locale}
          dir={locale.dir}
          translate={translate}
        >
          <DataGrid<TableRow, unknown>
            columns={defs}
            data={rows as TableRow[]}
            getRowId={(row) => row.id}
            loading={loading}
            hasMore={hasMore}
            loadingMore={loadingMore}
            onLoadMore={onLoadMore}
            // A movable list (at most 80 rows) is drawn in full: the library's row grip cannot run
            // while the rows are virtualized.
            {...(movable
              ? {
                  enableRowReorder: true,
                  onRowReorder,
                  rowActionLabel: (row: { original: TableRow }) =>
                    rowTitle(row.original, columns, personName),
                }
              : { enableRowVirtualization: true })}
            {...rowHeightProps(rowHeight, colourOf)}
            {...(group !== null
              ? { grouping: [group], expanded, onExpandedChange }
              : {})}
            maxBodyHeight="100dvh"
            zebra={false}
            // The grid takes the room left above the new-row line and the footer, and its body
            // scrolls within it: a body as tall as the cap would push the new-row line over the
            // footer on a short window.
            // Only as tall as its rows, so the new-row line sits right below the last one.
            className="flex min-h-0 flex-initial flex-col"
            enablePagination={false}
            enableFilterUI={false}
            showFilterChips={false}
            {...sortProps}
            enableColumnMenu={columnMenuItems !== undefined}
            {...(columnMenuItems ? { columnMenuItems } : {})}
            {...arrangeProps(
              columns,
              order,
              widths,
              canEdit,
              onOrder,
              onWidths,
            )}
            // A cell's context menu: "Show only" its value, readers too; off, with the reason, while
            // the person holds the most conditions. The library adds its own Copy and Export entries;
            // it has no option to leave them out (asked of the library; see the item's log).
            // DG-585: an editor's menu also deletes the row, or every ticked row when it is ticked.
            enableContextMenu={onShowOnly !== undefined || canEdit}
            {...(onShowOnly || canEdit
              ? {
                  contextMenuItems: ({ row, column }) => {
                    if (row.getIsGrouped()) return [];
                    const col = columns.find((c) => c.key === column.id);
                    const filter =
                      col && onShowOnly
                        ? filterToValue(col, row.original.cells[col.key])
                        : null;
                    const doomed = canEdit
                      ? editing.menuRows(row.original.id)
                      : [];
                    return [
                      ...(filter && onShowOnly
                        ? [showOnlyItem(filter, showOnlyFull, onShowOnly)]
                        : []),
                      ...(doomed.length > 0
                        ? [
                            {
                              id: "delete-rows",
                              label: deleteRowsLabel(doomed.length),
                              icon: <Trash2 />,
                              onSelect: () => editing.deleteRows(doomed),
                            },
                          ]
                        : []),
                    ];
                  },
                }
              : {})}
            enableFind={false}
            // Selecting cells and reading their sum is not editing: a reader gets it too.
            showStatusBar
            onCellSelectionChange={editing.onCellSelectionChange}
            emptyMessage={TABLE_LABELS.empty}
            {...(canEdit
              ? {
                  onCellEdit: editing.onCellEdit,
                  enableRowSelection: true,
                  rowSelection: editing.rowSelection,
                  onRowSelectionChange: editing.setRowSelection,
                }
              : {})}
          />
        </LocaleProvider>
      </div>
      {movable ? (
        <p data-slot="table-row-moved" role="status" className="sr-only">
          {moveSaid}
        </p>
      ) : null}
      {/* Once the library draws its table: while it loads there is no header to stand beside. */}
      {plus && onAddColumn ? (
        <AddColumnButton
          onAdd={() => onAddColumn(shownList[shownList.length - 1]!.key)}
        />
      ) : null}
      {canEdit ? <NewRowLine editing={editing} /> : null}
      <div aria-hidden className="flex-1" />
      {canEdit && editing.deleteAsk ? (
        <DeleteRowsAsk
          count={editing.deleteAsk.length}
          onAnswer={editing.answerDelete}
        />
      ) : null}
      {canEdit && picker && !pickerGone ? (
        <PickerFor
          at={picker}
          columns={columns}
          rows={rows}
          editing={editing}
          onDone={closePicker}
          addChoice={addChoice}
        />
      ) : null}
    </div>
  );
}

/** The width the first drawn column covers, for `table-sheet.css`. */
function sheetFirstStyle(
  columns: readonly TableColumn[],
  key: string | undefined,
  widths: ColumnWidths,
): CSSProperties | undefined {
  const at = columns.findIndex((c) => c.key === key);
  const column = columns[at];
  if (!column) return undefined;
  const width = widths[column.key] ?? defaultWidth(column, at === 0);
  return { "--sheet-first": `${width}px` } as CSSProperties;
}

/** Takes the library box's own border and corners off, in both of its layouts. */
const SHEET_CLASS =
  "[&_.rounded-lg.border.bg-card]:rounded-none! [&_.rounded-lg.border.bg-card]:border-0! [&_[data-slot=data-table-scroll-region]]:rounded-none!";

/** The picker of the open cell, while its row and column are still on the page. */
function PickerFor({
  at,
  columns,
  rows,
  editing,
  onDone,
  addChoice,
}: {
  readonly at: PickerAt;
  readonly addChoice?: (
    column: TableColumn,
    word: string,
    rowId: string,
  ) => void;
  readonly columns: readonly TableColumn[];
  readonly rows: readonly TableRow[];
  readonly editing: ReturnType<typeof useTableEditing>;
  readonly onDone: (at: PickerAt, outcome: PickerOutcome) => void;
}) {
  const column = columns.find((c) => c.key === at.columnId);
  const row = rows.find((r) => r.id === at.rowId);
  if (!column || !row) return null;
  return (
    <TableCellPicker
      key={`${at.rowId}\u0000${at.columnId}`}
      column={column}
      value={row.cells[column.key] ?? null}
      seed={at.seed}
      anchor={at.cell}
      search={column.type === "person" ? editing.searchPeople : undefined}
      onDone={(outcome) => onDone(at, outcome)}
      onAddChoice={
        // Only a column with its own options list: a column naming a shared list is changed there.
        addChoice && column.type !== "person" && column.options !== undefined
          ? (word) => addChoice(column, word, at.rowId)
          : undefined
      }
    />
  );
}

/**
 * The bar over ticked rows: how many, one change for all of them, a copy of each right below it,
 * and clearing the ticks.
 */
export function TickedBar({
  editing,
  columns,
}: {
  readonly editing: ReturnType<typeof useTableEditing>;
  readonly columns: readonly TableColumn[];
}) {
  // A person is picked in the cell, never typed as text here.
  const editable = columns.filter(
    (c) => isEditableColumn(c) && c.type !== "person" && c.type !== "link",
  );
  const [key, setKey] = useState(editable[0]?.key ?? "");
  const [text, setText] = useState("");
  return (
    <div
      data-slot="table-ticked-bar"
      role="toolbar"
      aria-label={tickedLabel(editing.ticked.size)}
      className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-1.5 text-caption"
    >
      <span data-slot="table-ticked-count">
        {tickedLabel(editing.ticked.size)}
      </span>
      <select
        aria-label={TABLE_LABELS.columnLabel}
        value={key}
        onChange={(event) => setKey(event.target.value)}
        className="h-8 rounded-md bg-muted px-2 text-caption"
      >
        {editable.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
      <input
        aria-label={TABLE_LABELS.valueLabel}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="h-8 min-w-0 rounded-md bg-muted px-2 text-caption"
      />
      <Button
        size="sm"
        variant="secondary"
        onClick={() => editing.setForTicked(key, text)}
        disabled={key === ""}
      >
        {TABLE_LABELS.setForTicked}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => void editing.duplicateTicked()}
      >
        {TABLE_LABELS.duplicateTicked}
      </Button>
      <Button size="sm" variant="secondary" onClick={editing.clearTicks}>
        {TABLE_LABELS.clearTicks}
      </Button>
      {/* DG-585: replaces no control (the page had no row delete); RS-45 study 8 shows it. */}
      <IconButton
        label={deleteRowsLabel(editing.ticked.size)}
        size="icon-sm"
        icon={<Trash2 />}
        onClick={() => editing.deleteRows([...editing.ticked])}
      />
    </div>
  );
}

/** DG-585: the one ask before deleting more than 20 rows; one undo brings them back. */
export function DeleteRowsAsk({
  count,
  onAnswer,
}: {
  readonly count: number;
  readonly onAnswer: (yes: boolean) => void;
}) {
  return (
    <AlertDialog
      open
      onOpenChange={(open) => (open ? undefined : onAnswer(false))}
    >
      <AlertDialogContent data-slot="table-delete-rows-ask">
        <AlertDialogHeader>
          <AlertDialogTitle>{DELETE_ROWS_ASK.title(count)}</AlertDialogTitle>
          <AlertDialogDescription>
            {DELETE_ROWS_ASK.description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="secondary" onClick={() => onAnswer(false)}>
            {DELETE_ROWS_ASK.cancel}
          </Button>
          <Button onClick={() => onAnswer(true)}>
            {DELETE_ROWS_ASK.confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The new-row line under the grid. Typing then Enter makes the row; clicking away keeps what was
 * typed by making the row too (it never vanishes); a pasted grid makes one row per line. Empty,
 * Ctrl/Cmd+Z undoes the person's last change (`newRowUndoKey`).
 */
export function NewRowLine({
  editing,
}: {
  readonly editing: ReturnType<typeof useTableEditing>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // The text of the last commit that was refused (offline, a 503): clicking away does not send
  // it again and repeat the toast; Enter or a changed text does.
  const refused = useRef<string | null>(null);
  const commit = async (value: string, fromBlur = false) => {
    if (busy || value.trim() === "") return;
    if (fromBlur && refused.current === value) return;
    setBusy(true);
    const ok = await editing.addRowFromText(value);
    setBusy(false);
    refused.current = ok ? null : value;
    if (ok) setText("");
  };
  return (
    <div
      data-slot="table-new-row"
      className="flex h-7 shrink-0 items-center border-b border-border/70 text-muted-foreground focus-within:text-foreground hover:text-foreground"
    >
      {/* As wide as the row numbers (table-sheet.css), so the text starts under the row names. */}
      <span data-slot="table-new-row-mark" className="grid place-items-center">
        <Plus aria-hidden className="size-3.5" />
      </span>
      <input
        aria-label={TABLE_LABELS.newRowLabel}
        placeholder={TABLE_LABELS.newRowPlaceholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit(text);
            return;
          }
          // An empty line hands Ctrl/Cmd+Z to the person's history; a line with text keeps the
          // field's own undo.
          const history = newRowUndoKey(event, text === "");
          if (history) {
            event.preventDefault();
            void (history === "undo" ? editing.undo() : editing.redo());
          }
        }}
        onBlur={() => void commit(text, true)}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData("text/plain");
          if (pasted.includes("\t") || pasted.includes("\n")) {
            event.preventDefault();
            void commit(pasted);
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent px-2 text-caption text-foreground outline-none placeholder:text-muted-foreground"
      />
    </div>
  );
}
