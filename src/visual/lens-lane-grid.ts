/**
 * DG-93 D3 — the visual lens on the `lane-grid` family. A derived `VisualLens` becomes a
 * lane-grid document (`lensLaneGridDocument`), `layoutLaneGrid` lays it out, and
 * `layoutVisualLens` reads the rects back into the `VisualLayout` that `build-visual-graph.ts`
 * (the lens router) and the renderers draw. The lens keeps its own router (`lens-routes.ts`): the
 * document pins the lane gaps to the router's corridor widths and passes only the skip-lane flows
 * as `channel` arrows (they reserve the channel rows); the engine's own arrows are not drawn.
 *
 * Mapping (owner decision 2026-10-04, D1 proof):
 * - root: an invisible `stack` (`LENS_ROOT_ID`) holding the control-plane `band` (if any) above
 *   the lanes, separated by the control corridor (`controlPlaneGap`);
 * - lanes: a `row` (`LENS_LANES_ID`) of `column`s, one per lane with data boxes, in lens order;
 *   the row's `gaps` are the lanes' corridors (`laneGutters`), plus a trailing corridor as right
 *   padding when a route uses it; `alignSlots: "global"` keeps authored slots in global rows
 *   across the lanes, as `docs/layout-composition.md` documents (an unused row stays reserved;
 *   a box without a slot pushes only its own lane);
 * - boxes: `card` tiles with their members as member rows (none for a summary box or a box whose
 *   only member repeats its title), an "Outside boundary" caption when unowned, process pills as
 *   `above` badges, the authored slot, and a `minHeight` for the side ports' room;
 * - region ids are `lane:<lane id>` (the drawn lane nodes' ids); tile ids are the box ids.
 *
 * Pure, React-free and deterministic. `lensLaneGridDocument` is the hook for "Promote lens to
 * marketecture diagram" (a later DG-93 deliverable): the same document, written as YAML.
 */
import {
  LANE_GRID_METRICS,
  layoutLaneGrid,
  type LaneGridArrow,
  type LaneGridDocument,
  type LaneGridLayout,
  type LaneGridRegion,
  type LaneGridTile,
} from "../layout/families/lane-grid";
import { visualProtocols, visualProtocolLabelWidth } from "./visual-protocols";
import { visualTextWidth } from "../layout/text-width";
import {
  LANE_GAP,
  LANE_HEADER_HEIGHT,
  ROUTE_ROW_HEIGHT,
  controlPlaneGap,
  laneGutters,
  skipLaneFlowIds,
  visualGutterTracks,
  type LaidOutBox,
  type LaidOutLane,
  type VisualLayout,
} from "./lens-routes";
import {
  OUTSIDE_BOUNDARY_CAPTION,
  type VisualBox,
  type VisualLens,
} from "./visual-model";

/** Lane padding around the boxes (lane-grid `padding`). */
export const LANE_PADDING = 16;
/** Vertical space between two boxes in a lane (lane-grid `gap`). */
export const BOX_GAP = 16;
/** A capability box is a lane-grid `card`: these are the card metrics the renderer follows. */
export const BOX_HEADER_HEIGHT = LANE_GRID_METRICS.CARD_HEADER_H;
export const BOX_MEMBER_ROW_HEIGHT = LANE_GRID_METRICS.CARD_MEMBER_H;
export const BOX_PADDING = LANE_GRID_METRICS.CARD_PAD;
export const BOX_MIN_HEIGHT = BOX_HEADER_HEIGHT + BOX_PADDING * 2;
/** A process-composition box may be narrower than a card's default minimum (192). */
const PROCESS_BOX_MIN_WIDTH = 168;
/** The caption an unowned box carries (one 24 px caption line on the card). */
const UNOWNED_CAPTION = OUTSIDE_BOUNDARY_CAPTION;

export const LENS_ROOT_ID = "lens:root";
export const LENS_LANES_ID = "lens:lanes";
/** The `VisualLayout` lane id of the control-plane band. */
export const CONTROL_PLANE_LANE = "@control-plane";
/** The lane-grid region id of a lens lane (also the drawn lane node's id). */
export const laneRegionId = (laneId: string) => `lane:${laneId}`;

/** A box lists no member rows when it is a summary or its only member repeats its title. */
function memberRowsShown(box: VisualBox): boolean {
  const sole =
    !box.aside &&
    box.members.length === 1 &&
    box.members[0]?.title === box.title;
  return !box.summary && !sole;
}

/**
 * A box's card height before port room: header, one row per listed member (at least one when
 * rows are shown at all), padding, and the unowned caption line.
 */
export function boxHeight(box: VisualBox): number {
  const rows = memberRowsShown(box) ? Math.max(1, box.members.length) : 0;
  return Math.max(
    BOX_MIN_HEIGHT,
    BOX_HEADER_HEIGHT +
      rows * BOX_MEMBER_ROW_HEIGHT +
      BOX_PADDING * 2 +
      (box.owner === "unowned" ? 24 : 0),
  );
}

/** The boxes drawn in the control-plane band (none in a process composition). */
function controlBoxes(lens: VisualLens): VisualBox[] {
  return lens.composition === "process"
    ? []
    : lens.boxes.filter((box) => box.controlPlane);
}

function card(lens: VisualLens, box: VisualBox, data: boolean): LaneGridTile {
  const rows = memberRowsShown(box);
  const incident = lens.flows.filter(
    (flow) => flow.from === box.id || flow.to === box.id,
  );
  // Side ports of a labelled data box are spread 32 px apart; the control plane uses bottom ports.
  const portRoom =
    data &&
    incident.some(
      (flow) => flow.label || flow.process || visualProtocols(flow).length,
    )
      ? 24 + (incident.length + 1) * 32
      : 0;
  // A box with rows to show but no members still keeps one (empty) member row.
  const emptyRow = rows && box.members.length === 0 ? boxHeight(box) : 0;
  const minHeight = Math.max(portRoom, emptyRow);
  return {
    item: "tile",
    id: box.id,
    size: "card",
    label: box.title,
    members: rows
      ? box.members.map((member) => ({
          id: member.id,
          label: member.title,
          ...(member.icon ? { icon: member.icon } : {}),
        }))
      : [],
    ...(box.owner === "unowned" ? { caption: UNOWNED_CAPTION } : {}),
    ...(box.processes?.length
      ? { badges: [...box.processes], badgePlacement: "above" as const }
      : {}),
    ...(data && box.slot !== undefined ? { slot: box.slot } : {}),
    ...(lens.composition === "process"
      ? { minWidth: PROCESS_BOX_MIN_WIDTH }
      : {}),
    ...(minHeight ? { minHeight } : {}),
  };
}

/** The lens as a lane-grid document (see the module comment for the mapping). */
export function lensLaneGridDocument(lens: VisualLens): LaneGridDocument {
  const controls = controlBoxes(lens);
  const controlIds = new Set(controls.map((box) => box.id));
  const isData = (box: VisualBox) => !controlIds.has(box.id);
  const { dataLanes, tracks } = visualGutterTracks(lens);
  const gutters = laneGutters(lens);
  const laneOf = new Map(dataLanes.map((lane, index) => [lane.id, index]));
  const placed = new Map(
    lens.boxes
      .filter((box) => isData(box) && laneOf.has(box.lane))
      .map((box) => [box.id, laneOf.get(box.lane)!]),
  );
  const skip = skipLaneFlowIds(lens);
  const flowById = new Map(lens.flows.map((flow) => [flow.id, flow]));
  // A skip-lane flow becomes a channel arrow when both ends are drawn in different lanes. The
  // lens reserves a channel row for every skip-lane flow, so the rest keep theirs as padding.
  const channels: LaneGridArrow[] = skip.flatMap((id) => {
    const flow = flowById.get(id)!;
    const from = placed.get(flow.from);
    const to = placed.get(flow.to);
    if (from === undefined || to === undefined || from === to) return [];
    const label = [flow.process, flow.label].filter(Boolean).join(": ");
    return [
      {
        id: flow.id,
        from: flow.from,
        to: flow.to,
        ...(label ? { label } : {}),
        route: "channel" as const,
      },
    ];
  });
  const orphanRows = (skip.length - channels.length) * ROUTE_ROW_HEIGHT;
  const last = dataLanes.at(-1);
  const columns: LaneGridRegion[] = dataLanes.map((lane) => ({
    item: "region",
    type: "column",
    id: laneRegionId(lane.id),
    title: lane.title,
    headerHeight: LANE_HEADER_HEIGHT,
    headerWidth: visualTextWidth(lane.title) + 32 + LANE_PADDING * 2,
    padding: orphanRows
      ? {
          top: LANE_PADDING + orphanRows,
          right: LANE_PADDING,
          bottom: LANE_PADDING,
          left: LANE_PADDING,
        }
      : LANE_PADDING,
    gap: BOX_GAP,
    minWidth: visualTextWidth(lane.title) + 32 + LANE_PADDING * 2,
    // Slotted boxes in slot order; unslotted ones count as slot 0, in lens order.
    children: lens.boxes
      .filter((box) => box.lane === lane.id && isData(box))
      .map((box, index) => ({ box, index }))
      .sort(
        (a, b) => (a.box.slot ?? 0) - (b.box.slot ?? 0) || a.index - b.index,
      )
      .map(({ box }) => card(lens, box, true)),
  }));
  const lanes: LaneGridRegion = {
    item: "region",
    type: "row",
    id: LENS_LANES_ID,
    gap: LANE_GAP,
    gaps: dataLanes.slice(0, -1).map((lane) => gutters[lane.id]!),
    // The trailing corridor exists only when a same-lane or control route uses it.
    padding: {
      right:
        last && (tracks.get(last.id)?.length ?? 0) > 0 ? gutters[last.id]! : 0,
    },
    alignSlots: "global",
    children: columns,
  };
  const titles = [
    ...new Set(
      controls
        .map((box) => lens.lanes.find((lane) => lane.id === box.lane)?.title)
        .filter((title): title is string => Boolean(title)),
    ),
  ];
  const band: LaneGridRegion[] = controls.length
    ? [
        {
          item: "region",
          type: "band",
          id: laneRegionId(CONTROL_PLANE_LANE),
          title: titles.length === 1 ? titles[0]! : "Control plane",
          headerHeight: LANE_HEADER_HEIGHT,
          padding: LANE_PADDING,
          gap: Math.max(
            LANE_GAP,
            ...lens.flows
              .filter(
                (flow) => controlIds.has(flow.from) && controlIds.has(flow.to),
              )
              .map((flow) => {
                const protocols = visualProtocols(flow);
                return protocols.length
                  ? visualProtocolLabelWidth(
                      flow.label,
                      flow.process,
                      protocols,
                      flow,
                    ) + 32
                  : LANE_GAP;
              }),
          ),
          align: "start",
          children: controls.map((box) => card(lens, box, false)),
        },
      ]
    : [];
  return {
    root: {
      item: "region",
      type: "stack",
      id: LENS_ROOT_ID,
      gap: controls.length ? controlPlaneGap(lens) : 0,
      children: [...band, lanes],
    },
    arrows: channels,
  };
}

/** The lane-grid layout of the lens's document. */
export function layoutLensLaneGrid(lens: VisualLens): LaneGridLayout {
  return layoutLaneGrid(lensLaneGridDocument(lens));
}

/**
 * The lens's `VisualLayout`, read from its lane-grid layout: lane rects from the columns (and the
 * band), box rects from the cards' frames, the data top from the lanes row, and the corridors
 * the document pinned.
 */
export function layoutVisualLens(lens: VisualLens): VisualLayout {
  const controls = controlBoxes(lens);
  const gutters = laneGutters(lens);
  const { dataLanes } = visualGutterTracks(lens);
  if (!dataLanes.length && !controls.length)
    return {
      lanes: [],
      boxes: [],
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      dataTop: 0,
      gutters,
    };
  const layout = layoutLensLaneGrid(lens);
  const regions = new Map(layout.regions.map((region) => [region.id, region]));
  const tilesOf = (parent: string) =>
    layout.tiles
      .filter((tile) => tile.parent === parent)
      .sort((a, b) => a.index - b.index);
  const boxOf = new Map(lens.boxes.map((box) => [box.id, box]));
  const rect = (r: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => ({
    x: r.x,
    y: r.y,
    width: r.width,
    height: r.height,
  });
  const lanes: LaidOutLane[] = [];
  const boxes: LaidOutBox[] = [];
  for (const lane of dataLanes) {
    const id = laneRegionId(lane.id);
    lanes.push({ lane, rect: rect(regions.get(id)!.rect) });
    for (const tile of tilesOf(id))
      boxes.push({ box: boxOf.get(tile.id)!, rect: rect(tile.rect) });
  }
  const band = regions.get(laneRegionId(CONTROL_PLANE_LANE));
  if (band) {
    lanes.unshift({
      lane: {
        id: CONTROL_PLANE_LANE,
        role: "vendor-cloud",
        title: band.title ?? "Control plane",
      },
      rect: rect(band.rect),
    });
    for (const tile of tilesOf(band.id))
      boxes.push({ box: boxOf.get(tile.id)!, rect: rect(tile.rect) });
  }
  return {
    lanes,
    boxes,
    bounds: rect(layout.bounds),
    dataTop: regions.get(LENS_LANES_ID)!.rect.y,
    gutters,
  };
}
