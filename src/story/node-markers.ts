import type { Edge, Node } from "../compat/flow";
import { TREE_LINK_TYPE, TREE_CROSS_TYPE } from "../spec/flow-spec/tree";
import type { ResolvedStory } from "./types";
import { visibleStoryTarget } from "./visible-targets";

export interface NodeStoryMarker {
  stepIndex: number;
  number: number;
  title: string;
  nodeId: string;
  /** A concrete part inside an illustration figure. */
  partId?: string;
}

/** A flow id as drawn: itself, or a folded group's proxy edge that carries it. */
export function edgeDrawsFlow(edge: Edge, flowId: string): boolean {
  return (
    !edge.hidden &&
    (edge.id === flowId ||
      (edge.id.startsWith("flow-group-proxy__") &&
        edge.id.endsWith(`__${flowId}`)))
  );
}

/**
 * Edge markers (`EdgeStoryMarkers`) carry a step that targets a drawn flow. Every other step
 * (node, zone or callout-only targets, or flows folded away) is marked on its first visible
 * target node, so a step is never unmarked outside play mode.
 */
export function nodeStepMarkers(
  story: ResolvedStory,
  nodes: readonly Node[],
  edges: readonly Edge[],
): NodeStoryMarker[] {
  const result: NodeStoryMarker[] = [];
  for (const [index, step] of story.steps.entries()) {
    if (
      step.edgeIds.some((flowId) =>
        edges.some(
          (edge) =>
            // Tree edges participate in subtree highlighting but do not render story markers.
            edge.type !== TREE_LINK_TYPE &&
            edge.type !== TREE_CROSS_TYPE &&
            edgeDrawsFlow(edge, flowId),
        ),
      )
    )
      continue;
    const target = step.nodeIds
      .map((id) => visibleStoryTarget(id, nodes))
      .find((node) => node !== undefined);
    if (!target) continue;
    result.push({
      stepIndex: index,
      number: story.explicit
        ? index + 1
        : Number(step.id.slice("step:".length)),
      title: step.title,
      nodeId: target.id,
      ...(target.type === "illustration/figure" && step.parts?.[target.id]?.[0]
        ? { partId: step.parts[target.id]![0] }
        : {}),
    });
  }
  return result;
}
