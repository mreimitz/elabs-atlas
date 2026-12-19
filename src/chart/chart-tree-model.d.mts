/** Types of chart-tree-model.mjs: what a driver tree draws (DG-565). */
export type TreePoint = [number, number] | null;

/** One item's card. */
export interface TreeDrawnItem {
  id: string;
  row: number;
  name: string;
  value: number | null;
  /** The latest value as a reader reads it; a dash for a gap. */
  valueText: string;
  /** The latest value is what the item's children make, not the item's own. */
  computed: boolean;
  /** DG-565: the emphasis sets this card apart. */
  emphasised: boolean;
  change: number | null;
  changeText: string | null;
  trend: "up" | "down" | "flat" | null;
  /** The small line over the periods; empty with fewer than two values. */
  points: TreePoint[];
  /** The operator on the connector into this item; null on the top item and a plain first one. */
  operator: string | null;
  children: string[];
  /** The item read aloud: its name, what makes it, its value and its change. */
  line: string;
}

/** One node as the chart library's tree reads it. */
export interface TreeDrawnNode {
  id: string;
  name: string;
  data: TreeDrawnItem;
  children?: TreeDrawnNode[];
}

export interface TreeDrawing {
  direction: "tb" | "lr";
  size: string;
  /** Null when the chart holds no tree to draw. */
  root: TreeDrawnNode | null;
  items: TreeDrawnItem[];
  /** DG-565: some card is set apart; the others' small lines are drawn grey. */
  emphasis: boolean;
  /** The names of the first and the latest period; `from` null with one period. */
  periods: { from: string | null; to: string | null };
  /** Each item read aloud, top down: its name, what makes it, its value and its change. */
  lines: string[];
  /** The text alternative: how many items, the largest driver, then every line. */
  description: string;
}

export declare function treeDrawing(
  chart: unknown,
  options?: { size?: string; step?: unknown },
): TreeDrawing;
