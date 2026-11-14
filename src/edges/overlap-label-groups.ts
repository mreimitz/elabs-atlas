/** One edge caption's box in flow coordinates (centre `x`/`y`, like React Flow's label anchor). */
export interface LabelBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Captions that would be drawn on top of each other; `ownerId` is the one that draws the chip. */
export interface OverlapGroup {
  ownerId: string;
  memberIds: string[];
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function overlaps(a: LabelBox, b: LabelBox, gap: number): boolean {
  return (
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 + gap &&
    Math.abs(a.y - b.y) < (a.height + b.height) / 2 + gap
  );
}

/**
 * Groups captions whose boxes overlap, directly or through a chain (connected components),
 * so a stack of labels becomes one chip. `gap` is the clear space two boxes must keep to count
 * as separate. Singletons are left out; members are sorted by id, which is stable across
 * renders, and the first one owns the chip. Pure: the input is not changed.
 */
export function groupOverlappingLabels(
  boxes: readonly LabelBox[],
  gap = 4,
): OverlapGroup[] {
  const sorted = [...boxes].sort((a, b) => compare(a.id, b.id));
  const parent = sorted.map((_, i) => i);
  const find = (i: number): number =>
    parent[i] === i ? i : (parent[i] = find(parent[i]!));
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length; j++)
      if (overlaps(sorted[i]!, sorted[j]!, gap)) parent[find(j)] = find(i);
  const byRoot = new Map<number, string[]>();
  sorted.forEach((box, i) => {
    const root = find(i);
    byRoot.set(root, [...(byRoot.get(root) ?? []), box.id]);
  });
  return [...byRoot.values()]
    .filter((ids) => ids.length > 1)
    .map((ids) => ({ ownerId: ids[0]!, memberIds: ids }))
    .sort((a, b) => compare(a.ownerId, b.ownerId));
}
