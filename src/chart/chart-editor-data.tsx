/**
 * DG-555: the Data view of the chart editor: the chart's table as a typed grid. The header row
 * holds each column's label and type; every cell is a field; rows and columns are added and
 * removed; a copied block is pasted over the cells from the one in focus (pasted into a column's
 * label, it replaces the whole table, its first line being the labels); rows and columns swap.
 * DG-559: a CSV or Excel file, uploaded or dropped on the table, replaces the data
 * (chart-editor-upload.tsx). Each column's head also says what the chart uses the column for, and
 * a menu changes it (`columnRoles`): a column can have several uses, such as categories that also
 * set the colour. It makes the edits of the inspector's "Columns" section, which this view does
 * not show. A number or date column's head also says how the column is written, and the chart's
 * language stands above the table (chart-editor-format.tsx). A key figure or card chart has none
 * of these. A column of the type "Formula" is worked out from the others
 * (chart-editor-formula.tsx): its cells cannot be typed into, and one without a result says why.
 * A large table shows a page of its rows at a time (chart-row-pager.tsx).
 *
 * A plain table of fields: the published DataGrid shows data and does not edit it. Every change
 * is an edit of `chart-edit.mjs`, so a value the column's type refuses is said under the table
 * and the chart keeps its last value.
 */
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { ArrowLeftRight, ChevronDown, Plus, Trash2 } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { formulaErrors, isComputed } from "../spec/chart-formula.mjs";
import { COLUMN_TYPES, type ColumnType } from "../spec/chart-schema.mjs";
import type {
  Chart,
  ChartCell,
  ChartDiagnostic,
} from "../spec/chart-source.mjs";
import * as edits from "./chart-edit.mjs";
import type { ChartEditResult } from "./chart-edit.mjs";
import { columnRoles, type ColumnRole } from "./chart-encoding.mjs";
import type { ApplyEdit } from "./chart-editor-inspector";
import { rowPage } from "./chart-frame.mjs";
import { RowPager } from "./chart-row-pager";
import { ChartLanguageSelect, ColumnFormatMenu } from "./chart-editor-format";
import { ColumnFormulaMenu } from "./chart-editor-formula";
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
/** In the list of types: a number column that is worked out. */
const FORMULA = "formula";
const shownCell = (cell: ChartCell) => (cell === null ? "" : String(cell));

/** Cells drawn at once: each is a field, and all of them are drawn again after an edit. */
const CELLS = 2500;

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

/** A cell of a worked-out column: its result, or why it has none. */
function ComputedCell({
  value,
  error,
  place,
}: {
  value: string;
  error: string | undefined;
  place: string;
}) {
  return (
    <div
      data-cell={place}
      data-cell-error={error ? "" : undefined}
      className={`flex h-8 min-w-24 items-center justify-end bg-muted/40 px-3 tabular-nums ${
        error ? "text-xs text-destructive" : ""
      }`}
    >
      {error ?? value}
    </div>
  );
}

/** What the chart uses a column for, and the menu that changes it. */
function ColumnRoleMenu({
  label,
  at,
  roles,
  onRole,
}: {
  label: string;
  at: number;
  roles: ColumnRole[];
  onRole: (role: string, on: boolean) => void;
}) {
  const shown =
    roles
      .filter((role) => role.on)
      .map((role) => role.label)
      .join(", ") || "Not drawn";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          aria-label={`Use of ${label}: ${shown}`}
          data-column-role={at}
          disabled={roles.length === 0}
          className="h-7 w-full min-w-0 justify-between gap-1 px-2 text-xs font-normal"
        >
          <span className="truncate">{shown}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {roles.map((role) => (
          <DropdownMenuCheckboxItem
            key={role.id}
            checked={role.on}
            disabled={role.fixed}
            data-role-choice={role.id}
            onCheckedChange={(on) => onRole(role.id, on === true)}
          >
            {role.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export interface ChartDataViewProps {
  chart: Chart;
  apply: ApplyEdit;
}

export function ChartDataView({ chart, apply }: ChartDataViewProps) {
  const { columns, rows } = chart.data;
  const errors = useMemo(() => formulaErrors(chart.data), [chart.data]);
  const errorAt = new Map(
    errors.map((error) => [`r${error.row}c${error.column}`, error.message]),
  );
  // The column whose formula is open, and whether the list of types has just opened it.
  const [formulaAt, setFormulaAt] = useState<number | null>(null);
  const formulaChosen = useRef(false);
  // DG-596 M3: the row a formula is tried on, the one last clicked or reached.
  const [sampleRow, setSampleRow] = useState(0);
  const roles = columnRoles(chart);
  const [shownRow, setShownRow] = useState(0);
  const shown = rowPage(rows.length, columns.length, CELLS, shownRow);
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
    chart.data,
    (edit) => {
      const made = commit(edit, undefined, "upload");
      if (made) setShownRow(0);
      return made;
    },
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
            // A worked-out column keeps its results; the block's values for it are skipped.
            if (isComputed(now.data.columns[column])) continue;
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
          onClick={() => {
            // The new row is the last one; its page is shown.
            if (commit((now) => edits.addRow(now), undefined, "rows"))
              setShownRow(rows.length);
          }}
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
        {roles ? (
          <ChartLanguageSelect
            language={chart.language}
            onChange={(language) =>
              commit(
                (now) => edits.setLanguage(now, language),
                undefined,
                "language",
              )
            }
          />
        ) : null}
        <p className="m-0 ms-auto text-xs text-muted-foreground">
          {shown.pages < 2 ? `${rows.length} rows, ` : ""}
          {columns.length} columns. Paste a copied block over the cells; into a
          column label, it replaces the table. A CSV or Excel file dropped on
          the table replaces it too.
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
                      value={isComputed(column) ? FORMULA : column.type}
                      onValueChange={(type) => {
                        // The type changes when there is a formula that works.
                        if (type === FORMULA) {
                          formulaChosen.current = true;
                          setFormulaAt(at);
                          return;
                        }
                        commit(
                          (now) =>
                            edits.setColumnType(now, at, type as ColumnType),
                          undefined,
                          `c${at}`,
                        );
                      }}
                    >
                      <SelectTrigger
                        aria-label={`Type of ${column.label}`}
                        data-column-type={at}
                        className="h-7 min-w-24 flex-1 text-xs font-normal"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent
                        onCloseAutoFocus={(event) => {
                          if (formulaChosen.current) event.preventDefault();
                          formulaChosen.current = false;
                        }}
                      >
                        {COLUMN_TYPES.map((type) => (
                          <SelectItem key={type} value={type}>
                            {TYPE_LABELS[type]}
                          </SelectItem>
                        ))}
                        <SelectItem value={FORMULA}>Formula</SelectItem>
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
                  {isComputed(column) || formulaAt === at ? (
                    <div className="px-1 pb-1">
                      <ColumnFormulaMenu
                        columns={columns}
                        rows={rows}
                        language={chart.language}
                        sample={sampleRow}
                        at={at}
                        open={formulaAt === at}
                        errors={errors.filter((error) => error.column === at)}
                        onOpenChange={(open) => setFormulaAt(open ? at : null)}
                        onFormula={(formula) => {
                          const refused = apply((now) =>
                            edits.setColumnFormula(now, at, formula),
                          );
                          if (!refused) setProblem(null);
                          return refused
                            ? (refused[0]?.message ??
                                "The table refuses this formula.")
                            : null;
                        }}
                        onRefused={(message) =>
                          setProblem({
                            place: `c${at}`,
                            diagnostics: [
                              {
                                code: "bad-formula",
                                severity: "error",
                                path: `data.columns[${at}].formula`,
                                message,
                              },
                            ],
                          })
                        }
                      />
                    </div>
                  ) : null}
                  {roles ? (
                    <div className="flex flex-col gap-1 px-1 pb-1">
                      <ColumnRoleMenu
                        label={column.label}
                        at={at}
                        roles={roles[at]?.roles ?? []}
                        onRole={(role, on) =>
                          commit(
                            (now) => edits.setColumnRole(now, at, role, on),
                            undefined,
                            `c${at}`,
                          )
                        }
                      />
                      <ColumnFormatMenu
                        chart={chart}
                        at={at}
                        onChange={(patch, key) =>
                          apply(
                            (now) => edits.setColumnFormat(now, at, patch),
                            key,
                          )
                        }
                      />
                    </div>
                  ) : null}
                </th>
              ))}
              <th scope="col" className="w-9 border-b border-s">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(shown.from, shown.to).map((row, down) => {
              const r = shown.from + down;
              return (
                // Rows have no identity of their own in the format; their place is it.
                <tr
                  key={r}
                  data-sample={
                    r === sampleRow && formulaAt !== null ? "" : undefined
                  }
                  className="border-b last:border-b-0 data-[sample]:bg-muted/40"
                  onFocus={() => setSampleRow(r)}
                >
                  <th
                    scope="row"
                    data-sample-row={r}
                    className="cursor-default px-2 text-end text-xs font-normal tabular-nums text-muted-foreground"
                    onPointerDown={() => setSampleRow(r)}
                  >
                    {r + 1}
                  </th>
                  {columns.map((column, c) => (
                    <td key={column.key} className="border-s p-0">
                      {isComputed(column) ? (
                        <ComputedCell
                          value={shownCell(row[c] ?? null)}
                          error={errorAt.get(`r${r}c${c}`)}
                          place={`r${r}c${c}`}
                        />
                      ) : (
                        <GridField
                          value={shownCell(row[c] ?? null)}
                          label={`${column.label}, row ${r + 1}`}
                          place={`r${r}c${c}`}
                          numeric={column.type === "number"}
                          header={false}
                          onText={onText}
                          onPasteBlock={onPasteBlock}
                        />
                      )}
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
              );
            })}
          </tbody>
        </table>
      </div>
      <RowPager
        at={shown}
        rows={rows.length}
        className="-bottom-3 sm:-bottom-6"
        onRow={(row) => {
          setShownRow(row);
          // What was said about a cell goes with the cell.
          setProblem(null);
        }}
      />
    </div>
  );
}
