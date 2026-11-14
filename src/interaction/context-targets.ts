/**
 * DG-206 — what a right-click (or the Menu key) landed on. React-free: the DOM is read through
 * `Element` methods only, so the tests run it on a small fake.
 *
 * Diagram elements are found by their rendered element id: a React Flow node or edge carries
 * `data-id`. The document kinds (`selection`, `block`, `chart-part`, `figure`) are resolved in
 * `document-targets.ts` from the visual editor's view, which keeps ProseMirror out of the canvas.
 */

export type DiagramTargetKind =
  "node" | "flow" | "zone" | "lane" | "message" | "step";

export type ContextTargetKind =
  | DiagramTargetKind
  | "sheet"
  | "area"
  | "selection"
  | "block"
  | "chart-part"
  | "figure";

/** Positions in a document editor's text (ProseMirror positions). */
export interface DocumentRange {
  from: number;
  to: number;
}

/**
 * The document a document target lives in, for the actions: the page's Copy anchor link
 * (DG-193; null where the page gives none) and setting the editor's selection.
 */
export interface DocumentSurface {
  copyAnchor: ((id: string) => void) | null;
  select(range: DocumentRange): void;
  /** Whether the document can be changed here (edit mode). */
  editable: boolean;
  /** Cuts or copies the range as the editor's own ⌘X / ⌘C do. */
  clip(kind: "cut" | "copy", range: DocumentRange): void;
  /**
   * Replaces the range with the clipboard's plain text, as the editor's own paste of plain
   * text does; false (the document unchanged) when the browser does not let the page read it.
   */
  paste(range: DocumentRange): Promise<boolean>;
}

/** A rectangle in sheet (flow) coordinates. */
export interface SheetRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ContextTarget {
  kind: ContextTargetKind;
  /** The text in the menu's header: the element's label, or "Area" / "Sheet". */
  label: string;
  /** The rendered element id (a diagram element); the link's `focus` value. */
  id?: string;
  /** The marked area (`kind: "area"`), in sheet coordinates. */
  area?: SheetRect;
  /** Where a diagram target's menu opened, in client coordinates (DG-286: Add node here…). */
  at?: { x: number; y: number };
  /** A document target's own range: the selection, the block, the chart or the figure. */
  range?: DocumentRange;
  /** The range Mark this section… selects: the enclosing block, or a heading's section. */
  section?: DocumentRange;
  /** The heading id a document target is linked by (DG-193's Copy anchor link). */
  anchor?: string;
  /** An embedded figure's reference (its directive's `ref`). */
  ref?: string;
  /** A chart part: its series and category as the chart's data names them. */
  series?: string;
  category?: string;
  /** The document the target lives in (document targets only). */
  surface?: DocumentSurface;
}

/** What the drawn graph says about an element id. */
export interface ElementInfo {
  /** The node or edge `type` (`arch/zone`, `proc/lane`, `seq/message`, …). */
  type?: string;
  label?: string;
}

export const AREA_LABEL = "Area";
export const SHEET_LABEL = "Sheet";

const ZONE_TYPES = new Set(["arch/zone", "group"]);
const LANE_TYPES = new Set(["proc/lane"]);
const STEP_TYPES = new Set(["proc/step"]);
const MESSAGE_TYPES = new Set(["seq/message"]);

/** The kind a node of this type is. */
export function nodeKind(type: string | undefined): DiagramTargetKind {
  if (type !== undefined && ZONE_TYPES.has(type)) return "zone";
  if (type !== undefined && LANE_TYPES.has(type)) return "lane";
  if (type !== undefined && STEP_TYPES.has(type)) return "step";
  return "node";
}

/** The kind an edge of this type is. */
export function edgeKind(type: string | undefined): DiagramTargetKind {
  return type !== undefined && MESSAGE_TYPES.has(type) ? "message" : "flow";
}

/** The label of a node or edge `data` object: its title, label or name. */
export function dataLabel(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const record = data as Record<string, unknown>;
  for (const key of ["title", "label", "name"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return undefined;
}

/**
 * The diagram element at or around `element`, else the empty sheet. `lookup` gives the drawn
 * graph's type and label for an id (nodes and edges share the id space the DOM shows).
 */
export function resolveDiagramTarget(
  element: Element | null,
  lookup: (id: string, edge: boolean) => ElementInfo | undefined,
): ContextTarget {
  // A flow is its line, or its label in the HTML layer above the lines (`data-edge-id`).
  const hit = element?.closest?.(
    ".react-flow__node[data-id], .react-flow__edge[data-id], [data-edge-id]",
  );
  const id = hit?.getAttribute("data-id") ?? hit?.getAttribute("data-edge-id");
  if (!hit || !id) return { kind: "sheet", label: SHEET_LABEL };
  const edge = !hit.classList.contains("react-flow__node");
  const info = lookup(id, edge);
  return {
    kind: edge ? edgeKind(info?.type) : nodeKind(info?.type),
    id,
    label: info?.label ?? id,
  };
}

/**
 * The innermost zone whose box holds a client point. A zone is passive in view mode (its node
 * takes no pointer events), so a right-click inside one lands on the sheet; this finds the zone
 * under it. The smallest box wins, so a nested zone beats the one around it.
 */
export function zoneAtPoint(
  root: ParentNode,
  x: number,
  y: number,
): Element | null {
  let best: Element | null = null;
  let bestArea = Infinity;
  for (const zone of root.querySelectorAll(
    ".react-flow__node.parent[data-id]",
  )) {
    const box = zone.getBoundingClientRect();
    const inside =
      x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    const area = box.width * box.height;
    if (inside && area < bestArea) {
      best = zone;
      bestArea = area;
    }
  }
  return best;
}
