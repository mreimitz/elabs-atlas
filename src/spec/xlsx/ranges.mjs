/** DG-592: A1 references as zero-based numbers. */
import { columnLetters, columnNumber } from "./formula-text.mjs";

export { columnLetters };

const END = /^\$?([A-Za-z]{0,3})\$?(\d*)$/;

export const cellName = (row, column) => `${columnLetters(column)}${row + 1}`;

/** `B3` as `{ row, column }`, or null. */
export function cellAt(reference) {
  const found = END.exec(reference ?? "");
  if (!found?.[1] || !found[2]) return null;
  const row = Number(found[2]) - 1;
  const column = columnNumber(found[1]);
  return row >= 0 && row < 1_048_576 && column < 16_384
    ? { row, column }
    : null;
}

/** `A1:B2`, `A:C`, `2:4` or `B3` as `{ ref, top, left, bottom, right }`, or null. */
export function rangeOf(reference) {
  const [from, to = from] = (reference ?? "").split(":");
  const a = END.exec(from ?? "");
  const b = END.exec(to ?? "");
  if (!a || !b || !(a[1] || a[2]) || !(b[1] || b[2])) return null;
  return {
    ref: reference,
    top: a[2] ? Number(a[2]) - 1 : 0,
    left: a[1] ? columnNumber(a[1]) : 0,
    bottom: b[2] ? Number(b[2]) - 1 : 1_048_575,
    right: b[1] ? columnNumber(b[1]) : 16_383,
  };
}

/** The ranges of a space-separated list (`sqref`), each told to `each` as it is found. */
export function rangesOf(list, each = () => {}) {
  const found = [];
  for (const [reference] of (list ?? "").matchAll(/\S+/g)) {
    const range = rangeOf(reference);
    if (!range) continue;
    each();
    found.push(range);
  }
  return found;
}
