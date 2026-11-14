/**
 * DG-138: the region a story step's camera frames, as one box in flow units, for a picture of the
 * step (a document's step figure is cropped to it). Pure and store-free: the geometry comes in as
 * functions, so the off-screen figure canvas and tests feed it alike.
 *
 * The rule is the story camera's (`use-story-camera.ts`), not a new one:
 * - no visible target: nothing is framed (`null`);
 * - a process, tree or sequence step frames its rows (`processCameraFrame`, `treeCameraFrame`,
 *   `sequenceCameraFrame`);
 * - any other step frames the union of its visible targets (a hidden target stands in as its
 *   visible owner, `visibleStoryTarget`), each with the marker rise above it where its callout
 *   pin stands, and the drawn paths of its flows; when a target stands in folded (an owner, or a
 *   collapsed zone card), the box is widened by `STORY_COLLAPSED_CONTEXT` of the cards' larger
 *   side (`storyFrameBox`).
 * What only a pane has (overlay insets, the readable-zoom focus, following a flow) does not apply
 * to a picture; the picture adds the export's own room around the box, which equals the camera's
 * 32 px padding.
 */
import type { Edge, Node } from "../compat/flow";
import {
  STORY_COLLAPSED_CONTEXT,
  STORY_MARK_RISE,
  storyFrameBox,
  unionRects,
  type FrameRect,
} from "./frame-math";
import { illustrationCameraFrame } from "./illustration-frame";
import { processCameraFrame } from "./process-story";
import { sequenceCameraFrame } from "./sequence-story";
import { treeCameraFrame } from "./tree-story";
import type { ResolvedStoryStep } from "./types";
import { visibleStoryTarget } from "./visible-targets";

export interface StepGeometry {
  /** The canvas's nodes as React Flow holds them (relative positions, `hidden`, `parentId`). */
  nodes: readonly Node[];
  edges: readonly Edge[];
  /** A drawn node's absolute box in flow units; `undefined` when it is hidden or not drawn. */
  box(id: string): FrameRect | undefined;
  /** The drawn path's box of a flow (or of the folded-group proxy carrying it), in flow units. */
  flowBox(id: string): FrameRect | undefined;
  /** A sequence participant's lifeline x, where its callout pin stands. */
  pinX?(id: string): number | undefined;
}

export type FramedStep = Pick<
  ResolvedStoryStep,
  "nodeIds" | "edgeIds" | "callouts" | "parts"
>;

export function storyStepFrame(
  step: FramedStep,
  geometry: StepGeometry,
): FrameRect | null {
  const { nodes, edges } = geometry;
  const selected = step.nodeIds.flatMap((id) => {
    const visible = visibleStoryTarget(id, nodes);
    const box = visible ? geometry.box(visible.id) : undefined;
    return box ? [box] : [];
  });
  if (!selected.length) return null;
  const row =
    illustrationCameraFrame(step, nodes, geometry.box) ??
    processCameraFrame(step, nodes, edges) ??
    treeCameraFrame(step, nodes, edges) ??
    sequenceCameraFrame(step, edges, geometry.pinX ?? (() => undefined));
  if (row) return { x: row.x, y: row.y, width: row.width, height: row.height };
  const rects: FrameRect[] = selected.map((box) => ({
    x: box.x,
    y: box.y - STORY_MARK_RISE,
    width: box.width,
    height: box.height + STORY_MARK_RISE,
  }));
  for (const id of step.edgeIds) {
    const path = geometry.flowBox(id);
    if (path) rects.push(path);
  }
  const substituted = step.nodeIds.some((id) => {
    const visible = visibleStoryTarget(id, nodes);
    return (
      visible !== undefined &&
      (visible.id !== id ||
        Boolean((visible.data as { collapsed?: boolean }).collapsed))
    );
  });
  const cards = unionRects(selected);
  return storyFrameBox(
    rects,
    substituted && cards
      ? {
          context:
            Math.max(cards.width, cards.height) * STORY_COLLAPSED_CONTEXT,
        }
      : {},
  );
}
