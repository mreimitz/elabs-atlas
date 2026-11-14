/**
 * DG-231 — the `emphasis.budget` advisory of `layout_report`: a diagram names at most two focal
 * elements (`emphasis: focal` on a node, a zone or a flow); each one past the budget is reported
 * with a patch that removes its key. An advisory, never an error: the drawing keeps every one.
 *
 * Pure: no DOM, no React. `layoutAdvisories` calls it and sorts its findings with the rest.
 */
import type {
  AdvisoryEdge,
  AdvisoryNode,
  LayoutAdvisory,
  LayoutPatchOp,
} from "./layout-advisories";

/** Focal elements a diagram may carry before the advisory fires. */
export const EMPHASIS_BUDGET = 2;

/** A flow's own written `emphasis: focal` is `data.emphasis`; a node's or zone's is `data.focal`. */
export function emphasisBudgetAdvisories(
  nodes: readonly AdvisoryNode[],
  edges: readonly AdvisoryEdge[],
  patchFor: (ops: LayoutPatchOp[]) => LayoutPatchOp[] | undefined,
): LayoutAdvisory[] {
  const focal = [
    ...nodes.filter((n) => n.data?.focal === true).map((n) => n.id),
    ...edges.filter((e) => e.data?.emphasis === "focal").map((e) => e.id),
  ];
  return focal.slice(EMPHASIS_BUDGET).map((id) => {
    const patch = patchFor([{ op: "remove", target: id, key: "emphasis" }]);
    return {
      id: `emphasis.budget:${id}`,
      rule: "emphasis.budget" as const,
      severity: "info" as const,
      target: id,
      message: `\`${id}\` is focal element ${focal.indexOf(id) + 1}, but a diagram reads best with at most ${EMPHASIS_BUDGET}: the accent stops meaning "this is what the picture is about"${patch ? "; remove its `emphasis: focal`, or demote one of the others" : "; it comes from a referenced diagram, so change it there"}. The drawing still shows all ${focal.length}.`,
      ...(patch ? { patch } : {}),
    };
  });
}
