/** Types of table-person-origin.mjs: what of a person's id a table column can show (DG-593). */

export type PersonOrigin = "none" | "person" | "derived";

export interface PersonOriginTable {
  readonly columns: readonly object[];
  /** The column that names the table's rows, null for none; left out when not known. */
  readonly nameKey?: string | null;
}

export type PersonOriginTableOf = (
  tableRef: string,
) => PersonOriginTable | null | undefined;

export type PersonOriginRole =
  | "branches"
  | "cases"
  | "switch"
  | "either"
  | "row"
  | "asks"
  | "same"
  | "match"
  | "changes";

export declare const COLUMNS_MAX: number;
export declare const FUNCTION_ROLES: Readonly<Record<string, PersonOriginRole>>;
export declare const OPERATOR_ROLES: Readonly<Record<string, PersonOriginRole>>;
export declare function personOrigins(
  tableOf: PersonOriginTableOf,
): (tableRef: string, columnKey: string) => PersonOrigin;
export declare function personOrigin(
  tableRef: string,
  columnKey: string,
  tableOf: PersonOriginTableOf,
): PersonOrigin;
