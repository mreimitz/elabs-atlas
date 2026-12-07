/**
 * DG-534: the IDs a whiteboard text declares, the things they name, and the highest retired ID for
 * each prefix as the server answers them (server/managed/whiteboard-ids.mjs). Pure.
 */
import { ID_PREFIXES } from "./whiteboard-edit.mjs";
import { ID_PATTERN, parseWhiteboard } from "./whiteboard-source.mjs";

const ALLOCATED_ID = new RegExp(
  `^(${[...new Set(Object.values(ID_PREFIXES))].join("|")})([1-9]\\d*)$`,
);
const LAYOUT_CELL_ID = new RegExp(
  `^(${ID_PREFIXES.layout}[1-9]\\d*)c[1-9]\\d*$`,
);

/**
 * DG-534: what a whiteboard's revision answers of the `retired` IDs (`highestRetiredIds`): for
 * each prefix of the shared ID allocator the highest-numbered one of exactly the form it makes
 * (the prefix and a safe integer without leading zeros), sorted. The allocator numbers above
 * them, so it needs no more. The cells of a duplicated layout are named after it (`l3c1`), so a
 * retired cell ID of that form counts as its layout's (`l3`).
 *
 * Never the retired IDs themselves: an author may have chosen them as words, and a copy of a
 * publication inherits the set of its source, drafts included, which the copy's reader may
 * never have been able to read. What this still tells that reader is how high each prefix's
 * numbering went.
 */
export function highestRetiredIds(retired) {
  const highest = new Map();
  for (const id of retired) {
    const match = ALLOCATED_ID.exec(LAYOUT_CELL_ID.exec(id)?.[1] ?? id);
    const number = Number(match?.[2]);
    if (Number.isSafeInteger(number) && number > (highest.get(match[1]) ?? 0))
      highest.set(match[1], number);
  }
  return [...highest].map(([prefix, number]) => `${prefix}${number}`).sort();
}

/**
 * Every ID one whiteboard text declares: each string `id` property anywhere in the board (an
 * object, a layout cell, an area, a step or a guide). References name other things under other keys
 * (`from`, `to`, `asset`, …), so they are not counted.
 */
export function declaredIds(text) {
  const ids = new Set();
  if (typeof text !== "string") return ids;
  const { value } = parseWhiteboard(text);
  const stack = value && typeof value === "object" ? [value] : [];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (const child of node)
        if (child && typeof child === "object") stack.push(child);
      continue;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "id" && typeof child === "string") ids.add(child);
      else if (child && typeof child === "object") stack.push(child);
    }
  }
  return ids;
}

const asArray = (value) => (Array.isArray(value) ? value : []);

/**
 * DG-534: the things a board value declares, each as `<id> <what it is>`: an object with its type
 * (`n1 object/sticky`), a layout cell, an area, a step or a guide (`r1 guide`). A deleted ID may come back
 * only for the same thing, so a save that brings one back proves it with an earlier revision that
 * declares the same entry (`SaveRevision.returnedFromRevisionIds`); the server checks it and the
 * browser finds the revisions with this one function. An ID holds no space, so an entry splits at
 * its first one. `value` is a parsed board, plain or normalized.
 */
export function declaredThings(value) {
  const things = new Set();
  const add = (item, what) => {
    if (typeof item?.id === "string" && ID_PATTERN.test(item.id))
      things.add(`${item.id} ${what}`);
  };
  for (const object of asArray(value?.objects)) {
    add(
      object,
      `object/${typeof object?.type === "string" ? object.type : ""}`,
    );
    for (const cell of asArray(object?.cells)) add(cell, "cell");
  }
  for (const area of asArray(value?.areas)) add(area, "area");
  for (const step of asArray(value?.steps)) add(step, "step");
  for (const guide of asArray(value?.guides)) add(guide, "guide");
  return things;
}

/** The ID of one `declaredThings` entry. */
export const thingId = (thing) => thing.slice(0, thing.indexOf(" "));
