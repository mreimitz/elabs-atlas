import type { ColourRule } from "./table-colours.mjs";

/** Types of table-define.mjs: a table definition's change (MCP `table define`, DG-583/DG-585). */

/** A column a define sets: its fields as the table text holds them. */
export interface DefineColumnFields {
  label?: string | null;
  type?: string;
  unit?: string | null;
  options?: readonly string[] | null;
  about?: string | null;
  /** Written with labels (`{Day rate} * 2`); stored with keys. */
  formula?: string;
  internal?: boolean | null;
  /** DG-585: the line at the bottom of the grid (number, formula or rollup); null clears it. */
  total?: "sum" | "average" | null;
  /** DG-585: the column's width in the grid, for everyone (40 to 1200); null clears it. */
  width?: number | null;
  /** DG-586: the other table (`ws/<id>`) of a link or a rollup, and whether a link takes several. */
  table?: string;
  many?: boolean | null;
  /** DG-586: a lookup's link here, and the column there it shows (or a rollup adds up). */
  via?: string;
  column?: string | null;
  /** DG-586: a rollup's link column over there, what it does, and which rows it takes. */
  link?: string;
  agg?: string;
  where?: { readonly key: string; readonly value: string } | null;
}

export interface DefineViewFields {
  name?: string;
  kind?: "grid" | "board";
  filters?: readonly object[] | null;
  sort?: { key: string; desc?: boolean } | null;
  group?: string | null;
  hidden?: readonly string[] | null;
}

export type DefineOperation =
  | {
      op: "addColumn";
      column: { key: string } & DefineColumnFields;
      /** The column the new one goes right after; last when not given. */
      after?: string | null;
    }
  | { op: "setColumn"; key: string; set: DefineColumnFields }
  | { op: "removeColumn"; key: string }
  /** DG-585: right after `after`, first for null. */
  | { op: "moveColumn"; key: string; after: string | null }
  | { op: "hideColumn"; key: string; id: string }
  | { op: "addView"; view: { id: string } & DefineViewFields }
  | { op: "setView"; id: string; set: DefineViewFields }
  | { op: "removeView"; id: string }
  /** DG-585: a choice column's own option gets a new word; its filters and colour rules follow. */
  | { op: "renameOption"; key: string; from: string; to: string }
  /** DG-586: the table's colour rules, the whole list in order; an empty list takes them away. */
  | { op: "setColours"; colours: readonly ColourRule[] }
  /** DG-588: who may change the rows; `people` (subject ids) with "chosen" only. */
  | { op: "setRights"; rows: RowRight; people?: readonly string[] };

export type RowRight = "owners" | "contributors" | "readers" | "chosen";

/** DG-585: one option renamed by a define, in order. */
export interface DefineRename {
  key: string;
  from: string;
  to: string;
}

/** What stops working when a column goes or takes another type. */
export interface DefineStop {
  column: string;
  what: "column" | "view" | "colour";
  id: string | number;
  name: string;
  how: string;
}

export interface DefineResult {
  yaml: string;
  columns: Record<string, unknown>[];
  views: Record<string, unknown>[];
  colours: Record<string, unknown>[];
  changed: string[];
  changedViews: string[];
  stops: DefineStop[];
  /** DG-585: the options renamed, in order (a save carries them into the rows). */
  renamed: DefineRename[];
}

export declare const DEFINE_FIELDS: readonly string[];
export declare const VIEW_FIELDS: readonly string[];
export declare const VIEW_LOOK: readonly string[];
export declare const DEFINE_OPERATIONS_MAX: number;
export declare const DEFINE_OPS: readonly DefineOperation["op"][];
export declare const OPTION_CHARS: number;

/** A refused operation, said in plain words; `index` is the operation's place. */
export declare class DefineError extends Error {
  constructor(index: number, reason: string);
  index: number;
}

export declare function usesOf(doc: unknown, key: string): DefineStop[];
export declare function defineTable(
  yaml: string,
  operations: readonly DefineOperation[],
): DefineResult;
export declare const defineColumns: typeof defineTable;
/** DG-585: why a save of `nextYaml` over `headYaml` cannot carry `renames` into the rows, or null. */
export declare function renamesFit(
  headYaml: string,
  nextYaml: string,
  renames: readonly DefineRename[],
): string | null;
export declare function defineDiagnostics(
  yaml: string,
  columns: readonly Record<string, unknown>[],
): Record<string, unknown>[];
export declare function formulaColumns(
  columns: readonly Record<string, unknown>[],
): Record<string, { formula: string; kind: string }>;
export declare function sampleValues(args: {
  columns: readonly Record<string, unknown>[];
  keys: readonly string[];
  row: { cells?: Readonly<Record<string, unknown>> } | null | undefined;
  hidden?: readonly string[];
  today: number;
}): Record<string, unknown>;
