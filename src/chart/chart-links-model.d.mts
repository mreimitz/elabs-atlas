/** Types of chart-links-model.mjs: what a flow and a network draw (DG-565 part D). */
/** One name of the drawing. */
export interface LinkDrawnNode {
  id: string;
  name: string;
  /** What flows through it, or its links' weight; null in a network without weights. */
  value: number | null;
  valueText: string | null;
}

/** One link: two rows of the same pair are one link, their amounts added. */
export interface LinkDrawnLink {
  /** Index of the name it starts at. */
  source: number;
  /** Index of the name it goes to. */
  target: number;
  from: string;
  to: string;
  value: number | null;
  valueText: string | null;
  /** The data rows it was read from, counted from 0. */
  rows: number[];
  /** The link read aloud: `A → B: 30` (flow) or `A – B: 30` (network). */
  line: string;
}

export interface LinkDrawing {
  kind: "flow" | "network";
  size: string;
  nodes: LinkDrawnNode[];
  links: LinkDrawnLink[];
  lines: string[];
  /** The text alternative: how many links and names, then every link. */
  description: string;
}

export declare function linkDrawing(
  chart: unknown,
  options?: { size?: string },
): LinkDrawing;
