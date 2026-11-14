/** DG-93 D1 — small pure helpers shared by the `lane-grid` engine modules. */
import { visualTextWidth } from "../text-width";
import type { LaneGridChild, LaneGridRegion } from "./lane-grid-model";

export const tw = visualTextWidth;
/** The estimate for a font larger than the 12 px it counts: scaled, rounded up. */
export const twS = (text: string, scale: number) =>
  Math.ceil(visualTextWidth(text) * scale);
export type Item = LaneGridRegion | LaneGridChild;

// ── Small pure helpers ───────────────────────────────────────────────────────────────

/** Greedy word wrap with the shared estimate; a word wider than `max` keeps a line of its own. */
export function wrapText(text: string, max: number, scale = 1): string[] {
  const width = (value: string) =>
    scale === 1 ? tw(value) : twS(value, scale);
  // A larger item font may also break after a hyphen ("Event-" / "Streaming").
  const words =
    scale === 1
      ? text.split(/\s+/).filter(Boolean)
      : text.split(/\s+|(?<=-)(?=\S)/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line
      ? `${line}${line.endsWith("-") && scale !== 1 ? "" : " "}${word}`
      : word;
    if (line && width(next) > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  lines.push(line);
  return lines;
}

export const snap = (value: number, step: number) =>
  Math.ceil(value / step) * step;
export const widest = (lines: readonly string[]) =>
  lines.reduce((max, line) => Math.max(max, tw(line)), 0);
export const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/** Floats → integers that keep the running total exact (each size is floor or ceil of its share). */
export function roundCumulative(sizes: readonly number[]): number[] {
  const out: number[] = [];
  let cumulative = 0;
  for (const size of sizes) {
    const next = cumulative + size;
    out.push(Math.round(next) - Math.round(cumulative));
    cumulative = next;
  }
  return out;
}

export const rect = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
});

// ── Document index ───────────────────────────────────────────────────────────────────

export interface Entry {
  item: Item;
  /** Ancestor regions, root first (empty for the root). */
  path: LaneGridRegion[];
}

export function indexDocument(root: LaneGridRegion): Map<string, Entry> {
  const index = new Map<string, Entry>();
  const visit = (item: Item, path: LaneGridRegion[]) => {
    if (!index.has(item.id)) index.set(item.id, { item, path });
    if (item.item === "region")
      for (const child of item.children) visit(child, [...path, item]);
  };
  visit(root, []);
  return index;
}

/** The lowest region holding both ends and the index of the child on each side; null if one end contains the other. */
export function commonParent(
  a: Entry,
  b: Entry,
): { region: LaneGridRegion; from: number; to: number } | null {
  const pathA = [...a.path, a.item];
  const pathB = [...b.path, b.item];
  let depth = 0;
  while (
    depth < pathA.length &&
    depth < pathB.length &&
    pathA[depth] === pathB[depth]
  )
    depth += 1;
  if (depth === 0 || depth >= pathA.length || depth >= pathB.length)
    return null;
  const region = pathA[depth - 1] as LaneGridRegion;
  return {
    region,
    from: region.children.indexOf(pathA[depth] as LaneGridChild),
    to: region.children.indexOf(pathB[depth] as LaneGridChild),
  };
}
