/** Types of table-templates.mjs: what a new table can start from (DG-587). */
import type { TableSource } from "./table-source.mjs";
import type { SharedLists } from "./table-workbook.mjs";

export type ExampleRow = Record<string, unknown>;
export interface TemplateTable {
  readonly key: string;
  readonly title: string;
  readonly yaml: string;
}
export interface TableTemplate {
  readonly id: string;
  readonly name: string;
  readonly line: string;
  readonly lists?: SharedLists;
  readonly tables: readonly TemplateTable[];
}
export declare const BLANK_TABLE: TableTemplate;
export declare const TABLE_TEMPLATES: readonly TableTemplate[];
export declare function tableTemplate(id: string): TableTemplate | null;
/** Whether a person types into the column; the others read or work out their value. */
export declare function isTypedColumn(column: unknown): boolean;
export declare function newTableText(given: {
  title: string;
  one: string;
  about?: string | null;
  columns: readonly object[];
  views: readonly object[];
  examples?: readonly ExampleRow[];
}): string;
export declare function withoutExamples(yaml: string): string;
export declare function withTitle(yaml: string, title: string): string;
export declare function exampleValues(
  tables: readonly { key: string; source: TableSource | null }[],
): Map<string, ExampleRow[]>;
export declare function readNumber(text: string): number | null;
export declare function readDate(text: string): string | null;
export declare function tableFromGrid(
  grid: readonly (readonly string[])[] | null,
  title?: string | null,
): { yaml: string | null; rows: ExampleRow[]; error: string | null };
export declare function readTables(
  tables: readonly { key: string; yaml: string }[],
): { key: string; yaml: string; source: TableSource | null }[];
