/**
 * DG-591: the offline page of a table or workbook: search, sort, the tabs of a workbook, totals,
 * colour rules and links inside the file. Read only. A long table is drawn a page of rows at a
 * time; search, sort and links reach every row. What it does with rows is in `table-rows.ts`.
 */
import {
  Badge,
  Button,
  Input,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
} from "@elabs-ai/components-ui";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { RowPager } from "../chart/chart-row-pager";
import { countOf } from "../managed/table-download/download-model";
import type { ColourTone } from "../spec/table-colours.mjs";
import {
  columnFormat,
  firstState,
  goBack,
  goTo,
  openTab,
  pageOf,
  reveal,
  search,
  searchIndex,
  shownRows,
  sortBy,
  totalText,
  valuesOf,
  type PageState,
} from "./table-rows";
import type {
  SnapshotTable,
  SnapshotValue,
  TableSnapshot,
} from "./table-snapshot";

/** The most rows a print draws; more would stall the browser. */
export const PRINT_ROWS = 2000;

/** The sheet's own words for a colour's meaning (`../managed/tables/labels.ts`). */
const TONE_WORDS: Readonly<Partial<Record<ColourTone, string>>> = {
  attention: "Needs attention",
  watch: "Watch",
  good: "Good",
  note: "Note",
};
const toneWord = (tone: ColourTone) =>
  TONE_WORDS[tone] ?? `Colour ${tone.replace(/^chart-/, "")}`;

const count = (n: number) => n.toLocaleString("en");

export function TablePage({ snapshot }: { readonly snapshot: TableSnapshot }) {
  const { tables } = snapshot;
  const [state, setState] = useState(() => firstState(tables.length));
  const [printing, setPrinting] = useState(false);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  useEffect(() => {
    if (!state.focus) return;
    const target = page.current?.querySelector<HTMLElement>(
      `[data-focus="${state.focus.what}"]`,
    );
    target?.focus();
    target?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [state.focus]);

  const sheet = (table: SnapshotTable) => (
    <Sheet
      key={state.tab}
      snapshot={snapshot}
      table={table}
      state={state}
      printing={printing}
      onState={setState}
    />
  );

  return (
    <div
      ref={page}
      className="flex h-dvh min-h-0 flex-col bg-background text-foreground print:h-auto"
    >
      <header className="bg-hairline-stripes flex min-w-0 flex-col gap-1 border-b border-border px-4 py-2">
        <p
          data-part="table-stamp"
          className="m-0 text-sm text-muted-foreground"
        >
          {snapshot.stamp}
        </p>
        <h1 className="m-0 text-base font-semibold break-words">
          {snapshot.title}
        </h1>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto p-4 print:overflow-visible">
        {tables.length > 1 ? (
          <Tabs
            value={String(state.tab)}
            onValueChange={(tab) => setState((s) => openTab(s, Number(tab)))}
          >
            <TabsList
              aria-label="Tables"
              className="max-w-full justify-start overflow-x-auto print:hidden"
            >
              {tables.map((table, i) => (
                <TabsTrigger key={i} value={String(i)}>
                  {table.title}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value={String(state.tab)}>
              <h2 className="hidden text-base font-semibold print:block">
                {tables[state.tab]!.title}
              </h2>
              <p data-part="table-of" className="hidden text-sm print:block">
                Table {state.tab + 1} of {tables.length} in this workbook.
              </p>
              {sheet(tables[state.tab]!)}
            </TabsContent>
          </Tabs>
        ) : (
          sheet(tables[0]!)
        )}
      </main>
    </div>
  );
}

function Sheet({
  snapshot,
  table,
  state,
  printing,
  onState,
}: {
  readonly snapshot: TableSnapshot;
  readonly table: SnapshotTable;
  readonly state: PageState;
  readonly printing: boolean;
  readonly onState: (change: (state: PageState) => PageState) => void;
}) {
  const { tab } = state;
  const view = state.views[tab]!;
  const index = useMemo(() => {
    let words: readonly string[] | undefined;
    return () => (words ??= searchIndex(table));
  }, [table]);
  const { query, sort } = view;
  const shown = useMemo(
    () => shownRows(table, { query, sort }, index),
    [table, query, sort, index],
  );
  const formats = useMemo(
    () => table.columns.map((_, c) => columnFormat(table, c)),
    [table],
  );
  const tones = useMemo(
    () => new Map(table.tones.map(([r, c, tone]) => [`${r}:${c}`, tone])),
    [table],
  );
  const at = pageOf(shown.length, table.columns.length, view.at);
  const rows = printing
    ? shown.slice(0, PRINT_ROWS)
    : shown.slice(at.from, at.to);
  const noun = table.one || "row";
  const marked = state.mark?.tab === tab ? state.mark.row : null;
  const last = state.back.at(-1);
  // On the table a link was followed from, there is no way back, unless the link stayed on it.
  const from =
    last && (last.tab !== tab || last.to === tab) ? last.tab : undefined;
  const fixed = table.columns.filter((column) => column.fixed);
  const totalled = table.columns.some((column) => column.total);

  const toned = (tone: ColourTone | undefined) => {
    if (!tone) return {};
    const fill = snapshot.toneFills?.[tone];
    return {
      className: `table-toned-part table-tone-${tone}`,
      style: fill ? ({ "--table-tone": fill } as object) : undefined,
    };
  };

  const value = (one: SnapshotValue, r: number, c: number, i: number) => {
    const column = table.columns[c]!;
    if (one !== null && typeof one === "object" && column.to !== undefined) {
      const link = `link-${r}-${c}-${i}`;
      const to = column.to;
      return (
        <Button
          variant="link"
          className="h-auto p-0 text-start whitespace-normal"
          data-focus={link}
          onClick={() =>
            onState((s) => reveal(s, snapshot.tables, to, one.row, link))
          }
        >
          {one.text}
        </Button>
      );
    }
    const text = formats[c]!(one);
    return column.type === "choice" && text ? (
      <Badge variant="outline">{text}</Badge>
    ) : (
      text
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-3 pt-3">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Input
          type="search"
          className="w-full sm:w-72"
          aria-label={`Find in ${table.title}`}
          placeholder={`Find in ${table.title}`}
          value={query}
          onChange={(event) => {
            const next = event.target.value;
            onState((s) => search(s, next));
          }}
        />
        {from === undefined ? null : (
          <Button
            variant="secondary"
            size="sm"
            data-part="table-back"
            aria-label={`Back to ${snapshot.tables[from]!.title}`}
            title={`Back to ${snapshot.tables[from]!.title}`}
            onClick={() => onState(goBack)}
          >
            Back
          </Button>
        )}
        <p
          role="status"
          data-part="table-count"
          className="m-0 ms-auto text-sm text-muted-foreground"
        >
          {query.trim()
            ? `${count(shown.length)} of ${countOf(table.rows.length, noun)}`
            : countOf(table.rows.length, noun)}
        </p>
      </div>
      {/* The table's own scroll box would cut a wide table off on paper. */}
      <div className="min-w-0 print:[&>div]:overflow-visible">
        <Table aria-label={table.title}>
          <TableHeader>
            <TableRow>
              {table.columns.map((column, c) => {
                const sorted = sort?.column === c ? sort : null;
                const Arrow = sorted?.down ? ArrowDown : ArrowUp;
                return (
                  <TableHead
                    key={c}
                    scope="col"
                    aria-sort={
                      sorted
                        ? sorted.down
                          ? "descending"
                          : "ascending"
                        : undefined
                    }
                    className={
                      column.type === "number" ? "text-end" : "text-start"
                    }
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto px-1 py-1 whitespace-normal"
                      onClick={() => onState((s) => sortBy(s, c))}
                    >
                      {column.label}
                      {sorted ? <Arrow aria-hidden="true" /> : null}
                    </Button>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const whole = tones.get(`${r}:-1`);
              const look = toned(whole);
              return (
                <TableRow
                  key={r}
                  {...look}
                  data-focus={`row-${r}`}
                  tabIndex={marked === r ? -1 : undefined}
                  aria-current={marked === r ? "true" : undefined}
                  className={cn(
                    look.className,
                    marked === r && "bg-selection outline-2 outline-ring",
                  )}
                >
                  {table.rows[r]!.map((cell, c) => {
                    const own = tones.get(`${r}:${c}`);
                    const word = own ?? (c === 0 ? whole : undefined);
                    const list = valuesOf(cell);
                    const cellLook = toned(own);
                    return (
                      <TableCell
                        key={c}
                        {...cellLook}
                        className={cn(
                          cellLook.className,
                          "max-w-md align-top break-words whitespace-pre-wrap",
                          table.columns[c]!.type === "number" &&
                            "text-end tabular-nums",
                          table.columns[c]!.type === "date" &&
                            "whitespace-nowrap",
                        )}
                      >
                        {list.map((one, i) => (
                          <span key={i}>
                            {i > 0 ? "; " : null}
                            {value(one, r, c, i)}
                          </span>
                        ))}
                        {word ? " " : null}
                        {word ? (
                          <span data-part="table-tone" className="ms-1 text-xs">
                            ({toneWord(word)})
                          </span>
                        ) : null}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
          {totalled && table.rows.length > 0 ? (
            <TableFooter>
              <TableRow>
                {table.columns.map((column, c) => (
                  <TableCell
                    key={c}
                    className={
                      column.type === "number" ? "text-end tabular-nums" : ""
                    }
                  >
                    {totalText(table, column)}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          ) : null}
        </Table>
      </div>
      {shown.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">
          {query.trim() ? "Nothing found." : "No rows."}
        </p>
      ) : null}
      {totalled && query.trim() ? (
        <p className="m-0 text-sm text-muted-foreground">
          Totals are over all {countOf(table.rows.length, noun)}.
        </p>
      ) : null}
      {printing && shown.length > PRINT_ROWS ? (
        <p className="m-0 text-sm">
          Printed the first {count(PRINT_ROWS)} of {count(shown.length)} rows.
        </p>
      ) : null}
      {fixed.map((column, i) => (
        <p key={i} className="m-0 text-sm text-muted-foreground">
          {column.label}: values fixed on {column.fixed}.
        </p>
      ))}
      <RowPager
        at={at}
        rows={shown.length}
        onRow={(row) => onState((s) => goTo(s, row))}
        className="print:hidden"
      />
    </div>
  );
}
