/**
 * DG-117 — the marketecture layout plan: a pre-pass over a `LaneGridDocument` before
 * `layoutLaneGrid` solves it. It returns the document plus a trace per region of which values
 * came from `LANE_GRID_REGION_DEFAULTS` (or the engine's other defaults) and which were
 * written. DG-121: a region `role` adds defaults first (`applyLaneGridRoles`,
 * lane-grid-roles.ts: pillars share a row equally, a layer spreads its tiles, …); the plan
 * returns that rewritten document and traces each default it wrote as `<field>.role`, while a
 * written `weight`, `justify` or `slot` always wins. Then tile `emphasis` and `span`
 * (`applyLaneGridTileIntent`, lane-grid-tile-intent.ts) and the sheet intent
 * (`applyLaneGridSheet`, lane-grid-sheet.ts: a `16:9` sheet's slack goes to bands and pillars).
 * Without any `role`, `emphasis` or `span`, and with the sheet `free` (the document's
 * `sheetIntent`, else `options.defaultSheet`, else `LANE_GRID_DEFAULT_SHEET`), the document is
 * the input, unchanged.
 *
 * Pure: no DOM, no React. The values traced mirror `lane-grid-layout.ts`'s resolution
 * (`directionOf`, `insetsOf`, `defaultGapOf`, the justify and column defaults); nothing here
 * changes geometry.
 */
import type { LayoutPlanEntry, LayoutPlanTrace } from "../layout-plan";
import { ITEM_STYLE_GAP, itemMetricsOf } from "./lane-grid-items";
import { applyLaneGridRoles } from "./lane-grid-roles";
import {
  applyLaneGridSheet,
  type LaneGridSheetOptions,
} from "./lane-grid-sheet";
import { applyLaneGridTileIntent } from "./lane-grid-tile-intent";
import {
  LANE_GRID_METRICS,
  LANE_GRID_REGION_DEFAULTS,
  type LaneGridDocument,
  type LaneGridRegion,
} from "./lane-grid-model";

/**
 * Rule id of a lane-grid trace entry: `<field>.authored` (written in the document) or
 * `<field>.default` (the engine's default applied) or `<field>.role` (a default the region's
 * `role` implies, DG-121). Fields traced per region: `role`, `direction`, `gap`, `gaps`,
 * `padding`, `align`, `justify`, `columns` (grid), `alignSlots`, and its own placement in its
 * parent: `weight`, `slot`, `alignSelf`, `minWidth`, `minHeight`; role defaults add `cells`
 * (weights on its tiles), `slots` (slots on its tiles) and `equalGapsAmong` (equal gutters).
 * DG-121 121-B adds, after those: `size.emphasis`, `cells.span` and `span.authored` (its
 * tiles' emphasis and span), then `sheet.authored` or `sheet.default` on the root and
 * `sheet.slack` or `sheet.kept` on a region with region children (where the sheet's slack goes).
 */
export const laneGridRuleId = (
  field: string,
  source: "authored" | "default" | "role",
): string => `${field}.${source}`;

export interface LaneGridPlan {
  /** The document `layoutLaneGrid` solves: the input itself unless a region has a `role`. */
  document: LaneGridDocument;
  /** Region id → the defaults and written fields that apply to it, in a fixed field order. */
  trace: LayoutPlanTrace;
}

const fmt = (value: unknown): string =>
  typeof value === "object" ? JSON.stringify(value) : String(value);

/**
 * Plan one lane-grid document. `parent` context matters for a region's own placement fields:
 * `weight` applies in a flex parent, `slot` in a parent with `alignSlots`.
 */
export function planLaneGrid(
  input: LaneGridDocument,
  options: LaneGridSheetOptions = {},
): LaneGridPlan {
  const { document: withRoles, defaults: roleDefaults } =
    applyLaneGridRoles(input);
  const intents = applyLaneGridTileIntent(withRoles);
  const sheet = applyLaneGridSheet(intents.document, options);
  const document = sheet.document;
  const trace: LayoutPlanTrace = {};
  const visit = (
    region: LaneGridRegion,
    parent: LaneGridRegion | undefined,
  ) => {
    const entries: LayoutPlanEntry[] = [];
    const defaults = LANE_GRID_REGION_DEFAULTS[region.type];
    const byRole = roleDefaults.get(region.id);
    /** A field the author wrote, or one the role pass wrote (traced as its role default). */
    const authored = (field: string, value: unknown, effect: string) =>
      entries.push(
        byRole?.get(field) ?? {
          rule: laneGridRuleId(field, "authored"),
          detail: `${field} ${fmt(value)} as written${effect ? `: ${effect}` : ""}.`,
        },
      );
    const fallback = (field: string, value: unknown, why: string) =>
      entries.push({
        rule: laneGridRuleId(field, "default"),
        detail: `${field} ${fmt(value)}, the default ${why}.`,
      });
    const kind = `for a ${region.type}`;

    if (region.role !== undefined)
      authored(
        "role",
        region.role,
        region.role === "hub"
          ? "no defaults beyond a hub's own"
          : "its defaults apply where a field is not written",
      );

    // Direction: a grid is always row-major.
    if (region.type === "grid")
      entries.push({
        rule: laneGridRuleId("direction", "default"),
        detail: `direction row: a grid is always row-major${region.direction ? ` (the written ${region.direction} is ignored)` : ""}.`,
      });
    else if (region.direction) authored("direction", region.direction, "");
    else fallback("direction", defaults.direction, kind);

    // Gap: one 16 px rhythm for icon-led stacks and panels.
    if (region.gap !== undefined) authored("gap", region.gap, "");
    else if (
      itemMetricsOf(region.itemStyle, region.density) &&
      (region.type === "stack" || region.type === "panel")
    )
      fallback("gap", ITEM_STYLE_GAP, `for an icon-led ${region.type}`);
    else fallback("gap", defaults.gap, kind);
    if (region.gaps?.some((gap) => gap !== undefined))
      authored("gaps", region.gaps, "pinned gaps between given children");

    if (region.padding !== undefined) authored("padding", region.padding, "");
    else fallback("padding", defaults.padding, kind);

    if (region.align !== undefined) authored("align", region.align, "");
    else fallback("align", defaults.align, kind);

    if (region.justify !== undefined) authored("justify", region.justify, "");
    else
      fallback(
        "justify",
        region.type === "hub" ? "center" : "start",
        region.type === "hub" ? "for a hub" : "(leftover space at the end)",
      );

    if (region.type === "grid") {
      if (region.columns !== undefined) authored("columns", region.columns, "");
      else fallback("columns", LANE_GRID_METRICS.GRID_COLUMNS, "for a grid");
    }
    if (region.alignSlots !== undefined)
      authored(
        "alignSlots",
        region.alignSlots,
        "slot rows line up across its columns",
      );

    // The region's own placement in its parent.
    if (parent && parent.type !== "grid") {
      if (region.weight !== undefined)
        authored(
          "weight",
          region.weight,
          region.weight > 0
            ? "shares its parent's main extent in proportion"
            : "takes its intrinsic size",
        );
      else
        fallback(
          "weight",
          "none",
          "(takes its intrinsic size along its parent)",
        );
    } else if (region.weight !== undefined)
      authored("weight", region.weight, "ignored outside a flex parent");
    if (region.slot !== undefined)
      authored(
        "slot",
        region.slot,
        parent?.alignSlots
          ? "shares that slot row with its sibling columns"
          : "no effect: its parent has no alignSlots",
      );
    if (region.alignSelf !== undefined)
      authored("alignSelf", region.alignSelf, "overrides its parent's align");
    if (region.minWidth !== undefined)
      authored("minWidth", region.minWidth, "a floor on its width");
    if (region.minHeight !== undefined)
      authored("minHeight", region.minHeight, "a floor on its height");
    for (const field of ["cells", "slots", "equalGapsAmong"]) {
      const entry = byRole?.get(field);
      if (entry) entries.push(entry);
    }
    entries.push(...(intents.entries.get(region.id) ?? []));
    entries.push(...(sheet.entries.get(region.id) ?? []));

    trace[region.id] = entries;
    for (const child of region.children)
      if (child.item === "region") visit(child, region);
  };
  visit(document.root, undefined);
  return { document, trace };
}
