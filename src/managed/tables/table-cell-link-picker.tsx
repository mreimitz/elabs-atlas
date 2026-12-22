/**
 * DG-586: the picker of a cell that links to rows of another table. It lists that table's rows by
 * the name each has there, with nothing typed too. A name no row has can be kept as text ("Keep");
 * the picker never adds a row over there. The keys are those of the choice picker
 * (`table-cell-picker.tsx`).
 *
 * A column that takes several keeps the list open: taking a row ticks or unticks it, and the cell
 * is written once, when the picker closes, however it closes.
 */
import { Input } from "@elabs-ai/components-ui";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { isAbort } from "../client";
import { LINK_LABELS } from "./labels";
import { cellText } from "./table-cell-editors";
import { fetchRowsPage, type TableColumn } from "./table-client";
import { SAVE_DEPS } from "./table-column-internal";
import { nameColumn, readLinkedTable } from "./table-linked-tables";
import {
  linkEntries,
  linkedTableId,
  sameLinks,
  type LinkEntry,
} from "./table-links";
import {
  PickerOption,
  PickerStatus,
  SEARCH_PAUSE_MS,
  type Finish,
  type PickerMove,
} from "./table-picker-option";

/** The most rows listed at once. */
export const LINK_LIMIT = 60;

export interface LinkRow {
  readonly id: string;
  readonly name: string;
}

/** Rows of the linked table by name. */
export interface LinkRows {
  readonly title: string;
  readonly rows: readonly LinkRow[];
  /** The rows are every row there is, or the only ones the server can find by words. */
  readonly whole: boolean;
}

/** Reads the rows `q` finds; the first of them for an empty `q`. */
export type ReadLinkRows = (
  column: TableColumn,
  q: string,
  signal: AbortSignal,
) => Promise<LinkRows>;

export const readLinkRows: ReadLinkRows = async (column, q, signal) => {
  const table = await readLinkedTable(linkedTableId(column.table), SAVE_DEPS);
  if (!table) throw new Error("closed");
  const name = nameColumn(table.columns);
  if (!name) return { title: table.title, rows: [], whole: true };
  const page = await fetchRowsPage(table.id, {
    view: null,
    after: null,
    limit: 100,
    // Only words can be searched by a part of them.
    ...(q !== "" && name.type === "text"
      ? {
          filter: JSON.stringify([{ key: name.key, op: "contains", value: q }]),
        }
      : {}),
    signal,
  });
  return {
    title: table.title,
    rows: page.rows.flatMap((row) => {
      const text = cellText(row.cells[name.key]).trim();
      return text === "" ? [] : [{ id: row.id, name: text }];
    }),
    whole: page.nextCursor === null || name.type !== "text",
  };
};

const same = (a: string, b: string) =>
  a.trim().replace(/\s+/g, " ").toLowerCase() ===
  b.trim().replace(/\s+/g, " ").toLowerCase();

export type LinkPickerEntry =
  | { readonly kind: "row"; readonly entry: LinkEntry }
  | { readonly kind: "keep"; readonly text: string }
  | { readonly kind: "clear" };

/** Whether `held` has this row, or this name when it is no row. */
const holds = (held: readonly LinkEntry[], entry: LinkEntry) =>
  held.some((h) =>
    entry.id === undefined
      ? h.id === undefined && same(h.text, entry.text)
      : h.id === entry.id,
  );

/**
 * The list. With nothing typed what the cell held first (`first`) leads, so it is found without a
 * search; then the rows; then "Keep" for a typed name no listed row has, once the rows are in;
 * then "Clear" for a filled cell.
 */
export function linkPickerEntries(
  text: string,
  first: readonly LinkEntry[],
  rows: readonly LinkRow[],
  options: { readonly ready: boolean; readonly filled: boolean },
): LinkPickerEntry[] {
  const typed = text.trim();
  const lead = typed === "" ? first : [];
  const listed = rows
    .map((row): LinkEntry => ({ id: row.id, text: row.name }))
    .filter((entry) => !holds(lead, entry))
    .slice(0, LINK_LIMIT);
  return [
    ...[...lead, ...listed].map((entry): LinkPickerEntry => ({
      kind: "row",
      entry,
    })),
    ...(typed !== "" &&
    options.ready &&
    !rows.some((row) => same(row.name, typed))
      ? [{ kind: "keep", text: typed } as const]
      : []),
    ...(typed === "" && options.filled ? [{ kind: "clear" } as const] : []),
  ];
}

type Phase = "loading" | "ready" | "failed";

/**
 * The rows for `query`. The first page is read once; when it holds every row the words are found
 * in it at once, otherwise the server is asked after a pause, and a new letter cancels the
 * question before it.
 */
function useLinkRows(column: TableColumn, query: string, read: ReadLinkRows) {
  const [first, setFirst] = useState<LinkRows | "failed" | null>(null);
  const [answer, setAnswer] = useState<{
    readonly query: string;
    readonly rows: readonly LinkRow[] | null;
  } | null>(null);
  const asked = useRef({ column, read });
  asked.current = { column, read };

  useEffect(() => {
    const controller = new AbortController();
    asked.current.read(asked.current.column, "", controller.signal).then(
      (rows) => {
        if (!controller.signal.aborted) setFirst(rows);
      },
      (error: unknown) => {
        if (!controller.signal.aborted && !isAbort(error)) setFirst("failed");
      },
    );
    return () => controller.abort();
  }, []);

  const ask = first !== null && first !== "failed" && !first.whole;
  useEffect(() => {
    if (!ask || query === "") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      asked.current.read(asked.current.column, query, controller.signal).then(
        (found) => {
          if (!controller.signal.aborted)
            setAnswer({ query, rows: found.rows });
        },
        (error: unknown) => {
          if (!controller.signal.aborted && !isAbort(error))
            setAnswer({ query, rows: null });
        },
      );
    }, SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ask, query]);

  const none: readonly LinkRow[] = [];
  if (first === null)
    return { phase: "loading" as Phase, rows: none, title: "" };
  if (first === "failed")
    return { phase: "failed" as Phase, rows: none, title: "" };
  const { title } = first;
  const wanted = query.toLowerCase();
  const here = first.rows.filter((row) =>
    row.name.toLowerCase().includes(wanted),
  );
  if (first.whole || query === "")
    return { phase: "ready" as Phase, rows: here, title };
  if (answer?.query !== query)
    return { phase: "loading" as Phase, rows: none, title };
  return answer.rows
    ? { phase: "ready" as Phase, rows: answer.rows, title }
    : { phase: "failed" as Phase, rows: none, title };
}

/** An entry as it is written: a row by its id, a name as text. */
const stored = ({ id, text, deleted }: LinkEntry) =>
  id === undefined
    ? { text }
    : { id, text, ...(deleted ? { deleted: true } : {}) };

export function LinkBody({
  column,
  value,
  seed,
  inputRef,
  end,
  draft,
  read = readLinkRows,
}: {
  readonly column: TableColumn;
  readonly value: unknown;
  readonly seed: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly end: Finish;
  /** What the cell becomes when the picker is closed; undefined while nothing changed. */
  readonly draft: { current: (() => unknown) | null };
  readonly read?: ReadLinkRows;
}) {
  const id = useId();
  const optionId = (index: number) => `${id}-option-${index}`;
  const many = column.many === true;
  const [before] = useState(() => linkEntries(value));
  const [held, setHeld] = useState<readonly LinkEntry[]>(before);
  const [text, setText] = useState(seed);
  const firstFor = (typed: string) => (typed.trim() === "" ? -1 : 0);
  const [at, setAt] = useState(() => firstFor(seed));
  const listRef = useRef<HTMLUListElement>(null);
  /** Enter or Tab came before the rows did: the first entry is taken when they are in. */
  const [waiting, setWaiting] = useState<PickerMove | null>(null);

  const query = text.trim();
  const { phase, rows, title } = useLinkRows(column, query, read);
  // What was held, and what was taken since, stays listed after it is unticked.
  const [lead, setLead] = useState<readonly LinkEntry[]>(() =>
    many ? before : before.filter((entry) => entry.id !== undefined),
  );
  const entries = linkPickerEntries(text, lead, rows, {
    // Rows that cannot be read say nothing about a name, but it may still be kept.
    ready: phase !== "loading",
    filled: held.length > 0,
  });
  const active =
    at >= 0 && entries.length > 0 ? Math.min(at, entries.length - 1) : -1;
  const open = entries.length > 0;
  const found = entries.filter((entry) => entry.kind === "row").length;
  const status =
    phase === "loading"
      ? LINK_LABELS.pickLoading
      : phase === "failed"
        ? LINK_LABELS.pickFailed
        : found > 0
          ? LINK_LABELS.pickFound(found)
          : LINK_LABELS.pickNone;

  const written = (list: readonly LinkEntry[]) =>
    list.length === 0 ? null : list.map(stored);
  draft.current = () =>
    many && !sameLinks(held, before) ? written(held) : undefined;

  useEffect(() => {
    if (active < 0) return;
    const row = listRef.current?.children[active];
    if (row instanceof HTMLElement && typeof row.scrollIntoView === "function")
      row.scrollIntoView({ block: "nearest" });
  }, [active]);

  const type = (typed: string) => {
    setText(typed);
    setAt(firstFor(typed));
    setWaiting(null);
  };

  /** Takes an entry; a column that takes several stays open unless the person moves on. */
  const take = (index: number, move: PickerMove) => {
    const entry = index >= 0 ? entries[index] : undefined;
    if (!entry) {
      if (query === "") end.leave(move);
      else if (phase === "loading") setWaiting(move);
      return;
    }
    if (entry.kind === "clear") return end.pick(null, move);
    const taken: LinkEntry =
      entry.kind === "keep" ? { text: entry.text } : entry.entry;
    if (!many) {
      if (sameLinks([taken], before)) end.leave(move);
      else end.pick(written([taken]), move);
      return;
    }
    const next = holds(held, taken)
      ? held.filter((h) => !holds([h], taken))
      : [...held, taken];
    if (move !== 0) {
      draft.current = () =>
        sameLinks(next, before) ? undefined : written(next);
      return end.leave(move);
    }
    setHeld(next);
    if (query !== "") {
      if (!holds(lead, taken)) setLead([...lead, taken]);
      type("");
    }
  };

  useEffect(() => {
    if (waiting === null || phase === "loading") return;
    setWaiting(null);
    take(0, waiting);
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return;
      setAt(
        event.key === "ArrowDown"
          ? Math.min(entries.length - 1, active + 1)
          : active < 0
            ? -1
            : Math.max(0, active - 1),
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      take(active, 0);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const move = event.shiftKey ? -1 : 1;
      if (query === "") end.leave(move);
      else take(active, move);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      end.leave(0);
    }
  };

  return (
    <>
      <Input
        ref={inputRef}
        type="text"
        role="combobox"
        data-slot="table-cell-picker-input"
        aria-label={column.label}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={
          open && active >= 0 ? optionId(active) : undefined
        }
        aria-describedby={`${id}-status`}
        placeholder={LINK_LABELS.pickHint}
        value={text}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => type(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <ul
        ref={listRef}
        id={`${id}-list`}
        role="listbox"
        aria-label={column.label}
        aria-multiselectable={many || undefined}
        data-slot="table-cell-picker-list"
        // A press on an entry keeps focus in the field.
        onMouseDown={(event) => event.preventDefault()}
        className="m-0 mt-1 max-h-[min(16rem,40dvh)] list-none overflow-y-auto overscroll-contain p-0"
      >
        {entries.map((entry, index) => (
          <PickerOption
            key={
              entry.kind === "row"
                ? `${entry.entry.id ?? ""}:${entry.entry.text}`
                : entry.kind
            }
            id={optionId(index)}
            selected={index === active}
            kind={entry.kind}
            current={entry.kind === "row" && holds(held, entry.entry)}
            onHover={() => {
              if (index !== active) setAt(index);
            }}
            onTake={() => take(index, 0)}
          >
            {entry.kind === "row" ? (
              <span className="min-w-0 flex-1 truncate">
                {entry.entry.deleted
                  ? LINK_LABELS.deleted(entry.entry.text)
                  : entry.entry.text}
                {entry.entry.id === undefined ? (
                  <span className="ms-2 text-muted-foreground">
                    {LINK_LABELS.keepHint(title)}
                  </span>
                ) : null}
              </span>
            ) : entry.kind === "keep" ? (
              <span className="min-w-0 flex-1 truncate">
                {LINK_LABELS.keep(entry.text)}
                {title ? (
                  <span className="ms-2 text-muted-foreground">
                    {LINK_LABELS.keepHint(title)}
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-muted-foreground">{LINK_LABELS.clear}</span>
            )}
          </PickerOption>
        ))}
      </ul>
      <PickerStatus id={`${id}-status`}>{status}</PickerStatus>
    </>
  );
}
