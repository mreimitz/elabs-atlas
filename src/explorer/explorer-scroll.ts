/**
 * DG-154 — the explorer remembers how far each place was scrolled (concept RS-11 §7): going
 * back up to a folder, or back to it from the breadcrumb, shows the rows where they were. Kept
 * for the page's life only, per place (`explorerPlace`: a folder, a catalog folder, Shared,
 * Media, Blocks); a place never seen starts at the top. React free, for the tests.
 */
const positions = new Map<string, number>();

/** The places kept: enough for a session's browsing, the oldest dropped first. */
export const SCROLL_MEMORY_SIZE = 100;

export function rememberScroll(place: string, top: number): void {
  positions.delete(place);
  if (top > 0) positions.set(place, Math.round(top));
  while (positions.size > SCROLL_MEMORY_SIZE)
    positions.delete(positions.keys().next().value as string);
}

/** Where `place` was scrolled to last, or 0. */
export function rememberedScroll(place: string): number {
  return positions.get(place) ?? 0;
}

/** Forget every place (another account signed in). */
export function forgetScrolls(): void {
  positions.clear();
}
