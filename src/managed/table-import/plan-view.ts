/**
 * DG-592 (slice 592-E): the plan in the window's words. Nothing is worked out again here: causes,
 * counts and reasons are the server's; this only counts what stays and names things.
 */
import type {
  Listed,
  PlanPlace,
  PlanSheet,
  PlanTableShort,
  PlanValue,
  TableImportPlan,
} from "./import-model";

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** How many entries a shortened list leaves unsaid. */
export const moreThan = (list: Listed<unknown>): number =>
  Math.max(0, list.count - list.items.length);

const titleOf = (plan: TableImportPlan, key: string): string | undefined =>
  [...plan.tables.items, ...(plan.allTables?.items ?? [])].find(
    (t) => t.key === key,
  )?.title;

const labelOf = (
  plan: TableImportPlan,
  table: string,
  column: string,
): string | undefined =>
  plan.tables.items
    .find((t) => t.key === table)
    ?.columns.items.find((c) => c.key === column)?.label;

export const tableTitle = (plan: TableImportPlan, key: string): string =>
  titleOf(plan, key) ?? key;

export const columnLabel = (
  plan: TableImportPlan,
  table: string,
  column: string,
): string => labelOf(plan, table, column) ?? column;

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
      return "A chart, not brought in";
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

/** A table the shortened list of tables does not name, as far as the plan tells. */
export interface UnlistedTable {
  key: string;
  sheet: string;
  /** Which one it is on that sheet, in words. */
  where: string;
  /** Title, range and rows; missing in a plan without `allTables`. */
  short?: PlanTableShort;
}

/**
 * The tables `plan.tables` leaves unsaid, so that a person can tell which one it is and leave it
 * out: from `allTables`, or in a plan kept before that from any part that places one on a sheet.
 * There a key that comes without a place (the far end of a connection) is not among them: it
 * would name nothing a person knows.
 */
export function unlistedTables(plan: TableImportPlan): UnlistedTable[] {
  if (!moreThan(plan.tables)) return [];
  const listed = new Set(plan.tables.items.map((t) => t.key));
  if (plan.allTables)
    return plan.allTables.items
      .filter((t) => !listed.has(t.key))
      .map((short) => ({
        key: short.key,
        sheet: short.sheet,
        where: `the table ${short.range}`,
        short,
      }));
  const found = new Map<string, UnlistedTable>();
  const add = (
    key: string | null | undefined,
    sheet: string,
    where: string,
  ) => {
    if (key && !listed.has(key) && !found.has(key))
      found.set(key, { key, sheet, where });
  };
  for (const sheet of plan.sheets.items)
    for (const region of sheet.regions.items)
      if (region.kind === "table")
        add(region.table, sheet.name, `the table ${region.range}`);
  for (const f of plan.formulas.items)
    add(f.table, f.sheet, `the table with ${f.ref}`);
  for (const s of plan.suggestions.items)
    add(s.from, s.sheet, `the table with the column ${s.label}`);
  // The server's sentence about the limit names the table.
  for (const limit of plan.limits.items)
    if (limit.sheet)
      add(limit.table, limit.sheet, `the table over a limit (${limit.words})`);
  // Two that the plan tells apart by nothing else are numbered: each has a switch of its own.
  const used = new Map<string, number>();
  return [...found.values()].map((table) => {
    const name = JSON.stringify([table.sheet, table.where]);
    const at = (used.get(name) ?? 0) + 1;
    used.set(name, at);
    return at === 1
      ? table
      : { ...table, where: `${table.where}, number ${at}` };
  });
}

/** The tables whose rows the plan tells. */
export const knownTables = (plan: TableImportPlan): PlanTableShort[] => [
  ...plan.tables.items,
  ...unlistedTables(plan).flatMap((t) => t.short ?? []),
];

export const keptTables = (
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
): number =>
  plan.tables.count -
  [...plan.tables.items, ...unlistedTables(plan)].filter((t) =>
    leftOut.has(t.key),
  ).length;

const knownRows = (
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
): number =>
  knownTables(plan).reduce(
    (sum, t) => (leftOut.has(t.key) ? sum : sum + t.rows),
    0,
  );

/** The rows of the tables brought in; null when the plan does not tell those of every one. */
export function keptRows(
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
): number | null {
  const known = knownTables(plan).filter((t) => !leftOut.has(t.key)).length;
  return known === keptTables(plan, leftOut) ? knownRows(plan, leftOut) : null;
}

/**
 * What switching `table` off does to the connections that point to it, else null. A column or
 * table whose name a shortened plan leaves out is said in general, never by its key.
 */
export function cutConnections(
  plan: TableImportPlan,
  table: string,
  leftOut: ReadonlySet<string>,
): string | null {
  const pointing = plan.connections.items.filter(
    (c) => c.to === table && !leftOut.has(c.from),
  );
  if (!pointing.length) return null;
  const names: string[] = [];
  /** Columns without a name, counted by their table; null is a table without one. */
  const unnamed = new Map<string | null, number>();
  for (const { from, column } of pointing) {
    const title = titleOf(plan, from) ?? null;
    const label = labelOf(plan, from, column);
    if (title !== null && label !== undefined)
      names.push(`${label} in ${title}`);
    else unnamed.set(title, (unnamed.get(title) ?? 0) + 1);
  }
  for (const [title, count] of unnamed)
    names.push(
      count === 1
        ? `a column in ${title ?? "another table"}`
        : `${plural(count, "column")} in ${title ?? "other tables"}`,
    );
  return pointing.length === 1
    ? `The connection from ${names[0]} becomes text.`
    : `The connections from ${joined(names)} become text.`;
}

export function summaryLine(
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
  taken: number,
  /** `id` of the formulas that give way to saved values: a connection only they need goes too. */
  saved: ReadonlySet<string> = new Set(),
): string {
  const kept = plan.tables.items.filter((t) => !leftOut.has(t.key));
  const atLeast = keptRows(plan, leftOut) === null ? "at least " : "";
  const upTo = plan.connections.items.some((c) => saved.has(c.because))
    ? "up to "
    : "";
  const connections =
    plan.connections.items.filter(
      (c) => !leftOut.has(c.from) && !leftOut.has(c.to),
    ).length + taken;
  const marked = kept
    .flatMap((t) => t.columns.items)
    .reduce((sum, c) => sum + (c.unfit?.count ?? 0), 0);
  // Only a column the plan lists tells its marked values.
  const someMarked =
    keptTables(plan, leftOut) > kept.length ||
    kept.some((t) => moreThan(t.columns));
  return [
    plural(keptTables(plan, leftOut), "table"),
    `${atLeast}${plural(knownRows(plan, leftOut), "row")}`,
    `${upTo}${plural(connections, "connection")}`,
    ...(marked
      ? [
          `${someMarked ? "at least " : ""}${plural(marked, "marked value")} kept as typed`,
        ]
      : []),
  ].join(", ");
}

type Limits = TableImportPlan["limits"]["items"];

/** Limits that saved values, or a table less, may lift; the server asks the file again. */
const MAY_LIFT = new Set(["links", "link-depth", "chain", "columns"]);

/**
 * What the plan's limits mean for these choices, as the server decides it. `items` and `hidden`
 * (limits the plan does not spell out) keep the workbook from being made. `later` and
 * `laterHidden` do not: whether they are lifted shows only once the file is read again.
 */
export function limitsNow(
  plan: TableImportPlan,
  leftOut: ReadonlySet<string>,
  saved = 0,
): { items: Limits; hidden: number; later: Limits; laterHidden: number } {
  const off = knownTables(plan).filter((table) => leftOut.has(table.key));
  const uncounted = unlistedTables(plan).filter(
    (t) => !t.short && leftOut.has(t.key),
  );
  const changed = saved + off.length + uncounted.length > 0;
  const items: Limits = [];
  const later: Limits = [];
  for (const limit of plan.limits.items) {
    if (limit.table !== null && leftOut.has(limit.table)) continue;
    if (MAY_LIFT.has(limit.code) && changed) {
      later.push(limit);
      continue;
    }
    if (
      limit.table === null &&
      limit.count !== undefined &&
      limit.most !== undefined
    ) {
      // Counted down from the whole file.
      const held =
        limit.code === "tables"
          ? off.length + uncounted.length
          : off.reduce((sum, table) => sum + table.rows, 0);
      if (limit.count - held <= limit.most) continue;
      // How many rows such a table takes away is not known.
      if (
        limit.code === "workspace-rows" &&
        uncounted.length &&
        knownRows(plan, leftOut) <= limit.most
      ) {
        later.push(limit);
        continue;
      }
    }
    items.push(limit);
  }
  const hidden = moreThan(plan.limits);
  return {
    items,
    later,
    hidden: changed ? 0 : hidden,
    laterHidden: changed ? hidden : 0,
  };
}

/** Whether keeping saved values can lift every limit that now blocks. */
export function savedCanLift(plan: TableImportPlan, offers: number): boolean {
  return (
    offers > 0 && plan.limits.items.every((limit) => MAY_LIFT.has(limit.code))
  );
}

/**
 * Whether switching tables off can lift every limit and still leave a table to create. A table
 * whose rows the plan does not tell may be the one that stays.
 */
export function canLiftLimits(plan: TableImportPlan): boolean {
  const { count } = plan.tables;
  const items = knownTables(plan);
  const rest = limitsNow(plan, new Set(items.map((table) => table.key)));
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
