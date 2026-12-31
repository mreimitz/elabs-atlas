/**
 * DG-591: what each format of a download looks like, from the first page of rows (slice 591-D2).
 * A total over part of the rows is never shown: the column loses its total until all rows are
 * here.
 */
import { useEffect, useRef } from "react";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@elabs-ai/components-ui";
import { themeName } from "../../themes/app-theme";
import { resolveThemeIsDark } from "@elabs-ai/components-tokens";
import { TablePage } from "../../viewer/table-view";
import { tableSnapshot } from "../../viewer/table-snapshot";
import { buildCsv } from "./csv-file";
import {
  aboutRows,
  cellText,
  countOf,
  type DownloadPlan,
  type DownloadRows,
} from "./download-model";
import { rowsInPlan } from "./download-client";
import { printDocument, printLayout } from "./print-page";

/** The most rows of one table a preview draws. */
const SHOWN = { html: 200, xlsx: 40, csv: 30, pdf: 30 } as const;
/** About how many rows one printed page takes. */
const PAGE_ROWS = { portrait: 45, landscape: 30 } as const;

const own = (rows: DownloadRows, id: string) =>
  Object.hasOwn(rows, id) ? rows[id]! : [];

/** The plan and rows a preview draws, and how many of the rows those are. */
export function previewOf(
  plan: DownloadPlan,
  rows: DownloadRows,
): { plan: DownloadPlan; rows: DownloadRows; shown: number } {
  const cap = SHOWN[plan.format];
  const cut = Object.fromEntries(
    plan.tables.map((table) => [table.id, own(rows, table.id).slice(0, cap)]),
  );
  return {
    shown: plan.tables.reduce((sum, t) => sum + own(cut, t.id).length, 0),
    rows: cut,
    plan: {
      ...plan,
      tables: plan.tables.map((table) =>
        own(cut, table.id).length < table.rowCount
          ? {
              ...table,
              columns: table.columns.map(({ total: _total, ...c }) => c),
            }
          : table,
      ),
    },
  };
}

export function moreRowsSentence(shown: number, all: number): string | null {
  return shown < all
    ? `Preview of the first ${countOf(shown, "row")}; ${countOf(all - shown, "row")} more ${all - shown === 1 ? "is" : "are"} in the file.`
    : null;
}

function Sheets({ plan, rows }: { plan: DownloadPlan; rows: DownloadRows }) {
  const letter = (i: number): string =>
    (i >= 26 ? letter(Math.floor(i / 26) - 1) : "") +
    String.fromCharCode(65 + (i % 26));
  const grid = (head: readonly string[], lines: readonly string[][]) => (
    <div
      className="max-h-72 overflow-auto focus-ring-inset"
      tabIndex={0}
      role="group"
      aria-label="Sheet"
    >
      <table className="border-collapse text-caption [&_td]:border [&_td]:border-border [&_td]:px-2 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:text-left">
        <thead>
          <tr>
            {head.map((_, i) => (
              <th key={i} scope="col" className="text-muted-foreground">
                {letter(i)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[head, ...lines].map((line, i) => (
            <tr key={i} className={i === 0 ? "font-semibold" : undefined}>
              {line.map((text, j) => (
                <td key={j} className="max-w-48 truncate">
                  {text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <Tabs defaultValue="0">
      <TabsList aria-label="Sheets" className="max-w-full overflow-x-auto">
        {plan.tables.map((table, i) => (
          <TabsTrigger key={table.id} value={String(i)}>
            {table.title}
          </TabsTrigger>
        ))}
        <TabsTrigger value="about">About</TabsTrigger>
      </TabsList>
      {plan.tables.map((table, i) => (
        <TabsContent key={table.id} value={String(i)}>
          {grid(
            table.columns.map((c) => c.label),
            own(rows, table.id).map((row) =>
              table.columns.map((c) =>
                Object.hasOwn(row.cells, c.key)
                  ? cellText(row.cells[c.key])
                  : "",
              ),
            ),
          )}
        </TabsContent>
      ))}
      <TabsContent value="about">
        {grid(["Table", "Column", "What it holds"], aboutRows(plan))}
      </TabsContent>
    </Tabs>
  );
}

function CsvText({ plan, rows }: { plan: DownloadPlan; rows: DownloadRows }) {
  const text = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let stale = false;
    void buildCsv(plan, rows)
      .text()
      .then((csv) => {
        if (!stale && text.current) text.current.textContent = csv;
      });
    return () => {
      stale = true;
    };
  }, [plan, rows]);
  return (
    <pre
      ref={text}
      tabIndex={0}
      aria-label="CSV"
      className="m-0 max-h-72 overflow-auto rounded-md bg-muted p-3 text-caption focus-ring-inset"
    />
  );
}

function Paper({
  plan,
  rows,
  all,
  me,
}: {
  plan: DownloadPlan;
  rows: DownloadRows;
  all: DownloadPlan;
  me?: string | undefined;
}) {
  const paper = useRef<HTMLDivElement>(null);
  const { orientation } = printLayout(plan, rows);
  const pages = all.tables.reduce(
    (sum, t) =>
      sum + Math.max(1, Math.ceil(t.rowCount / PAGE_ROWS[orientation])),
    0,
  );
  useEffect(() => {
    const page = printDocument(plan, rows, { me });
    page.dataset["slot"] = "table-print-preview";
    paper.current?.replaceChildren(page);
  }, [plan, rows, me]);
  return (
    <>
      <p className="m-0 mb-2 text-caption text-muted-foreground">
        A4 {orientation}, about {countOf(pages, "page")}
      </p>
      <div
        ref={paper}
        tabIndex={0}
        role="group"
        aria-label="Paper"
        // Paper is white in both themes.
        className="max-h-72 overflow-auto rounded-md border border-border bg-white p-3 text-[9pt] text-black focus-ring-inset [&_h1]:font-semibold [&_table]:border-collapse [&_td]:border [&_td]:border-gray-400 [&_td]:px-1 [&_th]:border [&_th]:border-gray-400 [&_th]:px-1 [&_th]:text-left"
      />
    </>
  );
}

export function DownloadPreview({
  plan,
  rows,
  me,
}: {
  plan: DownloadPlan;
  rows: DownloadRows;
  me?: string | undefined;
}) {
  const part = previewOf(plan, rows);
  const more = moreRowsSentence(part.shown, rowsInPlan(plan));
  return (
    <section data-slot="download-preview" aria-label="Preview">
      {plan.format === "html" ? (
        <div className="h-96 overflow-hidden rounded-md border border-border [&>div]:h-full">
          <TablePage
            snapshot={tableSnapshot(
              part.plan,
              part.rows,
              themeName(resolveThemeIsDark() ? "dark" : "light"),
              { me },
            )}
          />
        </div>
      ) : plan.format === "xlsx" ? (
        <Sheets plan={part.plan} rows={part.rows} />
      ) : plan.format === "csv" ? (
        <CsvText plan={part.plan} rows={part.rows} />
      ) : (
        <Paper plan={part.plan} rows={part.rows} all={plan} me={me} />
      )}
      {more ? (
        <p className="m-0 mt-1 text-caption text-muted-foreground">{more}</p>
      ) : null}
    </section>
  );
}
