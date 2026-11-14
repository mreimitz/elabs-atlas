/**
 * The text half of a reorder, shared by the kinds whose manual layout only reorders a list
 * (DG-93 D2c marketecture `children`, DG-96 T4 tree `children` and root `nodes`): put the items
 * of one YAML list in a new order, each item moving whole with its exact characters. Extracted
 * unchanged from `marketecture-edit.ts`. React-free.
 *
 * - **Block list**: an item is the lines from the end of the previous item (or the list key's
 *   line) through its own last line, so a comment above an entry, and a comment indented deeper
 *   than its dash below it, travel with it. The items are joined with the file's line ending.
 * - **Flow list** (`[a, b, c]`): the item texts trade slots; the separators and any comment
 *   between them stay where they are.
 *
 * Returns `null` when the list cannot be permuted in place (an alias item that resolves to its
 * anchor's range elsewhere, a dash that does not start its line); the caller then refuses.
 */
import type { SourceMap } from "./source-map";

const lineStart = (text: string, at: number) =>
  text.lastIndexOf("\n", at - 1) + 1;

function nextLine(text: string, at: number): number {
  const newline = text.indexOf("\n", at);
  return newline === -1 ? text.length : newline + 1;
}

function trimEnd(text: string, start: number, end: number): number {
  let at = end;
  while (at > start && /\s/.test(text[at - 1] ?? "")) at -= 1;
  return at;
}

const eolOf = (text: string) => (/\r\n/.test(text) ? "\r\n" : "\n");

/** Structural equality of parsed YAML values (plain objects, arrays and scalars). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  return (
    ak.length === bk.length &&
    ak.every(
      (key) =>
        key in b &&
        deepEqual(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        ),
    )
  );
}

/** The path of item `index` of the list at `list`, as the source map addresses it. */
export const itemPath = (list: string, index: number) => `${list}[${index}]`;

/**
 * `text` with the list at path `list` (its `count` items) holding its items in `pick` order (old
 * indices: slot `i` gets old item `pick[i]`), or null.
 */
export function permuteListText(
  text: string,
  sourceMap: SourceMap,
  list: string,
  count: number,
  pick: readonly number[],
): string | null {
  const listRange = sourceMap.values.get(list);
  const keyRange = sourceMap.keys.get(list);
  const ranges = Array.from({ length: count }, (_, i) =>
    sourceMap.values.get(itemPath(list, i)),
  );
  if (!listRange || !keyRange || ranges.some((range) => !range)) return null;
  const items = ranges as [number, number][];
  // An alias item resolves to its anchor's range elsewhere: do not guess.
  const inOrder = items.every(
    ([from, to], i) =>
      from >= listRange[0] &&
      to <= listRange[1] &&
      from < to &&
      (i === 0 || from >= items[i - 1]![1]),
  );
  if (!inOrder) return null;

  if (text[listRange[0]] === "[") {
    // Flow list: the item texts trade slots; separators and comments stay where they are.
    const bodies = items.map(([from, to]) => text.slice(from, to));
    let out = "";
    let at = 0;
    items.forEach(([from, to], slot) => {
      out += text.slice(at, from) + bodies[pick[slot]!];
      at = to;
    });
    return out + text.slice(at);
  }
  // Block list: a chunk is the lines from the end of the previous item (or the key's line)
  // through its own last line, so a comment above an entry travels with it.
  const eol = eolOf(text);
  const blocks = items.map(([from, to]) => {
    const start = lineStart(text, from);
    const dash = text.slice(start, from);
    if (!/^\s*-\s+$/.test(dash)) return null;
    let end = nextLine(text, trimEnd(text, from, to));
    // Comment lines indented deeper than the dash belong to this entry, not the next.
    for (;;) {
      const line = text.slice(end, nextLine(text, end));
      const indent = /^( *)#/.exec(line)?.[1]?.length;
      if (indent === undefined || indent <= dash.indexOf("-")) break;
      end = nextLine(text, end);
    }
    return { start, end };
  });
  if (blocks.some((block) => !block)) return null;
  const spans = blocks.map((block, i) => ({
    start: i === 0 ? nextLine(text, keyRange[1]) : blocks[i - 1]!.end,
    end: block!.end,
  }));
  if (spans[0]!.start > blocks[0]!.start) return null;
  const tail = /(\r?\n)?$/.exec(
    text.slice(spans.at(-1)!.start, spans.at(-1)!.end),
  )![0];
  const bodies = spans.map(({ start, end }) =>
    text.slice(start, end).replace(/\r?\n$/, ""),
  );
  const from = spans[0]!.start;
  const to = spans.at(-1)!.end;
  return (
    text.slice(0, from) +
    pick.map((i) => bodies[i]).join(eol) +
    tail +
    text.slice(to)
  );
}
