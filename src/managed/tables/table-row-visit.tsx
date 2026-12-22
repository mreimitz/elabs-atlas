/**
 * DG-586: from a linked cell to the row it names in the other table, and back.
 *
 * A visit is asked for here and kept in memory while the page moves to the other table; the table
 * page then opens that row, reading it by its id when it is not among the rows it holds. Each visit
 * remembers the row it came from, so "Back" in the opened row returns, one step at a time.
 */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@elabs-ai/components-ui";
import { CornerUpRight } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { navigate } from "../../routes/use-hash";
import { LINK_LABELS, ROW_LABELS } from "./labels";
import {
  fetchLinkingColumns,
  fetchRowsByIds,
  type LinkingColumn,
  type TableColumn,
  type TableRow,
  type TableTransport,
} from "./table-client";
import { shownFromRow } from "./table-linked-tables";
import { linkedTableId, linkEntries } from "./table-links";

/** A row of a table; without a row, the table itself. */
export interface RowPlace {
  readonly tableId: string;
  readonly rowId: string | null;
}

interface Visits {
  /** The row to open as soon as its table is on screen. */
  readonly ask: (RowPlace & { readonly until: number }) | null;
  /** Each step taken: where it started and where it led. The last one is where "Back" goes. */
  readonly trail: readonly { readonly from: RowPlace; readonly to: RowPlace }[];
}

/** A visit whose table never came on screen is forgotten after this. */
const ASK_MS = 60_000;
const TRAIL_MAX = 50;

const samePlace = (a: RowPlace, b: RowPlace) =>
  a.tableId === b.tableId && a.rowId === b.rowId;

export function createVisits(
  open: (tableId: string) => void,
  now: () => number = Date.now,
) {
  let held: Visits = { ask: null, trail: [] };
  const listeners = new Set<() => void>();
  const set = (next: Visits) => {
    held = next;
    for (const listener of [...listeners]) listener();
  };
  const go = (to: RowPlace, here: string, trail: Visits["trail"]) => {
    set({
      ask: to.rowId === null ? null : { ...to, until: now() + ASK_MS },
      trail,
    });
    if (to.tableId !== here) open(to.tableId);
  };
  return {
    get: () => held,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    visit: (to: RowPlace, from: RowPlace) => {
      // A visit that does not go on from the last one starts a trail of its own.
      const last = held.trail.at(-1);
      const kept = last && samePlace(last.to, from) ? held.trail : [];
      go(to, from.tableId, [...kept, { from, to }].slice(-TRAIL_MAX));
    },
    /** Whether the row was opened by a visit: only then is there a way back. */
    came: (at: RowPlace) => {
      const last = held.trail.at(-1);
      return last !== undefined && samePlace(last.to, at);
    },
    back: () => {
      const last = held.trail.at(-1);
      if (last) go(last.from, last.to.tableId, held.trail.slice(0, -1));
    },
    /** The row asked for in this table, once. */
    take: (tableId: string): string | null => {
      const ask = held.ask;
      if (!ask || ask.tableId !== tableId) return null;
      set({ ...held, ask: null });
      return ask.until < now() ? null : ask.rowId;
    },
  };
}
export type RowVisits = ReturnType<typeof createVisits>;

export const rowVisits: RowVisits = createVisits((id) =>
  navigate({ kind: "managed", view: "document", id }),
);

export interface RowVisitControls {
  /** The opened row when the page's own rows do not hold it. */
  readonly visited: TableRow | null;
  /** Back to the row the visit came from; absent when the opened row was not visited. */
  readonly onBack?: () => void;
  /** Opens a row of another table (or of this one) from the opened row. */
  readonly onVisit: (tableId: string, rowId: string) => void;
}

/** The table page's side of a visit. */
export function useRowVisit(
  tableId: string,
  {
    openRow,
    onOpenRow,
    rows,
    ready,
    revision,
    visits = rowVisits,
    readRows = fetchRowsByIds,
    failed = (message) => void toast.error(message),
  }: {
    readonly openRow: string | null;
    readonly onOpenRow: (rowId: string | null) => void;
    readonly rows: readonly TableRow[];
    /** The page's first rows are here. */
    readonly ready: boolean;
    /** Changes when the table's rows were read again: a visited row is then read again too. */
    readonly revision: string;
    readonly visits?: RowVisits;
    readonly readRows?: typeof fetchRowsByIds;
    readonly failed?: (message: string) => void;
  },
): RowVisitControls {
  const state = useSyncExternalStore(visits.subscribe, visits.get, visits.get);
  // Which row a visit opened: any other row opened later is the page's own.
  const [asked, setAsked] = useState<string | null>(null);
  const [visited, setVisited] = useState<TableRow | null>(null);
  useEffect(() => {
    if (state.ask?.tableId !== tableId) return;
    const rowId = visits.take(tableId);
    if (rowId === null) return;
    setAsked(rowId);
    onOpenRow(rowId);
  }, [state.ask, tableId, visits, onOpenRow]);

  const missing =
    ready && asked !== null && asked === openRow
      ? !rows.some((row) => row.id === asked)
      : false;
  useEffect(() => {
    if (!missing || asked === null) return;
    const controller = new AbortController();
    readRows(tableId, [asked], { signal: controller.signal }).then(
      (page) => {
        if (controller.signal.aborted) return;
        const row = page.rows.find((r) => r.id === asked) ?? null;
        setVisited(row);
        if (row) return;
        failed(LINK_LABELS.gone);
        onOpenRow(null);
      },
      () => {
        if (controller.signal.aborted) return;
        failed(LINK_LABELS.gone);
        onOpenRow(null);
      },
    );
    return () => controller.abort();
    // `failed` and `readRows` are the caller's fixed functions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, asked, tableId, revision]);

  const onVisit = useCallback(
    (to: string, rowId: string) =>
      visits.visit({ tableId: to, rowId }, { tableId, rowId: openRow }),
    [visits, tableId, openRow],
  );
  const onBack = useCallback(() => {
    // Back to the table itself: its row closes.
    if (visits.get().trail.at(-1)?.from.rowId === null) onOpenRow(null);
    visits.back();
  }, [visits, onOpenRow]);
  return {
    visited: missing && visited?.id === openRow ? visited : null,
    ...(openRow !== null && visits.came({ tableId, rowId: openRow })
      ? { onBack }
      : {}),
    onVisit,
  };
}

/** Typing into a value shown from another table: says where it comes from, and opens it there. */
export function sayShownFrom(
  column: TableColumn,
  row: TableRow | undefined,
  columns: readonly TableColumn[],
  tableId: string,
  visits: RowVisits = rowVisits,
  say: typeof toast = toast,
): void {
  const title = column.shows?.table?.title ?? "another table";
  if (column.type === "rollup")
    return void say(LINK_LABELS.addedUpFrom(column.label, title));
  const from = shownFromRow(column, row, columns);
  const rowId = from?.rowId ?? null;
  const name = linkEntries(row?.cells[column.via ?? ""])[0]?.text ?? "";
  say(
    LINK_LABELS.shownFrom(column.label, title),
    from && rowId !== null
      ? {
          action: {
            label: LINK_LABELS.open(name),
            onClick: () =>
              visits.visit(
                { tableId: from.tableId, rowId },
                { tableId, rowId: null },
              ),
          },
        }
      : undefined,
  );
}

/** Beside a linked value of the opened row: opens the row it names, or one of several. */
export function OpenLinked({
  column,
  raw,
  onVisit,
}: {
  readonly column: TableColumn;
  readonly raw: unknown;
  readonly onVisit: (tableId: string, rowId: string) => void;
}) {
  if (column.type !== "link" || column.closed) return null;
  const there = linkEntries(raw).filter(
    (entry) => entry.id !== undefined && !entry.deleted,
  );
  const first = there[0];
  if (!first) return null;
  const tableId = linkedTableId(column.table);
  const button = (label: string, onClick?: () => void) => (
    <IconButton
      type="button"
      data-slot="table-row-open-linked"
      label={label}
      icon={<CornerUpRight />}
      variant="ghost"
      className="max-md:size-11"
      {...(onClick ? { onClick } : {})}
    />
  );
  if (there.length === 1)
    return button(LINK_LABELS.open(first.text), () =>
      onVisit(tableId, first.id!),
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {button(LINK_LABELS.openOne)}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {there.map((entry) => (
          <DropdownMenuItem
            key={entry.id}
            onSelect={() => onVisit(tableId, entry.id!)}
          >
            {entry.text}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The rows of other tables that link to the opened row, by table. */
export function RowLinkedFrom({
  tableId,
  rowId,
  transport,
  onVisit,
}: {
  readonly tableId: string;
  readonly rowId: string;
  readonly transport?: TableTransport;
  readonly onVisit: (tableId: string, rowId: string) => void;
}) {
  const [links, setLinks] = useState<readonly LinkingColumn[] | "failed">([]);
  useEffect(() => {
    const controller = new AbortController();
    fetchLinkingColumns(tableId, {
      rowId,
      signal: controller.signal,
      transport,
    }).then(
      (found) => {
        if (!controller.signal.aborted) setLinks(found);
      },
      () => {
        if (!controller.signal.aborted) setLinks("failed");
      },
    );
    return () => controller.abort();
  }, [tableId, rowId, transport]);
  if (links === "failed")
    return (
      <p className="mt-6 border-t border-border pt-4 text-caption text-muted-foreground">
        {LINK_LABELS.linkedFailed}
      </p>
    );
  return links
    .filter((link) => link.count > 0)
    .map((link) => {
      // Two columns of one table link here: each says which it is.
      const twice =
        links.filter((other) => other.table.id === link.table.id).length > 1;
      return (
        <section
          key={`${link.table.id}:${link.key}`}
          data-slot="table-row-linked-from"
          className="mt-6 flex flex-col gap-1 border-t border-border pt-4"
        >
          <h3 className="text-label font-medium">
            {LINK_LABELS.linkedFrom(
              twice ? `${link.table.title}, ${link.label}` : link.table.title,
              link.count,
            )}
          </h3>
          <ul className="-mx-2 flex list-none flex-col p-0">
            {link.rows.map((row) => (
              <li key={row.id}>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 w-full justify-start px-2 font-normal max-md:h-11"
                  onClick={() => onVisit(link.table.id, row.id)}
                >
                  <span className="truncate">
                    {row.name || ROW_LABELS.untitledRow}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
          {link.count > link.rows.length ? (
            <p className="text-caption text-muted-foreground">
              {LINK_LABELS.linkedMore(link.count - link.rows.length)}
            </p>
          ) : null}
        </section>
      );
    });
}
