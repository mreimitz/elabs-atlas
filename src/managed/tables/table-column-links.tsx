/**
 * DG-586: the parts of the column card that reach into another table: "Another table" (which one,
 * and whether a cell takes several), "Add up" (a sentence over the rows of a table that links
 * here, with the first row's result), and the columns of linked tables named like the name typed.
 */
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@elabs-ai/components-ui";
import { CornerDownRight } from "lucide-react";
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { cellValue } from "../../spec/table-formula.mjs";
import { isAbort } from "../client";
import { listed, wasCut, type Listed } from "../list-cut";
import { ListCutLine } from "../list-cut-line";
import { LINK_LABELS } from "./labels";
import { cellText } from "./table-cell-editors";
import {
  fetchLinkingColumns,
  fetchRowsByIds,
  fetchRowsPage,
  fetchTableFit,
  ROWS_PAGE_MAX,
  type LinkingColumn,
  type TableColumn,
  type TableOffer,
  type TableRow,
  type TableTransport,
} from "./table-client";
import type { ColumnDraft } from "./table-column-define";
import type { InternalSaveDeps } from "./table-column-internal";
import {
  nameSuggestions,
  type LinkedTables,
  type NameSuggestion,
} from "./table-linked-tables";
import {
  cellProblem,
  isLinkList,
  linkedTableId,
  linkEntries,
  problemText,
} from "./table-links";
import {
  PickerOption,
  PickerStatus,
  SEARCH_PAUSE_MS,
} from "./table-picker-option";

/** The most tables listed at once. */
const TABLES_MAX = 20;

export interface TableChoice {
  readonly id: string;
  readonly title: string;
}

/**
 * Tables to link to: the ones `q` finds, or for an empty `q` those already linked here, then
 * those in this table's folder and those changed or opened last, newest first. This table itself
 * is never among them. With an empty `q` the answer says when it was cut (`list-cut.ts`).
 */
export async function findTables(
  tableId: string,
  q: string,
  tables: LinkedTables,
  deps: InternalSaveDeps,
  signal: AbortSignal,
): Promise<Listed<TableChoice>> {
  const others = (list: readonly TableChoice[]) =>
    list.filter(
      (table, i) =>
        table.id !== tableId && list.findIndex((t) => t.id === table.id) === i,
    );
  if (q !== "") {
    const page = await deps.client().searchReferences({
      query: q,
      typing: true,
      partTypes: ["asset"],
      kinds: ["table"],
      limit: TABLES_MAX,
      signal,
    });
    return others(
      page.items
        .filter((item) => !item.part)
        .map(({ id, title }) => ({ id, title })),
    ).slice(0, TABLES_MAX);
  }
  const linked = [...tables.values()].map(({ id, title }) => ({ id, title }));
  const held = deps.editing().store.get();
  const folderId =
    held.documentId === tableId ? held.loaded?.document.folderId : null;
  // The list takes no kind and is one page in id order, so a table can be on none of it:
  // recent work offers it all the same. A folder's own tables come before it, so that tables
  // opened elsewhere never push them past the limit.
  const recent = (async () =>
    (
      await deps
        .client()
        .listRecent({ kind: "table", limit: TABLES_MAX, signal })
    ).items.map((row) => ({
      id: row.documentId,
      title: row.title,
      at: row.at,
    })))().catch(() => []);
  const [near, opened] = await Promise.all([
    deps
      .client()
      .listDocuments(
        folderId
          ? { view: "shared-drafts", folderId, limit: 100, signal }
          : { view: "mine", limit: 100, signal },
      ),
    recent,
  ]);
  const inList = near.items
    .filter((document) => document.kind === "table")
    .map(({ id, title, updatedAt }) => ({ id, title, at: updatedAt ?? "" }));
  const newest = (rows: typeof inList) =>
    [...rows].sort((a, b) => b.at.localeCompare(a.at));
  const ordered = folderId
    ? [...newest(inList), ...newest(opened)]
    : newest([...opened, ...inList]);
  const all = others([
    ...linked,
    ...ordered.map(({ id, title }) => ({ id, title })),
  ]);
  return listed(
    all.slice(0, TABLES_MAX),
    wasCut(q, all.length, TABLES_MAX, Boolean(near.nextCursor)),
  );
}

/** The table a link column points to: a field that finds tables by name. */
function TableField({
  tableId,
  chosen,
  tables,
  deps,
  onChoose,
}: {
  readonly tableId: string;
  readonly chosen: string | undefined;
  readonly tables: LinkedTables;
  readonly deps: InternalSaveDeps;
  readonly onChoose: (table: TableChoice | null) => void;
}) {
  const id = useId();
  const chosenId = linkedTableId(chosen);
  const [text, setText] = useState(() => tables.get(chosenId)?.title ?? "");
  const [answer, setAnswer] = useState<{
    readonly query: string;
    readonly found: Listed<TableChoice> | null;
  } | null>(null);
  const [at, setAt] = useState(0);
  const query = text.trim();
  const open = chosenId === "";

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        findTables(tableId, query, tables, deps, controller.signal).then(
          (found) => {
            if (!controller.signal.aborted) setAnswer({ query, found });
          },
          (error: unknown) => {
            if (!controller.signal.aborted && !isAbort(error))
              setAnswer({ query, found: null });
          },
        ),
      query === "" ? 0 : SEARCH_PAUSE_MS,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, tableId, tables, deps]);

  const ready = answer?.query === query;
  const found: Listed<TableChoice> = (open && ready && answer.found) || [];
  const active = Math.min(at, found.length - 1);
  const status = !open
    ? ""
    : !ready
      ? LINK_LABELS.pickLoading
      : answer.found === null
        ? LINK_LABELS.tableFailed
        : found.length === 0 && !found.cut
          ? LINK_LABELS.tableNone
          : "";
  const choose = (table: TableChoice | undefined) => {
    if (!table) return;
    setText(table.title);
    onChoose(table);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setAt(Math.max(0, Math.min(found.length - 1, active + step)));
    } else if (event.key === "Enter") {
      // The field's Enter takes a table; with one taken it saves the card.
      event.preventDefault();
      choose(found[active]);
    }
  };
  return (
    <div className="flex flex-col gap-1.5" data-slot="table-column-link-table">
      <Label htmlFor={id}>{LINK_LABELS.table}</Label>
      <Input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={found.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={
          found.length > 0 ? `${id}-option-${active}` : undefined
        }
        aria-describedby={`${id}-status`}
        placeholder={LINK_LABELS.tableFind}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setAt(0);
          if (!open) onChoose(null);
        }}
        onKeyDown={onKeyDown}
      />
      {open ? (
        <>
          <ul
            id={`${id}-list`}
            role="listbox"
            aria-label={LINK_LABELS.table}
            onMouseDown={(event) => event.preventDefault()}
            className="m-0 max-h-40 list-none overflow-y-auto overscroll-contain p-0"
          >
            {found.map((table, index) => (
              <PickerOption
                key={table.id}
                id={`${id}-option-${index}`}
                kind="table"
                selected={index === active}
                current={false}
                onHover={() => {
                  if (index !== active) setAt(index);
                }}
                onTake={() => choose(table)}
              >
                <span className="min-w-0 flex-1 truncate">{table.title}</span>
              </PickerOption>
            ))}
          </ul>
          <ListCutLine cut={found.cut} />
          <PickerStatus id={`${id}-status`}>{status}</PickerStatus>
        </>
      ) : null}
    </div>
  );
}

export type ReadFit = (
  tableId: string,
  key: string,
  table: string,
  options: { readonly signal?: AbortSignal },
) => Promise<TableOffer | null>;

/** The words of the column `key` that name no row of the table `chosen`; null for nothing to say. */
function useNamesLeft(
  tableId: string,
  key: string | undefined,
  chosen: string,
  read: ReadFit,
): string | null {
  const [left, setLeft] = useState<string | null>(null);
  useEffect(() => {
    setLeft(null);
    if (key === undefined || chosen === "") return;
    const controller = new AbortController();
    read(tableId, key, chosen, { signal: controller.signal }).then(
      (fit) => {
        if (!controller.signal.aborted && fit && fit.leftCount > 0)
          setLeft(LINK_LABELS.willStay(fit.leftCount, fit.table.title));
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [tableId, key, chosen, read]);
  return left;
}

/**
 * "Another table": which one, and "Several in one cell". For a column that holds words
 * (`from`), also how many of them are not found there.
 */
export function ColumnLinkFields({
  tableId,
  from,
  draft,
  tables,
  deps,
  onDraft,
  readFit = fetchTableFit,
}: {
  readonly tableId: string;
  readonly from?: string;
  readonly draft: ColumnDraft;
  readonly tables: LinkedTables;
  readonly deps: InternalSaveDeps;
  readonly onDraft: (change: Partial<ColumnDraft>) => void;
  readonly readFit?: ReadFit;
}) {
  const id = useId();
  const left = useNamesLeft(tableId, from, linkedTableId(draft.table), readFit);
  return (
    <>
      <TableField
        tableId={tableId}
        chosen={draft.table}
        tables={tables}
        deps={deps}
        onChoose={(table) =>
          onDraft({ table: table ? `ws/${table.id}` : undefined })
        }
      />
      <p
        role="status"
        data-slot="table-column-link-left"
        className="text-caption text-muted-foreground empty:hidden"
      >
        {left}
      </p>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={id}>{LINK_LABELS.many}</Label>
          <Switch
            id={id}
            checked={draft.many === true}
            onCheckedChange={(many) => onDraft({ many })}
          />
        </div>
        {draft.many ? (
          <p className="text-caption text-muted-foreground">
            {LINK_LABELS.manyAbout}
          </p>
        ) : null}
      </div>
    </>
  );
}

/** The columns of other tables that link here; null until they are read, [] when that failed. */
export function useLinkingColumns(
  tableId: string | undefined,
  rowId: string | undefined,
): readonly LinkingColumn[] | null {
  const [found, setFound] = useState<readonly LinkingColumn[] | null>(null);
  useEffect(() => {
    if (tableId === undefined) return;
    const controller = new AbortController();
    fetchLinkingColumns(tableId, {
      ...(rowId === undefined ? {} : { rowId }),
      signal: controller.signal,
    }).then(
      (links) => {
        if (!controller.signal.aborted) setFound(links);
      },
      () => {
        if (!controller.signal.aborted) setFound([]);
      },
    );
    return () => controller.abort();
  }, [tableId, rowId]);
  return found;
}

const NUMBERS = new Set(["number", "formula", "rollup"]);
/** What `agg` can take from that table: figures, and days for the largest and the smallest. */
export const addableColumns = (
  source: LinkingColumn,
  agg: string,
): readonly TableColumn[] =>
  source.columns.filter(
    (column) =>
      NUMBERS.has(column.type) ||
      (column.type === "date" && (agg === "largest" || agg === "smallest")),
  );

const named = (columns: readonly TableColumn[], label: string): boolean =>
  columns.some((c) => c.label.toLowerCase() === label.toLowerCase());

/**
 * A first "Add up" over `source`: its first figure, or a count when it has none. A figure named
 * as a column `here` comes last: it is most often this table's own, shown over there.
 */
export function firstAddUp(
  source: LinkingColumn,
  here: readonly TableColumn[] = [],
): Partial<ColumnDraft> {
  const figures = addableColumns(source, "sum");
  const column = figures.find((c) => !named(here, c.label)) ?? figures[0];
  return {
    table: `ws/${source.table.id}`,
    link: source.key,
    agg: column ? "sum" : "count",
    column: column?.key,
    where: null,
  };
}

/** The name an "Add up" column takes when none is typed; "" when a column `here` has it. */
export function addUpName(
  draft: ColumnDraft,
  links: readonly LinkingColumn[],
  here: readonly TableColumn[],
): string {
  const source = draft.type === "rollup" ? sourceOf(draft, links) : undefined;
  const name =
    draft.agg === "count"
      ? source?.table.title
      : source?.columns.find((c) => c.key === draft.column)?.label;
  return name && !named(here, name) ? name : "";
}

const sourceOf = (
  draft: ColumnDraft,
  links: readonly LinkingColumn[],
): LinkingColumn | undefined =>
  links.find(
    (link) =>
      link.key === draft.link && link.table.id === linkedTableId(draft.table),
  ) ??
  // DG-593: a published table is listed as its draft; the column keeps the id it has.
  links.find(
    (link) =>
      link.key === draft.link &&
      link.publishedTableId !== undefined &&
      link.publishedTableId === linkedTableId(draft.table),
  );

/** The type of a column to add up; `sure` when it is that of the very table the rows are of. */
export interface ColumnKind {
  readonly type: string;
  readonly sure: boolean;
  /** Said by the published table's rows page, which says "text" of a broken lookup too. */
  readonly ofPublished?: boolean;
}

/** A date as the rows answer it; a text typed into a date cell is none. */
const isDay = (value: unknown): boolean =>
  typeof cellValue({ type: "date" }, value) === "number";

/** What a condition compares in a cell: each of its values, a link by its name. */
const conditionWords = (cell: unknown): string[] =>
  isLinkList(cell)
    ? (cell as readonly { readonly text: string }[]).map(({ text }) => text)
    : [cell].flat().map(cellText);

/** The saved column compares these as typed, which the text a cell shows does not tell. */
const TYPED = new Set(["check", "number", "date"]);

/** What the draft adds up to over `rows`; null for nothing to say. */
export function addUpValue(
  draft: ColumnDraft,
  rows: readonly TableRow[],
  kinds?: ReadonlyMap<string, ColumnKind>,
): string | null {
  const where = draft.where;
  if (where && TYPED.has(kinds?.get(where.key)?.type ?? "")) return null;
  const kind = kinds?.get(draft.column ?? "");
  // A cell with several values meets the condition when one of them does.
  const taken = rows.filter(
    (row) =>
      !where || conditionWords(row.cells[where.key]).includes(where.value),
  );
  if (draft.agg === "count") return taken.length.toLocaleString("en");
  const ends = draft.agg === "largest" || draft.agg === "smallest";
  const fits =
    !kind || kind.type === "number" || (ends && kind.type === "date");
  // The items of every cell, as the saved column takes them.
  const added = taken
    .flatMap((row) => [row.cells[draft.column ?? ""]].flat())
    .filter((value) => value !== undefined && value !== null && value !== "");
  // DG-593: the saved column refuses such a column, whatever its cells hold. A published table
  // may still have another type than its draft.
  if (!fits) {
    if (!kind.sure) return null;
    // A broken lookup there reads as text, and the saved column shows its own code.
    const unsaid =
      kind.ofPublished &&
      (added.length === 0 ||
        added.some((value) => {
          const problem = cellProblem(value);
          return problem !== null && problem.error !== "#VALUE!";
        }));
    return unsaid ? null : "#VALUE!";
  }
  const counts = (value: unknown): value is number | string =>
    kind?.type === "date"
      ? typeof value === "string" && isDay(value)
      : typeof value === "number";
  // A number kept in a date cell: whether the saved column takes it as a day depends on how it is
  // worked out, which the card does not know.
  if (
    kind?.type === "date" &&
    added.some((value) => typeof value !== "string" && isDay(value))
  )
    return null;
  // A value the draft's type does not answer: the published table may not have that type.
  if (
    kind &&
    !kind.sure &&
    added.some((value) => typeof value !== "object" && !counts(value))
  )
    return null;
  // DG-593: the saved column shows the first broken cell it would add up, never a sum of the rest.
  const problem = added.map(cellProblem).find((one) => one !== null);
  if (problem) return problemText(problem) || null;
  // Of a column the card was not told of, every number and text is taken.
  const held = added.filter(
    (value): value is number | string =>
      counts(value) || (!kind && typeof value === "string"),
  );
  const numbers = held.filter((v): v is number => typeof v === "number");
  if (draft.agg === "sum" || draft.agg === "average") {
    if (numbers.length === 0) return null;
    const sum = numbers.reduce((a, b) => a + b, 0);
    const value = draft.agg === "sum" ? sum : sum / numbers.length;
    return value.toLocaleString("en", { maximumFractionDigits: 2 });
  }
  const sorted = [...held].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const one = draft.agg === "largest" ? sorted.at(-1) : sorted[0];
  return one === undefined
    ? null
    : typeof one === "number"
      ? one.toLocaleString("en", { maximumFractionDigits: 2 })
      : one;
}

/** The rows a sample is worked out from. */
export interface SourceRows {
  readonly rows: readonly TableRow[];
  /** The columns seen to have a value, of a published table; null: the source's own columns. */
  readonly held: ReadonlySet<string> | null;
  /** The columns of it seen with a cell that could not be worked out. */
  readonly broken?: ReadonlySet<string>;
  /** What is known of the type of each column there. */
  readonly kinds?: ReadonlyMap<string, ColumnKind>;
}

/**
 * The draft's value over `read`; null where there is none to show. The card offers the columns of
 * the source's draft: one the published table does not show gives nothing, never a count of 0.
 */
export function sampleOf(draft: ColumnDraft, read: SourceRows): string | null {
  const { held, broken } = read;
  const where = draft.where?.key;
  const column = draft.agg === "count" ? undefined : draft.column;
  if (held) {
    if (where !== undefined && !held.has(where)) return null;
    // Broken cells alone still show: the saved column does.
    if (column !== undefined && !held.has(column) && !broken?.has(column))
      return null;
  }
  return addUpValue(draft, read.rows, read.kinds);
}

/**
 * The rows of `tableId` that `source` counts for the row `rowId` here; null when not all are
 * known. `tableId` is the source's table, or its published one. That one may be a fixed copy with
 * rows of its own, which `source.rows` says nothing of: they are read from a copy of one page.
 */
export async function readSourceRows(
  source: LinkingColumn,
  tableId: string,
  rowId: string,
  options: {
    readonly signal?: AbortSignal;
    readonly transport?: TableTransport;
  } = {},
): Promise<SourceRows | null> {
  let seen: readonly TableRow[] | null = null;
  let unread: readonly (string | undefined)[] = [];
  // The linking-columns answer gives the types of the source's table: for its published one
  // they are the draft's.
  const kinds = new Map<string, ColumnKind>(
    source.columns.map(({ key, type }) => [
      key,
      { type, sure: tableId === source.table.id },
    ]),
  );
  const from = (rows: readonly TableRow[]): SourceRows => {
    if (!seen) return { rows, held: null, kinds };
    const held = new Set<string>();
    const broken = new Set<string>();
    for (const row of [...seen, ...rows])
      for (const [key, value] of Object.entries(row.cells))
        if (value != null && !unread.includes(key))
          (cellProblem(value) ? broken : held).add(key);
    return { rows, held, broken, kinds };
  };
  if (tableId !== source.table.id) {
    const page = await fetchRowsPage(tableId, {
      ...options,
      view: null,
      after: null,
      limit: ROWS_PAGE_MAX,
    });
    seen = page.rows;
    // The published table's own word, which it has for lookups and "Add up" columns only.
    for (const [key, { type }] of Object.entries(page.linkedColumns ?? {}))
      kinds.set(key, { type, sure: true, ofPublished: true });
    unread = [page.closedLinks, page.hiddenColumns, page.leftOut].flat();
    if (page.copiedAt !== undefined) {
      if (page.nextCursor !== null || unread.includes(source.key)) return null;
      return from(
        page.rows.filter((row) =>
          linkEntries(row.cells[source.key]).some(
            (entry) => entry.id === rowId,
          ),
        ),
      );
    }
  }
  // Not every linking row is named here: the sample would be wrong.
  if (source.count > source.rows.length) return null;
  if (source.rows.length === 0) return from([]);
  const ids = source.rows.map((row) => row.id);
  return from((await fetchRowsByIds(tableId, ids, options)).rows);
}

/** The rows the draft adds up for the first row here, for the sample; null while unknown. */
function useSourceRows(
  source: LinkingColumn | undefined,
  tableId: string | null,
  rowId: string | undefined,
): SourceRows | null {
  const [read, setRead] = useState<{
    readonly of: LinkingColumn;
    readonly tableId: string;
    readonly rowId: string;
    readonly rows: SourceRows | null;
  } | null>(null);
  useEffect(() => {
    if (!source || tableId === null || rowId === undefined) return;
    const controller = new AbortController();
    readSourceRows(source, tableId, rowId, { signal: controller.signal }).then(
      (rows) => {
        if (!controller.signal.aborted)
          setRead({ of: source, tableId, rowId, rows });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [source, tableId, rowId]);
  return read &&
    read.of === source &&
    read.tableId === tableId &&
    read.rowId === rowId
    ? read.rows
    : null;
}

const ALL = "all";

/** A choice inside the sentence, as wide as its words. */
function Word({
  label,
  value,
  options,
  onValue,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly {
    readonly value: string;
    readonly text: string;
  }[];
  readonly onValue: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onValue}>
      <SelectTrigger
        aria-label={label}
        className="h-8 w-auto max-w-full gap-1 px-2"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** "Add up": one sentence, and what it gives for the first row. */
export function ColumnAddUpFields({
  draft,
  links,
  here,
  firstId,
  firstName,
  onDraft,
}: {
  readonly draft: ColumnDraft;
  readonly links: readonly LinkingColumn[];
  /** The columns of the table the card belongs to. */
  readonly here: readonly TableColumn[];
  readonly firstId: string | undefined;
  /** The first row's name; null when the table has no row. */
  readonly firstName: string | null;
  readonly onDraft: (change: Partial<ColumnDraft>) => void;
}) {
  const source = sourceOf(draft, links);
  const rows = useSourceRows(
    firstName === null ? undefined : source,
    linkedTableId(draft.table),
    firstId,
  );
  if (!source) return null;
  const agg = draft.agg ?? "sum";
  const columns = addableColumns(source, agg);
  const wheres = source.columns.flatMap((column) =>
    (column.type === "choice" ? (column.options ?? []) : []).map((option) => ({
      key: column.key,
      value: option,
    })),
  );
  const whereAt = wheres.findIndex(
    (w) => w.key === draft.where?.key && w.value === draft.where.value,
  );
  const sample = rows ? sampleOf(draft, rows) : null;
  const tables = links.map((link) => link.table.id);
  return (
    <div className="flex flex-col gap-2" data-slot="table-column-add-up">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-body">
        <span>{LINK_LABELS.addUpFor(source.label)}</span>
        <Word
          label={LINK_LABELS.addUpHow}
          value={agg}
          options={Object.entries(LINK_LABELS.aggregates)
            .filter(
              ([key]) =>
                key === "count" || addableColumns(source, key).length > 0,
            )
            .map(([value, text]) => ({ value, text }))}
          onValue={(next) => {
            const fits = addableColumns(source, next);
            onDraft({
              agg: next,
              column:
                next === "count"
                  ? undefined
                  : (fits.find((c) => c.key === draft.column) ?? fits[0])?.key,
            });
          }}
        />
        {agg === "count" ? null : (
          <Word
            label={LINK_LABELS.addUpWhat}
            value={draft.column ?? ""}
            options={columns.map((c) => ({ value: c.key, text: c.label }))}
            onValue={(column) => onDraft({ column })}
          />
        )}
        {links.length > 1 ? (
          <Word
            label={LINK_LABELS.addUpFrom}
            value={String(links.indexOf(source))}
            options={links.map((link, i) => ({
              value: String(i),
              text:
                LINK_LABELS.addUpOf(link.table.title).replace(/,$/, "") +
                // Two columns of one table link here: which of them.
                (tables.filter((id) => id === link.table.id).length > 1
                  ? ` (${link.label})`
                  : ""),
            }))}
            onValue={(i) => onDraft(firstAddUp(links[Number(i)]!, here))}
          />
        ) : (
          <span>{LINK_LABELS.addUpOf(source.table.title)}</span>
        )}
        {wheres.length > 0 ? (
          <Word
            label={LINK_LABELS.addUpWhere}
            value={whereAt < 0 ? ALL : String(whereAt)}
            options={[
              { value: ALL, text: LINK_LABELS.addUpAll },
              ...wheres.map((where, i) => ({
                value: String(i),
                text: LINK_LABELS.addUpOnly(where.value),
              })),
            ]}
            onValue={(i) =>
              onDraft({ where: i === ALL ? null : wheres[Number(i)]! })
            }
          />
        ) : (
          <span>{LINK_LABELS.addUpAll}</span>
        )}
      </div>
      {firstName !== null && sample !== null ? (
        <p className="text-caption text-muted-foreground">
          {LINK_LABELS.firstRow(firstName, sample)}
        </p>
      ) : null}
    </div>
  );
}

/** Columns of linked tables named like the name typed: one click shows that one here. */
export function ColumnNameSuggestions({
  typed,
  columns,
  tables,
  disabled,
  onTake,
}: {
  readonly typed: string;
  readonly columns: readonly TableColumn[];
  readonly tables: LinkedTables;
  readonly disabled: boolean;
  readonly onTake: (suggestion: NameSuggestion) => void;
}) {
  const found = useMemo(
    () => nameSuggestions(typed, columns, tables),
    [typed, columns, tables],
  );
  return found.map((suggestion) => (
    <button
      key={`${suggestion.link.key}:${suggestion.column.key}`}
      type="button"
      data-slot="table-column-suggestion"
      disabled={disabled}
      onClick={() => onTake(suggestion)}
      className="flex min-h-8 min-w-0 items-center gap-2 rounded-sm px-2 text-start text-body outline-none hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-ring"
    >
      <CornerDownRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span className="truncate">
        <b className="font-medium">{suggestion.column.label}</b>
        {LINK_LABELS.suggested(suggestion.table.title)}
      </span>
    </button>
  ));
}
