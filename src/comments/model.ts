/**
 * DG-207 — the comment model the browser shares across surfaces: the payload types of DG-203's
 * routes (`schema/managed-api.v1.json`, `CommentThread…`), their strict readers, and the pure
 * rules the panel, the composer and the marks use (filters, numbering, who may resolve, the
 * publication pill, the rect anchor's sheet fractions). React free and DOM free.
 *
 * Comment text, labels, anchors and names are user data: shown, never interpreted.
 */

// ── Payload types ──────────────────────────────────────────────────────────────────────

export type CommentAnchor =
  | { kind: "element"; elementId: string }
  /** DG-229: with `slide`, an area of that slide's canvas (fractions of it). */
  | {
      kind: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      slide?: string;
    }
  | { kind: "story"; stepIndex: number }
  /** DG-218: one entry of a catalog file, by its slug (plan §2.6: panel only, never drawn). */
  | { kind: "entry"; key: string }
  | DocumentAnchor
  | WhiteboardAnchor
  | StoryAnchor;

/**
 * DG-229: a comment on a story (`server/managed/comment-anchors-story.mjs`): one slide, one scene
 * of any type, or one connection between two scenes. Each id is the story's own (`s-`, `sc-`,
 * `cn-`, or an authored one) or a runtime address (`in-x/sc-y`). A slide's element is an
 * `element` anchor and an area of a slide a `rect` with `slide`.
 */
export type StoryAnchor =
  | { kind: "slide"; slideId: string }
  | { kind: "scene"; sceneId: string }
  | { kind: "connection"; connectionId: string };

/** The kinds only a story has. */
export const STORY_ANCHOR_KINDS: readonly StoryAnchor["kind"][] = [
  "slide",
  "scene",
  "connection",
];

export function isStoryAnchor(anchor: CommentAnchor): anchor is StoryAnchor {
  return (STORY_ANCHOR_KINDS as readonly string[]).includes(anchor.kind);
}

/** A rectangle of a whiteboard, in board units. */
export interface BoardRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * DG-541: a comment on a whiteboard (`server/managed/comment-anchors-whiteboard.mjs`): one object
 * or frame, which it follows by ID, or an area. `box` is where the target was last, as the server
 * writes it: a removed target still has a place to show.
 */
export type WhiteboardAnchor =
  | { kind: "whiteboard"; object: string; box?: BoardRect }
  | { kind: "whiteboard"; frame: string; box?: BoardRect }
  | { kind: "whiteboard"; rect: BoardRect };

/**
 * DG-208: the anchors of a Markdown document (`server/managed/comment-anchors-document.mjs`).
 * `blockId` is a heading's `{#id}`, naming the heading's section; `quote` the selected text,
 * `prefix` and `suffix` the text right around it; a chart part by its CSV names; an embedded
 * figure's placement by its `ws/` reference, on a placed chart (`::chart-asset`, DG-557) with a
 * part of it by the names the chart shows.
 */
export type DocumentAnchor =
  | {
      kind: "text";
      blockId: string;
      quote: string;
      prefix?: string;
      suffix?: string;
    }
  | { kind: "block"; blockId: string; quote?: string }
  | {
      kind: "chart";
      blockId: string;
      /** DG-268: the chart's hidden name (its `id`), or (`chartIndex`) its place in the block. */
      chartId?: string;
      chartIndex?: number;
      series?: string;
      category?: string;
    }
  | {
      kind: "embed";
      blockId: string;
      ref: string;
      series?: string;
      category?: string;
    };

/** The kinds a document's page draws (DG-208). */
export const DOCUMENT_ANCHOR_KINDS: readonly DocumentAnchor["kind"][] = [
  "text",
  "block",
  "chart",
  "embed",
];

export function isDocumentAnchor(
  anchor: CommentAnchor,
): anchor is DocumentAnchor {
  return (DOCUMENT_ANCHOR_KINDS as readonly string[]).includes(anchor.kind);
}

/** The anchors a canvas or picture draws marks for. */
export type DrawnAnchor = Exclude<CommentAnchor, { kind: "entry" }>;

export type CommentMode = "comment" | "question" | "suggestion";
export type ThreadStatus = "open" | "resolved";
export type MentionGroup = "administrators" | "owners";

export interface CommentPerson {
  id: string;
  displayName: string;
  /**
   * The ink index the server stores, 0 to 5; `null` until it assigns one. No colour reads it:
   * a person's colour comes from their id (`personInk`, owner decision 2026-10-29).
   */
  markerColor: number | null;
}

export interface CommentEntry {
  id: string;
  threadId: string;
  authorId: string;
  author: CommentPerson | null;
  /** Empty once deleted. */
  body: string;
  mentions: string[];
  mentionGroups: MentionGroup[];
  pictureId: string | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
}

export interface CommentThread {
  id: string;
  documentId: string;
  anchor: CommentAnchor;
  anchorLabel: string;
  revisionId: string;
  publicationId: string | null;
  publicationNumber: number | null;
  proposalId: string | null;
  mode: CommentMode;
  status: ThreadStatus;
  createdBy: string;
  author: CommentPerson | null;
  createdAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  resolvedNote: string | null;
  resolvedRevisionId: string | null;
  orphaned: boolean;
  orphanedRevisionId: string | null;
  /**
   * DG-209: a suggestion's change, `null` on every other thread: `quote` (plain words of the
   * section `blockId`) becomes `replacement` when an owner accepts it.
   */
  patch: SuggestionPatch | null;
}

/** DG-209: the words a suggestion replaces and the words it suggests. */
export interface SuggestionPatch {
  blockId: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  replacement: string;
}

export interface CommentThreadSummary extends CommentThread {
  firstEntry: CommentEntry | null;
  entryCount: number;
  /** DG-273: the first five people who wrote in the thread, by their first entry. */
  participantIds: string[];
  /** DG-273: how many people wrote in the thread. */
  participantCount: number;
  lastReadAt: string | null;
  muted: boolean;
}

export interface CommentThreadList {
  threads: CommentThreadSummary[];
  truncated: boolean;
  people: CommentPerson[];
}

export interface CommentThreadView {
  thread: CommentThread;
  entries: CommentEntry[];
  truncated: boolean;
  lastReadAt: string | null;
  muted: boolean;
  people: CommentPerson[];
}

export interface MentionablePerson extends CommentPerson {
  access: "confirmed" | "unconfirmed";
}

export interface CommentPeople {
  people: MentionablePerson[];
  groups: MentionGroup[];
}

export interface CommentPicture {
  pictureId: string;
  contentType: string;
  byteLength: number;
}

// ── Strict readers ─────────────────────────────────────────────────────────────────────

/** A body that is not the contract's shape: the client turns it into `invalid-response`. */
export class CommentPayloadError extends Error {
  constructor(what: string) {
    super(`Unexpected ${what} from the server.`);
    this.name = "CommentPayloadError";
  }
}

type Json = Record<string, unknown>;

function record(value: unknown, what: string): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new CommentPayloadError(what);
  return value as Json;
}
function str(value: unknown, what: string): string {
  if (typeof value !== "string") throw new CommentPayloadError(what);
  return value;
}
function strOrNull(value: unknown, what: string): string | null {
  return value === null ? null : str(value, what);
}
function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new CommentPayloadError(what);
  return value;
}
function bool(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw new CommentPayloadError(what);
  return value;
}
const fraction = (value: unknown) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1;

export function parseAnchor(value: unknown): CommentAnchor {
  const anchor = record(value, "comment anchor");
  if (anchor.kind === "element")
    return { kind: "element", elementId: str(anchor.elementId, "element id") };
  if (anchor.kind === "rect") {
    const { x, y, w, h } = anchor;
    if (![x, y, w, h].every(fraction))
      throw new CommentPayloadError("rect anchor");
    return {
      kind: "rect",
      x: x as number,
      y: y as number,
      w: w as number,
      h: h as number,
      ...(anchor.slide === undefined
        ? {}
        : { slide: str(anchor.slide, "slide id") }),
    };
  }
  if (anchor.kind === "slide")
    return { kind: "slide", slideId: str(anchor.slideId, "slide id") };
  if (anchor.kind === "scene")
    return { kind: "scene", sceneId: str(anchor.sceneId, "scene id") };
  if (anchor.kind === "connection")
    return {
      kind: "connection",
      connectionId: str(anchor.connectionId, "connection id"),
    };
  if (anchor.kind === "story") {
    if (!Number.isSafeInteger(anchor.stepIndex))
      throw new CommentPayloadError("story anchor");
    return { kind: "story", stepIndex: anchor.stepIndex as number };
  }
  if (anchor.kind === "entry")
    return { kind: "entry", key: str(anchor.key, "entry key") };
  if (
    anchor.kind === "text" ||
    anchor.kind === "block" ||
    anchor.kind === "chart" ||
    anchor.kind === "embed"
  )
    return parseDocumentAnchor(anchor);
  if (anchor.kind === "whiteboard") return parseWhiteboardAnchor(anchor);
  // A kind a later item adds: not drawable here.
  throw new CommentPayloadError("comment anchor kind");
}

function boardRectOf(value: unknown): BoardRect {
  const rect = record(value, "board rect");
  const { x, y, w, h } = rect;
  if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n)))
    throw new CommentPayloadError("board rect");
  return { x, y, w, h } as BoardRect;
}

function parseWhiteboardAnchor(anchor: Json): WhiteboardAnchor {
  if (anchor.rect !== undefined)
    return { kind: "whiteboard", rect: boardRectOf(anchor.rect) };
  const box = anchor.box === undefined ? {} : { box: boardRectOf(anchor.box) };
  return anchor.frame === undefined
    ? { kind: "whiteboard", object: str(anchor.object, "object id"), ...box }
    : { kind: "whiteboard", frame: str(anchor.frame, "frame id"), ...box };
}

const optionalStr = (value: unknown, what: string): string | undefined =>
  value === undefined ? undefined : str(value, what);

/** DG-208: a document anchor, its optional fields kept only when the server sent them. */
function parseDocumentAnchor(anchor: Json): DocumentAnchor {
  const blockId = str(anchor.blockId, "block id");
  const pick = (fields: Record<string, string | undefined>) =>
    Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    );
  if (anchor.kind === "text")
    return {
      kind: "text",
      blockId,
      quote: str(anchor.quote, "quote"),
      ...pick({
        prefix: optionalStr(anchor.prefix, "prefix"),
        suffix: optionalStr(anchor.suffix, "suffix"),
      }),
    };
  if (anchor.kind === "block")
    return {
      kind: "block",
      blockId,
      ...pick({ quote: optionalStr(anchor.quote, "quote") }),
    };
  if (anchor.kind === "chart") {
    const place = anchor.chartIndex;
    if (
      place !== undefined &&
      !(Number.isSafeInteger(place) && (place as number) >= 1)
    )
      throw new CommentPayloadError("chart place");
    return {
      kind: "chart",
      blockId,
      ...pick({
        chartId: optionalStr(anchor.chartId, "chart id"),
        series: optionalStr(anchor.series, "series"),
        category: optionalStr(anchor.category, "category"),
      }),
      ...(place !== undefined ? { chartIndex: place as number } : {}),
    };
  }
  return {
    kind: "embed",
    blockId,
    ref: str(anchor.ref, "figure reference"),
    ...pick({
      series: optionalStr(anchor.series, "series"),
      category: optionalStr(anchor.category, "category"),
    }),
  };
}

type ChartAnchor = Extract<DocumentAnchor, { kind: "chart" }>;

/** What a chart anchor is matched against: a chart's hidden name and its parts' names. */
export interface AnchoredChartParts {
  id?: string;
  series: readonly { name: string }[];
  categories: readonly string[];
}

/** DG-268: how a new chart anchor names its chart: its hidden name, else its place (from 1). */
export function chartNaming(
  id: string | undefined,
  place: number,
): { chartId: string } | { chartIndex: number } {
  return id !== undefined ? { chartId: id } : { chartIndex: place };
}

/**
 * DG-268: the chart a chart anchor is on, among its block's charts in order (`modelOf` reads
 * each one's parts): the chart with its hidden name, else the one at its place, else (an anchor
 * written before DG-268) the first that has its part. Only the block's own charts count, as on
 * the server (`comment-anchors-document.mjs`).
 */
export function anchoredChart<T>(
  charts: readonly T[],
  anchor: ChartAnchor,
  modelOf: (chart: T) => AnchoredChartParts,
): T | undefined {
  const named =
    anchor.chartId !== undefined
      ? charts.filter((chart) => modelOf(chart).id === anchor.chartId)
      : anchor.chartIndex !== undefined
        ? charts.slice(anchor.chartIndex - 1, anchor.chartIndex)
        : charts;
  return named.find((chart) => {
    const model = modelOf(chart);
    return (
      (anchor.series === undefined ||
        model.series.some((s) => s.name === anchor.series)) &&
      (anchor.category === undefined ||
        model.categories.includes(anchor.category))
    );
  });
}

export function parsePerson(value: unknown): CommentPerson {
  const person = record(value, "person");
  const ink = person.markerColor;
  return {
    id: str(person.id, "person id"),
    displayName: str(person.displayName, "person name"),
    markerColor:
      typeof ink === "number" && Number.isInteger(ink) && ink >= 0 && ink <= 5
        ? ink
        : null,
  };
}

const personOrNull = (value: unknown) =>
  value === null ? null : parsePerson(value);

const GROUPS = new Set<MentionGroup>(["administrators", "owners"]);
function groups(value: unknown): MentionGroup[] {
  return list(value, "mention groups").map((group) => {
    if (!GROUPS.has(group as MentionGroup))
      throw new CommentPayloadError("mention group");
    return group as MentionGroup;
  });
}

export function parseEntry(value: unknown): CommentEntry {
  const entry = record(value, "comment entry");
  return {
    id: str(entry.id, "entry id"),
    threadId: str(entry.threadId, "entry thread"),
    authorId: str(entry.authorId, "entry author"),
    author: personOrNull(entry.author),
    body: str(entry.body, "entry body"),
    mentions: list(entry.mentions, "mentions").map((id) => str(id, "mention")),
    mentionGroups: groups(entry.mentionGroups),
    pictureId: strOrNull(entry.pictureId, "picture id"),
    createdAt: str(entry.createdAt, "entry time"),
    editedAt: strOrNull(entry.editedAt, "entry edit time"),
    deletedAt: strOrNull(entry.deletedAt, "entry delete time"),
  };
}

export function parseThread(value: unknown): CommentThread {
  const thread = record(value, "comment thread");
  const mode = thread.mode;
  const status = thread.status;
  if (mode !== "comment" && mode !== "question" && mode !== "suggestion")
    throw new CommentPayloadError("thread mode");
  if (status !== "open" && status !== "resolved")
    throw new CommentPayloadError("thread status");
  const number = thread.publicationNumber;
  return {
    id: str(thread.id, "thread id"),
    documentId: str(thread.documentId, "thread document"),
    anchor: parseAnchor(thread.anchor),
    anchorLabel: str(thread.anchorLabel, "anchor label"),
    revisionId: str(thread.revisionId, "thread revision"),
    publicationId: strOrNull(thread.publicationId, "thread publication"),
    publicationNumber:
      number === null
        ? null
        : Number.isSafeInteger(number)
          ? (number as number)
          : (() => {
              throw new CommentPayloadError("publication number");
            })(),
    proposalId: strOrNull(thread.proposalId, "thread proposal"),
    mode,
    status,
    createdBy: str(thread.createdBy, "thread author"),
    author: personOrNull(thread.author),
    createdAt: str(thread.createdAt, "thread time"),
    resolvedBy: strOrNull(thread.resolvedBy, "resolver"),
    resolvedAt: strOrNull(thread.resolvedAt, "resolve time"),
    resolvedNote: strOrNull(thread.resolvedNote, "resolve note"),
    resolvedRevisionId: strOrNull(
      thread.resolvedRevisionId,
      "resolve revision",
    ),
    orphaned: bool(thread.orphaned, "orphaned"),
    orphanedRevisionId: strOrNull(thread.orphanedRevisionId, "orphan revision"),
    patch: parsePatch(thread.patch, mode),
  };
}

function parsePatch(value: unknown, mode: CommentMode): SuggestionPatch | null {
  if (value === null || value === undefined) {
    if (mode === "suggestion") throw new CommentPayloadError("suggestion");
    return null;
  }
  const patch = record(value, "suggestion");
  return {
    blockId: str(patch.blockId, "suggestion section"),
    quote: str(patch.quote, "suggestion words"),
    ...(patch.prefix === undefined
      ? {}
      : { prefix: str(patch.prefix, "suggestion prefix") }),
    ...(patch.suffix === undefined
      ? {}
      : { suffix: str(patch.suffix, "suggestion suffix") }),
    replacement:
      typeof patch.replacement === "string"
        ? patch.replacement
        : (() => {
            throw new CommentPayloadError("suggested words");
          })(),
  };
}

/** The most participants a list item names (the server's cap). */
export const PARTICIPANTS_NAMED = 5;

/** DG-273: who wrote in the thread, in the order of their first entry, and how many did. */
export function participantsOf(entries: readonly CommentEntry[]): {
  participantIds: string[];
  participantCount: number;
} {
  const ids = [...new Set(entries.map((entry) => entry.authorId))];
  return {
    participantIds: ids.slice(0, PARTICIPANTS_NAMED),
    participantCount: ids.length,
  };
}

function parseParticipants(summary: Json): {
  participantIds: string[];
  participantCount: number;
} {
  const ids =
    summary.participantIds === undefined
      ? []
      : list(summary.participantIds, "participants").map((id) =>
          str(id, "participant"),
        );
  return {
    participantIds: ids.slice(0, PARTICIPANTS_NAMED),
    participantCount: Number.isSafeInteger(summary.participantCount)
      ? Math.max(summary.participantCount as number, ids.length)
      : ids.length,
  };
}

function parseSummary(value: unknown): CommentThreadSummary {
  const summary = record(value, "thread summary");
  return {
    ...parseThread(summary),
    firstEntry:
      summary.firstEntry === null ? null : parseEntry(summary.firstEntry),
    entryCount: Number.isSafeInteger(summary.entryCount)
      ? (summary.entryCount as number)
      : 0,
    ...parseParticipants(summary),
    lastReadAt: strOrNull(summary.lastReadAt, "read time"),
    muted: bool(summary.muted, "muted"),
  };
}

/**
 * The thread list. A thread whose anchor kind this surface cannot draw (a later item's `text`
 * anchor on a document) is left out rather than failing the whole list.
 */
export function parseThreadList(value: unknown): CommentThreadList {
  const body = record(value, "thread list");
  const threads: CommentThreadSummary[] = [];
  for (const item of list(body.threads, "threads")) {
    try {
      threads.push(parseSummary(item));
    } catch (error) {
      const kind = (item as Json | null)?.anchor as Json | undefined;
      if (
        error instanceof CommentPayloadError &&
        kind &&
        ![
          "element",
          "rect",
          "story",
          "entry",
          "whiteboard",
          ...DOCUMENT_ANCHOR_KINDS,
          ...STORY_ANCHOR_KINDS,
        ].includes(String(kind.kind))
      )
        continue;
      throw error;
    }
  }
  return {
    threads,
    truncated: bool(body.truncated, "truncated"),
    people: list(body.people, "people").map(parsePerson),
  };
}

export function parseThreadView(value: unknown): CommentThreadView {
  const body = record(value, "thread");
  return {
    thread: parseThread(body.thread),
    entries: list(body.entries, "entries").map(parseEntry),
    truncated: bool(body.truncated, "truncated"),
    lastReadAt: strOrNull(body.lastReadAt, "read time"),
    muted: bool(body.muted, "muted"),
    people: list(body.people, "people").map(parsePerson),
  };
}

export function parsePeople(value: unknown): CommentPeople {
  const body = record(value, "people");
  return {
    people: list(body.people, "people").map((item) => {
      const access = record(item, "person").access;
      return {
        ...parsePerson(item),
        access: access === "confirmed" ? "confirmed" : "unconfirmed",
      };
    }),
    groups: groups(body.groups),
  };
}

export function parsePicture(value: unknown): CommentPicture {
  const body = record(value, "picture");
  return {
    pictureId: str(body.pictureId, "picture id"),
    contentType: str(body.contentType, "picture type"),
    byteLength: typeof body.byteLength === "number" ? body.byteLength : 0,
  };
}

// ── Filters, order and numbers ─────────────────────────────────────────────────────────

export type StatusFilter = "open" | "resolved" | "all";
export type PeopleFilter = "everyone" | "mine" | "mentions";
export type ThreadSort = "position" | "recent";

export interface ThreadFilter {
  status: StatusFilter;
  people: PeopleFilter;
}

export const DEFAULT_FILTER: ThreadFilter = {
  status: "open",
  people: "everyone",
};

/** Whether the thread passes the status filter. */
export function statusShows(
  status: StatusFilter,
  thread: CommentThread,
): boolean {
  return status === "all" || thread.status === status;
}

/** Whether `subjectId` was mentioned in the thread's first comment (the list's only entry). */
export function mentions(
  thread: CommentThreadSummary,
  subjectId: string | null,
): boolean {
  return (
    subjectId !== null &&
    (thread.firstEntry?.mentions.includes(subjectId) ?? false)
  );
}

/** The threads the panel lists under `filter` (orphaned ones have their own section). */
export function filterThreads(
  threads: readonly CommentThreadSummary[],
  filter: ThreadFilter,
  subjectId: string | null,
): CommentThreadSummary[] {
  return threads.filter(
    (thread) =>
      !thread.orphaned &&
      statusShows(filter.status, thread) &&
      (filter.people === "everyone" ||
        (filter.people === "mine"
          ? thread.createdBy === subjectId
          : mentions(thread, subjectId))),
  );
}

/** The orphaned threads, oldest first: their element is gone from the head revision. */
export function orphanedThreads(
  threads: readonly CommentThreadSummary[],
): CommentThreadSummary[] {
  return threads
    .filter((thread) => thread.orphaned)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Each thread's number: 1 for the oldest thread on the asset, counting every thread the caller
 * sees. Stable across lenses, layouts and reloads (a thread keeps its number when others are
 * resolved).
 */
export function threadNumbers(
  threads: readonly Pick<CommentThread, "id" | "createdAt">[],
): Map<string, number> {
  const ordered = [...threads].sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  return new Map(ordered.map((thread, index) => [thread.id, index + 1]));
}

/**
 * The panel's order. `recent`: newest first. `position`: by where the anchor is on the sheet
 * (top to bottom, then left to right) when `positionOf` knows it, else by number.
 */
export function sortThreads<T extends CommentThread>(
  threads: readonly T[],
  sort: ThreadSort,
  numbers: Map<string, number>,
  positionOf?: (anchor: CommentAnchor) => { x: number; y: number } | null,
): T[] {
  if (sort === "recent")
    return [...threads].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const at = new Map(
    threads.map((t) => [t.id, positionOf?.(t.anchor) ?? null]),
  );
  return [...threads].sort((a, b) => {
    const pa = at.get(a.id);
    const pb = at.get(b.id);
    if (pa && pb) return pa.y - pb.y || pa.x - pb.x;
    if (pa) return -1;
    if (pb) return 1;
    return (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0);
  });
}

/** The first line of a comment, for a card or a chip (the full text stays in the thread). */
export function firstLine(body: string | undefined | null): string {
  const line = (body ?? "").split("\n").find((part) => part.trim() !== "");
  return (line ?? "").trim();
}

// ── Who may do what (the UI half; the server decides every call) ───────────────────────

export interface CommentRights {
  subjectId: string | null;
  /**
   * The caller may moderate every thread here: they have draft access with authoring rights
   * (the document's owner, or a folder owner, co-owner or contributor). A reader of a
   * publication, or of someone's shared Personal folder, may not.
   */
  moderate: boolean;
}

/** Resolve, Reopen and Re-attach: the thread's author or a moderator (DG-203's rule). */
export function canResolve(
  thread: CommentThread,
  rights: CommentRights,
): boolean {
  return (
    rights.moderate ||
    (rights.subjectId !== null && thread.createdBy === rights.subjectId)
  );
}

/** The 15-minute window in which an author edits their own entry. */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;

export function canEditEntry(
  entry: CommentEntry,
  rights: CommentRights,
  now: number,
): boolean {
  return (
    entry.deletedAt === null &&
    entry.authorId === rights.subjectId &&
    now - Date.parse(entry.createdAt) < EDIT_WINDOW_MS
  );
}

/** The author, or the document's and folder's owners (approximated by `moderate`). */
export function canDeleteEntry(
  entry: CommentEntry,
  rights: CommentRights,
): boolean {
  return (
    entry.deletedAt === null &&
    (rights.moderate || entry.authorId === rights.subjectId)
  );
}

// ── Words that depend on the thread ────────────────────────────────────────────────────

export const COMMENT_MODE_LABELS = {
  comment: "Comment",
  question: "Question",
  suggestion: "Suggest",
} as const satisfies Record<CommentMode, string>;

/**
 * DG-209 (owner decision 2026-10-27): a new thread offers Suggest only on plain words of a
 * document's text; a passage that crosses bold, italic, code or a link, and every other anchor,
 * offers Comment and Question.
 */
export function composerModes(suggestable: boolean): CommentMode[] {
  return suggestable
    ? ["comment", "question", "suggestion"]
    : ["comment", "question"];
}

/** The resolve button: a Question is "Answered". */
export function resolveLabel(mode: CommentMode): string {
  return mode === "question" ? "Answered" : "Resolve";
}

/**
 * The publication pill ("on v1"): the thread was made on a publication other than the one shown.
 * `shown`: the publication number on screen, `null` for the draft (which shows every thread made
 * on a publication with its pill, plan §11 row 3).
 */
export function publicationPill(
  thread: Pick<CommentThread, "publicationNumber">,
  shown: number | null,
): string | null {
  const made = thread.publicationNumber;
  if (made === null || made === shown) return null;
  return `on v${made}`;
}

/** What a card says the thread sits on. */
export function anchorWords(
  thread: Pick<CommentThread, "anchor" | "anchorLabel">,
): string {
  if (thread.anchorLabel.trim() !== "") return thread.anchorLabel;
  const { anchor } = thread;
  if (anchor.kind === "element") return anchor.elementId;
  if (anchor.kind === "story") return `Story step ${anchor.stepIndex + 1}`;
  if (anchor.kind === "entry") return anchor.key;
  if (anchor.kind === "text" || anchor.kind === "block")
    return anchor.quote ?? anchor.blockId;
  if (anchor.kind === "chart" || anchor.kind === "embed")
    return (
      [anchor.category, anchor.series].filter(Boolean).join(", ") ||
      (anchor.kind === "chart" ? anchor.blockId : anchor.ref)
    );
  if (anchor.kind === "whiteboard" && !("rect" in anchor))
    return "frame" in anchor ? anchor.frame : anchor.object;
  if (anchor.kind === "slide") return anchor.slideId;
  if (anchor.kind === "scene") return anchor.sceneId;
  if (anchor.kind === "connection") return anchor.connectionId;
  return "Area";
}

// ── The rect anchor: a rectangle as fractions of the sheet ─────────────────────────────

/** A rectangle in sheet (flow) coordinates. */
export interface SheetBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * A marked area as a `rect` anchor: its corners as fractions (0 to 1) of `sheet`, the drawn
 * diagram's bounds in the same coordinates; the part outside the sheet is cut off. `null` when
 * nothing of it is on the sheet.
 */
export function rectAnchorOf(
  area: SheetBox,
  sheet: SheetBox,
): CommentAnchor | null {
  if (sheet.width <= 0 || sheet.height <= 0) return null;
  const x0 = clamp01((area.x - sheet.x) / sheet.width);
  const y0 = clamp01((area.y - sheet.y) / sheet.height);
  const x1 = clamp01((area.x + area.width - sheet.x) / sheet.width);
  const y1 = clamp01((area.y + area.height - sheet.y) / sheet.height);
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  const w = round(x1 - x0);
  const h = round(y1 - y0);
  if (w <= 0 || h <= 0) return null;
  const x = round(x0);
  const y = round(y0);
  // Rounding must not push the far edge past the sheet (the server refuses x + w > 1).
  return {
    kind: "rect",
    x,
    y,
    w: Math.min(w, round(1 - x)),
    h: Math.min(h, round(1 - y)),
  };
}

/** A `rect` anchor back in sheet coordinates, for the same `sheet`. */
export function areaOfRectAnchor(
  anchor: Extract<CommentAnchor, { kind: "rect" }>,
  sheet: SheetBox,
): SheetBox {
  return {
    x: sheet.x + anchor.x * sheet.width,
    y: sheet.y + anchor.y * sheet.height,
    width: anchor.w * sheet.width,
    height: anchor.h * sheet.height,
  };
}

// ── The marks seam (DG-207-b draws them) ───────────────────────────────────────────────

/** One thread as the mark layer draws it (`src/comments/marks/types.ts`, `MarkThread`). */
export interface MarkThreadData {
  id: string;
  number: number;
  anchor: DrawnAnchor;
  authorId: string;
  authorName: string;
  firstLine: string;
  status: ThreadStatus;
  createdAt: string;
  /** DG-209: an open suggestion's new words, written over its struck old ones. */
  replacement?: string;
}

/**
 * The threads the canvas draws: never an orphaned one (its element is gone); a resolved one
 * only when the status filter shows resolved threads; a story-step thread only while that step
 * plays (`storyStep`, `null` when no step is shown); never a catalog entry's (panel only).
 */
export function markThreads(
  threads: readonly CommentThreadSummary[],
  status: StatusFilter,
  storyStep: number | null,
  numbers: Map<string, number>,
): MarkThreadData[] {
  return threads
    .filter(
      (thread): thread is CommentThreadSummary & { anchor: DrawnAnchor } =>
        !thread.orphaned &&
        statusShows(status, thread) &&
        thread.anchor.kind !== "entry" &&
        (thread.anchor.kind !== "story" ||
          thread.anchor.stepIndex === storyStep),
    )
    .map((thread) => ({
      id: thread.id,
      number: numbers.get(thread.id) ?? 0,
      anchor: thread.anchor,
      authorId: thread.createdBy,
      authorName: thread.author?.displayName ?? "",
      firstLine: firstLine(thread.firstEntry?.body),
      status: thread.status,
      createdAt: thread.createdAt,
      ...(thread.mode === "suggestion" &&
      thread.status === "open" &&
      thread.patch
        ? { replacement: thread.patch.replacement }
        : {}),
    }));
}

// ── Mentions in the composer ───────────────────────────────────────────────────────────

/** The composer's roster id for a group mention (`@Administrators`, `@Owners`). */
export const GROUP_OPTION_PREFIX = "group:";

export const GROUP_LABELS = {
  administrators: "Administrators",
  owners: "Owners",
} as const satisfies Record<MentionGroup, string>;

/** The mention ids a composer value names, split into people and groups (deduped, in order). */
export function mentionPayload(ids: readonly string[]): {
  mentions: string[];
  mentionGroups: MentionGroup[];
} {
  const people: string[] = [];
  const named: MentionGroup[] = [];
  for (const id of ids) {
    if (id.startsWith(GROUP_OPTION_PREFIX)) {
      const group = id.slice(GROUP_OPTION_PREFIX.length) as MentionGroup;
      if (GROUPS.has(group) && !named.includes(group)) named.push(group);
    } else if (!people.includes(id)) people.push(id);
  }
  return { mentions: people.slice(0, 20), mentionGroups: named };
}
