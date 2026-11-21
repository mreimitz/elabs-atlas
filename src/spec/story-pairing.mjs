/**
 * Pairing the elements of two scenes (DG-366; RS-32 element identity contract §5). Pure: no
 * React, no DOM, no I/O, so the server compiler (L-010) and the player's stage
 * (`src/story-player/stage/scene-elements.ts`, which reads a rendered slide into descriptors)
 * share one implementation of the four rules.
 *
 * An element is a descriptor `{ key, id?, role?, kind, text?, ref?, inside? }`: `key` names it
 * for the caller, `id` is its `data-id`, `role` is `title` or `subtitle`, `kind` its block kind
 * (`paragraph`, `list`, `table`, `code`, `quote`, `heading`), embed kind or primitive name,
 * `text` its text, `ref` an embed's reference and `inside` the key of its nearest describable
 * ancestor on the same side.
 *
 * The rules, in order; each element pairs at most once and a later rule sees only what is
 * still unpaired. Within a rule the entered side is walked in document order and each element
 * takes the first unpaired element of the side left with the same key.
 *  1. `id`: the same id. Kind does not matter.
 *  2. `role`: title with title, subtitle with subtitle, whatever their words.
 *  3. `text`: a text block (a block kind) with neither id nor role, of the same kind and the
 *     same text after collapsing white space.
 *  4. `ref`: the same embed kind and the same reference.
 *
 * What stays unpaired on the entered side enters, on the side left leaves. A paired element
 * inside a paired ancestor keeps its pair, but only the outermost pair moves: `geometry` lists
 * the entered keys of the pairs that move themselves (no ancestor on the entered side is paired);
 * the others travel with their ancestor.
 *
 * Export: `pairDescriptors(from, to)` `{ pairs: [fromKey, toKey, rule][], enter, leave,
 * geometry }`, every list in document order (`pairs` in rule order, then entered order).
 */

/** The kinds a text block of a region has (identity contract §4). */
export const BLOCK_KINDS = Object.freeze([
  "paragraph",
  "list",
  "table",
  "code",
  "quote",
  "heading",
]);
const BLOCKS = new Set(BLOCK_KINDS);

/** The four rules, in the order they run. */
export const PAIRING_RULES = Object.freeze(["id", "role", "text", "ref"]);

const present = (value) => typeof value === "string" && value !== "";
const collapse = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** The key each rule compares an element by, or null when the rule does not apply to it. */
const KEYS = {
  id: (el) => (present(el.id) ? el.id : null),
  role: (el) => (present(el.role) ? el.role : null),
  text: (el) =>
    BLOCKS.has(el.kind) &&
    !present(el.id) &&
    !present(el.role) &&
    typeof el.text === "string"
      ? `${el.kind}\u0000${collapse(el.text)}`
      : null,
  ref: (el) =>
    present(el.ref) ? `${String(el.kind ?? "")}\u0000${el.ref}` : null,
};

/**
 * Pairs the elements of the scene left (`from`) with those of the scene entered (`to`).
 * @param {readonly {key: string, id?: string, role?: string, kind: string, text?: string, ref?: string, inside?: string}[]} from
 * @param {readonly {key: string, id?: string, role?: string, kind: string, text?: string, ref?: string, inside?: string}[]} to
 */
export function pairDescriptors(from, to) {
  const left = Array.isArray(from) ? from : [];
  const entered = Array.isArray(to) ? to : [];
  const usedFrom = new Set();
  const usedTo = new Set();
  const pairs = [];
  for (const rule of PAIRING_RULES) {
    const keyOf = KEYS[rule];
    // The unpaired elements of the side left by key, in document order.
    const waiting = new Map();
    left.forEach((el, index) => {
      if (usedFrom.has(index)) return;
      const key = keyOf(el);
      if (key === null) return;
      const queue = waiting.get(key);
      if (queue) queue.push(index);
      else waiting.set(key, [index]);
    });
    entered.forEach((el, index) => {
      if (usedTo.has(index)) return;
      const key = keyOf(el);
      if (key === null) return;
      const match = waiting.get(key)?.shift();
      if (match === undefined) return;
      usedFrom.add(match);
      usedTo.add(index);
      pairs.push([match, index, rule]);
    });
  }
  // Only the outermost pair moves: a pair whose entered element has a paired ancestor travels.
  const pairedTo = new Set([...usedTo].map((index) => entered[index].key));
  const byKey = new Map(entered.map((el) => [el.key, el]));
  const carried = (el) => {
    const seen = new Set([el.key]);
    for (let up = el.inside; present(up) && !seen.has(up);) {
      if (pairedTo.has(up)) return true;
      seen.add(up);
      up = byKey.get(up)?.inside;
    }
    return false;
  };
  return {
    pairs: pairs.map(([a, b, rule]) => [left[a].key, entered[b].key, rule]),
    enter: entered.filter((_, i) => !usedTo.has(i)).map((el) => el.key),
    leave: left.filter((_, i) => !usedFrom.has(i)).map((el) => el.key),
    geometry: pairs
      .map(([, b]) => entered[b])
      .filter((el) => !carried(el))
      .map((el) => el.key),
  };
}
