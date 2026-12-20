/**
 * DG-611 (RS-50 output 2026-12-19 §3): the front-matter value that says "draw me with the nearest
 * folder's design system". It is the same as writing no key, so it is never a design's name.
 * Imports nothing: the story compiler, which also runs in the browser's bundle, reads it here
 * rather than through theme resolution (theme-resolution.mjs re-exports it).
 */
export const FOLLOW = "follow";
