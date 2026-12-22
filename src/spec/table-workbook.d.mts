/** Types of table-workbook.mjs: tables made together, and the lists they share (DG-587). */
import type { TableSource } from "./table-source.mjs";

export interface GivenTable {
  readonly key: string;
  readonly yaml: string;
}
export interface TogetherTable extends GivenTable {
  readonly source: TableSource;
}
/** What leaving a table out does to a column of another one. */
export interface ColumnChange {
  readonly table: string;
  readonly column: string;
  readonly label: string;
  readonly now: "text" | "gone";
}
export interface SharedList {
  options: string[];
}
export type SharedLists = Record<string, SharedList>;
export interface ListRename {
  readonly key: string;
  readonly from: string;
  readonly to: string;
}

/** The table a column points to, without `ws/`, or null. */
export declare function tablePointedAt(column: unknown): string | null;
export declare function tablesTogether(given: readonly GivenTable[]): {
  tables: TogetherTable[];
  changed: ColumnChange[];
};
export declare function pointedAt(
  yaml: string,
  ids: ReadonlyMap<string, string>,
): string;
export declare function targetsFirst(
  tables: readonly { key: string; source: TableSource | null }[],
): string[];
export declare function listsNamed(
  source: unknown,
): { list: string; key: string; label: string }[];
export declare function withLists(yaml: string, lists: SharedLists): string;
export declare function withoutLists(yaml: string): string;
export declare function listsOf(yaml: string | null | undefined): SharedLists;
export declare function listRenamesFit(
  headYaml: string,
  nextYaml: string,
  renames: readonly ListRename[],
): string | null;
export declare function listColumns(
  tables: readonly { id: string; yaml: string }[],
): Map<string, string>;
export declare function withListChange(
  yaml: string,
  change: {
    lists: SharedLists;
    renames?: readonly ListRename[];
    id?: string;
    shown?: ReadonlyMap<string, string> | null;
  },
): { yaml: string; renames: ListRename[] };
export declare function withList(
  yaml: string,
  name: string,
  options: readonly string[],
): string | null;
export declare function listsLeft(
  headYaml: string,
  nextYaml: string,
  lists: SharedLists,
): { index: number; label: string; list: string }[];
export declare function withPurpose(yaml: string, about: string | null): string;
export declare function newWorkbookText(given: {
  title: string;
  about?: string | null;
  lists?: SharedLists | null;
}): string;
export interface TemplateParts {
  title: string;
  about: string | null;
  lists: SharedLists;
  tables: { key: string; title: string; yaml: string }[];
}
export declare function newTemplateText(given: {
  title: string;
  about?: string | null;
  lists?: SharedLists | null;
  tables: readonly {
    id: string;
    yaml: string;
    rows: readonly Record<string, unknown>[] | null;
  }[];
}): string;
export declare function templateParts(
  yaml: string | null | undefined,
): TemplateParts | null;
export declare function loadsAs(
  yaml: string,
  kind: "table" | "workbook",
): boolean;
