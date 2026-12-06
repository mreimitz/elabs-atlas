/**
 * DG-555: the Data view of the chart editor: the chart's table as a typed grid. The header row
 * holds each column's label and type; every cell is a field; rows and columns are added and
 * removed; a copied block is pasted over the cells from the one in focus (pasted into a column's
 * label, it replaces the whole table, its first line being the labels); rows and columns swap.
 * DG-559: a CSV or Excel file, uploaded or dropped on the table, replaces the data
 * (chart-editor-upload.tsx).
 *
 * A plain table of fields: the published DataGrid shows data and does not edit it. Every change
 * is an edit of `chart-edit.mjs`, so a value the column's type refuses is said under the table
 * and the chart keeps its last value.
 */
import {
  memo,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { ArrowLeftRight, Plus, Trash2 } from "lucide-react";
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { COLUMN_TYPES, type ColumnType } from "../spec/chart-schema.mjs";
import type {
  Chart,
  ChartCell,
  ChartDiagnostic,
} from "../spec/chart-source.mjs";
import * as edits from "./chart-edit.mjs";
import type { ChartEditResult } from "./chart-edit.mjs";
import type { ApplyEdit } from "./chart-editor-inspector";
import {
  ChartUploadButton,
  ChartUploadReport,
  useChartUpload,
} from "./chart-editor-upload";

const TYPE_LABELS: Record<ColumnType, string> = {
  date: "Date",
  number: "Number",
  text: "Text",
};
const shownCell = (cell: ChartCell) => (cell === null ? "" : String(cell));

type Commit = (
  edit: (chart: Chart) => ChartEditResult,
  key: string | undefined,
  place: string,
) => boolean;

/** A field of the grid: keeps what is typed while the table refuses it, and marks itself. */
const GridField = memo(function GridField({
  value,
  label,
  place,
  numeric,
  header,
  onText,
  onPasteBlock,
}: {
  value: string;
  label: string;
  /** `r3c1`, `c1`: the place, for the refusal and for a test. */
  place: string;
  numeric: boolean;
  header: boolean;
  onText: (place: string, text: string) => boolean;
  onPasteBlock: (place: string, text: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [refused, setRefused] = useState(false);
  const sent = useRef(value);
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setDraft(value);
    setRefused(false);
  }, [value]);
  return (
    <Input
      value={draft}
      aria-label={label}
      aria-invalid={refused || undefined}
      data-cell={place}
      inputMode={numeric ? "decimal" : undefined}
      className={`h-8 min-w-24 rounded-none border-0 bg-transparent shadow-none ${
        numeric ? "text-end tabular-nums" : ""
      } ${header ? "font-semibold" : ""}`}
      onChange={(event) => {
        const text = event.currentTarget.value;
        setDraft(text);
        const made = onText(place, text);
        if (made) sent.current = text;
        setRefused(!made);
      }}
      onPaste={(event: ClipboardEvent<HTMLInputElement>) => {
        const text = event.clipboardData.getData("text/plain");
        if (!/[\t\n]/.test(text.replace(/\r?\n$/, ""))) return;
        event.preventDefault();
        onPasteBlock(place, text);
      }}
    />
  );
});

export interface ChartDataViewProps {
  chart: Chart;
  apply: ApplyEdit;
}

export function ChartDataView({ chart, apply }: ChartDataViewProps) {
  const { columns, rows } = chart.data;
  const [problem, setProblem] = useState<{
    place: string;
    diagnostics: ChartDiagnostic[];
  } | null>(null);
  const commit: Commit = (edit, key, place) => {
    const refused = apply(edit, key);
    setProblem((now) =>
      refused
        ? { place, diagnostics: refused }
        : now && now.place !== place
          ? now
          : null,
    );
    return !refused;
  };
  const upload = useChartUpload(
    (edit) => commit(edit, undefined, "upload"),
    (message) =>
      setProblem({
        place: "upload",
        diagnostics: [
          { code: "bad-row", severity: "error", path: "data", message },
        ],
      }),
  );
  const [dropping, setDropping] = useState(false);
  const carriesFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer.types).includes("Files");
  // The fields are memoized; they call the newest handlers through this.
  const handlers = useRef({ commit, chart });
  handlers.current = { commit, chart };
  const onText = useRef((place: string, text: string) => {
    const cell = /^r(\d+)c(\d+)$/.exec(place);
    const column = Number((cell ? cell[2] : place.slice(1)) ?? 0);
    return handlers.current.commit(
      cell
        ? (now) => edits.setCell(now, Number(cell[1]), column, text)
        : (now) => edits.renameColumn(now, column, text),
      `data.${place}`,
      place,
    );
  }).current;
  const onPasteBlock = useRef((place: string, text: string) => {
    const cell = /^r(\d+)c(\d+)$/.exec(place);
    if (!cell) {
      handlers.current.commit(
        (now) => edits.replaceDataFromText(now, text),
        undefined,
        "paste",
      );
      return;
    }
    const top = Number(cell[1]);
    const left = Number(cell[2]);
    const block = text
      .replace(/\r?\n$/, "")
      .split(/\r?\n/)
      .map((line) => line.split("\t"));
    handlers.current.commit(
      (start) => {
        let now = start;
        for (const [down, line] of block.entries()) {
          const row = top + down;
          if (row >= now.data.rows.length) {
            const grown = edits.addRow(now);
            if (!grown.chart) return grown;
            now = grown.chart;
          }
          for (const [across, raw] of line.entries()) {
            const column = left + across;
            if (column >= now.data.columns.length) break;
            const set = edits.setCell(now, row, column, raw.trim());
            if (!set.chart) return set;
            now = set.chart;
          }
        }
        return { chart: now, diagnostics: [] };
      },
      undefined,
      "paste",
    );
  }).current;

  return (
    <div data-part="chart-data-view" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          data-data-action="add-row"
          onClick={() => commit((now) => edits.addRow(now), undefined, "rows")}
        >
          <Plus aria-hidden="true" />
          Row
        </Button>
        <Button
          variant="secondary"
          size="sm"
          data-data-action="add-column"
          onClick={() =>
            commit((now) => edits.addColumn(now), undefined, "columns")
          }
        >
          <Plus aria-hidden="true" />
          Column
        </Button>
        <Button
          variant="secondary"
          size="sm"
          data-data-action="swap"
          onClick={() =>
            commit((now) => edits.swapRowsAndColumns(now), undefined, "swap")
          }
        >
          <ArrowLeftRight aria-hidden="true" />
          Swap rows and columns
        </Button>
        <ChartUploadButton upload={upload} />
        <p className="m-0 ms-auto text-xs text-muted-foreground">
          {rows.length} rows, {columns.length} columns. Paste a copied block
          over the cells; into a column label, it replaces the table. A CSV or
          Excel file dropped on the table replaces it too.
        </p>
      </div>
      <ChartUploadReport upload={upload} />
      <p
        role="status"
        data-part="chart-data-problem"
        className="m-0 min-h-5 text-sm text-destructive"
      >
        {problem
          ? `Not changed: ${problem.diagnostics[0]?.message ?? "the table refuses this."}`
          : ""}
      </p>
      <div
        data-part="chart-data-drop"
        data-dropping={dropping || undefined}
        className={`overflow-auto rounded-md border bg-card ${
          dropping ? "ring-2 ring-ring" : ""
        }`}
        onDragOver={(event) => {
          if (!carriesFiles(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDropping(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDropping(false);
        }}
        onDrop={(event) => {
          if (!carriesFiles(event)) return;
          event.preventDefault();
          setDropping(false);
          const file = event.dataTransfer.files[0];
          if (file) upload.read(file);
        }}
      >
        <table
          aria-label="The chart's data"
          className="w-full border-collapse text-sm"
        >
          <thead>
            <tr>
              <th
                scope="col"
                className="w-10 border-b px-2 text-xs font-normal text-muted-foreground"
              >
                <span className="sr-only">Row</span>
              </th>
              {columns.map((column, at) => (
                <th
                  key={column.key}
                  scope="col"
                  className="border-b border-s p-0 text-start align-top"
                >
                  <GridField
                    value={column.label}
                    label={`Label of column ${at + 1}`}
                    place={`c${at}`}
                    numeric={false}
                    header
                    onText={onText}
                    onPasteBlock={onPasteBlock}
                  />
                  <div className="flex items-center gap-1 border-t px-1 py-1">
                    <Select
                      value={column.type}
                      onValueChange={(type) =>
                        commit(
                          (now) =>
                            edits.setColumnType(now, at, type as ColumnType),
                          undefined,
                          `c${at}`,
                        )
                      }
                    >
                      <SelectTrigger
                        aria-label={`Type of ${column.label}`}
                        data-column-type={at}
                        className="h-7 min-w-24 flex-1 text-xs font-normal"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {COLUMN_TYPES.map((type) => (
                          <SelectItem key={type} value={type}>
                            {TYPE_LABELS[type]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <IconButton
                      label={`Remove column ${column.label}`}
                      icon={<Trash2 aria-hidden="true" />}
                      variant="ghost"
                      size="icon-sm"
                      data-column-remove={at}
                      onClick={() =>
                        commit(
                          (now) => edits.removeColumn(now, at),
                          undefined,
                          `c${at}`,
                        )
                      }
                    />
                  </div>
                </th>
              ))}
              <th scope="col" className="w-9 border-b border-s">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              // Rows have no identity of their own in the format; their place is it.
              <tr key={r} className="border-b last:border-b-0">
                <th
                  scope="row"
                  className="px-2 text-end text-xs font-normal tabular-nums text-muted-foreground"
                >
                  {r + 1}
                </th>
                {columns.map((column, c) => (
                  <td key={column.key} className="border-s p-0">
                    <GridField
                      value={shownCell(row[c] ?? null)}
                      label={`${column.label}, row ${r + 1}`}
                      place={`r${r}c${c}`}
                      numeric={column.type === "number"}
                      header={false}
                      onText={onText}
                      onPasteBlock={onPasteBlock}
                    />
                  </td>
                ))}
                <td className="border-s p-0 text-center">
                  <IconButton
                    label={`Remove row ${r + 1}`}
                    icon={<Trash2 aria-hidden="true" />}
                    variant="ghost"
                    size="icon-sm"
                    data-row-remove={r}
                    onClick={() =>
                      commit(
                        (now) => edits.removeRow(now, r),
                        undefined,
                        "rows",
                      )
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
