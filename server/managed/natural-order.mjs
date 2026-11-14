/**
 * GitHub #18: the name order the hosted interface's trees use (`src/spec/natural-order.ts`):
 * case- and accent-blind, digit runs by value ("2" before "10"), equal names by code point so
 * the order is stable.
 */
const NATURAL = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/** Natural order of two names. */
export function naturalCompare(a, b) {
  return NATURAL.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Natural order of two folder paths ("Personal/Docs/02_Plan"), compared segment by segment so
 * a folder's children follow it, in natural order, before its next sibling.
 */
export function naturalPathCompare(a, b) {
  const left = a.split("/"),
    right = b.split("/");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = naturalCompare(left[i], right[i]);
    if (order !== 0) return order;
  }
  return left.length - right.length;
}
