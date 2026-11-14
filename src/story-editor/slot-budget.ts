/**
 * Rescore 1 (design critic fix 5): a slide slot's text budget, as the author types. The layout's
 * region declares it (`max` characters for an inline region; `each` characters a line for a
 * lines region) and the compiler checks it (L-004: near at 90 %, over above the budget). This
 * reads the same declaration and counts the same plain text (`plainText`), so the chip under the
 * live editor and the flag on the canvas agree with the problems list.
 */
import { plainText } from "../../server/managed/story-compile.mjs";

export type BudgetLevel = "ok" | "near" | "over";

export interface SlotBudget {
  /** Characters used: the slot's plain text, or its longest line for a lines region. */
  used: number;
  max: number;
  level: BudgetLevel;
  /** "line": the budget is each line's (a lines region). */
  per: "slot" | "line";
}

interface RegionDef {
  name?: string;
  type?: string;
  max?: number;
  each?: number;
}

/** The layout's region definition, from the template manifest (a map) or a contract (a list). */
function regionDef(
  manifest: unknown,
  layoutId: string,
  slot: string,
): RegionDef | null {
  const layouts = (manifest as { layouts?: unknown } | null)?.layouts;
  const layout = Array.isArray(layouts)
    ? layouts.find((l: { id?: string }) => l?.id === layoutId)
    : (layouts as Record<string, unknown> | undefined)?.[layoutId];
  const regions = (layout as { regions?: unknown } | undefined)?.regions;
  const def = Array.isArray(regions)
    ? regions.find((r: RegionDef) => r?.name === slot)
    : (regions as Record<string, RegionDef> | undefined)?.[slot];
  return def && typeof def === "object" ? def : null;
}

export function budgetLevel(used: number, max: number): BudgetLevel {
  if (used > max) return "over";
  return used >= max * 0.9 ? "near" : "ok";
}

/** The slot's budget for `text` (its source markdown), or null when the layout sets none. */
export function slotBudget(
  manifest: unknown,
  layoutId: string,
  slot: string,
  text: string,
): SlotBudget | null {
  const def = regionDef(manifest, layoutId, slot);
  if (!def) return null;
  if (def.type === "inline" && typeof def.max === "number") {
    const used = plainText(text).length;
    return {
      used,
      max: def.max,
      level: budgetLevel(used, def.max),
      per: "slot",
    };
  }
  if (def.type === "lines" && typeof def.each === "number") {
    const used = Math.max(
      0,
      ...text.split("\n").map((line) => plainText(line).length),
    );
    return {
      used,
      max: def.each,
      level: budgetLevel(used, def.each),
      per: "line",
    };
  }
  return null;
}

export const BUDGET_LABELS = {
  /** The chip's text: the count with its unit ("148 / 70 characters"). */
  count: (b: SlotBudget) =>
    `${b.used} / ${b.max} characters${b.per === "line" ? " a line" : ""}`,
  /** The panel's line: the slot's budget. */
  budget: (b: SlotBudget) =>
    `Text budget: ${b.max} characters${b.per === "line" ? " a line" : ""}`,
  /** The panel's state line under the budget; null while the text fits. */
  state: (b: SlotBudget) =>
    b.level === "over"
      ? `${b.used} characters${b.per === "line" ? " on the longest line" : ""}, ${b.used - b.max} over`
      : b.level === "near"
        ? `${b.used} characters${b.per === "line" ? " on the longest line" : ""}, near the budget`
        : null,
  describe: (b: SlotBudget) =>
    `${b.used} of ${b.max} characters${b.per === "line" ? " on the longest line" : ""}${
      b.level === "over"
        ? ", over the layout's budget"
        : b.level === "near"
          ? ", near the layout's budget"
          : ""
    }`,
  overFlag: "Over the layout's text budget",
};
