/**
 * Owner walk-through 2026-10-19: the figure node reports the element a click picked, and the
 * diagram store listens, through this seam: the figure node is reached from the compile (the
 * layout families), so importing the store there would be a cycle.
 */
let handler: ((id: string | null) => void) | null = null;

/** The store registers its handler once. */
export function onPartPick(fn: (id: string | null) => void): void {
  handler = fn;
}

/** The figure node reports a pick: an element id, or null for the empty sheet. */
export function pickPart(id: string | null): void {
  handler?.(id);
}
