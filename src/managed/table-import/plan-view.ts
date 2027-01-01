/**
 * DG-592 (slice 592-E): the plan in the window's words. Nothing is worked out again here: causes,
 * counts and reasons are the server's; this only counts what stays and names things.
 */
import type {
  Listed,
  PlanPlace,
  PlanSheet,
  PlanValue,
  TableImportPlan,
} from "./import-model";

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** How many entries a shortened list leaves unsaid. */
export const moreThan = (list: Listed<unknown>): number =>
  Math.max(0, list.count - list.items.length);

export const tableTitle = (plan: TableImportPlan, key: string): string =>
  plan.tables.items.find((t) => t.key === key)?.title ?? key;

export function columnLabel(
  plan: TableImportPlan,
  table: string,
  column: string,
): string {
  const found = plan.tables.items
    .find((t) => t.key === table)
    ?.columns.items.find((c) => c.key === column);
  return found?.label ?? column;
}

/** The name of a CSV column, by its place in the file (from 0). */
export function csvColumnName(plan: TableImportPlan, column: number): string {
  let letter = "";
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26))
    letter = String.fromCharCode(65 + ((n - 1) % 26)) + letter;
  const found = plan.tables.items[0]?.columns.items.find(
    (c) => c.letter === letter,
  );
  return found?.label ?? `Column ${letter}`;
}

const joined = (names: string[]): string =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** What one sheet becomes, in a few words. */
export function becomesText(plan: TableImportPlan, sheet: PlanSheet): string {
  const tables = sheet.regions.items.flatMap((r) =>
    r.kind === "table" && r.table ? [r.table] : [],
  );
  switch (sheet.becomes) {
    case "table":
      return "A table";
    case "tables":
      return tables.length === 2 ? "Two tables" : `${tables.length} tables`;
    case "added-up": {
      const into = new Set(
        plan.formulas.items.flatMap((f) =>
          f.sheet === sheet.name && f.into ? [f.into.table] : [],
        ),
      );
      return into.size
        ? `Added up in ${joined([...into].map((key) => tableTitle(plan, key)))}`
        : "Added up in the tables";
    }
    case "choices": {
      const used = plan.lists.items
        .filter((l) => l.sheet === sheet.name)
        .flatMap((l) => l.usedBy.items)
        .map((u) => columnLabel(plan, u.table, u.column));
      return used.length
        ? `Choices of ${joined([...new Set(used)])}`
        : "Lists of choices";
    }
    case "chart":
      return "A chart";
    case "text":
      return "Text";
    default:
      return "Nothing to bring in";
  }
}

const REGIONS: Record<string, string> = {
  title: "Title",
  header: "Column names",
  table: "Table",
  totals: "Totals",
  note: "Note",
  summary: "Adds up",
  list: "List of choices",
};

export function regionName(
  plan: TableImportPlan,
  kind: string,
  table: string | undefined,
): string {
  if (kind === "table" && table) return `Table ${tableTitle(plan, table)}`;
  return REGIONS[kind] ?? "Other cells";
}

export const keptTables = (
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
): number =>
  plan.tables.count -
  plan.tables.items.filter((t) => leftOut.has(t.key)).length;

/** What switching `table` off does to the connections that point to it, else null. */
export function cutConnections(
  plan: TableImportPlan,
  table: string,
  leftOut: ReadonlySet<string>,
): string | null {
  const pointing = plan.connections.items.filter(
    (c) => c.to === table && !leftOut.has(c.from),
  );
  if (!pointing.length) return null;
  const names = pointing.map(
    (c) =>
      `${columnLabel(plan, c.from, c.column)} in ${tableTitle(plan, c.from)}`,
  );
  return pointing.length === 1
    ? `The connection from ${names[0]} becomes text.`
    : `The connections from ${joined(names)} become text.`;
}

export function summaryLine(
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
  taken: number,
): string {
  const kept = plan.tables.items.filter((t) => !leftOut.has(t.key));
  const rows = kept.reduce((sum, t) => sum + t.rows, 0);
  const connections =
    plan.connections.items.filter(
      (c) => !leftOut.has(c.from) && !leftOut.has(c.to),
    ).length + taken;
  const marked = kept
    .flatMap((t) => t.columns.items)
    .reduce((sum, c) => sum + (c.unfit?.count ?? 0), 0);
  return [
    plural(keptTables(plan, leftOut), "table"),
    plural(rows, "row"),
    plural(connections, "connection"),
    ...(marked ? [`${plural(marked, "marked value")} kept as typed`] : []),
  ].join(", ");
}

/**
 * The limits that keep the workbook from being made: those of a table still brought in, and
 * those of no single table. `hidden` counts limits the plan does not spell out.
 */
export function blockingLimits(
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
): { items: TableImportPlan["limits"]["items"]; hidden: number } {
  // Counted down from the whole file, so a shortened list of tables can only block longer.
  const off = plan.tables.items.filter((table) => leftOut.has(table.key));
  return {
    items: plan.limits.items.filter((limit) => {
      if (limit.table !== null) return !leftOut.has(limit.table);
      if (limit.count === undefined || limit.most === undefined) return true;
      const held =
        limit.code === "tables"
          ? off.length
          : off.reduce((sum, table) => sum + table.rows, 0);
      return limit.count - held > limit.most;
    }),
    hidden: moreThan(plan.limits),
  };
}

/**
 * Whether switching tables off can lift every limit and still leave a table to create. With a
 * shortened table list an unlisted table may be the one that stays.
 */
export function canLiftLimits(plan: TableImportPlan): boolean {
  const { count, items } = plan.tables;
  const rest = blockingLimits(plan, new Set(items.map((table) => table.key)));
  if (rest.items.length + rest.hidden > 0) return false;
  if (count > items.length) return true;
  const most = Math.min(
    ...plan.limits.items.map((limit) =>
      limit.code === "workspace-rows" ? (limit.most ?? Infinity) : Infinity,
    ),
  );
  return items.some(
    (table) =>
      table.rows <= most &&
      !plan.limits.items.some((limit) => limit.table === table.key),
  );
}

export function valueText(value: PlanValue): string {
  if (value === null || value === undefined) return "empty";
  if (typeof value === "number") return value.toLocaleString("en-US");
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return value === "" ? "empty" : value;
  const error = (value as { error?: unknown }).error;
  return typeof error === "string" ? `the error ${error}` : "a value";
}

/** One cell that will show an error or differ. */
export function placeText(place: PlanPlace): string {
  const what = place.name ? `${place.label} for ${place.name}` : place.label;
  return `${place.sheet} ${place.ref}, ${what}: Excel saved ${valueText(place.saved)}, Atlas gets ${valueText(place.atlas)}`;
}
