/**
 * DG-121 — region roles (RS-09 section 4.1): a pure pre-pass over a `LaneGridDocument` that
 * turns a region's `role` into the weights, justification, slots and gutters an author would
 * otherwise write by hand. It runs inside `planLaneGrid`, before `layoutLaneGrid`.
 *
 * Default-only: a written `weight`, `justify`, `slot`, `direction`, `alignSelf`, `alignSlots`
 * or pinned `gaps` entry always wins. A document with no `role` anywhere is returned unchanged
 * (the same object), so it lays out exactly as before.
 *
 * | role                    | defaults written (only where the field is absent)                     |
 * | ----------------------- | --------------------------------------------------------------------- |
 * | `layer`                 | `direction: row`; `alignSelf: stretch` in a vertical parent that does |
 * |                         | not stretch; tile children spread: two `justify: between`, three or   |
 * |                         | more cells (a `span: k` tile counts k) `weight: 1` each (equal cells, |
 * |                         | unless `justify` is written)                                          |
 * | `platform`/`foundation` | as `layer`                                                            |
 * | `pillar`                | `direction: column`; `weight: 1` in a horizontal flex parent; sibling |
 * |                         | pillars with the same tile count get `slot` 0..n-1 on their tiles and |
 * |                         | the parent `alignSlots: true`                                         |
 * | `aside`                 | `direction: column`; `weight: 0` in a horizontal flex parent          |
 * | `hub`                   | nothing (as today)                                                    |
 *
 * Consecutive layer-like siblings (`layer`, `platform`, `foundation`) in a vertical parent get
 * one gutter height (`equalGapsAmong` on the parent), so arrows between layers and their
 * label chips line up. Each default is returned per region id as a trace entry
 * (`<field>.role`), which `planLaneGrid` merges into the plan trace.
 *
 * Pure: no DOM, no React.
 */
import type { LayoutPlanEntry } from "../layout-plan";
import {
  LANE_GRID_REGION_DEFAULTS,
  type LaneGridChild,
  type LaneGridDirection,
  type LaneGridDocument,
  type LaneGridRegion,
  type LaneGridRegionRole,
} from "./lane-grid-model";

/**
 * Region id → field → the trace entry for a default the role pass wrote. Fields are the
 * region's own (`direction`, `justify`, `weight`, `alignSelf`, `alignSlots`, `equalGapsAmong`)
 * plus `cells` and `slots` for defaults written on its tile children.
 */
export type LaneGridRoleDefaults = Map<string, Map<string, LayoutPlanEntry>>;

export interface LaneGridRolePlan {
  document: LaneGridDocument;
  defaults: LaneGridRoleDefaults;
}

const LAYER_LIKE: ReadonlySet<LaneGridRegionRole> = new Set([
  "layer",
  "platform",
  "foundation",
]);

const directionOf = (region: LaneGridRegion): LaneGridDirection =>
  region.type === "grid"
    ? "row"
    : (region.direction ?? LANE_GRID_REGION_DEFAULTS[region.type].direction);

const isFlex = (region: LaneGridRegion) =>
  region.type !== "grid" &&
  !(region.type === "hub" && region.children.length >= 3);

const hasRole = (region: LaneGridRegion): boolean =>
  region.role !== undefined ||
  region.children.some((child) => child.item === "region" && hasRole(child));

const tilesOf = (region: LaneGridRegion) =>
  region.children.filter((child) => child.item === "tile");

/** Apply the role defaults to a document; see the file header. */
export function applyLaneGridRoles(
  document: LaneGridDocument,
): LaneGridRolePlan {
  const defaults: LaneGridRoleDefaults = new Map();
  if (!hasRole(document.root)) return { document, defaults };
  const note = (id: string, field: string, detail: string) => {
    const fields = defaults.get(id) ?? new Map<string, LayoutPlanEntry>();
    fields.set(field, { rule: `${field}.role`, detail });
    defaults.set(id, fields);
  };

  const visit = (
    input: LaneGridRegion,
    parent: LaneGridRegion | undefined,
  ): LaneGridRegion => {
    let region: LaneGridRegion = { ...input };
    const role = region.role;
    const parentRow =
      parent !== undefined && isFlex(parent) && directionOf(parent) === "row";
    const parentColumn =
      parent !== undefined &&
      isFlex(parent) &&
      directionOf(parent) === "column";

    if (role && LAYER_LIKE.has(role)) {
      if (
        region.direction === undefined &&
        region.type !== "grid" &&
        directionOf(region) !== "row"
      ) {
        region.direction = "row";
        note(
          region.id,
          "direction",
          `direction row from role ${role}: a ${role} is a horizontal tier.`,
        );
      }
      const parentAlign =
        parent?.align ??
        (parent ? LANE_GRID_REGION_DEFAULTS[parent.type].align : "stretch");
      if (
        parentColumn &&
        region.alignSelf === undefined &&
        parentAlign !== "stretch"
      ) {
        region.alignSelf = "stretch";
        note(
          region.id,
          "alignSelf",
          `alignSelf stretch from role ${role}: a ${role} takes the full width.`,
        );
      }
      const tiles = tilesOf(region);
      const allTiles =
        region.children.length > 1 && tiles.length === region.children.length;
      if (allTiles && isFlex(region) && region.justify === undefined) {
        // Cells, not tiles: a tile with `span: k` takes k of them (DG-121 121-B).
        const cells = tiles.reduce(
          (n, tile) =>
            n +
            (Number.isFinite(tile.span)
              ? Math.max(1, Math.floor(tile.span!))
              : 1),
          0,
        );
        if (tiles.length === 2 && cells === 2) {
          region.justify = "between";
          note(
            region.id,
            "justify",
            `justify between from role ${role}: its two tiles spread to both ends.`,
          );
        } else {
          const unweighted = tiles.filter((tile) => tile.weight === undefined);
          if (unweighted.length) {
            region.children = region.children.map((child) =>
              child.weight === undefined ? { ...child, weight: 1 } : child,
            );
            note(
              region.id,
              "cells",
              `weight 1 on ${unweighted.length === tiles.length ? `all ${tiles.length}` : `${unweighted.length} of ${tiles.length}`} tiles from role ${role}: equal cells across the ${role}.`,
            );
          }
        }
      }
    }

    if (role === "pillar" || role === "aside") {
      if (
        region.direction === undefined &&
        region.type !== "grid" &&
        directionOf(region) !== "column"
      ) {
        region.direction = "column";
        note(
          region.id,
          "direction",
          `direction column from role ${role}: a ${role} is a vertical column.`,
        );
      }
      if (parentRow && region.weight === undefined) {
        region.weight = role === "pillar" ? 1 : 0;
        note(
          region.id,
          "weight",
          role === "pillar"
            ? "weight 1 from role pillar: pillars in a row share its width equally."
            : "weight 0 from role aside: a narrow column as wide as its content.",
        );
      }
    }

    // Children first get their own role defaults; then the sibling rules that span them.
    let children: LaneGridChild[] = region.children.map((child) =>
      child.item === "region" ? visit(child, region) : child,
    );

    // Aligned slot rows: sibling pillars with the same tile count (two or more of them).
    if (isFlex(region) && directionOf(region) === "row") {
      const byCount = new Map<number, number[]>();
      children.forEach((child, i) => {
        if (
          child.item !== "region" ||
          child.role !== "pillar" ||
          directionOf(child) !== "column" ||
          child.children.some((inner) => inner.slot !== undefined)
        )
          return;
        const count = tilesOf(child).length;
        if (count) byCount.set(count, [...(byCount.get(count) ?? []), i]);
      });
      const aligned = [...byCount.entries()].filter(([, at]) => at.length > 1);
      if (aligned.length && region.alignSlots === undefined) {
        children = children.map((child, i) => {
          if (
            child.item !== "region" ||
            !aligned.some(([, at]) => at.includes(i))
          )
            return child;
          let slot = 0;
          note(
            child.id,
            "slots",
            `slot 0..${tilesOf(child).length - 1} on its tiles from role pillar: its tile rows line up with sibling pillars of the same length.`,
          );
          return {
            ...child,
            children: child.children.map((inner) =>
              inner.item === "tile" ? { ...inner, slot: slot++ } : inner,
            ),
          };
        });
        region.alignSlots = true;
        note(
          region.id,
          "alignSlots",
          "alignSlots true from role pillar: slot rows line up across its pillars.",
        );
      }
    }

    // Equal layer gutters: consecutive layer-like siblings in a vertical parent.
    if (
      isFlex(region) &&
      directionOf(region) === "column" &&
      region.equalGapsAmong === undefined
    ) {
      const layerLike = (child: LaneGridChild | undefined) =>
        child?.item === "region" &&
        child.role !== undefined &&
        LAYER_LIKE.has(child.role);
      const ids = new Set<string>();
      let pairs = 0;
      children.forEach((child, i) => {
        if (i > 0 && layerLike(children[i - 1]) && layerLike(child)) {
          if (region.gaps?.[i - 1] !== undefined) return;
          ids.add(children[i - 1]!.id).add(child.id);
          pairs += 1;
        }
      });
      if (pairs > 1) {
        region.equalGapsAmong = [...ids];
        note(
          region.id,
          "equalGapsAmong",
          `${pairs} gaps between consecutive layers share one height, the largest any of them needs: layer arrow chips line up.`,
        );
      }
    }

    region = { ...region, children };
    return region;
  };

  return {
    document: { ...document, root: visit(document.root, undefined) },
    defaults,
  };
}
