/**
 * DG-607: what the design system's Usage and export page draws, from the system read
 * (`usage`, `health`). Pure and React free: the bar's segments, the kind rows, the health badge
 * and the action labels. The page (`system-usage-page.tsx`) only draws them.
 */
import type { DesignSystem } from "../managed/guards";
import { healthRow, type HealthRow } from "./design-system-model";
import { usageHref } from "./system-slides-model";

export type UsageRead = DesignSystem["usage"];
export type HealthRead = DesignSystem["health"][number];

/** The stored usage kinds and the plural each row says; an unknown kind says itself. */
const KIND_LABELS: Record<string, string> = {
  story: "Stories",
  document: "Documents",
  doc: "Documents",
  diagram: "Diagrams",
  illustration: "Illustrations",
};

export interface UsageSegment {
  version: string;
  count: number;
  current: boolean;
  /** Share of the total, 0 to 100 (a count of 0 has none). */
  share: number;
  /** Tone 0 is the current version (the accent); older versions step down from 1. */
  tone: number;
}

/** One stacked-bar segment per version with uses, the current version first. */
export function usageSegments(usage: UsageRead): UsageSegment[] {
  const sum = usage.byVersion.reduce((total, v) => total + v.count, 0);
  const ordered = [
    ...usage.byVersion.filter((v) => v.current),
    ...usage.byVersion.filter((v) => !v.current),
  ];
  let older = 0;
  return ordered.map((v) => ({
    version: v.version,
    count: v.count,
    current: v.current,
    share: sum > 0 ? (v.count / sum) * 100 : 0,
    tone: v.current ? 0 : ++older,
  }));
}

export interface KindRow {
  kind: string;
  label: string;
  count: number;
}

/** The rows in the order the read sends them (most used first). */
export function kindRows(usage: UsageRead): KindRow[] {
  return usage.byKind.map((k) => ({
    kind: k.kind,
    label: KIND_LABELS[k.kind] ?? k.kind,
    count: k.count,
  }));
}

/** DG-610: how many off-brand assets the card lists before "Show all". */
export const OFF_BRAND_SHOWN = 10;

export interface OffBrandView {
  line: string;
  assets: { id: string; kind: string; title: string; href: string }[];
}

/**
 * DG-610: the off-brand line and its assets; null when there is nothing to say. A count that
 * stopped early with none found does not know that there is none, so it says nothing either.
 */
export function offBrandView(usage: UsageRead): OffBrandView | null {
  const part = usage.offBrand;
  if (!part || part.total === 0) return null;
  return {
    line: `${part.complete ? "" : "At least "}${part.total} off brand`,
    assets: part.assets.map((asset) => ({
      ...asset,
      href: usageHref(asset.id),
    })),
  };
}

/** The Health badge: "N to fix" for the items that are not ok; null when there are none. */
export function healthBadge(health: readonly HealthRead[]): string | null {
  const open = health.filter((item) => item.status !== "ok").length;
  return open > 0 ? `${open} to fix` : null;
}

/**
 * The health rows as this page draws them: the overview's rows (`healthRow`, one name per
 * action), except that an action which opens this page itself is left out, and that the built-in
 * base has no action at all (nothing in it can be fixed in a draft).
 */
export function usageHealthRows(
  systemId: string,
  health: readonly HealthRead[],
): HealthRow[] {
  return health.map((item) => {
    const row = healthRow(systemId, item);
    return systemId === "base" ||
      (item.action?.kind === "open" && item.action.page === "usage")
      ? { ...row, action: null }
      : row;
  });
}

/** The two lines the MCP card shows; they name the system by its document ID (or `base`). */
export function mcpLines(systemId: string): string[] {
  return [
    `design read documentId=${systemId} part=usage`,
    `design read documentId=${systemId} part=design-md`,
  ];
}

export const DESIGN_MD_NAME = "DESIGN.md";
