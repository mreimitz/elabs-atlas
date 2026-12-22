import type { ExampleRow } from "./table-templates.mjs";
import type { GivenTable, SharedLists } from "./table-workbook.mjs";

export declare const NEW_TABLE_ROWS_MAX: number;
/** One table as the map of its workbook or document shows it. */
export interface TableOnMap {
  readonly id: string;
  readonly title: string;
  readonly about?: string;
  readonly rows: number;
  readonly columns: readonly {
    readonly key: string;
    readonly label: string;
    readonly type: string;
    /** The shared list its choices come from. */
    readonly list?: string;
  }[];
  readonly links: readonly {
    readonly key: string;
    /** `closed`: a table this person may not open; nothing more is said of it. */
    readonly table:
      | { readonly id: string; readonly title: string }
      | { readonly closed: true };
    /** Different names that are no row of that table. */
    readonly unmatched: number;
  }[];
}
export interface TableStart {
  readonly name: string;
  readonly about?: string | null;
  readonly lists?: SharedLists;
  readonly tables: readonly { key: string; title: string; yaml: string }[];
}
export declare function gridTable(grid: readonly (readonly string[])[]): {
  yaml: string | null;
  rows: ExampleRow[];
  error: string;
};
export declare function keptKeys(
  start: Pick<TableStart, "tables">,
  leaveOut?: readonly string[],
): string[];
export declare function startTables(
  start: TableStart,
  kept: readonly string[],
  name: string,
): { workbook: string | null; tables: GivenTable[] };
export declare function typedExamples(yaml: string): ExampleRow[];
export declare function tablesOnMap(
  tables: readonly { key: string; title: string; yaml: string }[],
): TableOnMap[];
export declare const MAP_WORDS: {
  readonly outside: string;
  readonly outsideDocument: string;
  readonly closedTable: string;
  readonly notFound: (count: number) => string;
};
export declare function connectionLines(
  tables: readonly TableOnMap[],
  outside?: string,
): string[];
