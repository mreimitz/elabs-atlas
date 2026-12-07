/**
 * DG-559: a computed column's formula, in the column's head in the editor's Data view. It opens
 * when "Formula" is chosen as the column's type, and from the plate that shows the formula.
 *
 * The author writes the columns' labels (`Revenue - [Net cost]`); the chart stores their keys
 * (chart-formula.mjs). Nothing changes while typing: Enter, or closing the menu, makes the edit,
 * Escape leaves it. A formula that cannot be worked out is refused in words, in the menu after
 * Enter and under the table after closing, and the chart keeps what it had.
 */
import { useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  Button,
  FieldRow,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea,
} from "@elabs-ai/components-ui";
import {
  FORMULA_FUNCTIONS,
  formulaName,
  formulaWithKeys,
  formulaWithLabels,
  type FormulaCellError,
} from "../spec/chart-formula.mjs";
import { CHART_LIMITS } from "../spec/chart-schema.mjs";
import type { ChartColumn } from "../spec/chart-source.mjs";

export function ColumnFormulaMenu({
  columns,
  at,
  open,
  errors,
  onOpenChange,
  onFormula,
  onRefused,
}: {
  columns: ChartColumn[];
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
  // What is typed while the menu is open; null: nothing yet.
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const outside = useRef(false);
  /** Makes the edit when there is one; returns why it is refused. */
  const save = (): string | null => {
    const text = (typed ?? shown).trim();
    if (text === shown) return null;
    const read = formulaWithKeys(columns, text);
    return read.problem ?? onFormula(read.formula ?? "");
  };
  const show = (next: boolean) => {
    setTyped(null);
    setProblem(null);
    onOpenChange(next);
  };
  const others = columns.filter((_, index) => index !== at);
  const first = errors[0];
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // A click outside or on the plate: leaving applies what was typed.
        const refused = next ? null : save();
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
        className="flex w-80 flex-col gap-3"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          outside.current = false;
          field.current?.focus();
          field.current?.select();
        }}
        onInteractOutside={() => {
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
        <FieldRow label="Formula">
          <Textarea
            ref={field}
            value={typed ?? shown}
            rows={2}
            maxLength={CHART_LIMITS.formula * 2}
            spellCheck={false}
            aria-label={`Formula of ${columns[at]?.label ?? ""}`}
            aria-invalid={problem !== null || undefined}
            data-formula-field={at}
            placeholder={
              others[0] ? `${formulaName(others[0])} * 2` : "Revenue - Cost"
            }
            className="min-h-0 text-sm"
            onChange={(event) => {
              setTyped(event.currentTarget.value);
              setProblem(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              const refused = save();
              if (refused) setProblem(refused);
              else show(false);
            }}
          />
        </FieldRow>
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
        <div className="flex flex-col gap-2 text-xs text-muted-foreground">
          <p className="m-0">
            Columns: {others.map((other) => formulaName(other)).join(", ")}
          </p>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {FORMULA_FUNCTIONS.map(([name, usage, gives]) => (
              <div key={name} className="contents">
                <dt className="font-mono text-foreground">{usage}</dt>
                <dd className="m-0">{gives}</dd>
              </div>
            ))}
          </dl>
          <p className="m-0">
            A second column groups the rows: total(column, group). Enter applies
            the formula.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
