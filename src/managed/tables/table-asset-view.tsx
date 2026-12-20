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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  shownTotalsNote,
  totalledColumns,
  totalsNote,
  type ColumnSum,
  type TotalValue,
} from "./table-totals";
import { TableFooter, type SavingState } from "./table-footer";
import { useManagedSession } from "../session";
import { TableGrid, useTableEditing } from "./table-grid";
import { TableTabs } from "./table-tabs";
import { TableRowList } from "./table-row-list";
import { TableRowPanel } from "./table-row-panel";
import { useColumnCard } from "./table-column-card";
import { useInternalToggle } from "./table-column-internal";
import { useAddChoice } from "./table-choice-add";
import { TableToolbar } from "./table-toolbar";
import { TableTools } from "./table-tools";
import {
  applyRefusal,
  arrangeRows,
  DEFAULT_ROW_HEIGHT,
  browserStorage,
  filterParam,
  groupValue,
  queryDirty,
  loadView,
  reduceView,
  rowMatchesFind,
  savedViewState,
  sortParam,
  storeView,
  toApiFilter,
  type ViewAction,
  type ViewSort,
  type ViewState,
} from "./table-view-state";

export { cellText, gridColumns } from "./table-cell-editors";

export type TableAssetViewState =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly text: string };

export interface TableAssetViewProps {
  readonly state: TableAssetViewState;
  /** The table's asset id: the rows API is addressed by it. */
  readonly tableId?: string;
  /** From the server's access answer; false for a reader. Editing slices read it. */
  readonly canEdit?: boolean;
  /** Reads the table again after a failure. */
  readonly onRetry?: () => void;
}

export function TableAssetView({
  state,
  tableId,
  canEdit = false,
  onRetry,
}: TableAssetViewProps) {
  if (state.status === "failed") return <TableFailed onRetry={onRetry} />;
  if (state.status === "loading") return <TableSkeleton />;
  const definition = readTableDefinition(state.text);
  if (!definition || tableId === undefined)
    return <TableFailed onRetry={onRetry} />;
  return (
    <TableReady definition={definition} tableId={tableId} canEdit={canEdit} />
  );
}

function TableReady({
  definition,
  tableId,
  canEdit,
}: {
  readonly definition: TableDefinition;
  readonly tableId: string;
  readonly canEdit: boolean;
}) {
  // DG-585 "Only for us": the column menu's mark, saved as a change of the definition.
  const toggleInternal = useInternalToggle(tableId, canEdit);
  const [picked, setView] = useState<string | null>(
    definition.views[0]?.id ?? null,
  );
  // A view that is gone (the definition changed under the page) falls back to the first one.
  const view = resolveView(definition.views, picked);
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
  const [saving, setSaving] = useState<SavingState>("idle");
  // DG-585: counts the saved changes, so the server's totals are asked again after each.
  const [savedChanges, setSavedChanges] = useState(0);
  const [find, setFind] = useState("");
  const narrow = useNarrow();
  const gridView =
    (definition.views.find((v) => v.id === view)?.kind ?? "grid") === "grid";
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
  const columns = definition.columns;
  const saved = useMemo(
    () =>
      savedViewState(
        definition.views.find((v) => v.id === view),
        columns,
      ),
    [definition.views, view, columns],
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
  const dispatchLook = useCallback(
    (action: ViewAction) =>
      setHeld((h) => ({
        key: h.key,
        state: reduceView(h.state, action, columns),
      })),
    [columns],
  );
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
  // After Add the focus goes into the new column's first cell, once the grid has drawn it.
  const [addedKey, setAddedKey] = useState<string | null>(null);
  const columnCard = useColumnCard(tableId, canEdit, columns, {
    onHide: hideColumn,
    onRowsChanged: reload,
    // A formula's result in the card is shown for the first row the page holds.
    firstRow: rows[0] ?? null,
    onAdded: setAddedKey,
  });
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
        cell.focus();
        setAddedKey(null);
      } else if (++tries < 50) timer = window.setTimeout(look, 100);
      else setAddedKey(null);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [addedKey, columns]);
  useEffect(() => {
    storeView(browserStorage(), tableId, view, held.state, saved);
  }, [held.state, tableId, view, saved]);

  // What the server is asked: the saved view as it is while the person has not changed it, else
  // the person's own conditions (the saved view then is not sent, it is already in them).
  // Hiding columns or changing the row height never changes the rows asked for.
  const dirty = queryDirty(look, saved, columns);
  const sendView = dirty ? null : view;
  const filterText = dirty ? filterParam(look.filters, columns) : null;
  const sortText = dirty ? sortParam(look) : look.group;
  const apiFilter = useMemo(
    () => (dirty ? toApiFilter(look.filters, columns) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterText],
  );
  const groupKey = look.group;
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
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The first page of the shown view, again after a tab or a retry; the server counts the rows.
  useEffect(() => {
    const controller = new AbortController();
    inflight.current = controller;
    setStatus("loading");
    setMoreFailed(false);
    setRows([]);
    setCursor(null);
    setTotal(null);
    setUnsortable([]);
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
        setRows(page.rows);
        setCursor(page.nextCursor);
        setUnsortable(page.unsortableColumns);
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
    const type = columns.find((c) => c.key === groupKey)?.type;
    // A choice or person column can be asked for by value; any other shows what is loaded.
    if (type !== "choice" && type !== "person") {
      setCounts({
        key: countsKey,
        result: { kind: "counts", totals: new Map() },
      });
      return;
    }
    return scheduleGroupCounts({
      values: firstPage.values,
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
    () => totalledColumns(columns, look.hidden),
    [columns, look.hidden],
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
        setRows((held) => [...held, ...page.rows]);
        setCursor(page.nextCursor);
        setStatus("ready");
      })
      .catch(() => {
        // The rows already read stay; the footer says what failed and offers a retry.
        if (controller?.signal.aborted) return;
        setMoreFailed(true);
        setStatus("ready");
      });
  }, [cursor, status, tableId, sendView, filterText, sortText, learnPeople]);
  // The grid asks for more as the end comes into view; after a failure only the footer's retry
  // asks again, so a broken page is not requested in a loop. While Find has text the short list
  // always shows its end, so the grid would read every page by itself: then only the note's
  // "Load more" reads a page.
  const finding = find.trim() !== "";
  const loadMore = useCallback(() => {
    if (!moreFailed && !finding) fetchMore();
  }, [fetchMore, moreFailed, finding]);

  const onSaving = useCallback((phase: SavingState) => {
    if (savedTimer.current) clearTimeout(savedTimer.current);
    setSaving(phase);
    if (phase === "saved") setSavedChanges((n) => n + 1);
    if (phase === "saved")
      savedTimer.current = setTimeout(() => setSaving("idle"), 2000);
  }, []);
  useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    },
    [],
  );

  const tableEditing = useTableEditing({
    tableId,
    columns: definition.columns,
    rows,
    setRows,
    canEdit,
    onSaving,
    onRowCount: (delta) => setTotal((n) => (n === null ? n : n + delta)),
    me: me?.id ?? null,
  });
  // DG-585: the choice picker's "Add" (a definition change, then the cell through the grid's write).
  const addChoice = useAddChoice(tableId, canEdit, tableEditing.pickCell);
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
  // The rows as shown: the person's sort inside groups, then only those that hold the Find text.
  const shown = useMemo(() => {
    const arranged = arrangeRows(rows, look, columns);
    if (find.trim() === "") return arranged;
    // Find looks at every column's text, the hidden ones too.
    return arranged.filter((r) =>
      rowMatchesFind(r.cells, columns, find, cellText),
    );
  }, [rows, look, columns, find]);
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
    let skipped = 0;
    for (const column of totalled) {
      if (!column.total) continue;
      skipped +=
        serverTotals.get(column.key)?.skipped ??
        loadedTotal(
          shown.map((r) => r.cells[column.key]),
          column.total,
        ).skipped;
    }
    return totalsNote({
      rowCount: finding ? shown.length : cursor === null ? rows.length : total,
      loaded: shown.length,
      hasMore: cursor !== null && !finding,
      found: finding,
      totalled,
      summed: new Set(serverTotals.keys()),
      skipped,
    });
  }, [totalled, serverTotals, shown, finding, cursor, rows.length, total]);

  if (status === "failed")
    return <TableFailed onRetry={() => setAttempt((n) => n + 1)} />;

  return (
    <div
      data-slot="table-asset-view"
      data-state="ready"
      data-can-edit={canEdit ? "true" : "false"}
      className="flex size-full min-h-0 min-w-0 flex-col bg-canvas"
    >
      <header className="flex min-w-0 flex-col gap-2 px-4 pt-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <TableTabs
            views={definition.views}
            selected={view ?? ""}
            onSelect={setView}
          />
          <TableToolbar>
            <TableTools
              columns={columns}
              state={look}
              saved={saved}
              dispatch={dispatchLook}
              unsortable={unsortable}
              find={find}
              onFind={setFind}
              loaded={rows.length}
              hasMore={cursor !== null}
              onLoadMore={fetchMore}
              showRowHeight={gridView && !narrow}
              people={{
                known: knownPeople,
                nameOf: personName,
                // A reader has no person search (the server refuses it): the people the table
                // shows are theirs to pick from.
                ...(canEdit ? { search: editing.searchPeople } : {}),
              }}
            />
          </TableToolbar>
        </div>
      </header>
      {countsOff ? (
        <p
          data-slot="table-counts-off"
          role="status"
          className="px-4 pt-1 text-caption text-muted-foreground"
        >
          {COUNTS_OFF_LABEL}
        </p>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col px-4 py-2">
        {narrow ? (
          // A phone shows the rows as a list; one tap opens the row full width (RS-45 phone).
          <TableRowList
            columns={definition.columns}
            hidden={look.hidden}
            rows={shown}
            personName={personName}
            openRowId={openRow}
            onOpenRow={setOpenRow}
            loading={status === "loading"}
            hasMore={cursor !== null}
            loadingMore={status === "more"}
            onLoadMore={loadMore}
          />
        ) : (
          <TableGrid
            columns={definition.columns}
            rows={shown as TableRow[]}
            hidden={look.hidden}
            group={look.group}
            groupTotals={groupTotals}
            rowHeight={gridView ? look.rowHeight : DEFAULT_ROW_HEIGHT}
            canEdit={canEdit}
            editing={editing}
            personName={personName}
            onPersonPicked={onPersonPicked}
            addChoice={addChoice}
            loading={status === "loading"}
            hasMore={cursor !== null}
            loadingMore={status === "more"}
            onLoadMore={loadMore}
            onOpenRow={setOpenRow}
            onToggleInternal={toggleInternal}
            {...(columnCard ? { columnCard: columnCard.items } : {})}
            sort={look.sort}
            onSort={setSort}
            unsortable={unsortable}
            totals={serverTotals}
          />
        )}
      </div>
      <TableRowPanel
        tableId={tableId}
        tableTitle={definition.title}
        columns={columns}
        rows={shown}
        rowId={openRow}
        onRowChange={setOpenRow}
        canEdit={canEdit}
        personName={personName}
        onRestored={reload}
      />
      {columnCard?.view}
      <TableFooter
        loaded={rows.length}
        total={cursor === null ? rows.length : total}
        hasMore={cursor !== null}
        moreFailed={moreFailed}
        onRetryMore={fetchMore}
        saving={saving}
        // Only the grid has a line at the bottom: a phone's list and a board say nothing of it.
        totalsNote={shownTotalsNote(totalsLine, { narrow, grid: gridView })}
      />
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
