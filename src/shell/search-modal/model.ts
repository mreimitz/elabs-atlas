/**
 * DG-482 (RS-38 contract 4): what the search modal lists, from the ranked answer of contract 3.
 * No React and no matching of its own over the server's data: the answer's order, tiers, ranges
 * and counts are drawn as they come. The only words this file compares are the typed words
 * against the local actions' titles (Actions after `>`), which are not server data.
 *
 * - `tabsOf` / `sectionsOf`: the kind tabs with counts and the sections of one tab.
 * - `recentSections` / `actionSections`: the lists without a request.
 * - `noticeOf` / `emptyOf` / `statusOf`: the notice line, the empty state and the polite status.
 * - `nextSelection` / `nextPart`: the wrapping selection and the part walk (Alt+Up, Alt+Down).
 * - `linkOf`: where Enter goes. `enterHint` / `keyHints`: the key row.
 */
import type {
  CommentSearchHit,
  DocumentKind,
  SearchHit,
  SearchPageWithComments,
} from "../../managed/guards";
import { directiveLine } from "../../managed/reference-picker/model";
import { SEARCH_LABELS } from "./labels";

/** The answer the modal draws (the `SearchPage` of contract 3, its comments included). */
export type Answer = Pick<SearchPageWithComments, "items"> &
  Partial<
    Pick<
      SearchPageWithComments,
      | "comments"
      | "stage"
      | "corrected"
      | "capped"
      | "partial"
      | "counts"
      | "nextCursor"
    >
  >;

/** The tabs in the contract's order (section 4): All, then one per kind. */
export const KIND_TABS = [
  "doc",
  "diagram",
  "story",
  "component",
  "product",
  "image",
  "catalog-entry",
  "comment",
] as const;
export type TabId = "all" | (typeof KIND_TABS)[number];

export interface Tab {
  id: TabId;
  label: string;
  count: number;
  /** The count as drawn: `1,000+` where the answer was capped at its bound. */
  shown: string;
}

/** The ranked search ranks the newest 1,000 matches (contract 2, O6). */
export const CAP = 1000;

/** The count of one tab: what the answer says, never recounted from the page. */
function countOf(answer: Answer | null, tab: TabId): number {
  if (!answer) return 0;
  const comments = answer.comments?.length ?? 0;
  if (tab === "comment") return comments;
  if (tab === "all")
    return (answer.counts?.all ?? answer.items.length) + comments;
  return (
    answer.counts?.byKind[tab] ??
    answer.items.filter((hit) => hit.kind === tab).length
  );
}

/**
 * The tabs of an answer: All, then each kind the answer holds at least one of, in the
 * contract's order (contract 4 section 4: a kind without hits has no tab).
 */
export function tabsOf(answer: Answer | null): Tab[] {
  return (["all", ...KIND_TABS] as const)
    .map((id) => {
      const count = countOf(answer, id);
      const atBound =
        Boolean(answer?.capped) && id !== "comment" && count >= CAP;
      return {
        id,
        label: SEARCH_LABELS.kindTabs[id],
        count,
        shown: atBound ? `${CAP.toLocaleString("en-US")}+` : String(count),
      };
    })
    .filter((tab) => tab.id === "all" || tab.count > 0);
}

// ── Rows and sections ─────────────────────────────────────────────────────────────────────

/** A recent asset as the model needs it (`RecentItem` of `recent-store` carries more). */
export interface RecentLike {
  id: string;
  title: string;
  kind: DocumentKind;
}

/** A local action as the model needs it. */
export interface ActionLike {
  id: string;
  title: string;
  keywords?: readonly string[];
}

export type Row<
  R extends RecentLike = RecentLike,
  A extends ActionLike = ActionLike,
> =
  | { type: "hit"; key: string; hit: SearchHit }
  | { type: "comment"; key: string; comment: CommentSearchHit }
  | { type: "recent"; key: string; item: R }
  | { type: "action"; key: string; action: A };

export type SectionId =
  | "recent"
  | "actions"
  | "titles"
  | "text"
  | "closest"
  | "fragments"
  | "catalog"
  | "comments";

export interface Section<
  R extends RecentLike = RecentLike,
  A extends ActionLike = ActionLike,
> {
  id: SectionId;
  label: string;
  count: number;
  rows: Row<R, A>[];
}

const hitRow = (hit: SearchHit): Row => ({
  type: "hit",
  key: `hit:${hit.id}`,
  hit,
});
const commentRow = (comment: CommentSearchHit): Row => ({
  type: "comment",
  key: `comment:${comment.threadId}`,
  comment,
});

function section(id: SectionId, rows: Row[]): Section {
  return { id, label: SEARCH_LABELS.sections[id], count: rows.length, rows };
}

/**
 * The sections of one tab, from the answer as it came (its order is the ranking). Titles and
 * headings are tiers 0 to 2, the text tiers 3 to 5; the stages `any` and `infix` name their one
 * section; catalog entries come after the assets and only in All; comments last.
 */
export function sectionsOf<
  R extends RecentLike = RecentLike,
  A extends ActionLike = ActionLike,
>(answer: Answer | null, tab: TabId): Section<R, A>[] {
  if (!answer) return [];
  const sections: Section[] = [];
  const named = (hit: SearchHit) => (hit.tier ?? 3) <= 2;
  if (tab !== "comment") {
    const assets = answer.items.filter((hit) =>
      tab === "all"
        ? hit.kind !== "catalog-entry"
        : tab === "catalog-entry"
          ? false
          : hit.kind === tab,
    );
    if (answer.stage === "any" || answer.stage === "infix") {
      const id = answer.stage === "any" ? "closest" : "fragments";
      if (assets.length > 0) sections.push(section(id, assets.map(hitRow)));
    } else {
      const titles = assets.filter(named).map(hitRow);
      const text = assets.filter((hit) => !named(hit)).map(hitRow);
      if (titles.length > 0) sections.push(section("titles", titles));
      if (text.length > 0) sections.push(section("text", text));
    }
    if (tab === "all" || tab === "catalog-entry") {
      const catalog = answer.items
        .filter((hit) => hit.kind === "catalog-entry")
        .map(hitRow);
      if (catalog.length > 0) sections.push(section("catalog", catalog));
    }
  }
  if (tab === "all" || tab === "comment") {
    const comments = (answer.comments ?? []).map(commentRow);
    if (comments.length > 0) sections.push(section("comments", comments));
  }
  // Answer rows are hits and comments only, so they fit any recent and action kinds.
  return sections as Section<R, A>[];
}

/** The rows of every section, in the order Up and Down walk them. */
export function rowsOf<R extends RecentLike, A extends ActionLike>(
  sections: readonly Section<R, A>[],
): Row<R, A>[] {
  return sections.flatMap((s) => s.rows);
}

const RECENT_SHOWN = 5;
const ACTIONS_SHOWN = 4;

/** An empty question: the recent assets (five), then the actions (four). No request. */
export function recentSections<R extends RecentLike, A extends ActionLike>(
  recent: readonly R[],
  actions: readonly A[],
): Section<R, A>[] {
  const out: Section<R, A>[] = [];
  const assets = recent.slice(0, RECENT_SHOWN);
  const shown = actions.slice(0, ACTIONS_SHOWN);
  if (assets.length > 0)
    out.push({
      id: "recent",
      label: SEARCH_LABELS.sections.recent,
      count: assets.length,
      rows: assets.map((item) => ({
        type: "recent" as const,
        key: `recent:${item.id}`,
        item,
      })),
    });
  if (shown.length > 0)
    out.push({
      id: "actions",
      label: SEARCH_LABELS.sections.actions,
      count: shown.length,
      rows: shown.map((action) => ({
        type: "action" as const,
        key: `action:${action.id}`,
        action,
      })),
    });
  return out;
}

/** The words after the `>` of an action question, or `null` when the question is not one. */
export function actionQuery(query: string): string | null {
  const text = query.trimStart();
  return text.startsWith(">") ? text.slice(1).trim() : null;
}

/** Local words: lower-cased, whitespace-split; every one must start a word of the action. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The actions the words after `>` reach (all of them for none), in their own order. */
export function actionSections<
  A extends ActionLike,
  R extends RecentLike = RecentLike,
>(actions: readonly A[], words: string): Section<R, A>[] {
  const wanted = wordsOf(words);
  const reached = actions.filter((action) => {
    const text = [action.title, ...(action.keywords ?? [])]
      .join(" ")
      .toLowerCase();
    return wanted.every((word) => text.includes(word));
  });
  if (reached.length === 0) return [];
  return [
    {
      id: "actions",
      label: SEARCH_LABELS.sections.actions,
      count: reached.length,
      rows: reached.map((action) => ({
        type: "action" as const,
        key: `action:${action.id}`,
        action,
      })),
    },
  ];
}

// ── Notice, empty state, status ───────────────────────────────────────────────────────────

export type Notice =
  | { kind: "partial" }
  | { kind: "corrected"; word: string; typed: string }
  | { kind: "any" }
  | { kind: "capped" };

/** One notice at a time: an unfinished search first, then the stage, then the bound. */
export function noticeOf(answer: Answer | null, typed: string): Notice | null {
  if (!answer) return null;
  if (answer.partial) return { kind: "partial" };
  if (answer.stage === "corrected" && answer.corrected)
    return { kind: "corrected", word: answer.corrected, typed: typed.trim() };
  if (answer.stage === "any") return { kind: "any" };
  if (answer.capped) return { kind: "capped" };
  return null;
}

/** The no-result state, or `null` while the answer has anything to list. */
export function emptyOf(
  answer: Answer | null,
  typed: string,
  { filtered }: { filtered: boolean },
): { typed: string; filtered: boolean } | null {
  if (!answer) return null;
  const any = answer.items.length > 0 || (answer.comments?.length ?? 0) > 0;
  if (any) return null;
  return { typed: typed.trim().replace(/\s+/g, " "), filtered };
}

/** The polite status text: the shown tab's count, or no results. Empty before an answer. */
export function statusOf(
  answer: Answer | null,
  _typed: string,
  tab: TabId = "all",
): string {
  if (!answer) return "";
  const count = countOf(answer, tab);
  return count === 0
    ? SEARCH_LABELS.status.none
    : SEARCH_LABELS.status.results(count);
}

// ── Keys ──────────────────────────────────────────────────────────────────────────────────

/** The index the key moves the selection to, wrapping; `-1` when there is no row. */
export function nextSelection(
  rows: readonly unknown[],
  index: number,
  key: string,
): number {
  const n = rows.length;
  if (n === 0) return -1;
  switch (key) {
    case "ArrowDown":
      return index < 0 ? 0 : (index + 1) % n;
    case "ArrowUp":
      return index < 0 ? n - 1 : (index - 1 + n) % n;
    case "Home":
      return 0;
    case "End":
      return n - 1;
    default:
      return index;
  }
}

/** Alt+Up, Alt+Down: the previous or next part the answer shows for the hit, wrapping. */
export function nextPart(
  hit: SearchHit,
  part: number,
  direction: "up" | "down",
): number {
  const n = hit.parts?.length ?? 0;
  if (n < 2) return 0;
  return direction === "down" ? (part + 1) % n : (part - 1 + n) % n;
}

/**
 * Where Enter and "Open" go: the shown part's link for tiers 2 to 5, the document itself for
 * tiers 0 and 1 (and for a hit whose answer holds no part).
 */
export function linkOf(hit: SearchHit, part: number): string {
  const document = `#m/doc/${hit.id}`;
  if ((hit.tier ?? 3) < 2) return document;
  return hit.parts?.[part]?.link ?? document;
}

/** A kind the person can open for editing (a catalog entry and a comment cannot). */
export function canEdit(hit: SearchHit): boolean {
  return hit.kind !== "catalog-entry";
}

export interface HintState {
  list: "answer" | "recent" | "actions" | "empty";
  row?: Row<RecentLike, ActionLike> | Row;
  /** How many rows the list has. */
  rows?: number;
}

/** What Enter does on the selected row, in the words of the key row; `null` with no row. */
export function enterHint(state: HintState): string | null {
  const row = state.row;
  if (!row) return null;
  switch (row.type) {
    case "action":
      return SEARCH_LABELS.hints.run;
    case "hit":
      return (row.hit.tier ?? 3) >= 2 && (row.hit.parts?.length ?? 0) > 0
        ? SEARCH_LABELS.hints.openAtMatch
        : SEARCH_LABELS.hints.open;
    default:
      return SEARCH_LABELS.hints.open;
  }
}

export interface KeyHint {
  /** `Mod` and `Alt` are replaced by the platform's caps where they are drawn. */
  keys: string[];
  label: string;
}

/** The key row: only the keys that apply to what is selected now (contract 4 section 9). */
export function keyHints(state: HintState): KeyHint[] {
  const out: KeyHint[] = [];
  if ((state.rows ?? 0) > 1)
    out.push({ keys: ["↑", "↓"], label: SEARCH_LABELS.hints.move });
  const enter = enterHint(state);
  if (enter) out.push({ keys: ["↵"], label: enter });
  const row = state.row;
  if (row?.type === "hit" && canEdit(row.hit))
    out.push({ keys: ["Mod", "↵"], label: SEARCH_LABELS.hints.edit });
  if (row?.type === "hit" && (row.hit.parts?.length ?? 0) > 1)
    out.push({
      keys: ["Alt", "↑", "↓"],
      label: SEARCH_LABELS.hints.matchInside,
    });
  out.push({ keys: ["Esc"], label: SEARCH_LABELS.hints.close });
  return out;
}

// ── Drawing helpers ───────────────────────────────────────────────────────────────────────

/**
 * Whether the status line says "Searching…": a question with no answer yet, or one whose next
 * answer is still awaited after the progress delay (the older answer stays drawn meanwhile).
 */
export function isSearching(
  pending: boolean,
  hasAnswer: boolean,
  slow: boolean,
): boolean {
  return pending && (!hasAnswer || slow);
}

/**
 * The figure the preview draws for a hit's part: the slide picture only for a story's slide
 * (`storySlide` draws slides alone, a scene would show a placeholder), the part sheet otherwise.
 */
export function figureOf(
  kind: string,
  part: { type: string },
): "slide" | "sheet" {
  return kind === "story" && part.type === "slide" ? "slide" : "sheet";
}

/**
 * The identifier a part is named by when nothing else of it is marked: the part index matches a
 * part's id and references too (RS-38 part-index and ranking contracts), but the answer's part
 * (contract 3) carries ranges for its label and text only, so a part whose label and text show
 * no mark shows its own id as the evidence (local search's "ID" line). Nothing is matched here;
 * an id that is the shown label adds nothing and gives null.
 */
export function idEvidence(part: {
  id: string | null;
  label?: string;
  labelRanges: readonly unknown[];
  snippet?: { ranges: readonly unknown[] };
}): string | null {
  const id = part.id?.trim();
  if (!id) return null;
  if (part.label !== undefined && part.label.trim() === id) return null;
  if (part.labelRanges.length > 0) return null;
  if (part.snippet && part.snippet.ranges.length > 0) return null;
  return id;
}

/**
 * The ranges to mark: the answer's own, with neighbours that only whitespace separates joined
 * into one mark (contract 4 section 5). Nothing is matched here; no range is added.
 */
export function joinRanges(
  text: string,
  ranges: readonly { start: number; end: number }[],
): { start: number; end: number }[] {
  const sorted = [...ranges]
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  for (const range of sorted) {
    const last = out.at(-1);
    if (last && /^\s*$/.test(text.slice(last.end, range.start)))
      last.end = Math.max(last.end, range.end);
    else out.push({ ...range });
  }
  return out;
}

/** The directive "Copy reference" puts on the clipboard; `null` for a kind that has none. */
export function referenceLine(
  hit: Pick<SearchHit, "id" | "kind">,
): string | null {
  switch (hit.kind) {
    case "catalog-entry":
      return null;
    case "doc":
      return directiveLine({
        name: "include",
        attributes: { ref: `ws/${hit.id}` },
      });
    case "product":
      return directiveLine({
        name: "product",
        attributes: { ref: `ws/${hit.id}` },
      });
    case "project":
      return directiveLine({
        name: "project",
        attributes: { ref: `ws/${hit.id}` },
      });
    default:
      return directiveLine({
        name: "diagram",
        attributes: { ref: `ws/${hit.id}` },
      });
  }
}

/** The preview's outline: at most eight parts of the answer, and how many more there are. */
export function outlineOf(hit: SearchHit): {
  parts: NonNullable<SearchHit["parts"]>;
  hidden: number;
} {
  const parts = hit.parts ?? [];
  const shown = parts.slice(0, 8);
  return {
    parts: shown,
    hidden: parts.length - shown.length + (hit.more ?? 0),
  };
}

const SHORT_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});
const SHORT_DATE_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/**
 * A row's date in the state images' short form ("20 Nov"), with the year only when it is not
 * this year. A value that is not a date comes back as it is.
 */
export function shortDate(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.getFullYear() === now.getFullYear()
    ? SHORT_DATE.format(date)
    : SHORT_DATE_YEAR.format(date);
}

/** Who wrote a comment hit: the author's name, or "Someone" when the thread has none. */
export function commentAuthorName(
  comment: Pick<CommentSearchHit, "author">,
): string {
  return comment.author?.displayName || SEARCH_LABELS.commentAuthorUnknown;
}

/** The title of a comment row: "<author> on <asset>". */
export function commentTitle(
  comment: Pick<CommentSearchHit, "author" | "documentTitle">,
): string {
  return SEARCH_LABELS.commentOn(
    commentAuthorName(comment),
    comment.documentTitle,
  );
}
