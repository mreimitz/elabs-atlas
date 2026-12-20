/**
 * DG-585: the table page's body, shown below the shared asset bar: title, the views as tabs, the
 * tools bar (a slot), the grid and the footer. `canEdit` comes from the server's access answer;
 * for a reader nothing is editable and there is no new-row line.
 *
 * Rows are read in pages from the rows API (`onLoadMore`), never all at once, and the grid
 * virtualises them, so a table of 100,000 rows stays usable. Switching tabs reads the first page
 * of that view again. States: loading (grey bars, no spinner), failed ("could not be loaded"
 * with Try again), ready. A reader without access never reaches this view.
 */
import { Button, StatePanel } from "@elabs-ai/components-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { TABLE_LABELS } from "./labels";
import {
  fetchRowCount,
  fetchRowsPage,
  readTableDefinition,
  resolveView,
  type TableDefinition,
  type TableRow,
} from "./table-client";
import { TableFooter, type SavingState } from "./table-footer";
import { TableGrid, useTableEditing } from "./table-grid";
import { TableTabs } from "./table-tabs";
import { TableToolbar } from "./table-toolbar";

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
  const [saving, setSaving] = useState<SavingState>("idle");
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
    fetchRowsPage(tableId, { view, after: null, signal: controller.signal })
      .then((page) => {
        if (controller.signal.aborted) return;
        setRows(page.rows);
        setCursor(page.nextCursor);
        setStatus("ready");
        if (page.nextCursor !== null)
          fetchRowCount(tableId, { view, signal: controller.signal })
            .then((n) => {
              if (!controller.signal.aborted) setTotal(n);
            })
            .catch(() => undefined);
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("failed");
      });
    return () => controller.abort();
  }, [tableId, view, attempt]);

  const fetchMore = useCallback(() => {
    if (cursor === null || status !== "ready") return;
    const controller = inflight.current;
    setStatus("more");
    setMoreFailed(false);
    fetchRowsPage(tableId, {
      view,
      after: cursor,
      signal: controller?.signal,
    })
      .then((page) => {
        if (controller?.signal.aborted) return;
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
  }, [cursor, status, tableId, view]);
  // The grid asks for more as the end comes into view; after a failure only the footer's retry
  // asks again, so a broken page is not requested in a loop.
  const loadMore = useCallback(() => {
    if (!moreFailed) fetchMore();
  }, [fetchMore, moreFailed]);

  const onSaving = useCallback((phase: SavingState) => {
    if (savedTimer.current) clearTimeout(savedTimer.current);
    setSaving(phase);
    if (phase === "saved")
      savedTimer.current = setTimeout(() => setSaving("idle"), 2000);
  }, []);
  useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    },
    [],
  );

  const editing = useTableEditing({
    tableId,
    columns: definition.columns,
    rows,
    setRows,
    canEdit,
    onSaving,
    onRowCount: (delta) => setTotal((n) => (n === null ? n : n + delta)),
  });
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
          <TableToolbar />
        </div>
      </header>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col px-4 py-2">
        <TableGrid
          columns={definition.columns}
          rows={rows}
          canEdit={canEdit}
          editing={editing}
          loading={status === "loading"}
          hasMore={cursor !== null}
          loadingMore={status === "more"}
          onLoadMore={loadMore}
        />
      </div>
      <TableFooter
        loaded={rows.length}
        total={cursor === null ? rows.length : total}
        hasMore={cursor !== null}
        moreFailed={moreFailed}
        onRetryMore={fetchMore}
        saving={saving}
      />
    </div>
  );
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
