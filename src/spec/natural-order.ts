/**
 * GitHub #18 (owner 2026-11-06): "The left side tree should be sorted properly numeric and
 * alphabetic." One name order for every tree: case- and accent-blind, and runs of digits compare
 * by value, so "2 Plan" sorts before "10 Plan" and "02_Current" before "10_MockData". Names that
 * the collator calls equal ("Atlas" and "atlas") fall back to a plain code-point compare, so the
 * order is stable whatever page the server answered them in. The Explorer's own name sort
 * (`src/explorer/explorer-items.ts`) uses the same options, and the server's workspace tree
 * (`server/managed/natural-order.mjs`) the same rule.
 */
const NATURAL = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/** Natural order of two names (see the file comment). */
export function naturalCompare(a: string, b: string): number {
  return NATURAL.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}
