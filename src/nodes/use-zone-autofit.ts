import { useEffect, useRef } from "react";
import { getNodesBounds, type Node } from "@xyflow/react";
import { zoneHeaderMinWidth } from "../layout/zone-header-width";
import {
  ZONE_HEADER_HEIGHT,
  ZONE_MIN_HEIGHT,
  ZONE_PADDING,
  isZoneNode,
} from "./zone-data";

/** Sub-pixel noise (ELK floats, measured sizes) is not a change. */
const EPSILON = 0.5;

type Size = { width: number; height: number };

/** One zone's floor: the least extent the auto-fit keeps along one axis (or both). */
export type ZoneFloor = { width?: number; height?: number };

/**
 * Zone id → the least size the auto-fit keeps, besides the header width: the extent the auto
 * layout gave a peer band (`DiagramLayoutResult.zoneFloors`, layout-from-spec.ts). Empty for a
 * manual layout and for every family but `layered`.
 *
 * DG-118: a floor is only true for the layout run that produced it. `run` names that run (a
 * key of the inputs that decide the bands: the direction and every node's id, parent, type and
 * written zone direction, folded or not; `floorRun`), and `bands` records, per zone, the ids
 * of the band it was sized with (itself included). A map without them (built by hand) is one
 * anonymous run whose floors are bands of one.
 */
export interface ZoneFloors extends ReadonlyMap<string, ZoneFloor> {
  readonly run?: string;
  readonly bands?: ReadonlyMap<string, readonly string[]>;
}
const NO_FLOORS: ZoneFloors = new Map();

/** A floor map that carries the run that produced it and each floor's band members. */
export function zoneFloorsOf(
  entries: Iterable<readonly [string, ZoneFloor]>,
  run: string,
  bands: ReadonlyMap<string, readonly string[]>,
): ZoneFloors {
  return Object.assign(new Map(entries), { run, bands });
}

/**
 * The run key of a layout over `nodes` (all of them, hidden ones included) in `direction`. A
 * fold on the canvas or in the text keeps it (`collapseGroup` hides and collapses, it neither
 * adds nor removes nodes); an edit that adds, removes or moves a node, retypes it, or changes a
 * written zone direction, and a direction change, give another. Hashed (FNV-1a) to stay short.
 */
export function floorRun(nodes: readonly Node[], direction: string): string {
  const text = [
    direction,
    ...nodes
      .map((node) =>
        [
          node.id,
          node.parentId ?? "",
          node.type ?? "",
          isZoneNode(node)
            ? (node.data.direction ?? "") + (node.data.flow ?? "")
            : "",
        ].join(":"),
      )
      .sort(),
  ].join("|");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${direction}:${nodes.length}:${hash.toString(16)}`;
}

/**
 * Whether the band that gave zone `id` its floor still stands in `nodes`: every member is
 * there, and the members are shown alike (none hidden, or all hidden together inside a folded
 * parent, which brings them back as one). A member deleted by an edit, or hidden while the
 * others are not, means the band is gone and so is the floor.
 */
function bandHolds(
  floors: ZoneFloors,
  id: string,
  byId: ReadonlyMap<string, Node>,
): boolean {
  const members = (floors.bands?.get(id) ?? [id]).map((m) => byId.get(m));
  if (members.some((member) => member === undefined)) return false;
  const hidden = members.filter((member) => member!.hidden).length;
  return hidden === 0 || hidden === members.length;
}

/**
 * `floors` plus each `previous` floor of a zone that is folded away in `nodes` (collapsed, or
 * hidden inside a collapsed ancestor), but only when `previous` comes from the same run as
 * `floors` (`ZoneFloors.run`) and that zone's band still stands (`bandHolds`). flow's unfold
 * restores such a zone at the band size it had before the fold (`collapseGroup`'s snapshot),
 * before the next layout runs; without its floor the auto-fit would shrink it in between.
 * Every other previous floor is dropped (DG-118): one from another run, one of a zone shown
 * again, one whose band lost a member. The next layout's floors replace the kept ones.
 */
export function keepFloors(
  floors: ZoneFloors,
  previous: ZoneFloors,
  nodes: readonly Node[],
): ZoneFloors {
  if (previous.size === 0 || previous.run !== floors.run) return floors;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const kept = [...previous].filter(([id]) => {
    const node = byId.get(id);
    return (
      node !== undefined &&
      isZoneNode(node) &&
      (node.hidden || node.data.collapsed) &&
      !floors.has(id) &&
      bandHolds(previous, id, byId)
    );
  });
  if (kept.length === 0) return floors;
  const bands = new Map(floors.bands);
  for (const [id] of kept) {
    const band = previous.bands?.get(id);
    if (band) bands.set(id, band);
  }
  return Object.assign(new Map([...floors, ...kept]), {
    run: floors.run,
    bands,
  });
}

/**
 * A node's box size for fitting. A zone's own `width`/`height` is the truth the moment
 * this pass writes it (its `measured` lags one render behind); a leaf's `measured` is
 * what React Flow actually drew.
 */
function sizeOf(node: Node): Size {
  if (isZoneNode(node)) {
    return {
      width: node.width ?? node.measured?.width ?? 0,
      height: node.height ?? node.measured?.height ?? 0,
    };
  }
  return {
    width: node.measured?.width ?? node.width ?? 0,
    height: node.measured?.height ?? node.height ?? 0,
  };
}

type BoundsLookup = NonNullable<
  Parameters<typeof getNodesBounds>[1]
>["nodeLookup"];

/** Bounds of sibling nodes in their shared parent's coordinates. */
function childBounds(kids: Node[]) {
  // P4: library gap — `getNodesBounds` warns in development unless it is given a
  // `nodeLookup`, even for siblings of one parent, where relative positions are exactly
  // what a fit needs. A lookup of PLAIN nodes (no `internals`) makes it read `position`
  // (parent-relative) and stays quiet. DG-06-zone-primitives.md, "Auto-fit".
  const nodeLookup = new Map(
    kids.map((kid) => [kid.id, { ...kid, measured: sizeOf(kid) }]),
  ) as unknown as BoundsLookup;
  return getNodesBounds(
    kids.map((kid) => kid.id),
    { nodeLookup },
  );
}

function depthOf(node: Node, byId: Map<string, Node>): number {
  let depth = 0;
  const seen = new Set<string>();
  let parentId = node.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    depth += 1;
    parentId = byId.get(parentId)?.parentId;
  }
  return depth;
}

/**
 * Wrap every auto-sized zone around its visible children — a pure transform that returns
 * the SAME array when nothing changes (the loop guard: a no-op `setNodes` bails out).
 * A zone is at least as wide as its header needs (`zoneHeaderMinWidth`), and at least as
 * large as its entry in `floors` (a peer band's extent from the auto layout) while that band
 * still stands in `nodes` (`bandHolds`); a floor whose band lost a member is ignored.
 *
 * Zones are processed deepest first, so a parent sees its child zones' new sizes. For each
 * zone: `bounds` = its children's box; the zone grows or shrinks so the box sits `padding`
 * in from the right and bottom; if a child crossed the left edge (`bounds.x < padding`) or
 * rose into the header band (`bounds.y < header + padding`), the zone moves by that
 * deficit and every child moves by the opposite amount, so nothing jumps on screen.
 * Skipped: `data.sizing === "manual"`, `data.collapsed`, hidden zones, empty zones.
 */
export function fitZones(
  nodes: Node[],
  padding = ZONE_PADDING,
  header = ZONE_HEADER_HEIGHT,
  floors: ZoneFloors = NO_FLOORS,
): Node[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childIds = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parentId || node.hidden) continue;
    const list = childIds.get(node.parentId);
    if (list) list.push(node.id);
    else childIds.set(node.parentId, [node.id]);
  }

  const zones = nodes
    .filter(isZoneNode)
    .sort((a, b) => depthOf(b, byId) - depthOf(a, byId));
  const next = new Map<string, Node>();
  const current = (id: string): Node => next.get(id) ?? byId.get(id)!;

  for (const zoneNode of zones) {
    const zone = current(zoneNode.id);
    if (!isZoneNode(zone) || zone.hidden) continue;
    if (zone.data.collapsed || zone.data.sizing === "manual") continue;
    const kids = (childIds.get(zone.id) ?? []).map(current);
    if (kids.length === 0) continue;

    const bounds = childBounds(kids);
    const dx = Math.min(0, bounds.x - padding);
    const dy = Math.min(0, bounds.y - (header + padding));
    // Wave-2 review M5: never narrower than the header needs (the same minimum ELK got), so
    // the owner word and the title stay whole; `ZONE_MIN_WIDTH` is its floor.
    const headerWidth = zoneHeaderMinWidth({
      data: zone.data,
      collapsed: false,
    });
    // DG-118: a floor counts only while its band stands in `nodes` (a member hidden or deleted
    // since the layout makes it stale), so the zone is max(header, content, current floor).
    const floor = bandHolds(floors, zone.id, byId)
      ? floors.get(zone.id)
      : undefined;
    const width = Math.max(
      headerWidth,
      floor?.width ?? 0,
      bounds.x - dx + bounds.width + padding,
    );
    const height = Math.max(
      ZONE_MIN_HEIGHT,
      floor?.height ?? 0,
      bounds.y - dy + bounds.height + padding,
    );
    const was = sizeOf(zone);
    const moved = dx < -EPSILON || dy < -EPSILON;
    const resized =
      Math.abs(width - was.width) > EPSILON ||
      Math.abs(height - was.height) > EPSILON;
    if (!moved && !resized) continue;

    next.set(zone.id, {
      ...zone,
      position: moved
        ? { x: zone.position.x + dx, y: zone.position.y + dy }
        : zone.position,
      width,
      height,
    });
    if (moved) {
      for (const kid of kids) {
        next.set(kid.id, {
          ...kid,
          position: { x: kid.position.x - dx, y: kid.position.y - dy },
        });
      }
    }
  }

  if (next.size === 0) return nodes;
  return nodes.map((node) => next.get(node.id) ?? node);
}

/** What a fit depends on — selection, data text and z-order changes do not refit. */
function geometryKey(nodes: Node[]): string {
  return nodes
    .map((node) => {
      const { width, height } = sizeOf(node);
      const zone = isZoneNode(node) ? node.data : undefined;
      return [
        node.id,
        node.parentId ?? "",
        Math.round(node.position.x),
        Math.round(node.position.y),
        Math.round(width),
        Math.round(height),
        node.hidden ? 1 : 0,
        zone?.collapsed ? 1 : 0,
        zone?.sizing ?? "",
      ].join(":");
    })
    .join("|");
}

/** The floors as one comparable string: a new layout's floors refit even at equal geometry. */
function floorsKey(floors: ZoneFloors): string {
  return [...floors]
    .map(([id, { width, height }]) =>
      [id, Math.round(width ?? 0), Math.round(height ?? 0)].join(":"),
    )
    .join("|");
}

/**
 * DG-06 — keep zones wrapped around their children. Runs after every `nodes` change
 * whose geometry changed (a hash of positions, sizes, parents, collapse and sizing), or
 * whose `floors` changed (the peer bands of the auto layout that placed them, `fitZones`), and
 * holds still while anything is being dragged or resized, so a zone grows on DROP rather
 * than chasing the pointer. Children must not carry `extent: "parent"` — React Flow would
 * clamp the drag at the zone's edge and there would be nothing to grow into.
 *
 * P4: library gap — React Flow never fits a parent to its children (`expandParent` only
 * grows the direct parent, only to the edge, with no header or padding and no shrink);
 * the plan's home for this is `useFlowGroups` (DG-06-zone-primitives.md, "Auto-fit").
 */
export function useZoneAutofit(
  nodes: Node[],
  setNodes: (updater: (nodes: Node[]) => Node[]) => void,
  padding = ZONE_PADDING,
  header = ZONE_HEADER_HEIGHT,
  enabled = true,
  floors: ZoneFloors = NO_FLOORS,
): void {
  const lastKey = useRef("");

  useEffect(() => {
    if (!enabled || nodes.some((node) => node.dragging || node.resizing))
      return;
    const key = `${geometryKey(nodes)}#${floorsKey(floors)}`;
    if (key === lastKey.current) return;
    lastKey.current = key;

    const fitted = fitZones(nodes, padding, header, floors);
    if (fitted === nodes) return;
    if (process.env.NODE_ENV !== "production") {
      const changed = fitted.filter(
        (node, i) => node !== nodes[i] && isZoneNode(node),
      );
      console.debug(
        `[DG-06] auto-fit: ${changed.map((node) => node.id).join(", ")}`,
      );
    }
    setNodes((latest) =>
      latest === nodes ? fitted : fitZones(latest, padding, header, floors),
    );
  }, [nodes, setNodes, padding, header, enabled, floors]);
}
