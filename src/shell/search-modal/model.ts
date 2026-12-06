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
  SearchReference,
} from "../../managed/guards";
import type { CatalogEntry } from "../../catalog/catalog-entry";
import { directiveLine } from "../../managed/reference-picker/model";
import { SEARCH_LABELS } from "./labels";
import { findWordsOf, withFind } from "../../routes/find-param";
import { searchDisplayText } from "../../spec/search-fields";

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
      | "timeline"
      | "tagCounts"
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
  | { type: "action"; key: string; action: A }
  // DG-485: an insert-mode row; `line` is what Insert writes (null: it cannot be inserted).
  | {
      type: "reference";
      key: string;
      item: SearchReference;
      line: string | null;
      choose?: boolean;
    }
  // DG-516: a catalog entry of the insert mode's local catalog source; Enter chooses it.
  | { type: "catalog"; key: string; entry: CatalogEntry };

export type SectionId =
  | "recent"
  | "actions"
  | "titles"
  | "text"
  | "closest"
  | "fragments"
  | "catalog"
  | "comments"
  // DG-485: the insert mode's two sections.
  | "wholeAssets"
  | "parts"
  // DG-516: the local catalog source's entries of one vendor, with nothing typed.
  | `vendor:${string}`;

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

function section(
  id: Exclude<SectionId, `vendor:${string}`>,
  rows: Row[],
): Section {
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
    // DG-516: a catalog entry is chosen.
    case "catalog":
      return SEARCH_LABELS.insert.chooseHint;
    // DG-485: the insert mode inserts (a choose-only picker chooses).
    case "reference":
      return row.choose
        ? SEARCH_LABELS.insert.chooseHint
        : SEARCH_LABELS.insert.hint;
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
    // DG-554: a saved chart is placed whole by `::chart-asset`.
    case "chart":
      return directiveLine({
        name: "chart-asset",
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

/**
 * DG-486: the part a comment row names: the anchored part's type and its label, or, when the
 * thread stored no label, the part's id inside its document (an element, an entry, a block) and
 * else its type word ("Area", "Story step"). An older answer without `part` names the stored
 * anchor label alone; a thread with neither names no part (`null`).
 */
export function commentPartOf(
  comment: Pick<CommentSearchHit, "part" | "anchorLabel">,
): {
  type: NonNullable<CommentSearchHit["part"]>["type"] | null;
  label: string;
} | null {
  const part = comment.part;
  if (!part)
    return comment.anchorLabel
      ? { type: null, label: comment.anchorLabel }
      : null;
  const label =
    part.label?.trim() ||
    part.id?.trim() ||
    SEARCH_LABELS.commentPartWords[part.type];
  return { type: part.type, label };
}

/**
 * DG-486: the date a comment row shows for the time chip's field: the matching entry's last
 * edit for Updated (its creation when the answer has no `updatedAt`), its creation for Created.
 */
export function commentDateOf(
  comment: Pick<CommentSearchHit, "updatedAt" | "createdAt">,
  dateField: DateField = "updated",
): string {
  return dateField === "created"
    ? comment.createdAt
    : (comment.updatedAt ?? comment.createdAt);
}

/**
 * DG-486: the answer's marks carried from the snippet onto the whole entry `body`, for the
 * thread in the preview. The server cut the snippet from the body's display text (control
 * characters as spaces, one unit for one unit) and put an ellipsis where it cut, so the
 * snippet without its ellipses sits in that text and its ranges move by where it sits. When it
 * is not found (the entry was edited since), each marked word is looked up in the body instead.
 * Nothing is matched beyond the answer's own words.
 */
export function entryMarks(
  body: string,
  snippet: string,
  ranges: readonly { start: number; end: number }[],
): { start: number; end: number }[] {
  const text = searchDisplayText(body);
  const lead = snippet.startsWith("…") ? 1 : 0;
  const trail = snippet.length > lead && snippet.endsWith("…") ? 1 : 0;
  const core = snippet.slice(lead, snippet.length - trail);
  const at = core ? text.indexOf(core) : -1;
  if (at >= 0) {
    const shift = at - lead;
    const end = at + core.length;
    return joinRanges(
      text,
      ranges
        .map((r) => ({
          start: Math.max(at, r.start + shift),
          end: Math.min(end, r.end + shift),
        }))
        .filter((r) => r.end > r.start),
    );
  }
  const lower = text.toLowerCase();
  if (lower.length !== text.length) return [];
  const found: { start: number; end: number }[] = [];
  for (const r of ranges) {
    const word = snippet.slice(r.start, r.end).toLowerCase();
    if (!word.trim()) continue;
    for (
      let from = lower.indexOf(word);
      from >= 0;
      from = lower.indexOf(word, from + word.length)
    )
      found.push({ start: from, end: from + word.length });
  }
  return joinRanges(text, found);
}

// ── DG-483: the filters ──────────────────────────────────────────────────────────────────

/** The area the In chip names; `null` is Everywhere. */
export type Area = "public" | "shared" | "personal";
export type DateField = "updated" | "created";

export interface TypedTerms {
  /** The question without the terms. */
  text: string;
  kind: TabId | null;
  area: Area | null;
  tags: string[];
}

const AREAS: readonly Area[] = ["public", "shared", "personal"];

/**
 * `kind:story `, `in:public ` and `tag:security ` typed in the field become filters (contract 4
 * section 6): a term acts once a space follows it, so a word still being typed stays a word. A
 * kind or area is taken by its first letters. A tag takes the spelling of `known` (the answer's
 * tags) by its first letters, and stands as typed when the answer does not list it; a tag with
 * spaces is quoted (`tag:"two words" `).
 */
export function typedTerms(
  value: string,
  known: readonly string[] = [],
): TypedTerms {
  const found: TypedTerms = { text: value, kind: null, area: null, tags: [] };
  found.text = found.text.replace(
    /(?<![^\s])kind:(\w+)\s+/i,
    (_all, word: string) => {
      const w = word.toLowerCase();
      const id = KIND_TABS.find(
        (k) =>
          k.startsWith(w) ||
          SEARCH_LABELS.kindTabs[k].toLowerCase().startsWith(w),
      );
      if (id) found.kind = id;
      return "";
    },
  );
  found.text = found.text.replace(
    /(?<![^\s])in:(\w+)\s+/i,
    (_all, word: string) => {
      const id = AREAS.find((a) => a.startsWith(word.toLowerCase()));
      if (id) found.area = id;
      return "";
    },
  );
  found.text = found.text.replace(
    /(?<![^\s])tag:("[^"]+"|[^\s"]+)\s+/gi,
    (_all, raw: string) => {
      const typedTag = raw.replace(/"/g, "").trim();
      const want = typedTag.toLowerCase();
      const spelled =
        known.find((t) => t.toLowerCase() === want) ??
        known.find((t) => t.toLowerCase().startsWith(want)) ??
        typedTag;
      if (!found.tags.some((t) => t.toLowerCase() === spelled.toLowerCase()))
        found.tags.push(spelled);
      return "";
    },
  );
  found.text = found.text.replace(/\s{2,}/g, " ");
  return found;
}

const DAY_NAME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const DAY_NAME_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dayName = (value: string, year = true) =>
  (year ? DAY_NAME_YEAR : DAY_NAME).format(new Date(value));

/** A range in words ("1 Oct – 30 Nov 2026"); `from` and `to` are RFC 3339, `to` inclusive. */
export function rangeText(from: string | null, to: string | null): string {
  if (!from && !to) return SEARCH_LABELS.time.anyTime;
  if (!to) return SEARCH_LABELS.time.since(dayName(from as string));
  if (!from) return SEARCH_LABELS.time.until(dayName(to));
  const sameYear =
    new Date(from).getUTCFullYear() === new Date(to).getUTCFullYear();
  return `${dayName(from, !sameYear)} – ${dayName(to)}`;
}

/** One bar of the timeline: the half-open span `[from, to)` and the results it holds. */
export interface TimelineBucket {
  from: string;
  to: string;
  count: number;
}

type Timeline = NonNullable<SearchPageWithComments["timeline"]>;

/** The bars of the chosen date, dated: the server's counts are oldest first from `start`. */
export function bucketsOf(
  timeline: Timeline | null | undefined,
  dateField: DateField,
): TimelineBucket[] {
  if (!timeline) return [];
  const start = new Date(timeline.start);
  if (Number.isNaN(start.getTime())) return [];
  const edge = (i: number) =>
    timeline.unit === "week"
      ? new Date(
          Date.UTC(
            start.getUTCFullYear(),
            start.getUTCMonth(),
            start.getUTCDate() + 7 * i,
          ),
        )
      : new Date(
          Date.UTC(
            start.getUTCFullYear(),
            start.getUTCMonth() + (timeline.unit === "quarter" ? 3 : 1) * i,
            start.getUTCDate(),
          ),
        );
  return timeline[dateField].map((count, i) => ({
    from: edge(i).toISOString(),
    to: edge(i + 1).toISOString(),
    count,
  }));
}

/** What a range touches: the bars that overlap `[from, to]` (both inclusive, `null` open). */
export function countInRange(
  buckets: readonly TimelineBucket[],
  from: string | null,
  to: string | null,
): number {
  const lo = from ? new Date(from).getTime() : -Infinity;
  const hi = to ? new Date(to).getTime() : Infinity;
  return buckets.reduce(
    (n, b) =>
      new Date(b.from).getTime() <= hi && new Date(b.to).getTime() > lo
        ? n + b.count
        : n,
    0,
  );
}

/** The bars a range covers as a navigator window (`end` exclusive); no range is the whole. */
export function windowOf(
  buckets: readonly TimelineBucket[],
  from: string | null,
  to: string | null,
): { start: number; end: number } {
  const lo = from ? new Date(from).getTime() : -Infinity;
  const hi = to ? new Date(to).getTime() : Infinity;
  const edge = (i: number, side: "from" | "to") =>
    new Date(buckets[i]?.[side] ?? 0).getTime();
  let start = 0;
  let end = buckets.length;
  while (start < end - 1 && edge(start, "to") <= lo) start += 1;
  while (end > start + 1 && edge(end - 1, "from") > hi) end -= 1;
  return { start, end };
}

/** The range of a navigator window; an edge on the extent's edge is open, not a date. */
export function rangeOf(
  buckets: readonly TimelineBucket[],
  window: { start: number; end: number },
): { from: string | null; to: string | null } {
  const first = Math.max(0, Math.min(buckets.length - 1, window.start));
  const last = Math.max(first, Math.min(buckets.length, window.end) - 1);
  return {
    from: first <= 0 || !buckets[first] ? null : buckets[first].from,
    to:
      last >= buckets.length - 1 || !buckets[last]
        ? null
        : new Date(new Date(buckets[last].to).getTime() - 1).toISOString(),
  };
}

/** One row of the Tags menu: the tag, the results that carry it (with it added), chosen or not. */
export interface TagRow {
  tag: string;
  count: number | null;
  on: boolean;
}

/**
 * The Tags menu's list: the chosen tags first, then the answer's `tagCounts` in its order (most
 * frequent first), narrowed by what is typed in the find field (case does not count).
 */
export function tagRowsOf(
  chosen: readonly string[],
  tagCounts: readonly { tag: string; count: number }[] | undefined,
  find: string,
): TagRow[] {
  const counts = tagCounts ?? [];
  const key = (tag: string) => tag.toLowerCase();
  const picked = chosen.map((tag) => ({
    tag: counts.find((c) => key(c.tag) === key(tag))?.tag ?? tag,
    count: counts.find((c) => key(c.tag) === key(tag))?.count ?? null,
    on: true,
  }));
  const rest = counts
    .filter((c) => !chosen.some((tag) => key(tag) === key(c.tag)))
    .map((c) => ({ tag: c.tag, count: c.count, on: false }));
  const want = key(find.trim());
  return [...picked, ...rest].filter(
    (row) => !want || key(row.tag).includes(want),
  );
}

/**
 * The date a row and the preview show: the one the time chip's switch names (Updated or
 * Created), or the other when the hit has only that one. `null` when it has neither.
 */
export function dateOf(
  hit: Pick<SearchHit, "createdAt" | "updatedAt">,
  dateField: DateField,
): { value: string; field: DateField } | null {
  const order: DateField[] =
    dateField === "created" ? ["created", "updated"] : ["updated", "created"];
  for (const field of order) {
    const value = field === "created" ? hit.createdAt : hit.updatedAt;
    if (value) return { value, field };
  }
  return null;
}

/**
 * The rows a dragged range keeps (RS-38 contract 4, section 4): the loaded answer's hits whose
 * date (the field the chip names) lies in `[from, to]`, `to` inclusive. A hit without a date is
 * outside any range. No range keeps every hit.
 */
export function inRange<T extends Pick<SearchHit, "createdAt" | "updatedAt">>(
  items: readonly T[],
  dateField: DateField,
  from: string | null,
  to: string | null,
): T[] {
  if (!from && !to) return [...items];
  const low = from ? Date.parse(from) : -Infinity;
  const high = to ? Date.parse(to) : Infinity;
  return items.filter((hit) => {
    const date = dateOf(hit, dateField);
    if (!date) return false;
    const at = Date.parse(date.value);
    return at >= low && at <= high;
  });
}

/** The quick ranges a chip can name (`preset` of the build spec's URL table). */
export type Preset = "7" | "30" | "90" | "year";

/** The chip's value while a quick range is on: "in 30 days", "this year". */
export function presetText(preset: Preset): string {
  return preset === "year"
    ? SEARCH_LABELS.time.thisYear
    : SEARCH_LABELS.time.in(Number(preset));
}

// ── DG-484: Open and Open tab (contract 4 section 6a) ────────────────────────────────────

/** Typed filters (`kind:`, `in:`, `tag:`) narrow the search; they are not words of the text. */
const TYPED_FILTER = /^(?:kind|in|tag):/i;

/**
 * The words the destination marks: the question's, or the corrected question's when the answer
 * searched that instead (stage `corrected`), folded and bounded as `&find=` carries them.
 */
export function findQuestionWords(
  typed: string,
  answer: Pick<Answer, "stage" | "corrected"> | null,
): string[] {
  const question =
    answer?.stage === "corrected" && answer.corrected
      ? answer.corrected
      : typed;
  return findWordsOf(
    question
      .split(/\s+/)
      .filter((word) => !TYPED_FILTER.test(word))
      .join(" "),
  );
}

/**
 * Where Open goes and what "Copy link to this match" copies: the shown part's link (`linkOf`)
 * with the question's words for tiers 2 to 5; the document alone for tiers 0 and 1 (the title
 * matched, nothing to land on).
 */
export function findLinkOf(
  hit: SearchHit,
  part: number,
  words: readonly string[],
): string {
  const link = linkOf(hit, part);
  return (hit.tier ?? 3) < 2 ? link : withFind(link, words);
}

/** What the modal keeps across Open tab: everything, and the assets this session opened. */
export interface OpenTabState {
  /** Ids of the assets this modal session added a tab for, in order. */
  opened: readonly string[];
}

/**
 * The modal's state after Open tab on `hit`: unchanged but for the opened list, which gains the
 * asset when this added its tab (`hadTab` false) and it is not counted yet.
 */
export function afterOpenTab<S extends OpenTabState>(
  state: S,
  hit: Pick<SearchHit, "id">,
  hadTab: boolean,
): S {
  if (hadTab || state.opened.includes(hit.id)) return { ...state };
  return { ...state, opened: [...state.opened, hit.id] };
}

/** The status text after Open tab; `n` counts the tabs this modal session opened. */
export function openTabStatus(n: number, hadTab: boolean): string {
  return hadTab
    ? SEARCH_LABELS.openTab.already(n)
    : SEARCH_LABELS.openTab.opened(n);
}

/**
 * The key row with "⇧ ↵ open tab" after the Enter entry when the selected row is an asset (a
 * hit or a recent asset) or a comment thread (DG-486); other rows, and the key row without an
 * Enter entry, are unchanged.
 */
export function withOpenTabHint(
  hints: readonly KeyHint[],
  row: HintState["row"],
): KeyHint[] {
  const out = [...hints];
  // DG-486: a comment opens its asset's tab at the thread.
  if (row?.type !== "hit" && row?.type !== "recent" && row?.type !== "comment")
    return out;
  const enter = out.findIndex(
    (hint) => hint.keys.length === 1 && hint.keys[0] === "↵",
  );
  if (enter < 0) return out;
  out.splice(enter + 1, 0, {
    keys: ["Shift", "↵"],
    label: SEARCH_LABELS.openTab.hint,
  });
  return out;
}

/**
 * What Open does for a row: open the document's tab (a title hit, a recent row, editing), or go
 * to the shown part's link, with the question's words when the link carries them (`find`).
 */
export type OpenPlan =
  | { path: string; link: null; mode?: "edit" }
  | { path: string; link: string; find: readonly string[] | null };

/** The Open plan of `hit`'s part `at` (or of a recent row, `hit` null) at tab `path`. */
export function openPlanOf(
  path: string,
  hit: SearchHit | null,
  at: number,
  words: readonly string[],
  edit: boolean,
): OpenPlan {
  if (edit) return { path, link: null, mode: "edit" };
  if (!hit) return { path, link: null };
  const link = findLinkOf(hit, at, words);
  if (link === `#m/doc/${hit.id}`) return { path, link: null };
  return { path, link, find: link === linkOf(hit, at) ? null : [...words] };
}

/** What carrying out an Open plan needs from the modal. */
export interface OpenDeps {
  /** Drop the asset's pending Open tab finding: this Open decides where it lands. */
  forgetPending(path: string): void;
  /**
   * Open the document's tab; false while "Replace your edits?" is still asked, so the tab has
   * not opened.
   */
  openDocument(path: string, mode?: "edit"): boolean;
  /**
   * Go to `link`, marking `find` in the tab at `path` when given; false when unsaved edits
   * refused the move.
   */
  goTo(path: string, link: string, find: readonly string[] | null): boolean;
}

/**
 * Carry out `plan`. An Open that went drops the asset's pending Open tab finding; one that did
 * not go leaves the asset as it was.
 */
export function openWithPlan(plan: OpenPlan, deps: OpenDeps): void {
  const went =
    plan.link === null
      ? deps.openDocument(plan.path, plan.mode)
      : deps.goTo(plan.path, plan.link, plan.find);
  if (went) deps.forgetPending(plan.path);
}

// ── DG-485: the insert mode (RS-38 contract 4 section 7) ─────────────────────────────────

/** The insert mode's tabs: part types, each the `partTypes` it asks for (absent: every type). */
export const REFERENCE_TABS = [
  { id: "all", partTypes: undefined },
  { id: "asset", partTypes: ["asset"] },
  { id: "element", partTypes: ["element"] },
  { id: "section", partTypes: ["section"] },
  { id: "slide", partTypes: ["slide", "scene"] },
  { id: "step", partTypes: ["step"] },
] as const satisfies readonly {
  id: string;
  partTypes: readonly SearchPartType[] | undefined;
}[];
type SearchPartType = NonNullable<SearchReference["part"]>["type"];
export type ReferenceTabId = (typeof REFERENCE_TABS)[number]["id"];

/** The row of a found item, with the line its Insert writes. */
export function referenceRow(
  item: SearchReference,
  line: string | null,
  choose = false,
): Row {
  const part = item.part;
  return {
    type: "reference",
    key: `ref:${item.id}:${part ? `${part.type}:${part.id ?? ""}` : "asset"}`,
    item,
    line,
    ...(choose ? { choose: true } : {}),
  };
}

/**
 * The insert mode's sections, in the answer's order: "Whole assets" (no part), then "Parts".
 * `lineOf` is the line a found item writes (the picker's own bytes), null when it cannot.
 */
export function referenceSections<
  R extends RecentLike = RecentLike,
  A extends ActionLike = ActionLike,
>(
  items: readonly SearchReference[] | undefined,
  lineOf: (item: SearchReference) => string | null,
  choose = false,
): Section<R, A>[] {
  const rows = (list: readonly SearchReference[]) =>
    list.map((item) => referenceRow(item, lineOf(item), choose));
  const whole = rows((items ?? []).filter((item) => !item.part));
  const parts = rows((items ?? []).filter((item) => item.part));
  const out: Section[] = [];
  if (whole.length > 0) out.push(section("wholeAssets", whole));
  if (parts.length > 0) out.push(section("parts", parts));
  // Reference rows fit any recent and action kinds.
  return out as Section<R, A>[];
}
