/**
 * DG-121 (RS-09 section 4.3) — the sheet intent as a pure pre-pass over a `LaneGridDocument`,
 * run last by `planLaneGrid` (after roles, emphasis and span).
 *
 * The intent is the document's `sheetIntent`, else the plan's `defaultSheet`, else
 * `LANE_GRID_DEFAULT_SHEET`. `free` returns the document unchanged (the same object). `16:9`
 * or `4:3`:
 *
 * - the fit: `sheet` gets that `aspect` and `fill: true` (a lens's `width`, `margin` and
 *   `maxScale` stay), so the root is laid out at the sheet's proportions;
 * - the slack: every flex region with region children gets `slack: "content"` unless a child
 *   already has a weight (written or from a role), its `justify` is written, or it writes
 *   `slack` itself. Its leftover space then goes to its region children in proportion to their
 *   content, instead of an empty margin: the root's extra height to the bands and the pillar
 *   row, a pillar row's extra width to its pillars. A child with a written `weight: 0` keeps
 *   its size; tiles keep theirs (spreading tiles is the role's and span's job).
 *
 * Each decision is a plan entry: the root gets `sheet.authored` or `sheet.default`; a region
 * that takes the slack `sheet.slack`; a region with region children that keeps its written
 * distribution `sheet.kept`.
 *
 * Pure: no DOM, no React.
 */
import type { LayoutPlanEntry } from "../layout-plan";
import {
  LANE_GRID_DEFAULT_SHEET,
  LANE_GRID_REGION_DEFAULTS,
  LANE_GRID_SHEET_ASPECTS,
  type LaneGridDocument,
  type LaneGridRegion,
  type LaneGridSheetIntent,
} from "./lane-grid-model";

export interface LaneGridSheetPlan {
  document: LaneGridDocument;
  /** The intent that applied and where it came from. */
  intent: LaneGridSheetIntent;
  source: "authored" | "default";
  /** Region id → its `sheet.*` plan entries. */
  entries: Map<string, LayoutPlanEntry[]>;
}

export interface LaneGridSheetOptions {
  /** The intent of a document without `sheetIntent`; default `LANE_GRID_DEFAULT_SHEET`. */
  defaultSheet?: LaneGridSheetIntent;
}

const isHub = (region: LaneGridRegion) =>
  region.type === "hub" && region.children.length >= 3;

const axisOf = (region: LaneGridRegion) =>
  (region.direction ?? LANE_GRID_REGION_DEFAULTS[region.type].direction) ===
  "row"
    ? "width"
    : "height";

/** Apply the sheet intent to a document; see the file header. */
export function applyLaneGridSheet(
  document: LaneGridDocument,
  options: LaneGridSheetOptions = {},
): LaneGridSheetPlan {
  const source = document.sheetIntent !== undefined ? "authored" : "default";
  const intent =
    document.sheetIntent ?? options.defaultSheet ?? LANE_GRID_DEFAULT_SHEET;
  const entries = new Map<string, LayoutPlanEntry[]>();
  const note = (id: string, rule: string, detail: string) =>
    entries.set(id, [...(entries.get(id) ?? []), { rule, detail }]);
  const why = source === "authored" ? "as written" : "the default";

  if (intent === "free") {
    note(
      document.root.id,
      `sheet.${source}`,
      `sheet free, ${why}: no slack distribution${document.sheet ? "; the lens's sheet fit only sizes the root" : ""}.`,
    );
    return { document, intent, source, entries };
  }

  note(
    document.root.id,
    `sheet.${source}`,
    `sheet ${intent}, ${why}: the root fills a ${intent} sheet and its regions take the slack.`,
  );

  const visit = (region: LaneGridRegion): LaneGridRegion => {
    const children = region.children.map((child) =>
      child.item === "region" ? visit(child) : child,
    );
    const regionChildren = children.filter((child) => child.item === "region");
    let slack = region.slack;
    if (regionChildren.length) {
      const axis = axisOf(region);
      if (region.type === "grid" || isHub(region))
        note(
          region.id,
          "sheet.kept",
          `a ${region.type} places its own children; its regions stretch only across.`,
        );
      else if (region.slack !== undefined)
        note(region.id, "sheet.kept", `slack ${region.slack} as written.`);
      else if (children.some((child) => (child.weight ?? 0) > 0))
        note(
          region.id,
          "sheet.kept",
          `its weights (written or from a role) share its ${axis}.`,
        );
      else if (region.justify !== undefined)
        note(
          region.id,
          "sheet.kept",
          `justify ${region.justify} as written places its leftover ${axis}.`,
        );
      else {
        const takers = regionChildren.filter(
          (child) => child.weight === undefined,
        );
        const fixed = regionChildren.filter(
          (child) => child.weight !== undefined,
        );
        if (takers.length) {
          slack = "content";
          note(
            region.id,
            "sheet.slack",
            `leftover ${axis} on the ${intent} sheet goes to ${takers.map((c) => c.id).join(", ")} in proportion to their content${fixed.length ? ` (${fixed.map((c) => c.id).join(", ")} keep weight 0)` : ""}.`,
          );
        }
      }
    }
    const changed =
      slack !== region.slack ||
      children.some((child, i) => child !== region.children[i]);
    return changed
      ? { ...region, ...(slack ? { slack } : {}), children }
      : region;
  };

  return {
    document: {
      ...document,
      root: visit(document.root),
      sheet: {
        ...document.sheet,
        aspect: LANE_GRID_SHEET_ASPECTS[intent],
        fill: true,
        fillCap: true,
      },
    },
    intent,
    source,
    entries,
  };
}
