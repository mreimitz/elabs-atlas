/**
 * DG-207-b — where a thread's anchor is on the shown canvas. The host adapters supply geometry
 * only and never draw (design update 2026-10-24): this module turns an `element`, `rect` or
 * `story` anchor into a box in sheet (flow) coordinates, picks the mark kind, and projects the
 * box through the canvas's pan and zoom to screen pixels. The pure functions take their inputs
 * as arguments so the tests run them without a browser; `useAnchorGeometry` feeds them from the
 * React Flow canvas it is mounted in and re-runs on every layout change (lens switch, layout
 * direction, a re-layout) and every pan or zoom.
 *
 * Rect anchors. The server stores a marked area as fractions 0..1 of the sheet (DG-203's
 * `rect` strategy refuses anything else). The sheet is the drawing's extent on the canvas it
 * was marked on: the union of every shown node's box, in sheet coordinates (the same space as
 * DG-206's `AreaMarquee`, whose `SheetRect` is the viewport element's own coordinates). So
 *
 *   x = (area.x - sheet.x) / sheet.width      w = area.width  / sheet.width
 *   y = (area.y - sheet.y) / sheet.height     h = area.height / sheet.height
 *
 * (`sheetRectToFractions`, which DG-207-a's Add comment on an area uses) and back with
 * `fractionsToSheetRect`. A fraction keeps the area on the same part of the drawing when the
 * layout direction changes or the other lens draws the same document at another size.
 */
import { useLayoutEffect, useMemo, useState } from "react";
// P4: library gap — flow does not re-export `useNodes`, `useEdges` or `useStore` (story-callouts.tsx,
// reorder-overlay.tsx); read straight from the engine.
import {
  useEdges,
  useNodes,
  useStore,
  useStoreApi,
  type ReactFlowState,
} from "@xyflow/react";
import type { Node } from "../../compat/flow";
import { nodeKind } from "../../interaction/context-targets";
import { visibleStoryTarget } from "../../story/visible-targets";
import { useStory } from "../../story/story-store";
import type { ResolvedStoryStep } from "../../story/types";
import type { VisualLens } from "../../visual/visual-model";
import { VISUAL_LANE_TYPE } from "../../visual/visual-node-data";
import type {
  Box,
  MarkAnchor,
  MarkKind,
  MarkTarget,
  MarkThread,
} from "./types";

/** React Flow's transform: offset x, offset y, zoom. */
export type Transform = readonly [number, number, number];

/** What an element is on the canvas, for its mark. */
export type ElementShape = "node" | "zone" | "flow" | "flow-label";

/** One element's geometry, in sheet coordinates. A flow without a label is a point (0 × 0). */
export interface ElementGeometry {
  shape: ElementShape;
  box: Box;
}

/** The rendered ids an authored element id stands for on one canvas. */
export interface ElementIds {
  nodeIds: string[];
  edgeIds: string[];
  /** The element is a zone (or boundary) even when its canvas draws it as boxes. */
  zone?: boolean;
}

/** Maps an authored element id to the canvas's rendered ids; the technical canvas needs none. */
export type ElementResolver = (elementId: string) => ElementIds | undefined;

/** A story step's targets, as the anchor needs them. */
export type StoryStepTargets = Pick<ResolvedStoryStep, "nodeIds" | "edgeIds">;

export interface AnchorContext {
  element(elementId: string): ElementGeometry | undefined;
  /** The drawing's extent, in sheet coordinates; null while nothing is drawn. */
  sheet: Box | null;
  /** The playing step's index, or null when no story plays. */
  storyIndex: number | null;
  storySteps: readonly StoryStepTargets[];
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** A rect anchor's area in sheet coordinates. */
export function fractionsToSheetRect(
  anchor: { x: number; y: number; w: number; h: number },
  sheet: Box,
): Box {
  return {
    x: sheet.x + anchor.x * sheet.width,
    y: sheet.y + anchor.y * sheet.height,
    width: anchor.w * sheet.width,
    height: anchor.h * sheet.height,
  };
}

/** A marked area (sheet coordinates) as the server's rect anchor, clipped to the sheet. */
export function sheetRectToFractions(
  area: Box,
  sheet: Box,
): { kind: "rect"; x: number; y: number; w: number; h: number } {
  const x = clamp01((area.x - sheet.x) / sheet.width);
  const y = clamp01((area.y - sheet.y) / sheet.height);
  const right = clamp01((area.x + area.width - sheet.x) / sheet.width);
  const bottom = clamp01((area.y + area.height - sheet.y) / sheet.height);
  return { kind: "rect", x, y, w: right - x, h: bottom - y };
}

/** A sheet box in screen pixels of the canvas, through the pan and zoom. */
export function sheetToScreen(box: Box, [tx, ty, zoom]: Transform): Box {
  return {
    x: box.x * zoom + tx,
    y: box.y * zoom + ty,
    width: box.width * zoom,
    height: box.height * zoom,
  };
}

/** A screen point of the canvas in sheet coordinates. */
export function screenToSheet(
  point: { x: number; y: number },
  [tx, ty, zoom]: Transform,
): { x: number; y: number } {
  return { x: (point.x - tx) / zoom, y: (point.y - ty) / zoom };
}

/** The smallest box holding all of `boxes`; undefined for none. */
export function unionBox(boxes: readonly Box[]): Box | undefined {
  if (boxes.length === 0) return undefined;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Nodes, flows and badges take an arrow; zones and marked areas a frame; flow labels a circle. */
export function markKindOf(shape: ElementShape): MarkKind {
  if (shape === "zone") return "frame";
  if (shape === "flow-label") return "circle";
  return "arrow";
}

/**
 * A thread's target in sheet coordinates, or null when it has none on this canvas (an element
 * this lens does not draw, a story step that is not playing, nothing drawn yet). A story step
 * marks its one element the way an element anchor would; a step with several targets, or none
 * this canvas draws, frames the step's area (its targets' union, else the whole sheet).
 */
export function resolveAnchor(
  anchor: MarkAnchor,
  context: AnchorContext,
): { kind: MarkKind; box: Box } | null {
  if (anchor.kind === "element") {
    const element = context.element(anchor.elementId);
    return element
      ? { kind: markKindOf(element.shape), box: element.box }
      : null;
  }
  if (anchor.kind === "rect") {
    return context.sheet
      ? { kind: "frame", box: fractionsToSheetRect(anchor, context.sheet) }
      : null;
  }
  // DG-208: a document's anchors are drawn by the document surface, never on a canvas.
  if (anchor.kind !== "story") return null;
  if (context.storyIndex !== anchor.stepIndex) return null;
  const step = context.storySteps[anchor.stepIndex];
  if (!step) return null;
  const elements = [...step.nodeIds, ...step.edgeIds].flatMap((id) => {
    const element = context.element(id);
    return element ? [element] : [];
  });
  if (elements.length === 1) {
    const [only] = elements;
    return { kind: markKindOf(only!.shape), box: only!.box };
  }
  const area =
    unionBox(elements.map((element) => element.box)) ?? context.sheet;
  return area ? { kind: "frame", box: area } : null;
}

/** Every drawable thread's target, in screen pixels of the canvas. */
export function screenTargets(
  threads: readonly MarkThread[],
  context: AnchorContext,
  transform: Transform,
): MarkTarget[] {
  return threads.flatMap((thread) => {
    const target = resolveAnchor(thread.anchor, context);
    return target
      ? [
          {
            thread,
            kind: target.kind,
            box: sheetToScreen(target.box, transform),
          },
        ]
      : [];
  });
}

/**
 * The visual lens draws capability boxes, lanes and aggregated flows, not the technical
 * elements an anchor names; this maps an authored id to what stands for it there: the lane or
 * boundary box of a zone (else the boxes of everything inside it), the box holding a node, the
 * aggregated flow carrying a flow (else the box a flow internal to one capability sits in).
 */
export function visualElementResolver(
  lens: VisualLens,
  parents: ReadonlyMap<string, string | undefined>,
  zoneIds: ReadonlySet<string>,
): ElementResolver {
  const boxOfMember = new Map<string, string>();
  for (const box of lens.boxes)
    for (const member of box.members) boxOfMember.set(member.id, box.id);
  const within = (id: string, zone: string) => {
    const seen = new Set<string>();
    for (let at = parents.get(id); at && !seen.has(at); at = parents.get(at)) {
      if (at === zone) return true;
      seen.add(at);
    }
    return false;
  };
  return (elementId) => {
    const lane = lens.lanes.find((item) => item.of?.includes(elementId));
    if (lane) return { nodeIds: [`lane:${lane.id}`], edgeIds: [], zone: true };
    const boundary = lens.boxes.find((box) => box.boundaryOf === elementId);
    if (boundary) return { nodeIds: [boundary.id], edgeIds: [], zone: true };
    if (zoneIds.has(elementId)) {
      const inside = lens.boxes.filter((box) =>
        box.members.some((member) => within(member.id, elementId)),
      );
      return inside.length
        ? { nodeIds: inside.map((box) => box.id), edgeIds: [], zone: true }
        : undefined;
    }
    const box = boxOfMember.get(elementId);
    if (box) return { nodeIds: [box], edgeIds: [] };
    const flow = lens.flows.find(
      (item) =>
        item.id === elementId ||
        item.sourceFlowIds?.includes(elementId) ||
        item.relationships?.some(
          (relationship) => relationship.id === elementId,
        ),
    );
    if (flow) return { nodeIds: [], edgeIds: [flow.id] };
    const internal = lens.relationships?.find((item) => item.id === elementId);
    const holder = internal && boxOfMember.get(internal.from);
    return holder ? { nodeIds: [holder], edgeIds: [] } : undefined;
  };
}

/** A node's box in sheet coordinates, from React Flow's internal node. */
type InternalLookup = ReactFlowState["nodeLookup"];
function nodeBox(lookup: InternalLookup, id: string): Box | undefined {
  const node = lookup.get(id);
  if (!node || node.hidden) return undefined;
  const width = node.measured.width ?? node.width ?? 0;
  const height = node.measured.height ?? node.height ?? 0;
  if (!width || !height) return undefined;
  const { x, y } = node.internals.positionAbsolute;
  return { x, y, width, height };
}

const isZoneNode = (node: Node | undefined) =>
  node !== undefined &&
  (nodeKind(node.type) === "zone" || node.type === VISUAL_LANE_TYPE);

/** A flow's label box, or the middle of its line, read from the drawn canvas. */
function edgeGeometry(
  domNode: HTMLElement | null,
  id: string,
  transform: Transform,
): ElementGeometry | undefined {
  if (!domNode) return undefined;
  const escaped = CSS.escape(id);
  const label = domNode.querySelector(`[data-edge-id="${escaped}"]`);
  const frame = domNode.getBoundingClientRect();
  if (label) {
    const rect = label.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const start = screenToSheet(
        { x: rect.left - frame.left, y: rect.top - frame.top },
        transform,
      );
      return {
        shape: "flow-label",
        box: {
          ...start,
          width: rect.width / transform[2],
          height: rect.height / transform[2],
        },
      };
    }
  }
  const path = domNode.querySelector<SVGPathElement>(
    `.react-flow__edge[data-id="${escaped}"] path`,
  );
  if (!path || typeof path.getTotalLength !== "function") return undefined;
  // The edge layer is inside the viewport element, so its path is in sheet coordinates.
  const middle = path.getPointAtLength(path.getTotalLength() / 2);
  return {
    shape: "flow",
    box: { x: middle.x, y: middle.y, width: 0, height: 0 },
  };
}

const selectTransform = (s: ReactFlowState) => s.transform;
const selectDom = (s: ReactFlowState) => s.domNode;
const selectLookup = (s: ReactFlowState) => s.nodeLookup;

/**
 * The marks' targets on the React Flow canvas this is mounted in, and the drawing's extent (for
 * the chip gutters), in screen pixels of that canvas. Element geometry (sheet coordinates) is measured after each layout change; the
 * projection follows every pan and zoom.
 */
export function useAnchorGeometry(
  threads: readonly MarkThread[],
  resolve?: ElementResolver,
): { targets: MarkTarget[]; sheet: Box | null } {
  const transform = useStore(selectTransform);
  const domNode = useStore(selectDom);
  const lookup = useStore(selectLookup);
  const store = useStoreApi();
  const nodes = useNodes();
  const edges = useEdges();
  const storyIndex = useStory((s) => s.index);
  const storySteps = useStory((s) => s.story.steps);
  const [measured, setMeasured] = useState<{
    elements: Map<string, ElementGeometry | undefined>;
    sheet: Box | null;
  }>({ elements: new Map(), sheet: null });

  const wanted = useMemo(() => {
    const ids = new Set<string>();
    for (const thread of threads) {
      if (thread.anchor.kind === "element") ids.add(thread.anchor.elementId);
      if (thread.anchor.kind === "story") {
        const step = storySteps[thread.anchor.stepIndex];
        for (const id of [...(step?.nodeIds ?? []), ...(step?.edgeIds ?? [])])
          ids.add(id);
      }
    }
    return [...ids].sort();
  }, [threads, storySteps]);

  // Sheet geometry depends on the layout, not on the pan: measured once per layout change, a
  // frame later as well, for flow labels that the edge label layer places after the nodes.
  useLayoutEffect(() => {
    const measure = () => {
      // The transform only places flow labels (measured on screen) in sheet coordinates.
      const current = store.getState().transform;
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const elements = new Map<string, ElementGeometry | undefined>();
      for (const id of wanted) {
        const ids: ElementIds | undefined = resolve
          ? resolve(id)
          : (() => {
              const visible = visibleStoryTarget(id, nodes);
              if (visible) return { nodeIds: [visible.id], edgeIds: [] };
              return edges.some((edge) => edge.id === id)
                ? { nodeIds: [], edgeIds: [id] }
                : undefined;
            })();
        if (!ids) {
          elements.set(id, undefined);
          continue;
        }
        if (ids.nodeIds.length) {
          const box = unionBox(
            ids.nodeIds.flatMap((nodeId) => nodeBox(lookup, nodeId) ?? []),
          );
          const zone =
            ids.zone === true ||
            (ids.nodeIds.length === 1 && isZoneNode(byId.get(ids.nodeIds[0]!)));
          elements.set(
            id,
            box ? { shape: zone ? "zone" : "node", box } : undefined,
          );
          continue;
        }
        elements.set(id, edgeGeometry(domNode, ids.edgeIds[0]!, current));
      }
      const sheet =
        unionBox(
          nodes.flatMap((node) =>
            node.hidden ? [] : (nodeBox(lookup, node.id) ?? []),
          ),
        ) ?? null;
      setMeasured({ elements, sheet });
    };
    measure();
    const frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [wanted, nodes, edges, lookup, domNode, resolve, store]);

  return useMemo(
    () => ({
      targets: screenTargets(
        threads,
        {
          element: (id) => measured.elements.get(id),
          sheet: measured.sheet,
          storyIndex,
          storySteps,
        },
        transform,
      ),
      sheet: measured.sheet ? sheetToScreen(measured.sheet, transform) : null,
    }),
    [threads, measured, storyIndex, storySteps, transform],
  );
}
