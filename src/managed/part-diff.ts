/**
 * DG-146 step 7: a research bundle compared part by part (owner decision of 2026-10-16: "Compare
 * uses the same list and marks parts as added, removed or changed"). Pure: no React, no DOM.
 *
 * Input: the two exact texts of a comparison (`exactDiffTexts`); the server's compare stays the
 * exact whole-text diff. Each side is read with the shared parse (`parseBundleText`,
 * `bundleEntries`, `bundlePartsInReadingOrder`), never a second parser.
 *
 * - Entries: the topic (path null) and every part path of either side, as the page lists them
 *   (reading order: a part with a null path or repeating an earlier path is in no entry, nor is
 *   text past the part bound; the whole-text diff still shows it). A side that is not a bundle
 *   (no part with a valid path, `bundleEntries` null) is all topic: its whole text, no parts.
 * - Texts: the topic's runs from the start of the text to its end (the top front matter
 *   included); a part's from the start of its marker line to its end (marker, front matter and
 *   body), so a change to a part's front matter alone counts. The parse ends an entry where the
 *   next marker line starts, so the blank lines before that line belong to the entry above; the
 *   diff editor shows these exact texts.
 * - Marks: `added` (only after), `removed` (only before), `changed` (both, texts differ once
 *   their trailing whitespace is dropped), null (otherwise). Dropping it keeps the separator line
 *   from marking an untouched neighbour when a part is appended after the last one, the last
 *   part is removed, the last two swap or a plain document becomes a bundle. A renamed path is
 *   one removed and one added entry; a part that only moved (same path, same text) has no mark.
 *   A part that crosses the 2000-part bound between versions is marked by where it falls on each
 *   side: part 2001 (past the bound, in no entry) that becomes part 2000 shows as added.
 * - Order: the after side's reading order, with each removed part placed right after the entry
 *   it follows in the before side's reading order (kept or itself removed; the topic at worst).
 *   `bundleTree` then groups the list by folder, so a removed part keeps its place among its
 *   former siblings.
 * - What the list draws (`title`, `chapters`): the after side's, for a removed part (and for the
 *   topic when the after side is not a bundle) the before side's.
 *
 * Neither side a bundle: null, and the comparison is shown exactly as for any other document.
 */
import { bundlePartsInReadingOrder } from "../../server/managed/research-bundle.mjs";
import {
  bundleEntries,
  mayHoldParts,
  parseBundleText,
  type BundleChapter,
  type BundlePartMark,
} from "./bundle-parts";

/** One entry of a compared bundle: the topic (`path` null) or one part path. */
export interface PartDiffEntry {
  path: string | null;
  /** The list's title for it (see the header: the after side's, else the before side's). */
  title: string | null;
  /** Its chapters, from the same side as `title`. */
  chapters: BundleChapter[];
  /** Added, removed or changed; null when both texts are equal apart from trailing whitespace. */
  mark: BundlePartMark | null;
  /** Its text before; "" when it exists only after. */
  before: string;
  /** Its text after; "" when it existed only before. */
  after: string;
}

interface SideEntry {
  text: string;
  title: string | null;
  chapters: BundleChapter[];
}

interface Side {
  bundle: boolean;
  /** Entry paths in reading order, the topic (null) first. */
  order: (string | null)[];
  entries: Map<string | null, SideEntry>;
}

function readSide(text: string): Side {
  const parsed = mayHoldParts(text) ? parseBundleText(text) : null;
  const listed =
    parsed && parsed.parts.length ? bundleEntries(text, parsed) : null;
  if (!parsed || !listed)
    return {
      bundle: false,
      order: [null],
      entries: new Map([[null, { text, title: null, chapters: [] }]]),
    };
  // The same reading order `bundleEntries` lists; its ranges start at the marker line.
  const ranges = new Map(
    bundlePartsInReadingOrder(text, parsed).map(
      (range) => [range.path, range] as const,
    ),
  );
  const entries = new Map<string | null, SideEntry>();
  for (const entry of listed) {
    const range = ranges.get(entry.path);
    if (!range) continue;
    entries.set(entry.path, {
      text: text.slice(range.start, range.end),
      title: entry.title,
      chapters: entry.chapters,
    });
  }
  return { bundle: true, order: [...entries.keys()], entries };
}

/**
 * The per-entry comparison of a research bundle (rules in the header), or null when neither
 * text is a bundle.
 */
export function partDiff(
  before: string,
  after: string,
): PartDiffEntry[] | null {
  const was = readSide(before);
  const now = readSide(after);
  if (!was.bundle && !now.bundle) return null;
  // Each removed part follows its predecessor in the before side's reading order. Every before
  // entry has one predecessor, so a path has at most one removed part right after it.
  const follows = new Map<string | null, string>();
  let previous: string | null = null;
  for (const path of was.order) {
    if (path !== null && !now.entries.has(path)) follows.set(previous, path);
    previous = path;
  }
  const order: (string | null)[] = [];
  for (const path of now.order) {
    let at: string | null | undefined = path;
    while (at !== undefined) {
      order.push(at);
      at = follows.get(at);
    }
  }
  const entries: PartDiffEntry[] = [];
  for (const path of order) {
    const old = was.entries.get(path);
    const current = now.entries.get(path);
    const listed = now.bundle && current ? current : (old ?? current);
    if (!listed) continue;
    entries.push({
      path,
      title: listed.title,
      chapters: listed.chapters,
      mark: !old
        ? "added"
        : !current
          ? "removed"
          : old.text.trimEnd() === current.text.trimEnd()
            ? null
            : "changed",
      before: old?.text ?? "",
      after: current?.text ?? "",
    });
  }
  return entries;
}

/** The list's marks (`BundlePartsList`'s `marks`): each marked entry's mark by its path. */
export function partDiffMarks(
  entries: readonly PartDiffEntry[],
): Map<string | null, BundlePartMark> {
  const marks = new Map<string | null, BundlePartMark>();
  for (const entry of entries)
    if (entry.mark) marks.set(entry.path, entry.mark);
  return marks;
}
