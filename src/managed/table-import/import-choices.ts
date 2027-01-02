/**
 * DG-592 (slice 592-E): what the person chose in the import window, as the one plain object
 * that Create sends. Nothing here calls the server.
 */
import type {
  PlanFormula,
  PlanSuggestion,
  TableImportChoices,
  TableImportPlan,
} from "./import-model";
import { unlistedTables } from "./plan-view";

export type DayOrder = "day-first" | "month-first" | "text";

/** The state of the window's controls. */
export interface ImportPicks {
  name: string;
  /** Keys of the tables switched off. */
  leftOut: ReadonlySet<string>;
  /** `suggestionId` of every suggested connection switched on. */
  taken: ReadonlySet<string>;
  /** CSV column number to the order of day and month; none is "leave it as text". */
  orders: ReadonlyMap<number, DayOrder>;
  /** `savedId` of every formula column that keeps the values Excel saved. */
  saved: ReadonlySet<string>;
}

export const NAME_MAX = 200;

/** The file's name without its ending, as the workbook's first name. */
export function nameOfFile(fileName: string): string {
  return fileName.replace(/\.(xlsx|xlsm|csv)$/i, "").trim();
}

export function startingPicks(plan: TableImportPlan): ImportPicks {
  return {
    name: nameOfFile(plan.file.name).slice(0, NAME_MAX),
    leftOut: new Set(),
    taken: new Set(),
    orders: new Map(),
    saved: new Set(),
  };
}

export const suggestionId = (s: PlanSuggestion): string =>
  JSON.stringify([s.from, s.column, s.to]);

export const savedId = (f: PlanFormula): string =>
  JSON.stringify([f.table, f.column]);

/**
 * The formula columns that can keep the values Excel saved: of a table that is brought in, and
 * of a column the file has. One that is not brought in keeps them anyway.
 */
export function savedOffers(
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
): PlanFormula[] {
  return plan.formulas.items.filter((f) => {
    if (f.kind !== "column" || !f.ok || !f.table || !f.column) return false;
    if (leftOut.has(f.table)) return false;
    const column = plan.tables.items
      .find((t) => t.key === f.table)
      ?.columns.items.find((c) => c.key === f.column);
    // A shortened list may not name the column; its formula stands in the file all the same.
    return !column || column.letter !== null;
  });
}

/** The formula columns switched to the values Excel saved, of the tables brought in. */
export const savedFormulas = (
  plan: TableImportPlan,
  picks: Pick<ImportPicks, "leftOut" | "saved">,
): PlanFormula[] =>
  savedOffers(plan, picks.leftOut).filter((f) => picks.saved.has(savedId(f)));

/** The CSV columns for which a person may say which number is the day. */
export function undecidedDates(plan: TableImportPlan) {
  return (plan.csv?.columns.items ?? []).filter((c) => c.unclear === "dates");
}

export function buildChoices(
  plan: TableImportPlan,
  picks: ImportPicks,
): TableImportChoices {
  const out = picks.leftOut;
  const saved = savedFormulas(plan, picks);
  return {
    name: picks.name.trim(),
    leftOut: [...plan.tables.items, ...unlistedTables(plan)]
      .map((t) => t.key)
      .filter((key) => out.has(key)),
    suggestions: plan.suggestions.items
      .filter(
        (s) =>
          picks.taken.has(suggestionId(s)) &&
          !out.has(s.from) &&
          !out.has(s.to),
      )
      .map(({ from, column, to }) => ({ from, column, to })),
    dates: undecidedDates(plan).flatMap(({ column }) => {
      const order = picks.orders.get(column);
      return order === "day-first" || order === "month-first"
        ? [{ column, order }]
        : [];
    }),
    ...(saved.length
      ? {
          savedValues: saved.map((f) => ({
            table: f.table!,
            column: f.column!,
          })),
        }
      : {}),
  };
}
