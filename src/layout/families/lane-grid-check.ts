/**
 * DG-93 D1 — geometry check for a laid-out `lane-grid` document (any `LaneGridLayout`, valid or
 * not). Empty result: nothing collides. Used by the unit tests, and meant for D2's 16:9 starter
 * proofs and D3's lens parity proofs, in the way `checkSequenceGeometry` serves `sequence`.
 */
import type {
  LaneGridLayout,
  LaneGridPoint,
  LaneGridRect,
} from "./lane-grid-model";
import { segmentCrosses } from "./lane-grid-layout";

export interface LaneGridGeometryIssue {
  code:
    | "duplicate-id"
    | "sibling-overlap"
    | "escapes-parent"
    | "label-overlap"
    | "arrow-crosses-tile"
    | "arrow-overlap"
    | "header-collision"
    | "outside-sheet"
    | "unrouted-arrow";
  message: string;
  /** Ids of what collides (regions, tiles, captions, badges, arrows). */
  ids: string[];
}

const overlaps = (a: LaneGridRect, b: LaneGridRect) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0;
const within = (inner: LaneGridRect, outer: LaneGridRect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/**
 * - `duplicate-id`: two boxes share an id.
 * - `sibling-overlap`: two children of one region overlap (tiles by their outer box).
 * - `escapes-parent`: a child leaves its region's content box, or a tile part (label, caption,
 *   member row, badge) leaves its tile.
 * - `label-overlap`: an arrow label overlaps a tile, caption, badge, chevron or another label.
 * - `arrow-crosses-tile`: a segment passes through a tile that is not an end, inside an end,
 *   or holding an end.
 * - `arrow-overlap`: two arrows run along the same line for 4 px or more.
 * - `header-collision`: a box or label overlaps the header of a region that does not contain it.
 * - `outside-sheet`: with a sheet, a box or label lies outside the sheet rect.
 * - `unrouted-arrow`: an arrow the engine could not route.
 */
export function checkLaneGridGeometry(
  layout: LaneGridLayout,
): LaneGridGeometryIssue[] {
  const issues: LaneGridGeometryIssue[] = [];
  const add = (
    code: LaneGridGeometryIssue["code"],
    message: string,
    ...ids: string[]
  ) => issues.push({ code, message, ids });

  interface Box {
    id: string;
    parent: string | null;
    rect: LaneGridRect;
  }
  const boxes: Box[] = [
    ...layout.regions.map((r) => ({
      id: r.id,
      parent: r.parent,
      rect: r.rect,
    })),
    ...layout.tiles.map((t) => ({ id: t.id, parent: t.parent, rect: t.outer })),
    ...layout.captions.map((c) => ({
      id: c.id,
      parent: c.parent,
      rect: c.rect,
    })),
    ...layout.badges.map((b) => ({ id: b.id, parent: b.parent, rect: b.rect })),
  ];
  const parentOf = new Map<string, string | null>();
  for (const box of boxes) {
    if (parentOf.has(box.id))
      add("duplicate-id", `id ${box.id} is used twice`, box.id);
    else parentOf.set(box.id, box.parent);
  }
  const ancestors = (id: string): string[] => {
    const out: string[] = [];
    for (
      let p = parentOf.get(id) ?? null;
      p !== null && !out.includes(p);
      p = parentOf.get(p) ?? null
    )
      out.push(p);
    return out;
  };

  // Siblings and containment.
  const byParent = new Map<string, Box[]>();
  for (const box of boxes)
    if (box.parent !== null)
      byParent.set(box.parent, [...(byParent.get(box.parent) ?? []), box]);
  for (const siblings of byParent.values())
    for (let i = 0; i < siblings.length; i++)
      for (let j = i + 1; j < siblings.length; j++)
        if (overlaps(siblings[i]!.rect, siblings[j]!.rect))
          add(
            "sibling-overlap",
            `${siblings[i]!.id} overlaps ${siblings[j]!.id}`,
            siblings[i]!.id,
            siblings[j]!.id,
          );
  const contentOf = new Map(layout.regions.map((r) => [r.id, r.content]));
  for (const box of boxes) {
    const content = box.parent === null ? null : contentOf.get(box.parent);
    if (content && !within(box.rect, content))
      add(
        "escapes-parent",
        `${box.id} leaves the content box of ${box.parent}`,
        box.id,
        box.parent!,
      );
  }
  for (const tile of layout.tiles) {
    const parts: LaneGridRect[] = [
      tile.label,
      ...(tile.caption ? [tile.caption] : []),
      ...tile.members.map((m) => m.rect),
      ...(tile.badgePlacement === "inline"
        ? tile.badges.map((b) => b.rect)
        : []),
    ];
    if (parts.some((part) => !within(part, tile.rect)))
      add("escapes-parent", `a part of ${tile.id} leaves the tile`, tile.id);
    if (
      tile.badgePlacement === "above" &&
      tile.badges.some((b) => !within(b.rect, tile.outer))
    )
      add(
        "escapes-parent",
        `a badge of ${tile.id} leaves its clearance`,
        tile.id,
      );
  }

  // Arrows.
  const descendantsOf = (id: string) =>
    boxes.filter((box) => ancestors(box.id).includes(id)).map((box) => box.id);
  const segmentsOf = (points: LaneGridPoint[]) =>
    points.slice(1).map((to, i) => [points[i]!, to] as const);
  for (const arrow of layout.arrows) {
    const skip = new Set([
      arrow.from,
      arrow.to,
      ...ancestors(arrow.from),
      ...ancestors(arrow.to),
      ...descendantsOf(arrow.from),
      ...descendantsOf(arrow.to),
    ]);
    for (const tile of layout.tiles) {
      if (skip.has(tile.id)) continue;
      if (
        segmentsOf(arrow.points).some(([a, b]) =>
          segmentCrosses(a, b, tile.rect),
        )
      )
        add(
          "arrow-crosses-tile",
          `${arrow.id} crosses ${tile.id}`,
          arrow.id,
          tile.id,
        );
    }
  }
  layout.arrows.forEach((arrow, index) => {
    for (const other of layout.arrows.slice(index + 1))
      for (const [a, b] of segmentsOf(arrow.points))
        for (const [c, d] of segmentsOf(other.points)) {
          const horizontal = a.y === b.y && c.y === d.y && a.y === c.y;
          const vertical = a.x === b.x && c.x === d.x && a.x === c.x;
          if (!horizontal && !vertical) continue;
          const key = horizontal ? "x" : "y";
          const shared =
            Math.min(Math.max(a[key], b[key]), Math.max(c[key], d[key])) -
            Math.max(Math.min(a[key], b[key]), Math.min(c[key], d[key]));
          if (shared >= 4)
            add(
              "arrow-overlap",
              `${arrow.id} overlaps ${other.id}`,
              arrow.id,
              other.id,
            );
        }
  });

  // Labels.
  const labels = layout.arrows.flatMap((arrow) =>
    arrow.label ? [{ id: arrow.id, rect: arrow.label.rect }] : [],
  );
  const solids: { id: string; rect: LaneGridRect }[] = [
    ...layout.tiles.map((t) => ({ id: t.id, rect: t.rect })),
    ...layout.tiles.flatMap((t) =>
      t.badgePlacement === "above"
        ? t.badges.map((b) => ({ id: t.id, rect: b.rect }))
        : [],
    ),
    ...layout.captions.map((c) => ({ id: c.id, rect: c.rect })),
    ...layout.badges.map((b) => ({ id: b.id, rect: b.rect })),
    ...layout.connectors.map((c) => ({
      id: `${c.region}#${c.index}`,
      rect: c.rect,
    })),
  ];
  labels.forEach((label, index) => {
    for (const solid of solids)
      if (overlaps(label.rect, solid.rect))
        add(
          "label-overlap",
          `label of ${label.id} overlaps ${solid.id}`,
          label.id,
          solid.id,
        );
    for (const other of labels.slice(index + 1))
      if (overlaps(label.rect, other.rect))
        add(
          "label-overlap",
          `label of ${label.id} overlaps label of ${other.id}`,
          label.id,
          other.id,
        );
  });

  // Headers.
  for (const region of layout.regions) {
    if (!region.header) continue;
    const mine = new Set([region.id, ...ancestors(region.id)]);
    for (const box of boxes)
      if (!mine.has(box.id) && overlaps(box.rect, region.header))
        add(
          "header-collision",
          `${box.id} overlaps the header of ${region.id}`,
          box.id,
          region.id,
        );
    for (const label of labels)
      if (overlaps(label.rect, region.header))
        add(
          "header-collision",
          `label of ${label.id} overlaps the header of ${region.id}`,
          label.id,
          region.id,
        );
  }

  // Sheet.
  if (layout.sheet) {
    const sheet = layout.sheet.rect;
    for (const item of [...boxes, ...labels, ...solids])
      if (!within(item.rect, sheet))
        add("outside-sheet", `${item.id} lies outside the sheet`, item.id);
  }
  for (const id of layout.unrouted)
    add("unrouted-arrow", `arrow ${id} could not be routed`, id);

  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = `${issue.code}\0${issue.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
