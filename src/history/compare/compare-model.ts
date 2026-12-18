/**
 * DG-214: the compare review's pure logic: what the tiles count, how the Structured tab groups,
 * and how J and K step. No React, so tests call it directly.
 */
import type {
  ChangeKind,
  CompareMark,
  HistoryCompare,
  StructuredChange,
} from "./compare-data";

export interface TileCounts {
  added: number;
  changed: number;
  removed: number;
  resolved: number;
}

/**
 * The tiles. Added, changed and removed are the counts of the Structured tab's entries (one
 * function reads both, REVIEW-4 section 4 line 3); comments resolved is the response's list.
 */
export function tileCounts(
  compare: Pick<HistoryCompare, "structured" | "resolvedThreads">,
): TileCounts {
  const counts: TileCounts = {
    added: 0,
    changed: 0,
    removed: 0,
    resolved: compare.resolvedThreads.length,
  };
  for (const entry of compare.structured) counts[entry.change] += 1;
  return counts;
}

/** The entries of a kind or tile filter: `null` is every entry. */
export function filterStructured(
  structured: readonly StructuredChange[],
  filter: ChangeKind | null,
): StructuredChange[] {
  return filter === null
    ? [...structured]
    : structured.filter((entry) => entry.change === filter);
}

export interface StructuredGroup {
  kind: string;
  entries: StructuredChange[];
}

/** The entries grouped by part kind, in order of first appearance. */
export function groupStructured(
  structured: readonly StructuredChange[],
): StructuredGroup[] {
  const groups = new Map<string, StructuredChange[]>();
  for (const entry of structured) {
    const group = groups.get(entry.kind);
    if (group) group.push(entry);
    else groups.set(entry.kind, [entry]);
  }
  return [...groups].map(([kind, entries]) => ({ kind, entries }));
}

/** The marks that belong on one side: a changed element is marked on both, the rest on theirs. */
export function marksForSide(
  marks: readonly CompareMark[],
  side: "before" | "after",
): CompareMark[] {
  const seen = new Set<string>();
  const out: CompareMark[] = [];
  for (const mark of marks) {
    const here =
      mark.change === "changed"
        ? true
        : mark.change === "added"
          ? side === "after"
          : side === "before";
    if (!here || seen.has(mark.elementId)) continue;
    seen.add(mark.elementId);
    out.push({ ...mark, side });
  }
  return out;
}

/** The index J (+1) or K (-1) moves to from `current` (-1: none yet) among `count`; it stops at the ends. */
export function stepChange(
  current: number,
  delta: 1 | -1,
  count: number,
): number {
  if (count <= 0) return -1;
  if (current < 0) return delta === 1 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
}

/** `j` or `k` (either case) with no modifier, not typed into a field: the step it asks for. */
export function stepForKey(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: unknown;
}): 1 | -1 | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key !== "j" && key !== "k") return null;
  const target = event.target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  } | null;
  const tag = target?.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return null;
  if (target?.isContentEditable) return null;
  if (target?.closest?.(".monaco-editor")) return null;
  return key === "j" ? 1 : -1;
}

/** Whether the comparison is of text with no picture: a Markdown document or a design's file. */
export const opensOnText = (kind: string): boolean =>
  kind === "doc" ||
  kind === "theme" ||
  kind === "story-template" ||
  kind === "document-design" ||
  kind === "design-package";

const KIND_WORD: Record<string, string> = {
  zone: "Zone",
  node: "Node",
  flow: "Flow",
  edge: "Edge",
  element: "Element",
  setting: "Setting",
  block: "Block",
};

/** DG-541: a whiteboard's things, whose names say what they are ("Rectangle r3"). */
const BOARD_KINDS = new Set([
  "sticky",
  "text",
  "shape",
  "connector",
  "ink",
  "image",
  "placement",
  "frame",
  "group",
  "layout",
  "area",
  "step",
  "guide",
]);

function valueText(before: string | null, after: string | null): string {
  if (before === null) return `set to ${after ?? ""}`;
  if (after === null) return `removed (was ${before})`;
  return `${before} → ${after}`;
}

/**
 * The lines of one Structured row. A changed entry prints one line per changed field, built from
 * its kind, name and fields ("Flow label changed: A → B", "Setting direction changed: LR → TB",
 * "Reference <name> changed: X → Y"). Added and removed entries, and entries without fields, keep
 * the server's label. A row is one entry whatever the line count, so the tiles still match.
 */
export function structuredLines(entry: StructuredChange): string[] {
  if (entry.change !== "changed" || entry.fields.length === 0)
    return [entry.label];
  const word = KIND_WORD[entry.kind] ?? "Element";
  const onBoard = BOARD_KINDS.has(entry.kind);
  return entry.fields.map((field) => {
    const value = valueText(field.before, field.after);
    const reference = /^ref(erence)?$/i.test(field.name);
    const subject = reference
      ? `Reference ${entry.name}`
      : entry.kind === "setting"
        ? `Setting ${entry.name}`
        : entry.kind === "flow" || entry.kind === "edge"
          ? `${word} ${field.name}`
          : onBoard
            ? `${entry.name} ${field.name}`
            : `${word} ${entry.name} ${field.name}`;
    return `${subject} changed: ${value}`;
  });
}
