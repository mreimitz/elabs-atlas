/** DG-586: a worked-out column as its results are, for a condition on them. */
import { formulaColumns } from "../../spec/table-define.mjs";
import type { TableColumn } from "./table-client";

/** The columns, each formula one with the type of what it works out; one that has none is left out. */
export function tableFormulaColumns(
  columns: readonly TableColumn[],
): readonly TableColumn[] {
  if (!columns.some((c) => c.type === "formula")) return columns;
  const kinds = formulaColumns(
    columns as unknown as readonly Record<string, unknown>[],
  ) as Record<string, { kind?: string } | undefined>;
  return columns.flatMap((column) => {
    if (column.type !== "formula") return [column];
    const kind = kinds[column.key]?.kind;
    if (kind === undefined) return [];
    // Several values are read as words: one of them is enough for a condition.
    return [
      {
        ...column,
        type: kind === "boolean" ? "check" : kind === "list" ? "text" : kind,
      },
    ];
  });
}
