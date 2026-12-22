/**
 * DG-587: from a start (a built-in or saved template, a blank table, copied rows, a CSV file) to
 * what is made of it, and the tables and connections as the map says them. Pure: the Create
 * window, the map page and the hosted `workbook` tool read the same, so none can differ.
 */
import {
  exampleValues,
  isTypedColumn,
  readTables,
  tableFromGrid,
  withTitle,
} from "./table-templates.mjs";
import {
  newWorkbookText,
  tablesTogether,
  withoutLists,
} from "./table-workbook.mjs";

/** What one new table takes from copied rows or a file; more is an import of its own. */
export const NEW_TABLE_ROWS_MAX = 10_000;

/** Lines of text cells, the first naming the columns, as a table: `{ yaml, rows, error }`. */
export function gridTable(grid) {
  const filled = grid.filter((line) => line.some((cell) => cell.trim() !== ""));
  if (filled.length - 1 > NEW_TABLE_ROWS_MAX)
    return {
      yaml: null,
      rows: [],
      error: `It has ${(filled.length - 1).toLocaleString("en-US")} rows; a new table takes up to ${NEW_TABLE_ROWS_MAX.toLocaleString("en-US")} at once.`,
    };
  const { yaml, rows, error } = tableFromGrid(filled);
  return { yaml, rows, error: error ?? "" };
}

/** The keys of the start's tables that are made: at least one, whatever was left out. */
export function keptKeys(start, leaveOut = []) {
  const keys = start.tables.map(({ key }) => key);
  const kept = keys.filter((key) => !leaveOut.includes(key));
  return kept.length > 0 ? kept : keys.slice(0, 1);
}

/**
 * What the tables `kept` of `start` make, named `name`: one table, which needs no workbook
 * (`workbook: null`), or a workbook's text and its tables. A connection to a table that stays
 * out is text.
 */
export function startTables(start, kept, name) {
  const tables = tablesTogether(
    start.tables.filter(({ key }) => kept.includes(key)),
  ).tables.map(({ key, yaml }) => ({ key, yaml }));
  if (tables.length === 1)
    return {
      workbook: null,
      tables: tables.map(({ key, yaml }) => ({
        key,
        yaml: withTitle(withoutLists(yaml), name),
      })),
    };
  return {
    workbook: newWorkbookText({
      title: name,
      about: start.about ?? null,
      lists: start.lists ?? null,
    }),
    tables,
  };
}

/** The example rows of one table's text, as they are typed. */
export function typedExamples(yaml) {
  const [table] = readTables([{ key: "table", yaml }]);
  const typed = (table?.source?.columns ?? [])
    .filter(isTypedColumn)
    .map(({ key }) => key);
  return (exampleValues(table ? [table] : []).get("table") ?? []).map((row) =>
    Object.fromEntries(
      typed.flatMap((key) => {
        const value = row[key];
        return value === undefined || value === null || value === ""
          ? []
          : [[key, value]];
      }),
    ),
  );
}

/** Tables not stored yet (`[{ key, title, yaml }]`) as the map draws them, under their keys. */
export function tablesOnMap(tables) {
  const titles = new Map(tables.map(({ key, title }) => [key, title]));
  return tables.map(({ key, title, yaml }) => {
    const source = readTables([{ key, yaml }])[0]?.source ?? null;
    const columns = source?.columns ?? [];
    return {
      id: key,
      title,
      rows: source?.examples?.length ?? 0,
      columns: columns.map(({ key: column, label, type, list }) => ({
        key: column,
        label,
        type,
        ...(list === undefined ? {} : { list }),
      })),
      links: columns.flatMap(({ key: column, type, table }) => {
        const to = table?.replace(/^ws\//, "") ?? "";
        const name = titles.get(to);
        return type === "link" && name !== undefined
          ? [{ key: column, table: { id: to, title: name }, unmatched: 0 }]
          : [];
      }),
    };
  });
}

/** The words the map and the tool share. */
export const MAP_WORDS = Object.freeze({
  outside: "outside this workbook",
  outsideDocument: "outside this document",
  closedTable: "a table you cannot open",
  notFound: (count) =>
    count === 1
      ? "1 name not found"
      : `${count.toLocaleString("en")} names not found`,
});

/** The map's connections in words, one line each. */
export function connectionLines(tables, outside = MAP_WORDS.outside) {
  const here = new Set(tables.map(({ id }) => id));
  return tables.flatMap((table) =>
    table.links.map((link) => {
      const label =
        table.columns.find(({ key }) => key === link.key)?.label ?? link.key;
      const closed = link.table.closed === true;
      return `${label} in ${table.title} comes from ${closed ? MAP_WORDS.closedTable : link.table.title}${
        closed || here.has(link.table.id) ? "" : `, ${outside}`
      }${link.unmatched > 0 ? `; ${MAP_WORDS.notFound(link.unmatched)}` : ""}`;
    }),
  );
}
