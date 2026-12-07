/**
 * DG-554: a chart's numbers as a table, for a reader of its page. It stands where the sheet
 * stands, in the same frame: the chart's name, every column and row of its data (a page of rows
 * at a time when there are many), then the same footer. Read only: the editor's grid (`chart-editor-data.tsx`) is the one that changes data.
 * A wide table scrolls inside its own frame, from the keyboard too (the library's `Table`).
 */
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from "@elabs-ai/components-ui";
import { useMemo, useState } from "react";
import { isCardChart, type Chart } from "../spec/chart-source.mjs";
import { chartCardSheetModel } from "./chart-card-model.mjs";
import { chartDataTable, rowPage } from "./chart-frame.mjs";
import { RowPager } from "./chart-row-pager";
import { SheetFooter } from "./chart-sheet-frame";
import { chartSheetModel } from "./chart-sheet-model.mjs";

/** Cells drawn at once; ten thousand take a sixth of a second. */
const CELLS = 10000;

export function ChartDataTable({ chart }: { readonly chart: Chart }) {
  const { name, source, byline, download, logo, period } = useMemo(() => {
    if (isCardChart(chart)) return chartCardSheetModel(chart);
    return { ...chartSheetModel(chart), period: undefined };
  }, [chart]);
  const { columns, rows } = chart.data;
  const [row, setRow] = useState(0);
  const at = rowPage(rows.length, columns.length, CELLS, row);
  const { from, to } = at;
  const table = useMemo(
    () => chartDataTable(chart, { from, to }),
    [chart, from, to],
  );
  return (
    <figure
      data-part="chart-data-table"
      aria-label={name}
      className="m-0 rounded-sm border bg-card px-4 pt-5 pb-3.5 text-card-foreground sm:px-9 sm:pt-8 sm:pb-5"
    >
      <h2 className="m-0 mb-5 text-[19px] leading-6 font-semibold text-balance sm:text-2xl sm:leading-[30px]">
        {name}
      </h2>
      <div className="relative">
        <Table aria-label={name}>
          <TableHeader>
            <TableRow>
              {table.columns.map((column) => (
                <TableHead
                  key={column.key}
                  scope="col"
                  className={column.numeric ? "text-end" : undefined}
                >
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((cells, r) => (
              // Rows have no identity of their own in the format; their place is it.
              <TableRow key={from + r}>
                {table.columns.map((column, c) => {
                  const look = cn(
                    column.numeric && "text-end tabular-nums",
                    column.oneLine && "whitespace-nowrap",
                  );
                  return column.rowHeader ? (
                    <th
                      key={column.key}
                      scope="row"
                      className={cn("p-3 text-start font-medium", look)}
                    >
                      {cells[c]}
                    </th>
                  ) : (
                    <TableCell key={column.key} className={look}>
                      {cells[c]}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <RowPager at={at} rows={rows.length} onRow={setRow} />
      </div>
      <SheetFooter
        chart={chart}
        source={source?.text}
        byline={byline?.text}
        period={period}
        download={download}
        logo={logo}
        paper={false}
      />
    </figure>
  );
}
