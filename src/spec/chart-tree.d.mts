/** Types of chart-tree.mjs: the tree of a chart of form driver-tree (DG-565). */
export type TreeDirection = "down" | "right";
export type TreeOperatorKind = "add" | "multiply";

/** A normalized tree. */
export interface ChartTree {
  /** The text column naming each item's parent; empty on the top item. */
  parent: string;
  /** The text column holding each item's operator; null: every item adds. */
  operator: string | null;
  /** The text column holding each item's unit; null: the period columns' unit. */
  unit: string | null;
  direction: TreeDirection;
}

export interface TreeOperator {
  sign: 1 | -1;
  kind: TreeOperatorKind;
  symbol: "+" | "−" | "×" | "÷";
}

export interface TreeItem {
  row: number;
  name: string;
  parent: string | null;
  operator: TreeOperator;
  unit: string | null;
  values: (number | null)[];
  children: number[];
}

export interface TreeProblem {
  row: number;
  message: string;
}

export interface ReadTree {
  items: TreeItem[];
  top: number;
  problems: TreeProblem[];
}

export interface ChartTreeData extends ReadTree {
  computed: ((number | null)[] | null)[];
  shown: (number | null)[][];
  periods: string[];
}

export interface TreeMismatch {
  item: number;
  row: number;
  name: string;
  period: string;
  own: number;
  made: number;
}

export declare const TREE_FORM: "driver-tree";
/** DG-565 part D: the plain tree, the same rows without arithmetic. */
export declare const PLAIN_TREE_FORM: "tree";
/** The forms whose rows make a tree. */
export declare const TREE_FORMS: readonly ["driver-tree", "tree"];
/** Whether form `form` reads its rows as a tree. */
export declare function isTreeForm(form: string | null | undefined): boolean;
export declare const TREE_DIRECTIONS: readonly TreeDirection[];
export declare const TREE_FIELDS: readonly string[];
export declare const TREE_LIMITS: Readonly<{
  items: number;
  tolerance: number;
}>;
export declare const TREE_OPERATORS: Readonly<Record<string, TreeOperator>>;

export declare function operatorOf(text: unknown): TreeOperator | null;
export declare function readTree(
  rows: unknown[][],
  at: {
    x: number;
    parent: number;
    operator: number;
    unit: number;
    values: number[];
  },
): ReadTree;
export declare function treeOfChart(chart: unknown): ChartTreeData | null;
export declare function treeMismatches(
  tree: ChartTreeData | null,
): TreeMismatch[];
export declare function checkTree(
  report: unknown,
  tree: unknown,
  segments: (string | number)[],
  context: { table: unknown; form: unknown; encoding: unknown },
  tools: unknown,
): void;
export declare function checkTreeOpen(
  report: unknown,
  open: unknown,
  segments: (string | number)[],
  context: { table: unknown; form: unknown; encoding: unknown },
  tools: unknown,
): void;
/** DG-565 part C: the indexes of the items whose children show. */
export declare function openItems(
  tree: ChartTreeData,
  names: readonly string[] | null,
  shown?: readonly string[],
): number[];
export declare function normalTree(
  tree?: Record<string, unknown> | null,
): ChartTree | null;
export declare function plainTree(tree: ChartTree): Record<string, unknown>;
export declare function keptTree(
  tree: ChartTree | null,
  columns: Map<string, { type: string }>,
): ChartTree | null;
