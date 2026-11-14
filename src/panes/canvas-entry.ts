/**
 * DG-86 — how a freshly laid-out canvas enters: as a sweep along the diagram's flow direction
 * (left to right for `LR`, top to bottom for `TB`), each element delayed by where it sits on
 * that axis. Zones lead, then nodes, then edges and their labels, so the picture reads as one
 * drawing being completed rather than parts appearing at random. `entryDelays` is pure (tested);
 * `stageEntry` reads the live canvas and writes `--enter-delay` for the CSS in `src/index.css`.
 */
import { ENTER } from "../motion";

export type EntryKind = "zone" | "node" | "edge" | "label";
export type EntryAxis = "x" | "y";

export interface EntryItem {
  kind: EntryKind;
  /** The element's leading coordinate on the sweep axis, in flow units. */
  at: number;
}

const STAGE: Record<EntryKind, number> = {
  zone: ENTER.zone,
  node: ENTER.node,
  edge: ENTER.edge,
  label: ENTER.label,
};

/** Milliseconds before each item starts to fade in: its stage plus its share of the sweep. */
export function entryDelays(items: readonly EntryItem[]): number[] {
  let min = Infinity;
  let max = -Infinity;
  for (const item of items) {
    if (!Number.isFinite(item.at)) continue;
    min = Math.min(min, item.at);
    max = Math.max(max, item.at);
  }
  const span = max - min;
  return items.map((item) => {
    const t = span > 0 && Number.isFinite(item.at) ? (item.at - min) / span : 0;
    return Math.round(STAGE[item.kind] + t * ENTER.sweep);
  });
}

export function entryAxis(direction: string | undefined): EntryAxis {
  return direction === "TB" || direction === "BT" ? "y" : "x";
}

/** The `translate(Xpx, Ypx)` React Flow writes inline on nodes and edge labels. */
function translateOf(transform: string): { x: number; y: number } | null {
  const matches = [
    ...transform.matchAll(
      /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px\s*\)/g,
    ),
  ];
  const last = matches[matches.length - 1];
  if (!last) return null;
  return { x: Number(last[1]), y: Number(last[2]) };
}

/**
 * Stage the pane's elements for the entry: every node (zones included), edge and edge label
 * gets `--enter-delay` from its position along `axis`. Safe on any DOM: unreadable positions
 * fall back to the stage's own delay.
 */
export function stageEntry(pane: HTMLElement, axis: EntryAxis): void {
  const elements: { element: HTMLElement; item: EntryItem }[] = [];
  const pick = (point: { x: number; y: number } | null) =>
    point ? (axis === "x" ? point.x : point.y) : Number.NaN;
  for (const node of pane.querySelectorAll<HTMLElement>(".react-flow__node")) {
    const kind: EntryKind = node.querySelector('[data-slot="arch-zone"]')
      ? "zone"
      : "node";
    elements.push({
      element: node,
      item: { kind, at: pick(translateOf(node.style.transform)) },
    });
  }
  for (const edge of pane.querySelectorAll<HTMLElement>(".react-flow__edge")) {
    let at = Number.NaN;
    const path = edge.querySelector("path");
    try {
      const box = (path as SVGGraphicsElement | null)?.getBBox();
      if (box) at = axis === "x" ? box.x : box.y;
    } catch {
      // A detached or hidden path has no box; the stage delay applies.
    }
    elements.push({ element: edge, item: { kind: "edge", at } });
  }
  for (const label of pane.querySelectorAll<HTMLElement>(
    ".react-flow__edgelabel-renderer > *",
  )) {
    elements.push({
      element: label,
      item: { kind: "label", at: pick(translateOf(label.style.transform)) },
    });
  }
  const delays = entryDelays(elements.map(({ item }) => item));
  elements.forEach(({ element }, index) => {
    element.style.setProperty("--enter-delay", `${delays[index]}ms`);
  });
}
