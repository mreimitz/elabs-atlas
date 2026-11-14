/**
 * DG-191: the document editor's one suggestion engine, apart from any editor or React. A list
 * of suggestions (title, optional subtext, icon, group and aliases each) is ranked against a
 * query, grouped under its headings, and stepped through with the keys every suggestion list
 * shares (↑ ↓ move, Enter and Tab choose, Escape closes). The slash menu finds its query with
 * brand-ui's `findTriggerQuery` at any word start; the toolbar's Insert palette takes it from its
 * search box. Both draw the result with `SuggestionList`.
 */
import { findTriggerQuery, stepIndex } from "@elabs-ai/components-ui";
import type { ToolIcon } from "../toolbar/tools";

export interface Suggestion<V = unknown> {
  /** Stable and unique within one list (the list item's value). */
  id: string;
  title: string;
  /** A short line under the title. */
  subtext?: string;
  icon?: ToolIcon;
  /** The heading the suggestion is listed under. */
  group?: string;
  /** Other names the query matches (`img`, `pic` and `figure` for Picture). */
  aliases?: readonly string[];
  /** DG-285: a visual suggestion's preview; a gallery draws it as a tile (`SuggestionList`'s `pick`). */
  preview?: ToolIcon;
  value: V;
}

export interface SuggestionGroup<V = unknown> {
  heading?: string;
  items: Suggestion<V>[];
}

/** No match. */
const MISS = Number.POSITIVE_INFINITY;

const fold = (text: string) => text.toLocaleLowerCase();

/** The words of a title ("Quote on a dark band" → quote, on, a, dark, band). */
const wordsOf = (text: string) =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * How well one query word matches a suggestion, lower is better: the title starts with it (0),
 * an alias is it or starts with it (1), a word of the title starts with it (2), the title holds
 * it (3), an alias holds it (4), the group or the subtext holds it (5); otherwise no match.
 */
function wordScore(item: Suggestion, word: string): number {
  const title = fold(item.title);
  if (title.startsWith(word)) return 0;
  const aliases = (item.aliases ?? []).map(fold);
  if (aliases.some((alias) => alias.startsWith(word))) return 1;
  if (wordsOf(item.title).some((part) => part.startsWith(word))) return 2;
  if (title.includes(word)) return 3;
  if (aliases.some((alias) => alias.includes(word))) return 4;
  if (
    fold(item.group ?? "").includes(word) ||
    fold(item.subtext ?? "").includes(word)
  )
    return 5;
  return MISS;
}

/** The suggestion's score for `query` (every word must match), or null when it does not match. */
export function suggestionScore(
  item: Suggestion,
  query: string,
): number | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  let score = 0;
  for (const word of words) score += wordScore(item, word);
  return score === MISS ? null : score;
}

/**
 * The suggestions matching `query`, grouped: an empty query keeps every suggestion in its
 * order. Otherwise the groups are ordered by their best match and the suggestions within a group
 * by theirs, each falling back to the source order, so `pic` lists Picture first.
 */
export function rankSuggestions<V>(
  items: readonly Suggestion<V>[],
  query: string,
): SuggestionGroup<V>[] {
  const scored = items
    .map((item, index) => ({
      item,
      index,
      score: suggestionScore(item, query),
    }))
    .filter(
      (entry): entry is typeof entry & { score: number } =>
        entry.score !== null,
    );
  const groups = new Map<
    string | undefined,
    { best: number; first: number; entries: typeof scored }
  >();
  for (const entry of scored) {
    const group = groups.get(entry.item.group);
    if (group) {
      group.best = Math.min(group.best, entry.score);
      group.entries.push(entry);
    } else
      groups.set(entry.item.group, {
        best: entry.score,
        first: entry.index,
        entries: [entry],
      });
  }
  return [...groups.entries()]
    .sort(([, a], [, b]) => a.best - b.best || a.first - b.first)
    .map(([heading, group]) => ({
      heading,
      items: group.entries
        .sort((a, b) => a.score - b.score || a.index - b.index)
        .map((entry) => entry.item),
    }));
}

/** The grouped suggestions in the order they are listed (what ↑ and ↓ step through). */
export function flatSuggestions<V>(
  groups: readonly SuggestionGroup<V>[],
): Suggestion<V>[] {
  return groups.flatMap((group) => group.items);
}

export type SuggestionKey = "next" | "previous" | "choose" | "close";

/** What a key does in an open suggestion list, or null when the list leaves it alone. */
export function suggestionKey(event: {
  key: string;
  isComposing?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}): SuggestionKey | null {
  if (event.isComposing) return null;
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  if (event.key === "ArrowDown") return "next";
  if (event.key === "ArrowUp") return "previous";
  if (event.key === "Enter" && !event.shiftKey) return "choose";
  if (event.key === "Tab" && !event.shiftKey) return "choose";
  if (event.key === "Escape") return "close";
  return null;
}

/** The id one step from `active` in `list` (wrapping), or the first id when none is active. */
export function stepSuggestion(
  list: readonly Suggestion[],
  active: string | undefined,
  direction: 1 | -1,
): string | undefined {
  if (list.length === 0) return undefined;
  const from = list.findIndex((item) => item.id === active);
  if (from < 0) return list[direction === 1 ? 0 : list.length - 1]!.id;
  return list[stepIndex(list.length, from, direction)]!.id;
}

export interface TriggerMatch {
  /** The trigger character's offset in the text. */
  start: number;
  /** What follows the trigger, up to the caret. */
  query: string;
}

/**
 * The `trigger + query` run that ends at `caret` in `text`, when the trigger stands at a word
 * start (the text's start, or after a space, "(" or "["): "A word /pic" → { start: 7, query:
 * "pic" }. A space ends the query; "a/b" and "http://" open nothing.
 */
export function triggerAt(
  text: string,
  caret: number,
  trigger: string,
): TriggerMatch | null {
  return findTriggerQuery(text, caret, trigger, { boundary: "word" });
}
