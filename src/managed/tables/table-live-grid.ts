/**
 * DG-589: keeps the rows on the page true to the changes other people make (React free). It takes
 * the changes as they arrive (`receive`), lays them over the rows with the rules of
 * `table-live-rows.ts`, and reads again what a change does not carry: new rows, formula cells and
 * linked rows.
 *
 * While a write of this page is on its way nothing is laid in: the write's answer settles first,
 * then the changes that arrived meanwhile are laid over it. A row with an edit still held offline
 * takes no change until that edit went, so the server compares it with what the person saw.
 */
import type { TableColumn, TableRow, TableRowsPage } from "./table-client";
import { formulaReread, mergeReread } from "./table-formula-reread";
import {
  arrangesRows,
  belongs,
  cellId,
  judgesAll,
  layChanges,
  newBook,
  NONE_WAITING,
  noteWaiting,
  placeByPosition,
  placingKeys,
  showWaiting,
  type LiveCell,
  type LiveChange,
  type LiveJudge,
  type Waiting,
} from "./table-live-rows";
import type { HeldCells, RowCells } from "./table-row-hold";

/** Changes kept to lay over a page read before them. */
export const RECENT_MAX = 2000;
/** More rows than this to read at once: the page is read again instead. */
export const FETCH_MAX = 500;

export interface LiveGridDeps {
  rows(): readonly TableRow[];
  /** Shows these rows; `cells` made here are someone else's change, not this person's. */
  lay(rows: readonly TableRow[]): void;
  judge(): LiveJudge;
  hasMore(): boolean;
  columns(): readonly TableColumn[];
  /** The rows this person works in, with the cells that place them. */
  held(): HeldCells;
  /** Whether the row holds an edit that has not been sent. */
  unsent(rowId: string): boolean;
  fetchRows(ids: readonly string[]): Promise<TableRowsPage>;
  onWaiting(waiting: Waiting): void;
  /** Loaded cells that show another value now. */
  onCells(cells: readonly LiveCell[]): void;
  onPeople(people: Readonly<Record<string, string>>): void;
  /** The page cannot follow by changes alone: it is read again. */
  onReload(): void;
  /** Something the server counts or sums over the whole view may be another number now. */
  onStale(): void;
}

export interface LiveGrid {
  receive(changes: readonly LiveChange[]): void;
  /** A write of this page started, or the last one has settled. */
  setBusy(busy: boolean): void;
  /** Another question is asked: its rows are not here yet. */
  empty(): void;
  /** The first page of the shown view, as read. */
  adopt(page: TableRowsPage): void;
  /** A later page of the shown view, as read. */
  join(page: TableRowsPage): void;
  show(): void;
  /** These rows took their place because the person left them. */
  release(ids: Iterable<string>): void;
  /** This page's own write landed. */
  landed(
    cells: readonly { readonly rowId: string; readonly key: string }[],
    versions: ReadonlyMap<string, number>,
  ): void;
  waiting(): Waiting;
  /**
   * Who last changed the cell while this page was open: undefined when nobody else did, null when
   * the change names no one (a form's answer).
   */
  authorOf(rowId: string, key: string): string | null | undefined;
  /** Whether these cells were laid in from someone else's change. */
  isLaid(cells: RowCells): boolean;
  close(): void;
}

const THROUGH_LINK = new Set(["link", "lookup", "rollup"]);

export function createLiveGrid(deps: LiveGridDeps): LiveGrid {
  let book = newBook();
  let waiting: Waiting = NONE_WAITING;
  let recent: LiveChange[] = [];
  /** The newest change no longer in `recent`. */
  let forgotten = 0;
  let ready = false;
  let busy = false;
  let closed = false;
  /** Answers to reads of another set of rows are dropped. */
  let turn = 0;
  let deferred: LiveChange[] = [];
  const after: (() => void)[] = [];
  const authors = new Map<string, string | null>();
  const laid = new WeakSet<RowCells>();
  /** Loaded rows whose computed cells are to be read again, and for which columns. */
  const wantRows = new Set<string>();
  const wantKeys = new Set<string>();
  let reading = false;

  const setWaiting = (next: Waiting) => {
    if (next === waiting) return;
    waiting = next;
    deps.onWaiting(next);
  };

  /** Shows rows changed from outside, and notes which of them now wait for Show. */
  function layIn(next: readonly TableRow[]) {
    const was = deps.rows();
    if (next === was) return;
    const old = new Map(was.map((r) => [r.id, r.cells]));
    for (const row of next)
      if (old.get(row.id) !== row.cells) laid.add(row.cells);
    const judge = deps.judge();
    if (arrangesRows(judge))
      setWaiting(noteWaiting(waiting, was, next, deps.held(), judge));
    deps.lay(next);
  }

  const whenIdle = (task: () => void) => {
    if (busy) after.push(task);
    else task();
  };

  function forget(ids: readonly string[]) {
    if (!ids.some((id) => waiting.incoming.has(id) || waiting.gone.has(id)))
      return;
    const incoming = new Map(waiting.incoming);
    const gone = new Set(waiting.gone);
    for (const id of ids) {
      incoming.delete(id);
      gone.delete(id);
    }
    setWaiting({ ...waiting, incoming, gone });
  }

  /** Reads rows that are not loaded and gives them their place, or lets them wait. */
  function bring(ids: readonly string[]) {
    if (ids.length === 0) return;
    if (ids.length > FETCH_MAX) {
      deps.onReload();
      return;
    }
    const mine = turn;
    deps
      .fetchRows(ids)
      .then((page) =>
        whenIdle(() => {
          if (closed || mine !== turn) return;
          deps.onPeople(page.people);
          const here = new Set(deps.rows().map((r) => r.id));
          const fresh = page.rows.filter((r) => !here.has(r.id));
          for (const row of fresh) book.read.set(row.id, row.version);
          const judge = deps.judge();
          if (!arrangesRows(judge))
            layIn(placeByPosition(deps.rows(), fresh, deps.hasMore()));
          else {
            const incoming = new Map(waiting.incoming);
            for (const id of ids) incoming.delete(id);
            for (const row of fresh)
              if (belongs(row.cells, judge) && lands(row, judge))
                incoming.set(row.id, row);
            if (incoming.size > 0 || waiting.incoming.size > 0)
              setWaiting({ ...waiting, incoming });
          }
          // A change that came while the rows were read may be newer than the answer.
          const got = new Set(fresh.map((r) => r.id));
          process(recent.filter((c) => got.has(c.rowId) && c.op !== "add"));
        }),
      )
      // The next read of the page brings them.
      .catch(() => undefined);
  }

  /** Whether the row takes a place among the loaded rows (not on a page still to come). */
  const lands = (row: TableRow, judge: LiveJudge): boolean =>
    !deps.hasMore() ||
    showWaiting(
      deps.rows(),
      { ...NONE_WAITING, incoming: new Map([[row.id, row]]) },
      judge,
      true,
    ).some((r) => r.id === row.id);

  /** Reads the computed cells the changes touched again, one read at a time. */
  function readComputed() {
    if (reading || closed || wantRows.size === 0) return;
    const ids = [...wantRows];
    const keys = [...wantKeys];
    wantRows.clear();
    wantKeys.clear();
    reading = true;
    const mine = turn;
    deps
      .fetchRows(ids)
      .then((page) =>
        whenIdle(() => {
          if (closed || mine !== turn) return;
          deps.onPeople(page.people);
          layIn(mergeReread(deps.rows(), page.rows, keys));
        }),
      )
      .catch(() => undefined)
      .finally(() => {
        reading = false;
        readComputed();
      });
  }

  function noteComputed(
    written: readonly { readonly rowId: string; readonly key: string }[],
  ) {
    if (written.length === 0) return;
    const columns = deps.columns();
    const type = new Map(columns.map((c) => [c.key, c.type]));
    const linked = written.filter((w) =>
      THROUGH_LINK.has(type.get(w.key) ?? ""),
    );
    if (linked.length > 0) {
      for (const { rowId } of linked) wantRows.add(rowId);
      for (const c of columns)
        if (THROUGH_LINK.has(c.type)) wantKeys.add(c.key);
    }
    const need = formulaReread(columns, written);
    if (need) {
      for (const key of need.formulas) wantKeys.add(key);
      const ids = need.wholeTable ? deps.rows().map((r) => r.id) : need.rowIds;
      for (const id of ids) wantRows.add(id);
    }
    readComputed();
  }

  function process(changes: readonly LiveChange[]) {
    if (closed || !ready || changes.length === 0) return;
    if (busy) {
      deferred.push(...changes);
      return;
    }
    // A row that waits for an edit to go takes this change, and every later one, after it.
    const now: LiveChange[] = [];
    for (const change of changes)
      if (deps.unsent(change.rowId)) deferred.push(change);
      else now.push(change);
    if (now.length === 0) return;
    const judge = deps.judge();
    const arranged = arrangesRows(judge);
    const done = layChanges(deps.rows(), now, book);
    for (const c of done.written) {
      const by = now
        .filter((n) => n.rowId === c.rowId && n.keys.includes(c.key))
        .at(-1);
      authors.set(cellId(c.rowId, c.key), by?.author ?? null);
    }
    let next = done.rows;
    if (!arranged) {
      if (done.gone.length > 0) {
        const gone = new Set(done.gone);
        next = next.filter((r) => !gone.has(r.id));
      }
      if (done.moved.length > 0) {
        const moved = new Set(done.moved);
        next = placeByPosition(
          next,
          next.filter((r) => moved.has(r.id)),
          deps.hasMore(),
        );
      }
    }
    layIn(next);
    if (arranged) {
      if (done.back.length > 0) forget(done.back);
      if (done.gone.length > 0)
        setWaiting({
          ...waiting,
          gone: new Set([...waiting.gone, ...done.gone]),
        });
      // A row that waited to come in and was deleted meanwhile.
      const deleted = now.filter((c) => c.op === "delete").map((c) => c.rowId);
      const lost = deleted.filter((id) => waiting.incoming.has(id));
      if (lost.length > 0) forget(lost);
    }
    if (done.cells.length > 0) deps.onCells(done.cells);
    noteComputed(done.written);
    const fetch = [...done.added];
    if (!arranged) {
      for (const c of now)
        if (
          c.op === "move" &&
          done.elsewhere.has(c.rowId) &&
          !fetch.includes(c.rowId)
        )
          fetch.push(c.rowId);
    } else {
      const placing = placingKeys(judge);
      const judged = judgesAll(judge);
      for (const [id, keys] of done.elsewhere)
        if (
          waiting.incoming.has(id) ||
          (judged && keys.some((k) => placing.has(k)))
        )
          fetch.push(id);
    }
    bring(fetch);
    deps.onStale();
  }

  function drain() {
    if (busy || closed) return;
    // A row this page made is read as it was made: changes after that are still to come.
    for (const row of deps.rows())
      if (!book.read.has(row.id)) book.read.set(row.id, row.version);
    for (const task of after.splice(0)) task();
    const held = deferred;
    deferred = [];
    process(held);
  }

  return {
    receive(changes) {
      if (closed || changes.length === 0) return;
      recent.push(...changes);
      if (recent.length > RECENT_MAX) {
        const cut = recent.length - RECENT_MAX;
        forgotten = recent[cut - 1]?.seq ?? forgotten;
        recent = recent.slice(cut);
      }
      process(changes);
    },
    setBusy(next) {
      busy = next;
      // After the caller of the write has shown its answer.
      if (!next) setTimeout(drain, 0);
    },
    empty() {
      ready = false;
      turn += 1;
      deferred = [];
      after.length = 0;
      wantRows.clear();
      wantKeys.clear();
      setWaiting(NONE_WAITING);
    },
    adopt(page) {
      turn += 1;
      const own = book.own;
      book = newBook();
      for (const [id, version] of own) book.own.set(id, version);
      for (const row of page.rows) book.read.set(row.id, row.version);
      setWaiting(NONE_WAITING);
      deferred = [];
      wantRows.clear();
      wantKeys.clear();
      for (const row of page.rows) laid.add(row.cells);
      deps.lay(page.rows);
      ready = true;
      const read = page.changeSeq ?? null;
      if (read === null) return;
      if (read < forgotten) deps.onReload();
      else process(recent.filter((c) => c.seq > read));
    },
    join(page) {
      const here = new Set(deps.rows().map((r) => r.id));
      const fresh = page.rows.filter((r) => !here.has(r.id));
      for (const row of fresh) book.read.set(row.id, row.version);
      if (fresh.length > 0) deps.lay([...deps.rows(), ...fresh]);
      const got = new Set(fresh.map((r) => r.id));
      forget([...got]);
      const read = page.changeSeq ?? null;
      if (read !== null)
        process(recent.filter((c) => c.seq > read && got.has(c.rowId)));
    },
    show() {
      if (waiting === NONE_WAITING) return;
      const done = showWaiting(
        deps.rows(),
        waiting,
        deps.judge(),
        deps.hasMore(),
      );
      setWaiting(NONE_WAITING);
      deps.lay(done);
    },
    release(ids) {
      const placed = new Map(waiting.placed);
      for (const id of ids) placed.delete(id);
      if (placed.size !== waiting.placed.size)
        setWaiting({ ...waiting, placed });
    },
    landed(cells, versions) {
      for (const { rowId, key } of cells) {
        const version = versions.get(rowId);
        if (version === undefined) continue;
        book.own.set(cellId(rowId, key), version);
        authors.delete(cellId(rowId, key));
      }
    },
    waiting: () => waiting,
    authorOf: (rowId, key) => authors.get(cellId(rowId, key)),
    isLaid: (cells) => laid.has(cells),
    close() {
      closed = true;
    },
  };
}
