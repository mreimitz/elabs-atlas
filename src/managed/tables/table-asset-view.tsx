/**
 * DG-585: the table page's body, shown below the shared asset bar: title, the views as tabs, the
 * tools bar (a slot), the grid and the footer. `canEdit` comes from the server's access answer;
 * for a reader nothing is editable and there is no new-row line.
 *
 * Rows are read in pages from the rows API (`onLoadMore`), never all at once, and the grid
 * virtualises them, so a table of 100,000 rows stays usable. Switching tabs reads the first page
 * of that view again. States: loading (grey bars, no spinner), failed ("could not be loaded"
 * with Try again), ready. A reader without access never reaches this view.
 *
 * Person cells hold subject ids; every rows answer names the people on its page (`people`, names
 * only, never an email). The names of all pages read so far are kept in one map, and a person
 * picked in a cell joins it at once; an id no answer named shows "Unknown person". The people a
 * person picker's search finds join it too, and the signed-in person names themselves, so the
 * opened row's changes name their authors wherever the page knows the name.
 */
import { Button, StatePanel, toast } from "@elabs-ai/components-ui";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useAssetBarSlot } from "../../shell/asset-bar-slot";
import { useTableColours } from "./table-colour";
import { cellText } from "./table-cell-editors";
import {
  COUNTS_OFF_LABEL,
  SAVED_VIEW_RESET_NOTICE,
  TABLE_LABELS,
} from "./labels";
import {
  fetchColumnSum,
  fetchRowCount,
  fetchGroupCounts,
  fetchRowsPage,
  isTableApiError,
  readTableDefinition,
  resolveView,
  type TableDefinition,
  type TablePerson,
  type TableRow,
  type TableColumn,
  type LinkedColumns,
} from "./table-client";
import {
  scheduleGroupCounts,
  type GroupCountResult,
} from "./table-group-counts";
import {
  loadedTotal,
  scheduleColumnTotals,
  serverSummable,
  serverTotal,
  footerTotals,
  showsTotals,
  totalledColumns,
  totalsNote,
  type ColumnSum,
  type TotalValue,
} from "./table-totals";
import { useTableConnect } from "./table-connect";
import { useLinkedTables } from "./table-linked-tables";
import { withLinked } from "./table-links";
import { sayShownFrom, useRowVisit } from "./table-row-visit";
import { TableFooter, type SavingState } from "./table-footer";
import { useManagedSession } from "../session";
import { noteShownView } from "../table-download/download-store";
import { TableBoard } from "./table-board";
import { countedLaneValues } from "./table-board-lanes";
import { heldFamily } from "./table-family";
import {
  activateCell,
  TableGrid,
  UndoBeside,
  useTableEditing,
} from "./table-grid";
import { TableTabs } from "./table-tabs";
import { TableRowList } from "./table-row-list";
import { createReadGuard } from "./table-read-guard";
import { TableRowPanel } from "./table-row-panel";
import { useColumnCard } from "./table-column-card";
import { useInternalToggle } from "./table-column-internal";
import { fixedDay } from "./table-public-marks";
import { withWorkedOut } from "./table-worked-out";
import { useAddChoice } from "./table-choice-add";
import {
  arrangeWithHeld,
  judgedConditions,
  KEEPS_HOLD,
  noteChanges,
  NO_HELD,
  placeCells,
  placeLetGo,
  releaseOf,
  rowMatchesConditions,
  type HeldCells,
} from "./table-row-hold";
import {
  boardGroupFor,
  newViewRefusal,
  useSaveForEveryone,
  useViewActions,
} from "./table-view-save";
import { TableToolbar } from "./table-toolbar";
import { CellClashPopover } from "./table-clash";
import { RequestWaitingLine } from "./table-request-waiting";
import { ExposureAsk } from "./table-exposure-ask";
import { useTableLive } from "./table-live-page";
import { LiveChangesNote, LivePausedLine } from "./table-live-note";
import { createDeferredStore } from "./table-grid-arrange";
import { rowMoveAllowed } from "./table-row-move";
import { TableLookLine, TableTools } from "./table-tools";
import {
  applyRefusal,
  DEFAULT_ROW_HEIGHT,
  browserStorage,
  filterParam,
  followSaved,
  groupValue,
  MAX_CONDITIONS,
  queryDirty,
  loadView,
  reduceView,
  rowMatchesFind,
  savedViewState,
  shapeDiffers,
  shownColumns,
  rowsSort,
  onlyWidthsChanged,
  storeView,
  toApiFilter,
  type ViewAction,
  type ViewFilter,
  type ViewSort,
  type ViewState,
} from "./table-view-state";

export { cellText, gridColumns } from "./table-cell-editors";

const NO_IDS: ReadonlySet<string> = new Set();

export type TableAssetViewState =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly text: string };

export interface TableAssetViewProps {
  readonly state: TableAssetViewState;
  /** The table's asset id: the rows API is addressed by it. */
  readonly tableId?: string;
  /** DG-589: the revision of the definition shown; a newer one is read when someone saves it. */
  readonly revisionId?: string;
  /** From the server's access answer; false for a reader. Editing slices read it. */
  readonly canEdit?: boolean;
  /** Reads the table again after a failure. */
  readonly onRetry?: () => void;
}

export function TableAssetView({
  state,
  tableId,
  revisionId,
  canEdit = false,
  onRetry,
}: TableAssetViewProps) {
  if (state.status === "failed") return <TableFailed onRetry={onRetry} />;
  if (state.status === "loading") return <TableSkeleton />;
  const definition = readTableDefinition(state.text);
  if (!definition || tableId === undefined)
    return <TableFailed onRetry={onRetry} />;
  return (
    <TableReady
      // A visit from one table to another starts the next one afresh.
      key={tableId}
      definition={definition}
      tableId={tableId}
      revisionId={revisionId ?? null}
      canEdit={canEdit}
      onTable={onRetry}
    />
  );
}

/** What the rows' first page said about the columns that read other tables. */
interface LinkedParts {
  readonly shows: LinkedColumns;
  readonly closed: readonly string[];
  /** The columns that take their values from a table this person cannot open: drawn nowhere. */
  readonly absent: readonly string[];
  /** The columns the table's publication leaves out, marked in its draft. */
  readonly leftOut: readonly string[];
  /** When a published fixed copy's rows were taken. */
  readonly copiedAt: string | null;
  /** This person's request to publish the table, while it waits for approval. */
  readonly waitingRequest: string | null;
}
const NO_LINKED: LinkedParts = Object.freeze({
  shows: {},
  closed: [],
  absent: [],
  leftOut: [],
  copiedAt: null,
  waitingRequest: null,
});

function TableReady({
  definition,
  tableId,
  revisionId,
  canEdit,
  onTable,
}: {
  readonly definition: TableDefinition;
  readonly tableId: string;
  readonly revisionId: string | null;
  readonly canEdit: boolean;
  /** Reads the table itself again. */
  readonly onTable: (() => void) | undefined;
}) {
  // DG-585 "Only for us": the column menu's mark, saved as a change of the definition.
  const toggleInternal = useInternalToggle(tableId, canEdit);
  const [picked, setView] = useState<string | null>(
    definition.views[0]?.id ?? null,
  );
  // A view that is gone (the definition changed under the page) falls back to the first one.
  const view = resolveView(definition.views, picked);
  // DG-591: a download takes the columns of the view shown here.
  useEffect(() => {
    if (view) noteShownView(tableId, view);
  }, [tableId, view]);
  const [rows, setRows] = useState<readonly TableRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [status, setStatus] = useState<"loading" | "more" | "ready" | "failed">(
    "loading",
  );
  const [moreFailed, setMoreFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The opened row (Space on it, or its open icon); it stays open while the rows reload.
  const [openRow, setOpenRow] = useState<string | null>(null);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  // DG-589: keeps what this person did to the rows apart from what others changed, so rows read
  // again never put an older value over an edit.
  const [readGuard] = useState(() => createReadGuard(reload));
  const setOwnRows = useCallback(
    (next: readonly TableRow[]) => {
      readGuard.edited();
      setRows(next);
    },
    [readGuard],
  );
  const [saving, setSaving] = useState<SavingState>("idle");
  // DG-585: counts the saved changes, so the server's totals are asked again after each.
  const [savedChanges, setSavedChanges] = useState(0);
  const [find, setFind] = useState("");
  const narrow = useNarrow();
  // The views and the tools sit in the page's one bar. A phone's bar has no room for them, and a
  // page drawn without a bar has no slots: both draw them in a row of the page.
  const viewsTarget = useAssetBarSlot("views");
  const actionsTarget = useAssetBarSlot("actions");
  const viewsSlot = narrow ? null : viewsTarget;
  const actionsSlot = narrow ? null : actionsTarget;
  // Where the page starts under the bar: the opened row slides over the sheet, never the bar.
  const page = useRef<HTMLDivElement>(null);
  const [pageTop, setPageTop] = useState(0);
  useLayoutEffect(() => {
    if (openRow === null) return;
    const measure = () =>
      setPageTop(page.current?.getBoundingClientRect().top ?? 0);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [openRow]);
  const viewKind = definition.views.find((v) => v.id === view)?.kind ?? "grid";
  const gridView = viewKind === "grid";
  const [unsortable, setUnsortable] = useState<readonly string[]>([]);
  // The names of the people in the person cells read so far, from every page (never an email).
  const [people, setPeople] = useState<Readonly<Record<string, string>>>({});
  const learnPeople = useCallback((found: Readonly<Record<string, string>>) => {
    if (Object.keys(found).length > 0)
      setPeople((known) => ({ ...known, ...found }));
  }, []);
  // The signed-in person: the author of their own changes, named even before a cell names them.
  const me = useManagedSession()?.subject ?? null;
  const personName = useCallback(
    (id: string) =>
      Object.prototype.hasOwnProperty.call(people, id)
        ? (people[id] ?? null)
        : me !== null && me.id === id && me.displayName !== ""
          ? me.displayName
          : null,
    [people, me],
  );
  // Everyone the page knows by name: what a person condition of the Filter picks from.
  const knownPeople = useMemo(() => {
    const known = new Map<string, string>(Object.entries(people));
    if (me !== null && me.displayName !== "" && !known.has(me.id))
      known.set(me.id, me.displayName);
    return [...known].map(([id, name]) => ({ id, name }));
  }, [people, me]);
  const onPersonPicked = useCallback(
    (person: TablePerson) => learnPeople({ [person.id]: person.displayName }),
    [learnPeople],
  );

  // The person's own look (filter, sort, group, hidden columns, row height): the saved view's to
  // start with, then what this browser kept for this table and view.
  const [linked, setLinked] = useState<LinkedParts>(NO_LINKED);
  const columns = useMemo(
    () =>
      withWorkedOut(
        withLinked(
          definition.columns,
          linked.shows,
          linked.closed,
          linked.leftOut,
        ),
      ),
    [definition.columns, linked],
  );
  const saved = useMemo(
    () =>
      savedViewState(
        definition.views.find((v) => v.id === view),
        columns,
      ),
    [definition.views, view, columns],
  );
  // DG-586: a column of values this person may not see is not there for them: not in the sheet, the
  // opened row or the tools. `columns` keeps it, so that saving the look or a column never drops it.
  const seen = useMemo(
    () =>
      linked.absent.length === 0
        ? columns
        : shownColumns(columns, linked.absent),
    [columns, linked.absent],
  );
  const viewKey = `${tableId}\u0000${view ?? ""}`;
  const [held, setHeld] = useState<{ key: string; state: ViewState }>(() => ({
    key: viewKey,
    state: loadView(browserStorage(), tableId, view, columns, saved),
  }));
  let look = held.state;
  if (held.key !== viewKey) {
    look = loadView(browserStorage(), tableId, view, columns, saved);
    setHeld({ key: viewKey, state: look });
  }
  // The saved view changed under a look the person had not changed (a choice its conditions name
  // was renamed): the look follows it, or it would ask for the old word, which the server refuses.
  const [follows, setFollows] = useState({ saved, columns });
  if (follows.saved !== saved) {
    setFollows({ saved, columns });
    if (held.key === viewKey) {
      const next = followSaved(look, follows, saved, columns);
      if (next !== look) {
        look = next;
        setHeld({ key: viewKey, state: next });
      }
    }
  }
  const notDrawn = useMemo(
    () =>
      linked.absent.length === 0
        ? look.hidden
        : [...new Set([...look.hidden, ...linked.absent])],
    [look.hidden, linked.absent],
  );
  const dispatchLook = useCallback(
    (action: ViewAction) =>
      setHeld((h) => {
        const state = reduceView(h.state, action, columns);
        return state === h.state ? h : { key: h.key, state };
      }),
    [columns],
  );
  // Design A: once the table's columns change (a save for everyone wrote the look's order and
  // widths, or a column came or went), a kept order or width the table now has itself is dropped,
  // so the look equals the saved view again and "Save for everyone" leaves.
  useEffect(() => {
    dispatchLook({ type: "rearrange" });
  }, [dispatchLook]);
  // DG-585: the grid's header sorts the view, as the tools bar's Sort does.
  const setSort = useCallback(
    (sort: ViewSort | null) => dispatchLook({ type: "setSort", sort }),
    [dispatchLook],
  );
  // DG-585 column card: add, edit and delete a column from its header menu; "Hide it instead"
  // hides the column in the person's own look only.
  const hideColumn = useCallback(
    (key: string) => dispatchLook({ type: "setHidden", key, hidden: true }),
    [dispatchLook],
  );
  // The column menu's Filter and Group: the tools' own, started at that column.
  const [filterAsked, setFilterAsked] = useState(0);
  const filterBy = useCallback(
    (column: TableColumn) => {
      dispatchLook({ type: "addFilter", column });
      setFilterAsked((n) => n + 1);
    },
    [dispatchLook],
  );
  const groupBy = useCallback(
    (key: string | null) => dispatchLook({ type: "setGroup", key }),
    [dispatchLook],
  );
  // After Add the focus goes into the new column's first cell, once the grid has drawn it.
  const [addedKey, setAddedKey] = useState<string | null>(null);
  const linkedTables = useLinkedTables(columns, canEdit);
  const columnCard = useColumnCard(tableId, canEdit, columns, {
    onHide: hideColumn,
    onRowsChanged: reload,
    // A formula's result in the card is shown for the first row the page holds.
    firstRow: rows[0] ?? null,
    onAdded: setAddedKey,
    tables: linkedTables,
  });
  // DG-586: the offer to connect a column to the table its words name, and "Show more…".
  const connect = useTableConnect(tableId, canEdit, columns, {
    tables: linkedTables,
    revision: String(attempt),
    savedChanges,
    onRowsChanged: reload,
    onRemove: (column) => columnCard?.remove(column),
  });
  const cardItems = columnCard?.items;
  const connectItems = connect?.items;
  const columnItems = useCallback(
    (column: TableColumn, first: boolean) => [
      ...(connectItems?.(column) ?? []),
      ...(cardItems?.(column, first) ?? []),
    ],
    [cardItems, connectItems],
  );
  // DG-585 (grips and widths): a moved or sized column is the person's own look too.
  const setOrder = useCallback(
    (order: readonly string[]) => dispatchLook({ type: "setOrder", order }),
    [dispatchLook],
  );
  const setWidths = useCallback(
    (widths: Readonly<Record<string, number>>) =>
      dispatchLook({ type: "setWidths", widths }),
    [dispatchLook],
  );
  useEffect(() => {
    if (addedKey === null) return;
    // The new column reaches the grid with the reloaded definition: look again for a few seconds.
    let tries = 0;
    let timer = 0;
    const look = () => {
      const cell = document.querySelector<HTMLElement>(
        `[data-slot="table-grid"] tbody [data-grid-col="${CSS.escape(addedKey)}"]`,
      );
      if (cell) {
        // The grid's active cell, not focus alone: its ring shows, and an arrow key or a paste
        // starts from it.
        activateCell(cell, true);
        setAddedKey(null);
      } else if (++tries < 50) timer = window.setTimeout(look, 100);
      else setAddedKey(null);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [addedKey, columns]);
  // DG-585: "Show only" in a cell's context menu narrows the view to that value.
  const showOnly = useCallback(
    (filter: ViewFilter) => dispatchLook({ type: "showOnly", filter }),
    [dispatchLook],
  );
  // Review N1: a drag of a column's edge changes the width at every step; the width stays live in
  // the look, but this browser keeps it once, when the drag ends (the pointer is let go), or 250 ms
  // after the last step (Alt+Left/Right), or when the page closes. Any other change is kept at once.
  const lookStore = useMemo(() => createDeferredStore(), []);
  const lastStored = useRef<{ key: string; state: ViewState } | null>(null);
  useEffect(() => {
    const state = held.state;
    const before = lastStored.current;
    lastStored.current = { key: viewKey, state };
    const write = () =>
      storeView(browserStorage(), tableId, view, state, saved);
    if (before?.key === viewKey && onlyWidthsChanged(before.state, state))
      lookStore.later(write);
    else lookStore.now(write);
  }, [held.state, tableId, view, saved, viewKey, lookStore]);
  useEffect(() => {
    // After the grid's own pointer-up handler has set the last width.
    const letGo = () => window.setTimeout(() => lookStore.flush(), 0);
    document.addEventListener("pointerup", letGo, true);
    document.addEventListener("mouseup", letGo, true);
    document.addEventListener("touchend", letGo, true);
    return () => {
      document.removeEventListener("pointerup", letGo, true);
      document.removeEventListener("mouseup", letGo, true);
      document.removeEventListener("touchend", letGo, true);
      lookStore.flush();
    };
  }, [lookStore]);
  // DG-585 (V1, V2): an editor's look becomes the view's for everyone; offered while the look differs
  // in filter, sort, group, hidden columns, column order or widths (design A: the order and widths
  // go to the table's columns), never on a phone (V1). Once saved, the saved view equals the look,
  // so the look this browser kept is forgotten.
  const saveLook = useSaveForEveryone(tableId, canEdit);
  const viewTab = definition.views.find((v) => v.id === view);
  const offerSave =
    saveLook && viewTab && !narrow && shapeDiffers(look, saved)
      ? () => saveLook(viewTab, look, columns)
      : null;
  // DG-585 (V4 to V8): an editor makes, renames and deletes views from the tabs, not on a phone.
  const viewActions = useViewActions(tableId, canEdit && !narrow);
  const views = definition.views;
  const tabsEditing = useMemo(
    () =>
      viewActions
        ? {
            refusal: (kind: "grid" | "board") =>
              newViewRefusal(kind, views, columns),
            onAdd: (kind: "grid" | "board") =>
              viewActions.add(kind, look, views, columns),
            onRename: (tab: (typeof views)[number], name: string) =>
              viewActions.rename(tab, name),
            onDelete: (tab: (typeof views)[number]) =>
              viewActions.remove(tab, views),
          }
        : null,
    [viewActions, views, columns, look],
  );
  // V9, V11: a board lays its rows out by its choice or person column (the look's, when a board can
  // use it). On a phone a board shows the list, like every view.
  const boardGroup =
    viewKind === "board" ? boardGroupFor(look.group, columns) : null;
  const showBoard = boardGroup !== null && !narrow;

  // What the server is asked: the saved view as it is while the person has not changed it, else
  // the person's own conditions (the saved view then is not sent, it is already in them).
  // Hiding columns or changing the row height never changes the rows asked for.
  const dirty = queryDirty(look, saved, columns);
  const sendView = dirty ? null : view;
  const filterText = dirty ? filterParam(look.filters, columns) : null;
  const sortText = rowsSort(look, { dirty, board: boardGroup !== null });
  const apiFilter = useMemo(
    () => (dirty ? toApiFilter(look.filters, columns) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterText],
  );
  const groupKey = viewKind === "board" ? boardGroup : look.group;
  const countsKey = JSON.stringify([
    tableId,
    sendView,
    filterText,
    groupKey,
    attempt,
  ]);
  const [firstPage, setFirstPage] = useState<{
    readonly key: string;
    readonly values: readonly (string | null)[];
  } | null>(null);
  const [counts, setCounts] = useState<{
    readonly key: string;
    readonly result: GroupCountResult;
  } | null>(null);
  const inflight = useRef<AbortController | null>(null);
  // L27: rows a person let go of that no longer match the view's conditions; the next read of the
  // view forgets them (it does not return them).
  const [outOfView, setOutOfView] = useState<ReadonlySet<string>>(NO_IDS);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // DG-585 (L27): a row being worked in stays in place until the person leaves it. A change of
  // tab, look or Find lets every row go (the rows are then read or arranged again); a change of a
  // row's cells holds it by the cells it had (`table-row-hold.ts`).
  const holdKey = JSON.stringify([
    viewKey,
    filterText,
    sortText,
    groupKey,
    find,
  ]);
  const [hold, setHold] = useState<{
    readonly key: string;
    readonly rows: readonly TableRow[];
    readonly workedIn: HeldCells;
  }>(() => ({ key: holdKey, rows, workedIn: NO_HELD }));
  // The question the rows on the page answer, and those rows as they are now (with every edit).
  const answered = useRef<string | null>(null);
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  const holdNow = useRef({
    workedIn: hold.workedIn,
    rows,
    look,
    conditions: null as ReturnType<typeof judgedConditions>,
    find,
    viewName: "",
  });
  // DG-589: what other people change is laid into the rows while the page is open.
  const editingNow = useRef<ReturnType<typeof useTableEditing> | null>(null);
  const live = useTableLive({
    tableId,
    revisionId,
    me: me?.id ?? null,
    root: page,
    rows: () => editingNow.current?.rowsNow() ?? rowsNow.current,
    lay: (next) => editingNow.current?.layRows(next),
    judge: () => ({
      look: holdNow.current.look,
      conditions: holdNow.current.conditions,
      columns,
      find: holdNow.current.find,
      textOf: cellText,
    }),
    hasMore: () => cursor !== null,
    columns: () => columns,
    held: () => holdNow.current.workedIn,
    unsent: (id) => editingNow.current?.unsentRow(id) ?? false,
    onPeople: learnPeople,
    onReload: reload,
    onStale: () => {
      setSavedChanges((n) => n + 1);
      if (cursor === null) return;
      fetchRowCount(tableId, {
        view: sendView,
        filter: apiFilter,
        signal: inflight.current?.signal,
      })
        .then(setTotal)
        .catch(() => undefined);
    },
    onTable: () => onTable?.(),
  });

  // The first page of the shown view, again after a tab or a retry; the server counts the rows.
  // The same question asked again (a column deleted, rows restored) keeps the sheet on screen
  // until the answer comes; only another question empties it.
  useEffect(() => {
    const controller = new AbortController();
    inflight.current = controller;
    const question = JSON.stringify([
      tableId,
      sendView,
      filterText,
      sortText,
      groupKey,
    ]);
    const kept =
      answered.current === question && rowsNow.current.length > 0
        ? rowsNow.current
        : null;
    const holdsEdits = readGuard.begin();
    setMoreFailed(false);
    if (kept) setStatus("ready");
    else {
      answered.current = null;
      live.empty();
      setStatus("loading");
      setRows([]);
      setCursor(null);
      setTotal(null);
      setUnsortable([]);
      setOutOfView(NO_IDS);
    }
    fetchRowsPage(tableId, {
      view: sendView,
      filter: filterText,
      sort: sortText,
      after: null,
      signal: controller.signal,
    })
      .then((page) => {
        if (controller.signal.aborted) return;
        learnPeople(page.people);
        // An edit made meanwhile may not be in this answer: it is asked for once more. Rows on
        // the page stay until then; an empty sheet shows this answer first.
        const whole = holdsEdits();
        if (kept) {
          if (!whole) return;
          // Rows read again are not a person's changes: none of them is held in place.
          setHold({ key: holdKey, rows: page.rows, workedIn: NO_HELD });
          setOutOfView(NO_IDS);
          if (page.nextCursor === null) setTotal(null);
        }
        answered.current = question;
        live.adopt(page);
        setCursor(page.nextCursor);
        setUnsortable(page.unsortableColumns);
        setLinked((held) => {
          const hidden = page.hiddenColumns ?? [];
          const closed = page.closedLinks ?? [];
          const left = page.leftOut ?? [];
          const next: LinkedParts = {
            shows: page.linkedColumns ?? {},
            closed,
            // In Public a link that was left out has nothing to show: its column goes too.
            absent: [...hidden, ...closed.filter((key) => left.includes(key))],
            leftOut: left.filter(
              (key) => !hidden.includes(key) && !closed.includes(key),
            ),
            copiedAt: page.copiedAt ?? null,
            waitingRequest: page.waitingRequest ?? null,
          };
          // The same answer keeps the same columns, so nothing is drawn or asked for again.
          return JSON.stringify(held) === JSON.stringify(next) ? held : next;
        });
        setStatus("ready");
        if (groupKey !== null && page.nextCursor !== null)
          setFirstPage({
            key: countsKey,
            values: [
              // A many-valued cell has no count query ("is" does not match it): it is left out.
              ...new Set(
                page.rows
                  .filter((r) => !Array.isArray(r.cells[groupKey]))
                  .map((r) => groupValue(r.cells[groupKey])),
              ),
            ],
          });
        if (page.nextCursor !== null)
          fetchRowCount(tableId, {
            view: sendView,
            filter: apiFilter,
            signal: controller.signal,
          })
            .then((n) => {
              if (!controller.signal.aborted) setTotal(n);
            })
            .catch(() => undefined);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // A refused sort or condition is dropped (and the server's reason said); the rows then
        // read again from the first page.
        const outcome = isTableApiError(error)
          ? applyRefusal(look, {
              code: error.code,
              key: error.key,
              message: error.message,
            })
          : null;
        if (outcome?.handled) {
          if (outcome.toast) toast(outcome.toast);
          setHeld({ key: viewKey, state: outcome.state });
          return;
        }
        // The server answers any value it cannot read (a renamed option in a look kept in this
        // browser) with a bare 400 "invalid-request". A look that differs from the saved view is
        // dropped once, with a notice; the saved view alone failing keeps the error (no loop).
        if (isTableApiError(error) && error.status === 400 && dirty) {
          toast(SAVED_VIEW_RESET_NOTICE);
          setHeld({ key: viewKey, state: saved });
          return;
        }
        answered.current = null;
        setStatus("failed");
      });
    return () => controller.abort();
    // `look` is read for a refusal only; what changes the request is `filterText` and `sortText`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableId, sendView, filterText, sortText, groupKey, attempt]);

  // Rows per group over the whole view: asked once per change of the view (not per page, not for
  // Find), after a pause, for the groups the first page shows, and not at all above the cap.
  useEffect(() => {
    if (!firstPage || firstPage.key !== countsKey || groupKey === null) return;
    const column = columns.find((c) => c.key === groupKey);
    const type = column?.type;
    // A choice or person column can be asked for by value; any other shows what is loaded.
    if (!column || (type !== "choice" && type !== "person")) {
      setCounts({
        key: countsKey,
        result: { kind: "counts", totals: new Map() },
      });
      return;
    }
    return scheduleGroupCounts({
      // A board's lanes are every option, loaded or not: each lane gets the whole view's count.
      values:
        viewKind === "board"
          ? countedLaneValues(column, firstPage.values)
          : firstPage.values,
      load: (values, signal) =>
        fetchGroupCounts(tableId, {
          view: sendView,
          filter: apiFilter,
          groupKey,
          values,
          signal,
        }),
      onResult: (result) => setCounts({ key: countsKey, result }),
    });
    // The first page of this view is all it depends on: later pages never ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstPage, countsKey]);
  // An answer for another view is never shown.
  const current = counts?.key === countsKey ? counts.result : null;
  const groupTotals = useMemo(
    () =>
      current?.kind === "counts"
        ? current.totals
        : new Map<string | null, number>(),
    [current],
  );
  const countsOff =
    groupKey !== null && cursor !== null && current?.kind === "off";

  // DG-585 totals: while more rows wait on the server, each totalled number column (or number
  // formula) is summed over the whole view by the server, once per change of the view and again
  // after a saved change; until the answer comes (or when it fails) the loaded rows' total shows.
  // The previous answer stays shown while a saved change is asked again.
  const totalled = useMemo(
    () => totalledColumns(columns, notDrawn),
    [columns, notDrawn],
  );
  const summable = useMemo(
    () => serverSummable(columns, totalled),
    [columns, totalled],
  );
  const totalsKey = JSON.stringify([tableId, sendView, filterText, attempt]);
  const moreWaiting =
    cursor !== null && status !== "loading" && status !== "failed";
  const [sums, setSums] = useState<{
    readonly key: string;
    readonly values: ReadonlyMap<string, ColumnSum>;
  } | null>(null);
  useEffect(() => {
    if (!moreWaiting || summable.length === 0) return;
    return scheduleColumnTotals({
      keys: summable,
      load: (key, signal) =>
        fetchColumnSum(tableId, {
          view: sendView,
          filter: apiFilter,
          sum: key,
          signal,
        }),
      onResult: (values) => setSums({ key: totalsKey, values }),
    });
    // The view, the columns summed and each saved change ask again; a later page never does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalsKey, moreWaiting, summable.join(","), savedChanges]);

  const fetchMore = useCallback(() => {
    if (cursor === null || status !== "ready") return;
    const controller = inflight.current;
    setStatus("more");
    setMoreFailed(false);
    fetchRowsPage(tableId, {
      view: sendView,
      filter: filterText,
      sort: sortText,
      after: cursor,
      signal: controller?.signal,
    })
      .then((page) => {
        if (controller?.signal.aborted) return;
        learnPeople(page.people);
        live.join(page);
        setCursor(page.nextCursor);
        setStatus("ready");
      })
      .catch(() => {
        // The rows already read stay; the footer says what failed and offers a retry.
        if (controller?.signal.aborted) return;
        setMoreFailed(true);
        setStatus("ready");
      });
  }, [
    cursor,
    status,
    tableId,
    sendView,
    filterText,
    sortText,
    learnPeople,
    live,
  ]);
  // The grid asks for more as the end comes into view; after a failure only the footer's retry
  // asks again, so a broken page is not requested in a loop. While Find has text the short list
  // always shows its end, so the grid would read every page by itself: then only the note's
  // "Load more" reads a page, and the grid is told there is no more (`gridHasMore`), so clearing
  // Find tells it again and its end-of-list watch re-arms even when every loaded row matched and
  // the row count did not change (DG-585 walk carry-over).
  const finding = find.trim() !== "";
  const gridHasMore = cursor !== null && !finding;
  const loadMore = useCallback(() => {
    if (!moreFailed && !finding) fetchMore();
  }, [fetchMore, moreFailed, finding]);

  const setBusy = live.setBusy;
  const onSaving = useCallback(
    (phase: SavingState) => {
      setBusy(phase === "saving");
      readGuard.saving(phase === "saving");
      if (savedTimer.current) clearTimeout(savedTimer.current);
      setSaving(phase);
      if (phase === "saved") setSavedChanges((n) => n + 1);
      if (phase === "saved")
        savedTimer.current = setTimeout(() => setSaving("idle"), 2000);
    },
    [readGuard, setBusy],
  );
  useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    },
    [],
  );

  const tableEditing = useTableEditing({
    tableId,
    columns,
    rows,
    setRows: setOwnRows,
    setLiveRows: setRows,
    onLanded: live.landed,
    authorOf: live.authorOf,
    canEdit,
    onSaving,
    onRowCount: (delta) => setTotal((n) => (n === null ? n : n + delta)),
    me: me?.id ?? null,
    // DG-585: a row added while an "is" condition holds takes its value, so it stays in view.
    filters: look.filters,
    // Paste fills the columns in the order the person sees them (their own column order).
    order: look.order,
    beside: () => heldFamily(tableId)?.tables ?? [],
  });
  editingNow.current = tableEditing;
  // DG-585 (row move), owner rule: a row grip only on a small, plain list an editor sees whole.
  const rowMove = rowMoveAllowed({
    canEdit,
    narrow,
    sorted: look.sort !== null,
    grouped: look.group !== null,
    allLoaded: cursor === null && status === "ready",
    count: rows.length,
  });
  // DG-585: the choice picker's "Add" (a definition change, then the cell through the grid's write).
  // The cell is set once the saved definition holds the new choice: set at once, it would be
  // checked against the options from before the save and drawn as not one of them (W56).
  const [choiceToSet, setChoiceToSet] = useState<{
    readonly rowId: string;
    readonly key: string;
    readonly word: string;
  } | null>(null);
  const addChoice = useAddChoice(
    tableId,
    canEdit,
    useCallback((rowId: string, key: string, value: unknown) => {
      if (typeof value === "string")
        setChoiceToSet({ rowId, key, word: value });
    }, []),
  );
  useEffect(() => {
    if (choiceToSet === null) return;
    const column = columns.find((c) => c.key === choiceToSet.key);
    if (!column?.options?.includes(choiceToSet.word)) return;
    setChoiceToSet(null);
    tableEditing.pickCell(choiceToSet.rowId, choiceToSet.key, choiceToSet.word);
  }, [choiceToSet, columns, tableEditing]);
  // Everyone a person picker's search finds is named from then on: in cells and as the author of
  // a change in the opened row (the same people route; no other name source).
  const editing = {
    ...tableEditing,
    searchPeople: async (q: string, signal: AbortSignal) => {
      const found = await tableEditing.searchPeople(q, signal);
      learnPeople(
        Object.fromEntries(found.map((p) => [p.id, p.displayName] as const)),
      );
      return found;
    },
  };
  // The opened row edits through the grid's one-cell write (DG-585, "edit there"); its picker
  // names the people it finds as the grid's does.
  const rowFieldEditing = {
    setCell: tableEditing.setCell,
    searchPeople: editing.searchPeople,
    onPersonPicked,
    clash: tableEditing.clash,
    authorOf: live.authorOf,
    me: me?.id ?? null,
  };

  const [movedOut, setMovedOut] = useState<string | null>(null);
  let workedIn = hold.workedIn;
  if (hold.key !== holdKey) {
    // A change of Find keeps the loaded rows: a held row out of the view's conditions leaves now
    // (a change of tab or look reads the rows again, which forgets this).
    if (hold.workedIn.size > 0) {
      const gone = releaseOf(
        rows,
        hold.workedIn,
        judgedConditions(
          toApiFilter(look.filters, columns),
          columns,
          me?.id ?? null,
        ),
        columns,
        "",
        cellText,
      ).outOfView;
      if (gone.length > 0) setOutOfView((ids) => new Set([...ids, ...gone]));
    }
    workedIn = NO_HELD;
    setHold({ key: holdKey, rows, workedIn });
    if (movedOut !== null) setMovedOut(null);
  } else if (hold.rows !== rows) {
    // DG-589: a row someone else changed is no row this person works in.
    workedIn = noteChanges(hold.workedIn, hold.rows, rows, live.isLaid);
    // The next change of a row ends what the bar said about the last one.
    if (workedIn !== hold.workedIn && movedOut !== null) setMovedOut(null);
    setHold({ key: holdKey, rows, workedIn });
  }
  // The view's conditions as this page judges the rows it holds: "@me" is the signed-in person.
  const conditions = useMemo(
    () =>
      judgedConditions(
        toApiFilter(look.filters, columns),
        columns,
        me?.id ?? null,
      ),
    [look.filters, columns, me?.id],
  );
  const viewName = definition.views.find((v) => v.id === view)?.name ?? "";
  // DG-589: the look that places the rows on the page: a board's lanes are no arranged groups, a
  // card follows its value at once.
  const placingLook = useMemo(
    () => (viewKind === "board" ? { ...look, group: null } : look),
    [look, viewKind],
  );
  holdNow.current = {
    workedIn,
    rows,
    look: placingLook,
    conditions,
    find,
    viewName,
  };
  // DG-589: the rows that wait for Show stay where the cells they had place them.
  const waitingPlaced = live.held.placed;
  const placedBy = useMemo<HeldCells>(
    () =>
      waitingPlaced.size === 0
        ? workedIn
        : new Map([...workedIn, ...waitingPlaced]),
    [workedIn, waitingPlaced],
  );
  // Another Find text arranges the rows by their values again: nothing waits any more.
  const showWaiting = live.show;
  useEffect(() => showWaiting(), [find, showWaiting]);
  // Letting go: the rows are arranged by their new values; a row that no longer matches leaves the
  // list, and the tools bar says where it went.
  const releaseWaiting = live.release;
  const letGo = useCallback(() => {
    const now = holdNow.current;
    if (now.workedIn.size === 0) return;
    const release = releaseOf(
      now.rows,
      now.workedIn,
      now.conditions,
      columns,
      now.find,
      cellText,
    );
    setHold((h) => ({ ...h, workedIn: NO_HELD }));
    if (release.outOfView.length > 0)
      setOutOfView((ids) => new Set([...ids, ...release.outOfView]));
    const placed = placeLetGo(
      now.rows,
      new Set(now.workedIn.keys()),
      now.look,
      columns,
    );
    releaseWaiting(now.workedIn.keys());
    if (placed !== now.rows) setOwnRows(placed);
    setMovedOut(
      release.outOfView.length > 0
        ? TABLE_LABELS.movedOutOfView(now.viewName)
        : release.outOfSearch
          ? TABLE_LABELS.movedOutOfSearch
          : null,
    );
  }, [columns, releaseWaiting, setOwnRows]);
  // Show: the person's conditions and Find are dropped, so the row that went shows again.
  const showMoved = useCallback(() => {
    dispatchLook({
      type: "reset",
      to: { ...holdNow.current.look, filters: [] },
    });
    setFind("");
    setMovedOut(null);
  }, [dispatchLook]);
  // Leaving the rows: a press or focus outside them (not in a picker, menu, dialog or toast).
  const body = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const outside = (event: Event) => {
      if (holdNow.current.workedIn.size === 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (body.current?.contains(target) || target.closest(KEEPS_HOLD)) return;
      letGo();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [letGo]);
  // Leaving the row: a cell of a row not held is selected.
  const onCellSelectionChange = useCallback(
    (ranges: Parameters<typeof tableEditing.onCellSelectionChange>[0]) => {
      tableEditing.onCellSelectionChange(ranges);
      const last = ranges[ranges.length - 1];
      const now = holdNow.current.workedIn;
      if (
        last &&
        now.size > 0 &&
        (!now.has(last.anchorRowId) || !now.has(last.focusRowId))
      )
        letGo();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tableEditing.onCellSelectionChange, letGo],
  );
  // The grid's editing, with the selection that lets a held row go.
  const gridEditing = { ...editing, onCellSelectionChange };

  // The rows as shown: the person's sort inside groups, then only those that hold the Find text.
  // A held row is placed and found by the cells it had; a row let go out of the view is not shown
  // (unless an undo brought it back into the view). A moved or sized column arranges no row, so
  // a drag of a column's edge does not arrange the rows again at every step.
  const rowLook = useMemo(
    () => ({
      filters: look.filters,
      sort: look.sort,
      group: look.group,
      hidden: look.hidden,
      rowHeight: look.rowHeight,
    }),
    [look.filters, look.sort, look.group, look.hidden, look.rowHeight],
  );
  const shown = useMemo(() => {
    const kept =
      outOfView.size === 0
        ? rows
        : rows.filter(
            (r) =>
              !outOfView.has(r.id) ||
              rowMatchesConditions(
                waitingPlaced.get(r.id) ?? r.cells,
                conditions,
                columns,
              ),
          );
    const arranged = arrangeWithHeld(kept, rowLook, columns, placedBy);
    if (find.trim() === "") return arranged;
    // Find looks at every column's text, the hidden ones too.
    return arranged.filter((r) =>
      rowMatchesFind(placeCells(r, placedBy), columns, find, cellText),
    );
  }, [
    rows,
    rowLook,
    columns,
    find,
    placedBy,
    waitingPlaced,
    outOfView,
    conditions,
  ]);
  const visit = useRowVisit(tableId, {
    openRow,
    onOpenRow: setOpenRow,
    rows: shown,
    ready: status === "ready",
    revision: String(attempt),
  });
  // The server's totals, used only while more rows wait and Find is empty (Find totals the rows
  // it shows); with every row loaded the loaded rows are the whole view.
  const serverTotals = useMemo(() => {
    const out = new Map<string, TotalValue>();
    if (cursor === null || finding || sums?.key !== totalsKey) return out;
    for (const column of totalled) {
      const sum = sums.values.get(column.key);
      if (sum && column.total)
        out.set(column.key, serverTotal(sum, column.total));
    }
    return out;
  }, [cursor, finding, sums, totalsKey, totalled]);
  const totalsLine = useMemo(() => {
    const values = new Map<string, TotalValue>();
    for (const column of totalled) {
      if (!column.total) continue;
      values.set(
        column.key,
        serverTotals.get(column.key) ??
          loadedTotal(
            shown.map((r) => r.cells[column.key]),
            column.total,
          ),
      );
    }
    const note = totalsNote({
      rowCount: finding ? shown.length : cursor === null ? rows.length : total,
      loaded: shown.length,
      hasMore: cursor !== null && !finding,
      found: finding,
      totalled,
      summed: new Set(serverTotals.keys()),
      skipped: [...values.values()].reduce((n, v) => n + v.skipped, 0),
    });
    return {
      totals: footerTotals(totalled, (c) => values.get(c.key)),
      totalsNote: note,
    };
  }, [totalled, serverTotals, shown, finding, cursor, rows.length, total]);

  const filterPeople = {
    known: knownPeople,
    nameOf: personName,
    ...(me !== null ? { me: me.id } : {}),
    // A reader has no person search (the server refuses it): the people the table shows are
    // theirs to pick from.
    ...(canEdit ? { search: editing.searchPeople } : {}),
  };
  const colouring = useTableColours({
    tableId,
    colours: definition.colours,
    columns: seen,
    me: me?.id ?? null,
    canEdit,
    people: filterPeople,
  });
  if (status === "failed")
    return <TableFailed onRetry={() => setAttempt((n) => n + 1)} />;

  const tabs = (
    <TableTabs
      views={definition.views}
      selected={view ?? ""}
      onSelect={setView}
      editing={tabsEditing}
    />
  );
  const tools = (
    <TableToolbar>
      <LiveChangesNote count={live.count} onShow={live.show} />
      <TableTools
        columns={seen}
        state={look}
        dispatch={dispatchLook}
        unsortable={unsortable}
        find={find}
        onFind={setFind}
        showRowHeight={gridView && !narrow}
        board={viewKind === "board"}
        people={filterPeople}
        filterAsked={filterAsked}
        colourSlot={colouring.tool}
      />
    </TableToolbar>
  );

  return (
    <div
      ref={page}
      data-slot="table-asset-view"
      data-state="ready"
      data-can-edit={canEdit ? "true" : "false"}
      className="flex size-full min-h-0 min-w-0 flex-col bg-canvas"
    >
      {viewsSlot
        ? createPortal(
            // Many views scroll inside the bar's middle; the name and the tools keep their room.
            <div className="max-w-[min(32rem,34vw)] overflow-x-auto py-1">
              {tabs}
            </div>,
            viewsSlot,
          )
        : null}
      {actionsSlot ? createPortal(tools, actionsSlot) : null}
      {viewsSlot && actionsSlot ? null : (
        // A phone, whose bar holds the name and More only.
        <header className="flex min-w-0 flex-col border-b border-border bg-card px-2 pt-1">
          {viewsSlot ? null : (
            <div className="min-w-0 overflow-x-auto py-1">{tabs}</div>
          )}
          {actionsSlot ? null : tools}
        </header>
      )}
      {countsOff ? (
        <p
          data-slot="table-counts-off"
          role="status"
          className="px-4 pt-1 text-caption text-muted-foreground"
        >
          {COUNTS_OFF_LABEL}
        </p>
      ) : null}
      {live.mode === "paused" ? <LivePausedLine /> : null}
      {linked.waitingRequest ? (
        <RequestWaitingLine
          proposalId={linked.waitingRequest}
          onTakenBack={reload}
        />
      ) : null}
      <div
        ref={body}
        // The rows are the sheet itself, edge to edge; a board's lanes bring their own margin.
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-card"
      >
        {narrow ? (
          // A phone shows the rows as a list; one tap opens the row full width (RS-45 phone).
          <TableRowList
            colourOf={colouring.colourOf}
            columns={columns}
            hidden={notDrawn}
            rows={shown}
            personName={personName}
            openRowId={openRow}
            onOpenRow={setOpenRow}
            loading={status === "loading"}
            hasMore={cursor !== null}
            loadingMore={status === "more"}
            onLoadMore={loadMore}
          />
        ) : showBoard ? (
          <TableBoard
            colourOf={colouring.colourOf}
            columns={columns}
            rows={shown as TableRow[]}
            group={boardGroup}
            groupTotals={groupTotals}
            hidden={notDrawn}
            personName={personName}
            canEdit={canEdit}
            openRowId={openRow}
            onOpenRow={setOpenRow}
            onMove={(rowId, value) =>
              tableEditing.setCell(rowId, boardGroup, value)
            }
            onAdd={(name, value) =>
              tableEditing.addRowFromText(
                name,
                value === null ? {} : { [boardGroup]: value },
              )
            }
            onUndo={tableEditing.undo}
            onRedo={tableEditing.redo}
            loading={status === "loading"}
            hasMore={cursor !== null}
            loadingMore={status === "more"}
            onLoadMore={loadMore}
          />
        ) : (
          <TableGrid
            colourOf={colouring.colourOf}
            columns={columns}
            rows={shown as TableRow[]}
            hidden={notDrawn}
            group={look.group}
            groupTotals={groupTotals}
            rowHeight={gridView ? look.rowHeight : DEFAULT_ROW_HEIGHT}
            canEdit={canEdit}
            editing={gridEditing}
            held={placedBy}
            personName={personName}
            onPersonPicked={onPersonPicked}
            addChoice={addChoice}
            loading={status === "loading"}
            hasMore={gridHasMore}
            loadingMore={status === "more"}
            onLoadMore={loadMore}
            onOpenRow={setOpenRow}
            onShownFrom={(column, row) =>
              sayShownFrom(column, row, columns, tableId)
            }
            {...(connect
              ? { offers: connect.offers, onConnect: connect.openConnect }
              : {})}
            onToggleInternal={toggleInternal}
            onFilterBy={filterBy}
            onGroupBy={groupBy}
            onHide={hideColumn}
            {...(columnCard
              ? { columnCard: columnItems, onAddColumn: columnCard.add }
              : {})}
            sort={look.sort}
            onSort={setSort}
            unsortable={unsortable}
            order={look.order}
            widths={look.widths}
            onOrder={setOrder}
            onWidths={setWidths}
            onShowOnly={showOnly}
            showOnlyFull={look.filters.length >= MAX_CONDITIONS}
            rowMove={rowMove}
          />
        )}
      </div>
      <TableRowPanel
        colourOf={colouring.colourOf}
        tableId={tableId}
        tableTitle={definition.title}
        columns={seen}
        rows={shown}
        rowId={openRow}
        onRowChange={setOpenRow}
        canEdit={canEdit}
        personName={personName}
        onRestored={reload}
        editing={rowFieldEditing}
        visited={visit.visited}
        {...(visit.onBack ? { onBack: visit.onBack } : {})}
        onVisit={visit.onVisit}
        onDelete={(id) => tableEditing.deleteRows([id])}
        {...(narrow ? {} : { top: pageTop })}
      />
      {columnCard?.view}
      {connect?.view}
      <ExposureAsk />
      <UndoBeside
        steps={tableEditing.awaySteps}
        onDone={tableEditing.awayDone}
        me={me?.id ?? null}
        onSaving={onSaving}
      />
      {tableEditing.clash.open.map((clash) => {
        // The opened row asks under the value itself.
        const column = columns.find((c) => c.key === clash.key);
        const row = rows.find((r) => r.id === clash.rowId);
        return column && row && clash.rowId !== openRow ? (
          <CellClashPopover
            key={`${clash.rowId}\u0000${clash.key}`}
            clash={clash}
            root={page}
            column={column}
            theirs={row.cells[clash.key] ?? null}
            author={clash.author}
            personName={personName}
            onAnswer={(keepMine) => {
              tableEditing.clash.drop(clash);
              if (keepMine)
                tableEditing.setCell(clash.rowId, clash.key, clash.mine);
            }}
          />
        ) : null;
      })}
      <TableFooter
        loaded={rows.length}
        total={cursor === null ? rows.length : total}
        hasMore={cursor !== null}
        moreFailed={moreFailed}
        onRetryMore={fetchMore}
        saving={saving}
        fixedOn={fixedDay(linked.copiedAt)}
        // Only the grid's columns have totals: a phone's list and a board say nothing of them.
        {...(showsTotals({ narrow, grid: gridView }) ? totalsLine : {})}
      >
        <TableLookLine
          columns={columns}
          state={look}
          saved={saved}
          dispatch={dispatchLook}
          find={find}
          loaded={rows.length}
          hasMore={cursor !== null}
          onLoadMore={fetchMore}
          onSaveForEveryone={offerSave}
          movedOut={
            movedOut === null ? null : { text: movedOut, onShow: showMoved }
          }
          people={filterPeople}
        />
      </TableFooter>
    </div>
  );
}

/**
 * A phone-width screen: the rows show as a list, Row height is hidden (the prototype's), and the
 * page offers no editing (`tableCanEdit`).
 */
function useNarrow(): boolean {
  const query = "(max-width: 767px)";
  const [narrow, setNarrow] = useState(
    () => typeof matchMedia === "function" && matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(query);
    const on = () => setNarrow(media.matches);
    on();
    media.addEventListener?.("change", on);
    return () => media.removeEventListener?.("change", on);
  }, []);
  return narrow;
}

function TableFailed({ onRetry }: { readonly onRetry?: () => void }) {
  return (
    <div
      data-slot="table-asset-view"
      data-state="failed"
      className="flex size-full items-center justify-center bg-canvas p-6"
    >
      <div data-slot="table-error" role="alert">
        <StatePanel
          kind="error"
          title={TABLE_LABELS.loadFailed}
          actions={
            onRetry ? (
              <Button onClick={onRetry}>{TABLE_LABELS.retry}</Button>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}

function TableSkeleton() {
  return (
    <div
      data-slot="table-asset-view"
      data-state="loading"
      aria-busy="true"
      className="size-full overflow-hidden bg-canvas"
    >
      <div
        data-slot="table-skeleton"
        aria-hidden="true"
        className="flex w-full flex-col gap-3 p-4"
      >
        <div className="h-8 w-1/3 rounded-md bg-surface-muted motion-safe:animate-pulse" />
        <div className="h-72 w-full rounded-lg bg-surface-muted motion-safe:animate-pulse" />
      </div>
    </div>
  );
}
