/**
 * DG-589 (S3): live changes on the table page. It opens the table's changes once its rows are read
 * (`table-live-client.ts`), lays them over the rows (`table-live-grid.ts`), tells the presence
 * marks in the bar who is here, tints what others changed, and holds what waits for Show.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { presence } from "../../presence/presence-host";
import { openTableLive, type LiveMode } from "./table-live-client";
import {
  createLiveGrid,
  type LiveGrid,
  type LiveGridDeps,
} from "./table-live-grid";
import {
  NONE_WAITING,
  waitingCount,
  type LiveCell,
  type Waiting,
} from "./table-live-rows";
import { fetchRowsByIds, type TableRowsPage } from "./table-client";

export const TINT_MS = 2_000;
/** The totals and counts are asked again this long after the last change of a burst began. */
const STALE_MS = 3_000;
/** The definition is read again once, however many people save it in a moment. */
const REVISION_MS = 400;

export interface TableLivePage extends LiveGrid {
  readonly mode: LiveMode;
  readonly held: Waiting;
  readonly count: number;
}

export interface TableLivePageOptions extends Pick<
  LiveGridDeps,
  "rows" | "lay" | "judge" | "hasMore" | "columns" | "held" | "unsent"
> {
  readonly tableId: string;
  /** The definition the page shows, when the page knows which revision it is. */
  readonly revisionId: string | null;
  readonly me: string | null;
  /** The page's box: tints are drawn on the cells in it. */
  readonly root: { readonly current: HTMLElement | null };
  readonly onPeople: (people: Readonly<Record<string, string>>) => void;
  /** Reads the rows again. */
  readonly onReload: () => void;
  readonly onStale: () => void;
  /** Reads the table itself again: its definition changed, or it may not be read any more. */
  readonly onTable: () => void;
}

/** Marks the drawn cells for two seconds; the sheet's style draws the wash. */
export function tintCells(
  root: HTMLElement | null,
  cells: readonly LiveCell[],
): void {
  if (!root || cells.length === 0) return;
  const want = new Set(cells.map((c) => `${c.rowId}\u0000${c.key}`));
  for (const cell of root.querySelectorAll<HTMLElement>(
    "[data-grid-row][data-grid-col]",
  )) {
    const id = `${cell.dataset.gridRow}\u0000${cell.dataset.gridCol}`;
    if (!want.has(id)) continue;
    // Changed again while tinted: the two seconds start anew.
    clearTimeout(tinted.get(cell));
    cell.removeAttribute("data-live-tint");
    void cell.offsetWidth;
    cell.setAttribute("data-live-tint", "");
    tinted.set(
      cell,
      setTimeout(() => cell.removeAttribute("data-live-tint"), TINT_MS),
    );
  }
}
const tinted = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export function useTableLive(options: TableLivePageOptions): TableLivePage {
  const now = useRef(options);
  now.current = options;
  const { tableId, revisionId } = options;
  const [mode, setMode] = useState<LiveMode>("quiet");
  const [waiting, setWaiting] = useState<Waiting>(NONE_WAITING);
  /** The change number the first page was read at: the changes are followed from there. */
  const [from, setFrom] = useState<{
    readonly tableId: string;
    readonly seq: number;
  } | null>(null);
  const [tints, setTints] = useState<readonly LiveCell[]>([]);
  const stale = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const grid = useMemo(() => {
    const at = () => now.current;
    return createLiveGrid({
      rows: () => at().rows(),
      lay: (rows) => at().lay(rows),
      judge: () => at().judge(),
      hasMore: () => at().hasMore(),
      columns: () => at().columns(),
      held: () => at().held(),
      unsent: (id) => at().unsent(id),
      fetchRows: (ids) => fetchRowsByIds(tableId, ids),
      onWaiting: setWaiting,
      onCells: (cells) => {
        const me = at().me;
        const others = cells.filter(
          (c) => c.author === null || c.author !== me,
        );
        if (others.length > 0) setTints(others);
      },
      onPeople: (people) => at().onPeople(people),
      onReload: () => at().onReload(),
      onStale: () => {
        stale.current ??= setTimeout(() => {
          stale.current = undefined;
          at().onStale();
        }, STALE_MS);
      },
    });
  }, [tableId]);
  useEffect(
    () => () => {
      clearTimeout(stale.current);
      stale.current = undefined;
    },
    [grid],
  );

  // After the rows with the new values are drawn.
  useEffect(() => {
    tintCells(now.current.root.current, tints);
  }, [tints]);

  const adopt = useCallback(
    (page: TableRowsPage) => {
      grid.adopt(page);
      const seq = page.changeSeq ?? null;
      if (seq !== null)
        setFrom((was) => (was?.tableId === tableId ? was : { tableId, seq }));
    },
    [grid, tableId],
  );

  const head = useRef<{ shown: string | null; asked: string | null }>({
    shown: null,
    asked: null,
  });
  head.current.shown = revisionId;
  const after = from?.tableId === tableId ? from.seq : null;
  useEffect(() => {
    if (after === null) return;
    let table: ReturnType<typeof setTimeout> | undefined;
    const live = openTableLive({
      tableId,
      after,
      handlers: {
        onChanges: (changes, people) => {
          now.current.onPeople(people);
          grid.receive(changes);
        },
        onHere: (viewers) => presence().live(tableId, viewers),
        onMode: setMode,
        onRevision: (id) => {
          const { shown, asked } = head.current;
          if (shown === null || id === shown || id === asked) return;
          head.current.asked = id;
          clearTimeout(table);
          table = setTimeout(() => {
            if (head.current.shown === id) return;
            now.current.onTable();
            now.current.onReload();
          }, REVISION_MS);
        },
        onReload: () => now.current.onReload(),
        onGone: () => now.current.onTable(),
      },
    });
    return () => {
      clearTimeout(table);
      live.close();
      presence().live(tableId, null);
    };
  }, [tableId, after, grid]);

  return useMemo(
    () => ({
      ...grid,
      adopt,
      mode,
      held: waiting,
      count: waitingCount(waiting),
    }),
    [grid, adopt, mode, waiting],
  );
}
