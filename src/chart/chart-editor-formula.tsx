/**
 * DG-559: a computed column's formula, in the column's head in the editor's Data view. It opens
 * when "Formula" is chosen as the column's type, and from the plate that shows the formula.
 *
 * DG-596 M3: the field is the Atlas formula editor (src/editor/formula/), in the chart's place:
 * the author writes the columns' labels in braces (`{Revenue} - {Net cost}`), the chart stores
 * their keys (chart-formula.mjs), and the line under the field tries the formula on one row, the
 * row last clicked (its number in the table chooses it while the formula is open). Nothing
 * changes while typing: Enter, or leaving the menu, makes the edit; Escape leaves it. A formula
 * the chart cannot work out is refused in words, in the menu after Enter and under the table
 * after leaving, and the chart keeps what it had. A formula stored in DG-559's language opens as
 * the chart draws it, in the formula language.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import { FormulaEditor } from "../editor/formula/formula-editor";
import { formulaLanguage } from "../editor/formula/formula-language";
import type {
  FormulaContext,
  FormulaEvaluation,
  FormulaName,
} from "../editor/formula/formula-service";
import { keepsFormulaMenuOpen } from "../editor/formula/formula-widget-host";
import {
  computeRows,
  drawnFormula,
  formulaNames,
  formulaProblems,
  formulaReads,
  formulaWithKeys,
  formulaWithLabels,
  isComputed,
  storedRows,
  type FormulaCellError,
} from "../spec/chart-formula.mjs";
import type { ChartCell, ChartColumn } from "../spec/chart-source.mjs";
import type { ChartLanguage } from "../spec/chart-schema.mjs";
import { formatChartNumber, formatChartX } from "../spec/chart-values.mjs";

/** The row a formula is tried on, as a reader names it: its text cells (`Feb · South`). */
export function sampleRowLabel(
  columns: readonly ChartColumn[],
  row: readonly ChartCell[] | undefined,
  at: number,
): string {
  const words = columns
    .map((column, index) =>
      column.type === "text" && !isComputed(column) ? row?.[index] : null,
    )
    .filter((cell) => typeof cell === "string" && cell.trim() !== "");
  return words.length > 0 ? words.join(" · ") : `Row ${at + 1}`;
}

const decimalsIn = (value: number) =>
  Math.min(6, String(value).split(".")[1]?.length ?? 0);

/** One cell as the chart writes it, in the column's format and the chart's language. */
function cellText(
  column: ChartColumn,
  cell: ChartCell | undefined,
  language: ChartLanguage | undefined,
): string {
  if (cell === null || cell === undefined || cell === "") return "";
  const writing = { format: column.format, language };
  if (typeof cell === "number") {
    const number = formatChartNumber(cell, {
      ...writing,
      decimals: decimalsIn(cell),
    });
    return column.unit ? `${number} ${column.unit}` : number;
  }
  return formatChartX(cell, column.type, writing);
}

/** The error code of a cell without a result, from its words (chart-formula.mjs). */
const CODES: Record<string, string> = {
  "Division by 0": "#DIV/0!",
  "Too large": "#NUM!",
};

export function ColumnFormulaMenu({
  columns,
  rows,
  language,
  sample,
  at,
  open,
  errors,
  onOpenChange,
  onFormula,
  onRefused,
}: {
  columns: ChartColumn[];
  /** The table's rows, computed cells in their places. */
  rows: ChartCell[][];
  /** The chart's language, for writing the tried result. */
  language?: ChartLanguage;
  /** The row the formula is tried on. */
  sample: number;
  at: number;
  open: boolean;
  /** The column's cells without a result. */
  errors: FormulaCellError[];
  onOpenChange: (open: boolean) => void;
  /** Makes the edit; returns why the chart refuses it, null when it is made. */
  onFormula: (formula: string) => string | null;
  /** Says under the table why nothing changed. */
  onRefused: (message: string) => void;
}) {
  const column = columns[at];
  const shown = column?.formula
    ? formulaWithLabels(columns, column.formula)
    : "";
  // What the editor starts from: a DG-559 formula as the chart draws it.
  const value = column?.formula
    ? (drawnFormula(column.formula) ?? column.formula)
    : "";
  // What is typed while the menu is open, labels in braces; null: nothing yet.
  const typed = useRef<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const outside = useRef(false);
  const row = Math.min(Math.max(0, sample), Math.max(0, rows.length - 1));
  const sampleLabel =
    rows.length > 0 ? sampleRowLabel(columns, rows[row], row) : undefined;

  const context = useMemo<FormulaContext>(() => {
    const self = column?.key ?? "";
    const names: FormulaName[] = formulaNames(columns)
      .filter((name) => name.key !== self)
      .map((name) => {
        const index = columns.findIndex((other) => other.key === name.key);
        const text =
          index >= 0 && columns[index] && rows[row]
            ? cellText(columns[index]!, rows[row]![index], language)
            : "";
        return { ...name, sample: text || undefined };
      });
    // Which computed columns each column reads, to say "uses itself" through others.
    const reads = new Map(
      columns
        .filter((other) => isComputed(other) && other.key !== self)
        .map((other) => [
          other.key,
          formulaReads(other.formula ?? "").map((read) => read.key),
        ]),
    );
    const dependsOn = (key: string) => {
      const seen = new Set<string>();
      const walk = (next: string): boolean => {
        if (next === self) return true;
        if (seen.has(next)) return false;
        seen.add(next);
        return (reads.get(next) ?? []).some(walk);
      };
      return walk(key);
    };
    return { kind: "chart", names, self, dependsOn };
  }, [columns, rows, row, language, column?.key]);

  /** The formula worked out over the table, at the tried row. */
  const evaluateSample = useCallback(
    (stored: string): FormulaEvaluation => {
      if (!column || rows.length === 0) return { value: null, display: "" };
      const trial = columns.map((other, index) =>
        index === at ? { ...other, formula: stored } : other,
      );
      const refused = formulaProblems(trial).find((item) => item.index === at);
      if (refused) return { error: "#VALUE!", words: refused.message };
      const { rows: filled, errors: failed } = computeRows(
        trial,
        storedRows(trial, rows),
      );
      const error = failed.find(
        (item) => item.row === row && item.column === at,
      );
      if (error)
        return {
          error: CODES[error.message] ?? "#VALUE!",
          words: error.message,
        };
      const cell = filled[row]?.[at] ?? null;
      return { value: cell, display: cellText(column, cell, language) };
    },
    [column, columns, rows, row, at, language],
  );

  /** Makes the edit when there is one; returns why it is refused. */
  const leave = (): string | null => {
    const text = typed.current?.trim();
    if (text === undefined) return null;
    const read = formulaWithKeys(columns, text);
    if (read.problem) return read.problem;
    if (
      (read.formula ?? "") === value ||
      (read.formula ?? "") === column?.formula
    )
      return null;
    return onFormula(read.formula ?? "");
  };
  const show = (next: boolean) => {
    typed.current = null;
    setProblem(null);
    onOpenChange(next);
  };
  const first = errors[0];
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // A click outside or on the plate: leaving applies what was typed.
        const refused = next ? null : leave();
        if (refused) onRefused(refused);
        show(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          variant="secondary"
          size="sm"
          aria-label={`Formula of ${column?.label ?? ""}: ${shown || "none yet"}`}
          data-column-formula={at}
          className="h-7 w-full min-w-0 justify-between gap-1 px-2 text-xs font-normal"
        >
          <span className="truncate">{shown || "Formula"}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        data-part="chart-column-formula"
        className="flex w-96 flex-col gap-3"
        onOpenAutoFocus={(event) => {
          // The editor takes the focus itself once it has loaded.
          event.preventDefault();
          outside.current = false;
        }}
        onInteractOutside={(event) => {
          const target = event.target as Element | null;
          // The editor's lists float outside the menu, the type menu that chose Formula still
          // takes the focus while it closes, and a row's number chooses the tried row.
          if (
            keepsFormulaMenuOpen(target) ||
            target?.closest?.("[data-sample-row]")
          ) {
            event.preventDefault();
            return;
          }
          outside.current = true;
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          show(false);
        }}
        onCloseAutoFocus={(event) => {
          // Left without a formula, the column has no plate to go back to.
          if (outside.current || trigger.current?.isConnected) return;
          event.preventDefault();
          document
            .querySelector<HTMLElement>(`[data-column-type="${at}"]`)
            ?.focus();
        }}
      >
        <div data-formula-field={at}>
          <FormulaEditor
            value={value}
            context={context}
            service={formulaLanguage}
            evaluateSample={evaluateSample}
            sampleLabel={sampleLabel}
            ariaLabel={`Formula of ${column?.label ?? ""}`}
            placeholder={
              context.names[0]
                ? `{${context.names[0].label}} * 2`
                : "{Revenue} - {Cost}"
            }
            autoFocus
            onTextChange={(text) => {
              typed.current = text;
              setProblem(null);
            }}
            onSave={(stored) => {
              if (stored === value || stored === column?.formula) {
                show(false);
                return;
              }
              const refused = onFormula(stored);
              if (refused) setProblem(refused);
              else show(false);
            }}
          />
        </div>
        <p
          role="status"
          data-part="chart-formula-problem"
          className="m-0 text-xs text-destructive empty:hidden"
        >
          {problem ??
            (first
              ? `${errors.length === 1 ? "1 cell has" : `${errors.length} cells have`} no result; the first is in row ${first.row + 1}: ${first.message}.`
              : "")}
        </p>
        <p className="m-0 text-xs text-muted-foreground">
          Write a column as its name in braces; ƒ lists the functions. Click a
          row&apos;s number to try the formula on it. Enter applies the formula.
        </p>
      </PopoverContent>
    </Popover>
  );
}
