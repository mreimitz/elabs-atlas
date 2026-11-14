/**
 * DG-206 — the drawn graph's type and label for a canvas element id, shared by the right-click
 * menu and the comment keys (DG-207).
 */
import { diagramStore } from "../state/diagram-store";
import { themeBindingFor } from "../style/resolve-style";
import { soleMemberOf } from "../visual/sole-member";
import { visualSnapshot } from "../visual/snapshot";
import type { VisualBox } from "../visual/visual-model";
import { dataLabel, type ElementInfo } from "./context-targets";

/**
 * DG-286 — the visual box a `box:…` canvas id names, from the same projection the visual
 * canvas draws, with the hero of the page's theme (the hero decides lanes, and so grouping).
 */
function visualBoxOf(id: string): VisualBox | undefined {
  const ast = diagramStore.get().drawn.ast;
  if (!ast || !id.startsWith("box:")) return undefined;
  const theme =
    typeof document === "undefined"
      ? ""
      : (document.documentElement.getAttribute("data-theme") ?? "");
  return visualSnapshot(ast, themeBindingFor(theme).hero).lens.boxes.find(
    (box) => box.id === id,
  );
}

/**
 * DG-286 — the authored element a canvas id stands for. The technical lens draws authored ids;
 * the visual lens draws boxes (`box:…`), and a box stands for one element only when it holds
 * exactly one member and is not the folded network-and-access box (`soleMemberOf`, the box
 * card's own rule). A box of several members stands for none.
 */
export function authoredIdOf(id: string): string | undefined {
  if (!id.startsWith("box:")) return id;
  const box = visualBoxOf(id);
  return box ? soleMemberOf(box) : undefined;
}

/** The drawn graph's type and label for a canvas element id. */
export function lookupElement(
  id: string,
  edge: boolean,
): ElementInfo | undefined {
  const graph = diagramStore.get().drawn.graph;
  if (!graph) return undefined;
  const labelOf = (nodeId: string) => {
    const node = graph.nodes.find((n) => n.id === nodeId);
    return node ? (dataLabel(node.data) ?? node.id) : nodeId;
  };
  if (!edge) {
    const node = graph.nodes.find((n) => n.id === id);
    if (node)
      return { type: node.type, label: dataLabel(node.data) ?? node.id };
    // DG-286: a visual box is named by the element it stands for, else by its own title.
    const box = visualBoxOf(id);
    if (!box) return undefined;
    const sole = soleMemberOf(box);
    return (
      (sole === undefined ? undefined : lookupElement(sole, false)) ?? {
        label: box.title,
      }
    );
  }
  const flow = graph.edges.find((e) => e.id === id);
  return flow
    ? {
        type: flow.type,
        label:
          dataLabel(flow.data) ??
          `${labelOf(flow.source)} → ${labelOf(flow.target)}`,
      }
    : undefined;
}
