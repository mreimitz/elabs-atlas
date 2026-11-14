/**
 * DG-192 — what the ⌘K palette lists, React-free: its fixed groups in order (Actions, Diagrams,
 * Documents, Components, DG-256's Products, Folders, Catalog, and DG-216's Comments), one row per item however many sources name it, the
 * rows the typed words reach, at most `PALETTE_GROUP_LIMIT` per group until that group is
 * expanded ("Show all"), and where each title holds the words (its highlight).
 *
 * The palette filters here, not with cmdk's own fuzzy filter: cmdk re-sorts rows by score, which
 * would break the group order and the per-group limit.
 */
import type { MatchRange } from "../spec/search-fields";

export type PaletteGroupId =
  | "actions"
  | "diagrams"
  | "documents"
  | "stories"
  | "projects"
  | "images"
  | "components"
  | "products"
  | "folders"
  | "catalog"
  | "content"
  | "comments";

/** The groups, in the order the palette shows them. */
export const PALETTE_GROUPS: readonly PaletteGroupId[] = [
  "actions",
  "diagrams",
  "documents",
  "stories",
  "projects",
  "images",
  "components",
  "products",
  "folders",
  "catalog",
  "comments",
];

/**
 * DG-284 (owner decision Q9, 2026-10-31): the order the palette shows its sections in. A search
 * hit whose title does not hold the query lists in "Matches in content", after every kind group
 * and before Comments, which stay last.
 */
export const PALETTE_SECTIONS: readonly PaletteGroupId[] = [
  "actions",
  "diagrams",
  "documents",
  "stories",
  "projects",
  "images",
  "components",
  "products",
  "folders",
  "catalog",
  "content",
  "comments",
];

/** Rows a group shows before its "Show all" row. */
export const PALETTE_GROUP_LIMIT = 5;

/** One thing the palette can list. */
export interface PaletteEntry {
  /** Identity: an item named by several sources (a tab, a recent, a search hit) is one row. */
  id: string;
  group: PaletteGroupId;
  title: string;
  /** More words the query may match: an action's synonyms, a search hit's matched snippets. */
  keywords?: readonly string[];
  /** The server's search matched this item for the query: it is listed even when the words sit
   * in its text rather than its title. */
  matched?: boolean;
  /** Where the item is (its folder trail), which the "title plus path" tier reads. */
  location?: string;
}

export interface PaletteRow<E extends PaletteEntry> {
  entry: E;
  /** Where the query's words sit in the title. */
  ranges: MatchRange[];
}

export interface PaletteGroup<E extends PaletteEntry> {
  id: PaletteGroupId;
  rows: PaletteRow<E>[];
  /** Rows past the limit, shown once the group is expanded (`0`: no "Show all" row). */
  hidden: number;
}

/** A query's words: lower-cased, whitespace-split. A row must contain every word. */
export function paletteWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Words this short match only where a word starts ("new d" is New diagram, not New folder). */
const PREFIX_ONLY = 2;

/**
 * Where `word` sits in `text` (both lower-cased), or `-1`: anywhere inside a word, as the
 * sidebar's search matches, except that a one- or two-letter word must start a word.
 */
function wordAt(text: string, word: string): number {
  if (word.length > PREFIX_ONLY) return text.indexOf(word);
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1))
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1] ?? "")) return at;
  return -1;
}

/** Every word is in the entry's title or keywords (or the server matched it). */
export function entryMatches(entry: PaletteEntry, words: readonly string[]) {
  if (words.length === 0 || entry.matched) return true;
  const text = [entry.title, ...(entry.keywords ?? [])].join(" ").toLowerCase();
  return words.every((word) => wordAt(text, word) >= 0);
}

/** Where `words` occur in `title`, merged and in order (the first occurrence of each word). */
export function titleRanges(
  title: string,
  words: readonly string[],
): MatchRange[] {
  const lower = title.toLowerCase();
  // A case fold that changes the length would misplace every range: highlight nothing.
  if (lower.length !== title.length) return [];
  const found = words
    .map((word) => ({ start: wordAt(lower, word), end: 0, word }))
    .filter((range) => range.start >= 0)
    .map(({ start, word }) => ({ start, end: start + word.length }))
    .sort((a, b) => a.start - b.start);
  const merged: MatchRange[] = [];
  for (const range of found) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end)
      last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/** A title or phrase as compared: lower-cased, its runs of spaces one space, trimmed. */
const normal = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Whether `phrase` starts at a word start in `text` and, when `whole`, also ends at a word end.
 */
function phraseAt(text: string, phrase: string, whole: boolean): boolean {
  for (
    let at = text.indexOf(phrase);
    at >= 0;
    at = text.indexOf(phrase, at + 1)
  ) {
    const starts = at === 0 || !WORD_CHAR.test(text[at - 1] ?? "");
    const ends = !WORD_CHAR.test(text[at + phrase.length] ?? "");
    if (starts && (!whole || ends)) return true;
  }
  return false;
}

/** Whether `word` is in `text`, a one- or two-letter word only as a whole word. */
const holds = (text: string, word: string) =>
  word.length > PREFIX_ONLY ? text.includes(word) : phraseAt(text, word, true);

/**
 * DG-284 (RS-24 §"Global search layout and ranking"): the tier of an entry the query reaches,
 * lowest first. 0, its title is the query; 1, its title holds the query's words in order from a
 * word start (a short last word as a whole word, so "Figure 1" is not "Figure 11"); 2, its title
 * holds every word (short words whole); 3, its title and location hold them between them; 4,
 * only its content (a server match or a keyword) does.
 */
export function paletteTier(
  entry: PaletteEntry,
  words: readonly string[],
): 0 | 1 | 2 | 3 | 4 {
  const title = normal(entry.title);
  const phrase = words.join(" ");
  if (title === phrase) return 0;
  const lastShort = (words[words.length - 1]?.length ?? 0) <= PREFIX_ONLY;
  if (phraseAt(title, phrase, lastShort)) return 1;
  if (words.every((word) => holds(title, word))) return 2;
  const located = `${title} ${normal(entry.location ?? "")}`;
  if (words.every((word) => holds(located, word))) return 3;
  return 4;
}

/** Groups whose rows keep their own group whatever matched: actions and comment threads. */
const OWN_GROUP = new Set<PaletteGroupId>(["actions", "comments"]);

/**
 * The palette's groups for `query`: the first matching entry of each id only (an item named by
 * a tab, a recent and a search hit is one row; two items with the same title stay two), grouped
 * in `PALETTE_SECTIONS` order, empty groups left out, each cut at `limit` unless `expanded`.
 * With a query, each group lists by tier (`paletteTier`); within a tier the callers' order
 * holds (open tabs, then recents, then the search's own order). A search hit only its content
 * reaches lists in "Matches in content" (owner decision Q9, 2026-10-31).
 */
export function paletteGroups<E extends PaletteEntry>(
  entries: readonly E[],
  query: string,
  expanded: ReadonlySet<PaletteGroupId> = new Set(),
  limit = PALETTE_GROUP_LIMIT,
): PaletteGroup<E>[] {
  const words = paletteWords(query);
  const seen = new Set<string>();
  const byGroup = new Map<
    PaletteGroupId,
    { row: PaletteRow<E>; tier: number; at: number }[]
  >();
  entries.forEach((entry, at) => {
    if (seen.has(entry.id) || !entryMatches(entry, words)) return;
    seen.add(entry.id);
    const tier = words.length ? paletteTier(entry, words) : 0;
    const group =
      tier === 4 && !OWN_GROUP.has(entry.group) ? "content" : entry.group;
    const rows = byGroup.get(group) ?? [];
    rows.push({
      row: { entry, ranges: titleRanges(entry.title, words) },
      tier,
      at,
    });
    byGroup.set(group, rows);
  });
  return PALETTE_SECTIONS.flatMap((id) => {
    const ranked = byGroup.get(id);
    if (!ranked?.length) return [];
    const rows = ranked
      .sort((a, b) => a.tier - b.tier || a.at - b.at)
      .map(({ row }) => row);
    const all = expanded.has(id) || rows.length <= limit;
    return [
      {
        id,
        rows: all ? rows : rows.slice(0, limit),
        hidden: all ? 0 : rows.length - limit,
      },
    ];
  });
}

/**
 * The group a hosted asset lists in, by its actual kind. A story, project or image must not
 * appear to be a Markdown document just because all of them have stored source text.
 */
export function documentGroup(
  kind: string | undefined,
  component = false,
): PaletteGroupId {
  switch (kind) {
    case "catalog-entry":
      return "catalog";
    case "doc":
    case "story-template":
      return "documents";
    case "image":
      return "images";
    case "story":
      return "stories";
    case "project":
      return "projects";
    case "product":
      return "products";
    case "component":
      return "components";
    default:
      return component ? "components" : "diagrams";
  }
}

/** Folder names from the top of a folder's tree down to the folder itself, as far as known. */
export function folderTrail(
  folderId: string | null | undefined,
  folders: readonly { id: string; parentId: string | null; name: string }[],
): string[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: string[] = [];
  let current = folderId ? byId.get(folderId) : undefined;
  for (let depth = 0; current && depth < 16; depth += 1) {
    trail.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return trail;
}
