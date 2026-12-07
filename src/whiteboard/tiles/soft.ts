/**
 * The area of a tile without content, also of an image still being sent (owner, 2026-12-07: no card
 * and no outline on a board). Opaque, so it covers the board's dots and the hatching under words.
 */
export const SOFT =
  "color-mix(in oklab, var(--muted-foreground) 8%, var(--canvas))";
