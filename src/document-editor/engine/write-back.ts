/**
 * DG-158: how the visual editor writes its Markdown back without rewriting what the author did
 * not touch. A Markdown serializer normalises everything it prints (list markers, emphasis
 * markers, attribute quoting, escapes), so a document that passed through it once would differ
 * from the stored text in every block. Instead, the serialized text and the stored body are
 * both read as top-level blocks; a new block whose normalised form equals the normalised form
 * of a stored block is replaced by that stored block's original text, and only the blocks the
 * author changed, added or moved keep the serializer's spelling. The blank lines between two
 * kept blocks that were neighbours before are kept too; any other two blocks are parted as the
 * serializer parted them.
 *
 * A link reference definition (`[id]: address`) has no node in the editor: its references come
 * out as inline links. So every stored block is normalised with the stored definitions after
 * it (a paragraph with `[text][id]` then matches its inline-link spelling), the definitions are
 * left out of the matching and stay where they stood between kept blocks. One the merge did not
 * carry over (it stood beside a changed block) is put back before the next kept block that
 * followed it, or at the end, so a kept reference never loses its address.
 *
 * Pure: `normalize` is the editor's own parse-then-serialize of one block (so both sides are
 * spelled by the same serializer), and `blocksOf` lists a text's top-level blocks with their
 * offsets (the shared Markdown parser, `parseMarkdown`, keeps positions). Neither is imported
 * here, so the merge is testable with any pair.
 */

export interface SourceBlock {
  /** Start offset in the text. */
  start: number;
  /** End offset (exclusive). */
  end: number;
  /** A link reference definition (`[id]: address`), which the editor has no node for. */
  definition?: boolean;
}

export interface WriteBackTools {
  /** The top-level blocks of `text`, in order, with their offsets. */
  blocksOf(text: string): SourceBlock[];
  /** `text` parsed and serialized by the editor's pipeline (the spelling the editor writes). */
  normalize(text: string): string;
}

interface Kept {
  text: string;
  normal: string;
  /** Index in the stored block list, for the neighbour test. */
  index: number;
}

/**
 * The stored body after the editor's `serialized` text is merged into it: the editor's blocks in
 * the editor's order, each unchanged block in its stored spelling.
 */
export function mergeWriteBack(
  stored: string,
  serialized: string,
  tools: WriteBackTools,
): string {
  const all = tools.blocksOf(stored);
  const definitions = all.filter((block) => block.definition);
  const storedBlocks = all.filter((block) => !block.definition);
  const newBlocks = tools.blocksOf(serialized);
  if (newBlocks.length === 0) return serialized.trim() === "" ? "" : serialized;
  const context = definitions
    .map((block) => `\n\n${stored.slice(block.start, block.end)}`)
    .join("");
  const old: Kept[] = storedBlocks.map((block, index) => {
    const text = stored.slice(block.start, block.end);
    return { text, normal: tools.normalize(text + context), index };
  });
  // The stored ranges copied into the result, so a definition outside all of them is added.
  const copied: [number, number][] = [];
  const copy = (start: number, end: number): string => {
    copied.push([start, end]);
    return stored.slice(start, end);
  };
  const fresh = newBlocks.map((block) =>
    serialized.slice(block.start, block.end),
  );
  // Which new block keeps which stored block: the longest common subsequence of normalised
  // forms, so a moved paragraph still matches once and blocks never match out of order.
  const match = lcs(
    fresh.map((text) => tools.normalize(text)),
    old.map((o) => o.normal),
  );
  // The stored lead (the blank lines after the front matter) stays when the first block stayed
  // the first block, as the tail does below.
  const firstKept = match[0] === undefined ? null : old[match[0]!]!;
  let out =
    firstKept?.index === 0 && storedBlocks.length > 0
      ? copy(0, storedBlocks[0]!.start)
      : "";
  const isCopied = (block: SourceBlock) =>
    copied.some(([start, end]) => start <= block.start && block.end <= end);
  let previousKept: Kept | null = null;
  let lastKept: Kept | null = null;
  for (let j = 0; j < fresh.length; j++) {
    const kept = match[j] === undefined ? null : old[match[j]!]!;
    const text = kept ? kept.text : fresh[j]!;
    if (j > 0) {
      const neighbours =
        kept && previousKept && kept.index === previousKept.index + 1;
      out += neighbours
        ? copy(
            storedBlocks[previousKept!.index]!.end,
            storedBlocks[kept!.index]!.start,
          )
        : // The serializer's own gap: a blank line between two blocks, one line break where
          // the parser splits a container nested with equal fences (`:::features` holding
          // `:::feature`) into pieces, so a block added inside it adds no blank line before
          // its closing fence.
          serialized.slice(newBlocks[j - 1]!.end, newBlocks[j]!.start) ||
          "\n\n";
    }
    if (kept) {
      // The definitions that stood between the last kept block and this one, not copied with
      // a gap, come back here, in their stored order.
      const from = lastKept ? storedBlocks[lastKept.index]!.end : 0;
      const to = storedBlocks[kept.index]!.start;
      for (const block of definitions)
        if (from <= block.start && block.end <= to && !isCopied(block))
          out += `${copy(block.start, block.end)}\n\n`;
      lastKept = kept;
    }
    out += text;
    previousKept = kept;
  }
  // The stored tail (its final newline, trailing blank lines) stays when the last block stayed
  // the last block; otherwise the body ends with one newline.
  const lastStored = storedBlocks.at(-1);
  if (
    previousKept &&
    lastStored &&
    previousKept.index === storedBlocks.length - 1
  )
    out += copy(lastStored.end, stored.length);
  else out += "\n";
  const lost = definitions.filter((block) => !isCopied(block));
  if (lost.length === 0) return out;
  return `${out.replace(/\n*$/, "")}${lost
    .map((block) => `\n\n${stored.slice(block.start, block.end)}`)
    .join("")}\n`;
}

/**
 * For each item of `a`, the index of the item of `b` it is paired with in a longest common
 * subsequence, or undefined. O(n·m), fine for a document's few hundred blocks.
 */
export function lcs(
  a: readonly string[],
  b: readonly string[],
): (number | undefined)[] {
  const n = a.length;
  const m = b.length;
  const table: Uint32Array[] = [];
  for (let i = 0; i <= n; i++) table.push(new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[i]![j] =
        a[i] === b[j]
          ? table[i + 1]![j + 1]! + 1
          : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const result: (number | undefined)[] = new Array(n).fill(undefined);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      result[i] = j;
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return result;
}
