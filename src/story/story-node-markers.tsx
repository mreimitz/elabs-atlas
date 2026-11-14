import { IllustrationStoryMarkers } from "./illustration-story-markers";
import { useMemo } from "react";
// P4: viewport portal and the store are the supported React Flow projection seams.
import { ViewportPortal, useStore } from "@xyflow/react";
import { useReactFlow } from "../compat/flow";
import { STORY_MARKER_CLASS } from "../edges/edge-story-markers";
import { nodeStepMarkers } from "./node-markers";
import { MARKER_SIZE, packMarkers } from "./story-nav";
import { storyActions, useStory } from "./story-store";
import { nodeMarkerSpot, type Box } from "./marker-placement";
import { ZONE_HEADER_HEIGHT } from "../nodes/zone-data";

/** Numbered markers for steps with no drawn flow to carry one, shown in view and play mode alike. */
export function StoryNodeMarkers() {
  const story = useStory((s) => s.story);
  const root = useStore((s) => s.domNode);
  const nodes = useStore((s) => s.nodes);
  const edges = useStore((s) => s.edges);
  const { getInternalNode } = useReactFlow();
  const markers = useMemo(
    () => nodeStepMarkers(story, nodes, edges),
    [story, nodes, edges],
  );
  if (!markers.length) return null;
  const byNode = new Map<string, typeof markers>();
  for (const marker of markers)
    byNode.set(marker.nodeId, [...(byNode.get(marker.nodeId) ?? []), marker]);
  // What a marker row keeps clear of: every drawn route, every other box that is not a zone
  // (a row may stand in a zone's body, never on a box), and the parent zone's header strip.
  const routes = edges.flatMap((edge) => {
    const points = (
      edge.data as
        { route?: { points?: { x: number; y: number }[] } } | undefined
    )?.route?.points;
    return !edge.hidden && points && points.length > 1 ? [points] : [];
  });
  const absoluteBox = (id: string): Box | undefined => {
    const internal = getInternalNode(id);
    if (!internal || internal.hidden) return undefined;
    const { x, y } = internal.internals.positionAbsolute;
    return {
      x,
      y,
      width: internal.measured.width ?? internal.width ?? 0,
      height: internal.measured.height ?? internal.height ?? 0,
    };
  };
  const boxes = nodes.flatMap((node) =>
    node.type === "arch/zone" || node.hidden
      ? []
      : [{ id: node.id, box: absoluteBox(node.id) }],
  );
  return (
    <ViewportPortal>
      <div
        data-diagram-export="exclude"
        data-slot="story-node-markers"
        className="pointer-events-none absolute inset-0"
        style={{ zIndex: 1001 }}
      >
        {[...byNode].flatMap(([nodeId, own]) => {
          const node = getInternalNode(nodeId);
          if (!node || node.hidden) return [];
          const width = node.measured.width ?? node.width ?? 0;
          const box = absoluteBox(nodeId)!;
          const parts = own.filter((marker) => marker.partId);
          const regular = own.filter((marker) => !marker.partId);
          const partMarkers = parts.length ? (
            <IllustrationStoryMarkers
              key={`parts-${nodeId}`}
              root={root}
              nodeId={nodeId}
              markers={parts}
            />
          ) : null;
          const cells = packMarkers(regular.length, width);
          const rowWidth = (cells.at(-1)?.left ?? 4) - 4 + MARKER_SIZE;
          const parent = node.parentId ? absoluteBox(node.parentId) : undefined;
          const spot = nodeMarkerSpot(box, rowWidth, {
            routes,
            boxes: boxes.flatMap((b) =>
              b.id !== nodeId && b.box ? [b.box] : [],
            ),
            header: parent
              ? { ...parent, height: ZONE_HEADER_HEIGHT }
              : undefined,
          });
          return [
            partMarkers,
            ...cells.map((cell) => {
              const marker = regular[cell.index];
              if (!marker) return null;
              const hidden = cell.more ? regular.slice(cell.index) : [];
              return (
                <button
                  key={marker.stepIndex}
                  type="button"
                  data-slot="story-node-marker"
                  aria-label={
                    cell.more
                      ? `${hidden.length} more steps, from step ${marker.number}: ${marker.title}`
                      : `Step ${marker.number}: ${marker.title}`
                  }
                  title={
                    cell.more
                      ? hidden.map((h) => `${h.number}. ${h.title}`).join("\n")
                      : undefined
                  }
                  className={`${STORY_MARKER_CLASS} pointer-events-auto absolute shadow-xs focus-ring`}
                  style={{ left: spot.x + cell.left - 4, top: spot.y }}
                  onClick={(event) => {
                    event.stopPropagation();
                    storyActions.go(marker.stepIndex);
                  }}
                >
                  {cell.more ? `+${cell.more}` : marker.number}
                </button>
              );
            }),
          ];
        })}
      </div>
    </ViewportPortal>
  );
}
