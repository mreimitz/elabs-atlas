/**
 * DG-260: the ordering rules of the organizer (an ordered list of `ws/` references a profile page
 * edits, the gallery first): move by drag or by key, remove, and swap one entry for another the
 * picker chose. Pure and React free; every function answers a new list and never changes its
 * input. A list never holds the same entry twice (the contract refuses a duplicate gallery item),
 * so a swap or an add that would repeat one is refused (`null`) or skips it.
 */

/** `list` with the entry at `from` moved to `to` (both clamped into the list). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length) return next;
  const target = Math.max(0, Math.min(next.length - 1, to));
  if (target === from) return next;
  const [entry] = next.splice(from, 1);
  next.splice(target, 0, entry as T);
  return next;
}

/**
 * The index an entry dragged from `from` lands at when dropped `before` or `after` the entry at
 * `over` (the list as it was before the drag).
 */
export function dropTarget(
  from: number,
  over: number,
  position: "before" | "after",
): number {
  const slot = position === "before" ? over : over + 1;
  return slot > from ? slot - 1 : slot;
}

/** One key step (Alt+ArrowUp/Down, or the row's Move up/down entries): the list and the new index. */
export function moveBy<T>(
  list: readonly T[],
  index: number,
  delta: -1 | 1,
): { list: T[]; index: number } {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length)
    return { list: [...list], index };
  return { list: moveItem(list, index, target), index: target };
}

/** `list` without the entry at `index`. */
export function removeAt<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

/**
 * `list` with the entry at `index` swapped for `value`, in the same place; `null` when `value`
 * is already elsewhere in the list (no duplicates) or `index` is outside it. Swapping an entry for
 * itself answers the list unchanged.
 */
export function replaceAt<T>(
  list: readonly T[],
  index: number,
  value: T,
): T[] | null {
  if (index < 0 || index >= list.length) return null;
  if (list.some((entry, i) => i !== index && entry === value)) return null;
  return list.map((entry, i) => (i === index ? value : entry));
}

/**
 * `list` with `values` appended in order, skipping any already present (or repeated in `values`),
 * up to `max` entries; `skipped` counts what did not fit.
 */
export function appendUnique<T>(
  list: readonly T[],
  values: readonly T[],
  max: number,
): { list: T[]; skipped: number } {
  const next = [...list];
  let skipped = 0;
  for (const value of values) {
    if (next.includes(value)) continue;
    if (next.length >= max) {
      skipped += 1;
      continue;
    }
    next.push(value);
  }
  return { list: next, skipped };
}
