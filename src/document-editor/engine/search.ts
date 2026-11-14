/**
 * DG-194: search and replace in the visual editor (Source keeps Monaco's own find). The words
 * are matched inside each text block, ignoring case; a match never runs across a picture, a
 * figure or another inline object, and never into a block that keeps its own text (a chart's
 * data, a hero). Every match is drawn as the brand's match highlight (MatchHighlight's tokens:
 * `bg-highlight`, the current one `bg-highlight-active`) by decorations, which are not part of
 * the document, so searching never changes the stored text.
 *
 * Replace changes the current match and moves on to the next one; Replace all changes every
 * match in one transaction, closed off in the history, so one Undo puts all of them back.
 * Replacing writes text through the editor's own `insertText`, so the replaced words keep the
 * marks the first replaced letter had (bold stays bold) and the write-back serializes them as
 * any typed text.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { closeHistory } from "@milkdown/kit/prose/history";
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchState {
  query: string;
  matches: SearchMatch[];
  /** The current match's index; -1 when there is none. */
  current: number;
}

/** Drawn on every match and on the current one (brand-ui MatchHighlight's tokens). */
export const SEARCH_MATCH_CLASS =
  "atlas-search-match rounded-sm bg-highlight text-highlight-foreground";
export const SEARCH_CURRENT_CLASS =
  "atlas-search-match rounded-sm bg-highlight-active text-highlight-active-foreground";

export const searchKey = new PluginKey<SearchState>("atlas-search");

const EMPTY: SearchState = { query: "", matches: [], current: -1 };
/** Stands in for an inline object, so no match runs across it. */
const OBJECT = "￼";

type Meta =
  | { type: "query"; query: string; from: number }
  | { type: "current"; current: number };

/** One letter in lower case when that keeps it one letter long (positions stay aligned). */
function fold(text: string): string {
  let out = "";
  for (const letter of text) {
    const lower = letter.toLowerCase();
    out += lower.length === letter.length ? lower : letter;
  }
  return out;
}

/** Every match of `query` in the document's text blocks, in document order, ignoring case. */
export function findMatches(doc: ProseNode, query: string): SearchMatch[] {
  if (!query) return [];
  const needle = fold(query);
  const matches: SearchMatch[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      let text = "";
      const at: number[] = [];
      node.forEach((child, offset) => {
        const start = pos + 1 + offset;
        if (child.isText) {
          const value = child.text ?? "";
          for (let i = 0; i < value.length; i++) at.push(start + i);
          text += value;
        } else {
          at.push(start);
          text += OBJECT;
        }
      });
      const haystack = fold(text);
      let index = haystack.indexOf(needle);
      while (index !== -1) {
        matches.push({
          from: at[index]!,
          to: at[index + needle.length - 1]! + 1,
        });
        index = haystack.indexOf(needle, index + needle.length);
      }
      return false;
    }
    // A block that keeps its own text (a chart's data, a hero) is not searched.
    return !node.type.spec.atom;
  });
  return matches;
}

/** The first match at or after `from`, wrapping to the first; -1 without any. */
function firstFrom(matches: SearchMatch[], from: number): number {
  if (matches.length === 0) return -1;
  const index = matches.findIndex((match) => match.from >= from);
  return index === -1 ? 0 : index;
}

export const atlasSearchPlugin = new Plugin<SearchState>({
  key: searchKey,
  state: {
    init: () => EMPTY,
    apply(tr, value) {
      const meta = tr.getMeta(searchKey) as Meta | undefined;
      if (meta?.type === "query") {
        const matches = findMatches(tr.doc, meta.query);
        return {
          query: meta.query,
          matches,
          current: firstFrom(matches, meta.from),
        };
      }
      if (meta?.type === "current")
        return {
          ...value,
          current:
            value.matches.length === 0
              ? -1
              : Math.min(Math.max(meta.current, 0), value.matches.length - 1),
        };
      if (!tr.docChanged || !value.query) return value;
      const matches = findMatches(tr.doc, value.query);
      const before = value.matches[value.current];
      const from = before ? tr.mapping.map(before.from) : 0;
      return { query: value.query, matches, current: firstFrom(matches, from) };
    },
  },
  props: {
    decorations(state) {
      const value = searchKey.getState(state);
      if (!value || value.matches.length === 0) return null;
      return DecorationSet.create(
        state.doc,
        value.matches.map((match, index) =>
          Decoration.inline(match.from, match.to, {
            class:
              index === value.current
                ? SEARCH_CURRENT_CLASS
                : SEARCH_MATCH_CLASS,
            "data-search-match": index === value.current ? "current" : "match",
          }),
        ),
      );
    },
  },
});

/** The editor plugin (Milkdown's wrapper around the ProseMirror one). */
export const atlasSearch = $prose(() => atlasSearchPlugin);

/** The search's state: the words, their matches and the current one. */
export function searchStateOf(state: EditorState): SearchState {
  return searchKey.getState(state) ?? EMPTY;
}

function select(tr: Transaction, match: SearchMatch | undefined): Transaction {
  if (!match) return tr;
  return tr
    .setSelection(TextSelection.create(tr.doc, match.from, match.to))
    .scrollIntoView();
}

/** Searches for `query` (empty: no search); the first match from the selection is current. */
export function setSearchQuery(view: EditorView, query: string): void {
  const tr = view.state.tr.setMeta(searchKey, {
    type: "query",
    query,
    from: view.state.selection.from,
  } satisfies Meta);
  tr.setMeta("addToHistory", false);
  view.dispatch(tr);
  const next = searchStateOf(view.state);
  if (next.current >= 0)
    view.dispatch(select(view.state.tr, next.matches[next.current]));
}

/** Moves to the next (1) or the previous (-1) match, wrapping round; selects and shows it. */
export function searchStep(view: EditorView, direction: 1 | -1): void {
  const { matches, current } = searchStateOf(view.state);
  if (matches.length === 0) return;
  const index = (current + direction + matches.length) % matches.length;
  const tr = view.state.tr.setMeta(searchKey, {
    type: "current",
    current: index,
  } satisfies Meta);
  view.dispatch(select(tr, matches[index]));
}

function write(
  tr: Transaction,
  match: SearchMatch,
  replacement: string,
): Transaction {
  return replacement
    ? tr.insertText(replacement, match.from, match.to)
    : tr.delete(match.from, match.to);
}

/**
 * Replaces the current match with `replacement` and makes the next match after it current
 * (words that hold the searched ones are not found again in place). False: nothing to replace.
 */
export function replaceCurrent(view: EditorView, replacement: string): boolean {
  const { matches, current } = searchStateOf(view.state);
  const match = matches[current];
  if (!match) return false;
  const end = match.from + replacement.length;
  view.dispatch(write(view.state.tr, match, replacement));
  const next = searchStateOf(view.state);
  const index = firstFrom(next.matches, end);
  if (index >= 0)
    view.dispatch(
      select(
        view.state.tr.setMeta(searchKey, {
          type: "current",
          current: index,
        } satisfies Meta),
        next.matches[index],
      ),
    );
  return true;
}

/** Replaces every match in one transaction (one Undo step); the number replaced. */
export function replaceAll(view: EditorView, replacement: string): number {
  const { matches } = searchStateOf(view.state);
  if (matches.length === 0) return 0;
  let tr = closeHistory(view.state.tr);
  for (let i = matches.length - 1; i >= 0; i--)
    tr = write(tr, matches[i]!, replacement);
  view.dispatch(tr.scrollIntoView());
  return matches.length;
}
