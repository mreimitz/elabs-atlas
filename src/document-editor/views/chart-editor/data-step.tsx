/**
 * DG-196: the Data step. The data entered three ways: a table (the grid, which takes the whole
 * left column), rows pasted from a spreadsheet (the first row read as column names unless it is
 * a row of numbers; a switch overrides it), or the CSV text. Pasted rows and CSV text that reads
 * reach the chart as they are typed. Swap rows and columns turns the table; renaming a column
 * keeps its series' style, notes and settings. The data's problems are shown here.
 */
import {
  Button,
  IconButton,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  Textarea,
  cn,
} from "@elabs-ai/components-ui";
import { ArrowLeftRight, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ChartChoice } from "../../blocks/chart-catalog";
import {
  CHART_COLOR_TOKENS,
  SCALE_TONES,
} from "../../../../server/managed/chart-head.mjs";
import { Choices, NONE, SwitchField } from "./controls";
import { CHART_EDITOR_LABELS as L } from "./labels";
import {
  firstRowNamesColumns,
  gridOfPasted,
  pastedCells,
  transposed,
  type ChartStepProps,
} from "./model";

export type DataMode = "table" | "paste" | "csv";

export function DataStep({
  id,
  draft,
  model,
  update,
  choice,
  mode,
  onMode,
  csvText,
  onCsvText,
  onCsvDone,
  csvProblems,
  onRename,
}: ChartStepProps & {
  choice: ChartChoice | null;
  mode: DataMode;
  onMode: (mode: DataMode) => void;
  /** The CSV as typed, or as the data writes it while nothing is typed. */
  csvText: string;
  onCsvText: (text: string) => void;
  /** The CSV field lost focus: what was typed is either in the chart or flagged. */
  onCsvDone: () => void;
  csvProblems: readonly string[];
  /** A column renamed: the head's references to it follow. */
  onRename: (from: string, to: string) => void;
}) {
  const [pasted, setPasted] = useState("");
  // null: the first row's role as read from it; a boolean once the switch was used.
  const [pastedHeader, setPastedHeader] = useState<boolean | null>(null);
  const pastedCellsNow = pastedCells(pasted);
  const headerShown = pastedHeader ?? firstRowNamesColumns(pastedCellsNow);
  const takePasted = (text: string, header: boolean | null) => {
    const cells = pastedCells(text);
    if (!cells.length) return;
    const grid = gridOfPasted(
      cells,
      header ?? firstRowNamesColumns(cells),
      L.paste.category,
    );
    update((d) => ({ ...d, ...grid, sample: false }));
  };
  const setGrid = (header: string[], rows: string[][]) =>
    update((d) => ({ ...d, header, rows, sample: false }));

  return (
    <div
      className="flex flex-col gap-4 md:min-h-0 md:flex-1"
      data-slot="atlas-chart-editor-data"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Choices
          name="data-mode"
          label={L.dataMode}
          value={mode}
          options={(["table", "paste", "csv"] as const).map((v) => ({
            value: v,
            label: L.dataModes[v],
          }))}
          onChange={onMode}
        />
        {mode === "table" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-action="transpose"
            disabled={draft.header.length === 0}
            onClick={() => {
              const turned = transposed(draft.header, draft.rows);
              setGrid(turned.header, turned.rows);
            }}
          >
            <ArrowLeftRight className="size-3.5" aria-hidden /> {L.transpose}
          </Button>
        ) : null}
      </div>
      {mode === "table" ? (
        <DataGrid
          header={draft.header}
          rows={draft.rows}
          onRename={onRename}
          options={
            draft.type === "scale"
              ? {
                  3: [
                    ...SCALE_TONES.map((t) => ({
                      value: t,
                      label: L.scale.tones[t],
                    })),
                    ...Array.from({ length: CHART_COLOR_TOKENS }, (_, i) => ({
                      value: String(i + 1),
                      label: `${L.fields.color} ${i + 1}`,
                    })),
                  ],
                  4: [
                    { value: "", label: L.scale.fills.solid },
                    { value: "hatch", label: L.scale.fills.hatch },
                  ],
                }
              : undefined
          }
          onChange={setGrid}
        />
      ) : null}
      {mode === "paste" ? (
        <div className="flex flex-col gap-2 md:min-h-0 md:flex-1">
          <Label htmlFor={`${id}-paste`}>{L.paste.label}</Label>
          <Textarea
            id={`${id}-paste`}
            data-slot="atlas-chart-editor-paste"
            aria-describedby={`${id}-paste-hint`}
            value={pasted}
            rows={8}
            spellCheck={false}
            className="font-mono text-caption md:min-h-0 md:flex-1"
            onChange={(e) => {
              const text = e.currentTarget.value;
              setPasted(text);
              takePasted(text, pastedHeader);
            }}
          />
          <Text id={`${id}-paste-hint`} variant="caption" tone="muted" as="p">
            {L.paste.hint}
          </Text>
          <SwitchField
            id={`${id}-paste-header`}
            label={L.paste.header}
            checked={headerShown}
            onChange={(checked) => {
              setPastedHeader(checked);
              takePasted(pasted, checked);
            }}
          />
        </div>
      ) : null}
      {mode === "csv" ? (
        <div className="flex flex-col gap-1 md:min-h-0 md:flex-1">
          <Textarea
            aria-label="Data (CSV)"
            value={csvText}
            rows={8}
            spellCheck={false}
            className="font-mono text-caption md:min-h-0 md:flex-1"
            onChange={(e) => onCsvText(e.currentTarget.value)}
            onBlur={onCsvDone}
            aria-invalid={csvProblems.length > 0 || undefined}
          />
          {csvProblems.length ? (
            <ul
              role="alert"
              data-source-problems=""
              className="text-caption text-destructive"
            >
              {csvProblems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : (
            <span className="text-caption text-muted-foreground">
              {L.csvHint}
            </span>
          )}
        </div>
      ) : null}
      {model.problem ? (
        <p role="note" className="text-caption text-muted-foreground">
          {model.problem}
        </p>
      ) : null}
      {choice ? (
        <Text variant="caption" tone="muted" as="p">
          <span className="font-semibold text-foreground">{choice.label}</span>{" "}
          — {choice.data}
        </Text>
      ) : null}
    </div>
  );
}

/**
 * A grid cell's control: the house `Input` or `SelectTrigger`, flush with the table's own
 * cell borders (no second border, radius or shadow), at the grid's caption size.
 */
const GRID_CELL_CLASS =
  "h-8 rounded-none border-0 px-2 text-caption shadow-none";

export function DataGrid({
  header,
  rows,
  onChange,
  onRename,
  options,
}: {
  header: string[];
  rows: string[][];
  onChange: (header: string[], rows: string[][]) => void;
  /** A column renamed: the head's references to it follow. */
  onRename?: (from: string, to: string) => void;
  /** Columns whose cells are a choice (a scale's tone), by index. */
  options?: Record<number, readonly { value: string; label: string }[]>;
}) {
  const setHeader = (k: number, v: string) => {
    const from = header[k] ?? "";
    onChange(
      header.map((h, i) => (i === k ? v : h)),
      rows,
    );
    if (from !== v) onRename?.(from, v);
  };
  const setCell = (r: number, k: number, v: string) =>
    onChange(
      header,
      rows.map((row, i) =>
        i === r ? row.map((cell, j) => (j === k ? v : cell)) : row,
      ),
    );
  return (
    // The grid takes the rest of the column and scrolls inside it; its buttons follow it.
    <div
      data-slot="atlas-chart-editor-grid"
      className="flex flex-col gap-2 md:min-h-0 md:flex-1 md:overflow-auto"
    >
      <table data-grid="" className="w-full border-collapse text-caption">
        <thead>
          <tr>
            {header.map((h, k) => (
              <th key={k} className="border border-border p-0">
                <Input
                  aria-label={`Column ${k + 1}`}
                  value={h}
                  onChange={(e) => setHeader(k, e.currentTarget.value)}
                  className={cn(
                    GRID_CELL_CLASS,
                    "bg-surface-muted font-semibold",
                  )}
                />
              </th>
            ))}
            <th className="w-8 border border-border" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {header.map((_, k) => (
                <td key={k} className="border border-border p-0">
                  {options?.[k] ? (
                    <Select
                      // A fill column's "" (Solid) is NONE inside the select and "" again
                      // outside it; the house Select rejects an empty item value.
                      value={
                        row[k] ||
                        (options[k]!.some((o) => o.value === "") ? NONE : "")
                      }
                      onValueChange={(next) =>
                        setCell(r, k, next === NONE ? "" : next)
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label={`Row ${r + 1}, ${header[k]}`}
                        className={cn(GRID_CELL_CLASS, "w-full bg-transparent")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {options[k]!.map((o) => (
                          <SelectItem key={o.value} value={o.value || NONE}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      aria-label={`Row ${r + 1}, ${header[k]}`}
                      value={row[k] ?? ""}
                      onChange={(e) => setCell(r, k, e.currentTarget.value)}
                      className={cn(
                        GRID_CELL_CLASS,
                        "bg-transparent",
                        k > 0 && "text-right tabular-nums",
                      )}
                    />
                  )}
                </td>
              ))}
              <td className="border border-border p-0 text-center">
                <IconButton
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  label={`${L.fields.remove} row ${r + 1}`}
                  icon={<Trash2 aria-hidden />}
                  onClick={() =>
                    onChange(
                      header,
                      rows.filter((_, i) => i !== r),
                    )
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex shrink-0 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-action="add-row"
          onClick={() => onChange(header, [...rows, header.map(() => "")])}
        >
          <Plus className="size-3.5" aria-hidden /> {L.fields.addRow}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-action="add-column"
          onClick={() =>
            onChange(
              [...header, `Series ${header.length}`],
              rows.map((row) => [...row, ""]),
            )
          }
        >
          <Plus className="size-3.5" aria-hidden /> {L.fields.addColumn}
        </Button>
      </div>
    </div>
  );
}
