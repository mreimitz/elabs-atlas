/**
 * DG-93 D3 — the visual lens's flow corridors: the measurements `build-visual-graph.ts`'s router
 * (`routedPath`) reads, and the `VisualLayout` it routes over. Moved out of the retired
 * `lane-layout.ts`; the rects themselves now come from the `lane-grid` family
 * (`lens-lane-grid.ts`), which pins its lane gaps to the corridor widths computed here. Pure,
 * React-free and deterministic.
 */
import type { BudgetLabelData } from "../edges/label-budget";
import { visualLabelRunWidth } from "./visual-label-mode";
import { visualProtocols, visualProtocolLabelWidth } from "./visual-protocols";
import type { VisualBox, VisualLane, VisualLens } from "./visual-model";

/** Height of a lane's header band (lane-grid `headerHeight`). */
export const LANE_HEADER_HEIGHT = 44;
/** The narrowest flow corridor between two lanes, and the control-plane band's box spacing. */
export const LANE_GAP = 64;
/** One reserved channel row per skip-lane flow, under the lane headers. */
export const ROUTE_ROW_HEIGHT = 24;

/** Room a flow's label needs in the corridor it is labelled in. */
export function flowGutter(
  label?: string,
  process?: string,
  mode?: BudgetLabelData,
): number {
  return Math.max(
    LANE_GAP,
    Math.min(192, visualLabelRunWidth(label, process, mode)) + 32,
  );
}

/** Space between the control-plane band and the data lanes: one corridor row per control flow. */
export function controlPlaneGap(lens: VisualLens): number {
  if (lens.composition === "process") return 0;
  const controls = new Set(
    lens.boxes.filter((box) => box.controlPlane).map((box) => box.id),
  );
  const count = lens.flows.filter(
    (flow) => controls.has(flow.from) || controls.has(flow.to),
  ).length;
  return Math.max(LANE_GAP, (count + 1) * 28 + 16);
}

/** Data flows that skip at least one lane; each runs along its own channel row. */
export function skipLaneFlowIds(lens: VisualLens): string[] {
  const columns = new Map(lens.lanes.map((lane, index) => [lane.id, index]));
  const boxes = new Map(lens.boxes.map((box) => [box.id, box]));
  return lens.flows
    .filter((flow) => {
      const from = boxes.get(flow.from);
      const to = boxes.get(flow.to);
      return (
        !from?.controlPlane &&
        !to?.controlPlane &&
        Math.abs(
          (columns.get(from?.lane ?? "") ?? 0) -
            (columns.get(to?.lane ?? "") ?? 0),
        ) > 1
      );
    })
    .map((flow) => flow.id)
    .sort();
}

/** Physical corridors are shared by adjacent, skipping, same-lane and control routes.
 * A lane-pair index is insufficient: several different pairs can use the same corridor. */
export function visualGutterTracks(lens: VisualLens) {
  const controls = new Set(
    lens.boxes
      .filter((box) => box.controlPlane && lens.composition !== "process")
      .map((box) => box.id),
  );
  const dataLanes = lens.lanes.filter((lane) =>
    lens.boxes.some((box) => box.lane === lane.id && !controls.has(box.id)),
  );
  const columns = new Map(dataLanes.map((lane, index) => [lane.id, index]));
  const boxes = new Map(lens.boxes.map((box) => [box.id, box]));
  const uses = new Map<
    string,
    {
      source?: string;
      target?: string;
      control?: string;
      approachLeft: boolean;
    }
  >();
  const tracks = new Map<string, string[]>();
  for (const flow of lens.flows) {
    const from = boxes.get(flow.from),
      to = boxes.get(flow.to);
    if (!from || !to) continue;
    const a = columns.get(from.lane),
      b = columns.get(to.lane);
    const fromControl = controls.has(from.id),
      toControl = controls.has(to.id);
    let use: {
      source?: string;
      target?: string;
      control?: string;
      approachLeft: boolean;
    } = {
      approachLeft: false,
    };
    if (fromControl !== toControl) {
      const index = (fromControl ? b : a) ?? 0;
      use = {
        control: dataLanes[index > 0 ? index - 1 : index]?.id,
        approachLeft: index > 0,
      };
    } else if (!fromControl && a !== undefined && b !== undefined) {
      use = {
        source: dataLanes[a <= b ? a : a - 1]?.id,
        target: dataLanes[a < b ? b - 1 : b]?.id,
        approachLeft: false,
      };
    }
    uses.set(flow.id, use);
    for (const corridor of new Set(
      [use.source, use.target, use.control].filter(
        (id): id is string => id !== undefined,
      ),
    ))
      tracks.set(corridor, [...(tracks.get(corridor) ?? []), flow.id]);
  }
  for (const ids of tracks.values()) ids.sort();
  return { dataLanes, uses, tracks };
}

/**
 * The free corridor after each data lane, sized for the labels of the flows routed through it
 * plus one 8 px track per flow; independent of unrelated labels. `lens-lane-grid.ts` pins the
 * lane gaps (and the trailing corridor, when a route uses it) to these widths.
 */
export function laneGutters(lens: VisualLens): Record<string, number> {
  const { dataLanes, tracks } = visualGutterTracks(lens);
  const flowById = new Map(lens.flows.map((flow) => [flow.id, flow]));
  return Object.fromEntries(
    dataLanes.map((lane) => {
      const ids = tracks.get(lane.id) ?? [];
      const labelRoom = Math.max(
        LANE_GAP,
        ...ids.map((id) => {
          const flow = flowById.get(id)!;
          const protocols = visualProtocols(flow);
          return protocols.length
            ? Math.max(
                LANE_GAP,
                visualProtocolLabelWidth(
                  flow.label,
                  flow.process,
                  protocols,
                  flow,
                ) + 32,
              )
            : flowGutter(flow.label, flow.process, flow);
        }),
      );
      return [lane.id, labelRoom + ids.length * 8];
    }),
  );
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface LaidOutLane {
  lane: VisualLane;
  rect: Rect;
}
export interface LaidOutBox {
  box: VisualBox;
  rect: Rect;
}
/** What the router and the renderers read: absolute lane and box rects plus the corridors. */
export interface VisualLayout {
  /** The control-plane band (id `@control-plane`) first when present, then the data lanes. */
  lanes: LaidOutLane[];
  /** Data boxes lane by lane, top to bottom, then the control-plane boxes left to right. */
  boxes: LaidOutBox[];
  bounds: Rect;
  /** The data-plane corridor begins after an optional control-plane band. */
  dataTop: number;
  /** Free corridor after each data lane, independent of unrelated labels. */
  gutters: Record<string, number>;
}
