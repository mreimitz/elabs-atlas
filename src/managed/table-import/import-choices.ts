/**
 * DG-592 (slice 592-E): what the person chose in the import window, as one plain object. The
 * next slice sends it with the import's id; nothing here calls the server.
 */
import type { PlanSuggestion, TableImportPlan } from "./import-model";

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
}

export interface ImportChoices {
  name: string;
  /** Keys of the plan's tables that are not brought in, in the plan's order. */
  leftOut: string[];
  /** Suggested connections to make; none of a table that is left out. */
  suggestions: { from: string; column: string; to: string }[];
  /** CSV columns whose dates do not decide, read as dates in this order; the rest stay text. */
  dates: { column: number; order: "day-first" | "month-first" }[];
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
  };
}

export const suggestionId = (s: PlanSuggestion): string =>
  JSON.stringify([s.from, s.column, s.to]);

/** The CSV columns for which a person may say which number is the day. */
export function undecidedDates(plan: TableImportPlan) {
  return (plan.csv?.columns.items ?? []).filter((c) => c.unclear === "dates");
}

export function buildChoices(
  plan: TableImportPlan,
  picks: ImportPicks,
): ImportChoices {
  const out = picks.leftOut;
  return {
    name: picks.name.trim(),
    leftOut: plan.tables.items.map((t) => t.key).filter((key) => out.has(key)),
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
  };
}
