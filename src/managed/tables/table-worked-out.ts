/**
 * DG-588: what the page knows about a calculated column besides its formula: whether its result is
 * a number (then it stands right, like any number), and the day its values were fixed when it
 * reads a column of a published table that shows another table as it was on that day. React free.
 */
import { tableFormulaKinds } from "../../spec/table-formula.mjs";
import type { TableColumn } from "./table-client";
import { formulaSources } from "./table-formula-reread";
import { drawnColumn, isShownFrom } from "./table-links";

const KINDS: Readonly<Record<string, string>> = {
  number: "number",
  date: "date",
  check: "boolean",
};

/** The columns with `worked` on each calculated one; the same list when there is none. */
export function withWorkedOut(
  columns: readonly TableColumn[],
): readonly TableColumn[] {
  if (!columns.some((c) => c.type === "formula")) return columns;
  const kinds: Record<string, string> = tableFormulaKinds(columns, {
    lookupKind: (column: object) => {
      const drawn = drawnColumn(column as TableColumn);
      return drawn.many ? "list" : KINDS[drawn.type];
    },
  });
  const sources = formulaSources(columns);
  const byKey = new Map(columns.map((c) => [c.key, c]));
  return columns.map((column) => {
    if (column.type !== "formula") return column;
    // Several days: the oldest, since the result is no newer than what it reads.
    const asOf = [...(sources.get(column.key)?.reads ?? [])]
      .flatMap((key) => byKey.get(key)?.shows?.asOf ?? [])
      .sort()[0];
    return {
      ...column,
      worked: {
        number: kinds[column.key] === "number",
        ...(asOf ? { asOf } : {}),
      },
    };
  });
}

/** Whether the column's values are numbers, one in a cell. */
export function isNumeric(column: TableColumn): boolean {
  if (column.type === "formula") return column.worked?.number === true;
  const drawn = drawnColumn(column);
  return drawn.type === "number" && !(isShownFrom(column) && drawn.many);
}

/** When the column's values were fixed, or undefined for one that is live. */
export const fixedAt = (column: TableColumn | undefined): string | undefined =>
  column?.shows?.asOf ?? column?.worked?.asOf;
