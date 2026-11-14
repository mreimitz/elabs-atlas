/**
 * DG-121 (RS-09 section 4.2) — tile `emphasis` and `span` as a pure pre-pass over a
 * `LaneGridDocument`, run by `planLaneGrid` after the role defaults and before the sheet.
 *
 * - `emphasis: hero` defaults the tile's `size` to `card`, `muted` to `bullet`; `normal` and a
 *   written `size` change nothing. The value stays on the tile for the renderer (a hero's tint).
 * - `span: k` (k >= 2) in a flex region whose children have no weight and whose `justify` is
 *   not written: every child without a weight gets `weight: 1` (equal cells), so the spanning
 *   tile takes `k` of them; the engine adds the gaps it covers (`lane-grid-layout.ts`). In a
 *   grid the engine places the span itself; this pass only traces it.
 *
 * Default-only: a written `size`, `weight` or `justify` wins (including one the role pass
 * wrote). A document with no `emphasis` and no `span` comes back unchanged (the same object).
 * Every decision is returned per region id as plan entries: `size.emphasis`, `cells.span`,
 * `span.authored`.
 *
 * Pure: no DOM, no React.
 */
import type { LayoutPlanEntry } from "../layout-plan";
import type {
  LaneGridChild,
  LaneGridDocument,
  LaneGridEmphasis,
  LaneGridRegion,
  LaneGridTileSize,
} from "./lane-grid-model";

export interface LaneGridTileIntentPlan {
  document: LaneGridDocument;
  /** Region id → the plan entries for its children's emphasis and span. */
  entries: Map<string, LayoutPlanEntry[]>;
}

const EMPHASIS_SIZE: Partial<Record<LaneGridEmphasis, LaneGridTileSize>> = {
  hero: "card",
  muted: "bullet",
};

const spanOf = (child: LaneGridChild): number =>
  Number.isFinite(child.span) ? Math.max(1, Math.floor(child.span!)) : 1;

const hasIntent = (region: LaneGridRegion): boolean =>
  region.children.some(
    (child) =>
      child.span !== undefined ||
      (child.item === "tile" && child.emphasis !== undefined) ||
      (child.item === "region" && hasIntent(child)),
  );

const list = (ids: readonly string[]) => ids.join(", ");

/** Apply emphasis and span defaults to a document; see the file header. */
export function applyLaneGridTileIntent(
  document: LaneGridDocument,
): LaneGridTileIntentPlan {
  const entries = new Map<string, LayoutPlanEntry[]>();
  if (!hasIntent(document.root)) return { document, entries };
  const note = (id: string, rule: string, detail: string) =>
    entries.set(id, [...(entries.get(id) ?? []), { rule, detail }]);

  const visit = (input: LaneGridRegion): LaneGridRegion => {
    let children: LaneGridChild[] = input.children.map((child) =>
      child.item === "region" ? visit(child) : child,
    );

    // Emphasis → size.
    const sized: string[] = [];
    const kept: string[] = [];
    children = children.map((child) => {
      if (child.item !== "tile" || !child.emphasis) return child;
      const size = EMPHASIS_SIZE[child.emphasis];
      if (!size) return child;
      if (child.size !== undefined) {
        kept.push(`${child.id} (${child.emphasis}, size ${child.size})`);
        return child;
      }
      sized.push(`${child.id} (${child.emphasis} → ${size})`);
      return { ...child, size };
    });
    if (sized.length || kept.length)
      note(
        input.id,
        "size.emphasis",
        [
          sized.length ? `size from emphasis on ${list(sized)}` : "",
          kept.length ? `a written size wins on ${list(kept)}` : "",
        ]
          .filter(Boolean)
          .join("; ") + ".",
      );

    // Span → cells.
    const spanning = children.filter((child) => spanOf(child) > 1);
    let weightAdded = false;
    if (spanning.length) {
      const ids = list(spanning.map((c) => `${c.id} (${spanOf(c)})`));
      const slotColumn = input.children.some((c) => c.slot !== undefined);
      if (input.type === "grid")
        note(
          input.id,
          "span.authored",
          `span as written on ${ids}: each takes that many grid tracks of its row.`,
        );
      else if (input.type === "hub" && input.children.length >= 3)
        note(
          input.id,
          "span.authored",
          `span on ${ids} has no effect in a hub.`,
        );
      else if (slotColumn)
        note(
          input.id,
          "span.authored",
          `span on ${ids} has no effect among slot rows.`,
        );
      else if (children.some((c) => (c.weight ?? 0) > 0))
        note(
          input.id,
          "span.authored",
          `span as written on ${ids}: each takes that many cells of its weight plus the gaps between them.`,
        );
      else if (input.justify !== undefined)
        note(
          input.id,
          "span.authored",
          `span on ${ids} has no effect: justify ${input.justify} places unweighted children.`,
        );
      else {
        children = children.map((child) =>
          child.weight === undefined ? { ...child, weight: 1 } : child,
        );
        weightAdded = true;
        note(
          input.id,
          "cells.span",
          `weight 1 on its unweighted children (equal cells) so ${ids} span that many cells.`,
        );
      }
    }

    const changed =
      weightAdded || children.some((child, i) => child !== input.children[i]);
    return changed ? { ...input, children } : input;
  };

  const root = visit(document.root);
  return {
    document: root === document.root ? document : { ...document, root },
    entries,
  };
}
