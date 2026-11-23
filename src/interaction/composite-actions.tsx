import { useCanvasPreview } from "./canvas-preview-context";
import { createContext, useContext } from "react";
import type { Node } from "../compat/flow";

/** Canvas-local actions; a pure live picture deliberately has no provider. */
export interface CompositeActions {
  toggle(id: string): void;
  drill(id: string): void;
  disabledReason?: string;
  viewerOnly: boolean;
}
export const CompositeActionContext = createContext<CompositeActions | null>(
  null,
);
export function useCompositeActions() {
  const preview = useCanvasPreview();
  const actions = useContext(CompositeActionContext);
  return preview ? null : actions;
}
export const isComposite = (node: Node): boolean =>
  typeof node.data.component === "string";
/**
 * DG-93 D4b: only a same-kind reference expands inline. A drill-in (a cross-kind composite, or a
 * participant, region or tile with a `ws/` ref) carries `componentKind` and only opens.
 */
export const isExpandable = (node: Node): boolean =>
  isComposite(node) &&
  node.data.componentKind === undefined &&
  (node.type === "arch/composite" || node.type === "arch/zone");
/**
 * DG-116: a reference to another kind's document (`componentKind`) on any host expands in a frame
 * inside it; `data.frame` is set while it is drawn expanded.
 */
export const isFramable = (node: Node): boolean =>
  isComposite(node) &&
  node.type !== "proc/lane" && // a lane only opens (`expand-lane`)
  node.data.componentKind !== undefined &&
  !node.data.broken &&
  !node.data.pending;
export const COMPOSITE_UI = {
  expand: (title: string) => `Expand ${title} inline`,
  collapse: (title: string) => `Collapse ${title}`,
  inspect: (title: string) => `Inspect ${title}`,
  viewer: "Only this view",
  component: "Diagram reference",
  count: (count: number) => `${count} ${count === 1 ? "node" : "nodes"}`,
  manual:
    "Inline expansion needs automatic layout. Open the diagram to inspect it.",
  unavailable:
    "This reference cannot be expanded until its diagram is available.",
};
