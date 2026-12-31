/**
 * DG-207 — the Comments panel, docked beside the canvas in the Details panel's chrome (the
 * published `InspectorPanel`, `panes/panel-chrome.ts`). A labelled region; an app layer
 * (`useLayer`), so Escape closes it only when no menu or dialog is above it. It shows, in turn:
 *
 * - a new comment being written (Add comment on the canvas's right-click menu),
 * - or the list of threads, the open one expanded in place (`thread-view.tsx`), then the
 *   orphaned threads (their element is gone) with Re-attach. A cluster on the canvas opens the
 *   list limited to its threads until Show all.
 *
 * On a phone it lies over the canvas, as the Inspector and Details do.
 *
 * DG-218: a surface without a canvas menu (a catalog entry) shows the same body inline
 * (`CommentsPanelBody`) with its own way to start a comment (`PanelStart`).
 *
 * DG-272 (owner decision 2026-10-27): a document's reading view with a contents list shows the
 * comments as a tab of its one right-hand panel (`document-contents-panel.tsx`). While it does,
 * it claims the dock (`commentsDock`) and the page's own panel stays out.
 *
 * DG-273 (owner decision 2026-10-27): Open / Resolved / All are pills in one row with a search
 * box under them; Everyone / Mine / Mentions and Position / Recent sit in a small filter menu.
 * An empty list shows a picture with how to start a comment.
 *
 * DG-273 visual design (owner 2026-10-27, examples 6–8): the panel's surface is tinted one
 * step off the page and only the list scrolls. Fixed above it, in turn: the new comment's field
 * (or a surface's own Add comment field), the search box with the filter menu (who and the
 * order), and the Open / Resolved / All pills. The fixed rows draw a divider once the list
 * scrolls under them. The heading carries the count and the faces of the people who commented.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyListIllustration,
  IconButton,
  Input,
  StatePanel,
  Text,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import { ListFilter, Search, TriangleAlert } from "lucide-react";
import { InspectorPanel } from "../compat/flow/inspector-panel";
import {
  PANEL_OVERLAY_CLASS,
  PANEL_OVERLAY_WIDTH,
} from "../panes/panel-chrome";
import { PersonFace } from "../managed/person-face";
import { useManagedSession } from "../managed/session";
import { usedInHref } from "../managed/used-in";
import { createStore } from "../state/create-store";
import { useLayer } from "../shell/layer-stack";
import { CommentComposer } from "./comment-composer";
import {
  canResolve,
  threadNumbers,
  type CommentRights,
  type CommentThreadSummary,
  type PeopleFilter,
  type StatusFilter,
  type ThreadSort,
} from "./model";
import { panelThreads } from "./panel-list";
import { isStoryPlace, sourceStoryOf } from "./story-anchors";
import { accessLost, comments, orphanedList } from "./store";
import { CARD_CLASS, ParticipantStack, ThreadCard } from "./thread-card";
import { ThreadView, THREAD_LABELS } from "./thread-view";
import { useComments } from "./use-comments";

export const PANEL_LABELS = {
  title: "Comments",
  /** DG-229: after a refusal on a part a story links from another story. */
  openSource: "Open the source story",
  close: "Close comments",
  status: "Show",
  people: "From",
  sort: "Order",
  filters: "Filter comments",
  open: "Open",
  resolved: "Resolved",
  all: "All",
  everyone: "Everyone",
  mine: "Mine",
  mentions: "Mentions",
  position: "Position",
  recent: "Recent",
  search: "Search comments",
  empty: "No comments yet",
  emptyHint: "Select text or a shape and choose Add comment.",
  emptyFiltered: "No comments match.",
  orphaned: "Orphaned",
  // A diagram's element or a document's section (DG-218): the panel serves both.
  orphanedHint: "Their element or section is no longer here.",
  newOn: (label: string) => `New comment on ${label}`,
  reattaching:
    "Right-click the element this comment belongs to, then choose Attach comment here.",
  // DG-229: a story's scene, connection or slide (its map and slides offer the same entry).
  reattachingStory:
    "Right-click the scene, connection or slide this comment belongs to, then choose Attach comment here.",
  cancel: "Cancel",
  loading: "Loading comments…",
  dismiss: "Dismiss",
  truncated: "Only the most recent comments are listed.",
  only: (n: number) => `Showing the ${n} comments in one spot.`,
  showAll: "Show all",
  add: "Add comment…",
  count: (n: number) => (n === 1 ? "1 comment" : `${n} comments`),
} as const;

/**
 * DG-218: how a surface without the canvas's right-click menu starts a comment (a catalog
 * entry): an Add comment button above the list, and its own empty-list hint.
 */
export interface PanelStart {
  run(): void;
  empty: string;
}

function useRights(): CommentRights {
  const subjectId = useComments((s) => s.host?.subjectId ?? null);
  const moderate = useComments((s) => s.host?.moderate ?? false);
  return { subjectId, moderate };
}

/** DG-273: the search box's words, kept while a new comment is written, cleared per page. */
const search = createStore({ query: "", documentId: null as string | null });

function useSearch(documentId: string): string {
  const state = useSyncExternalStore(search.subscribe, search.get, search.get);
  useEffect(() => {
    if (search.get().documentId !== documentId)
      search.set({ query: "", documentId });
  }, [documentId]);
  return state.documentId === documentId ? state.query : "";
}

function ListFilters({
  query,
  reading = false,
}: {
  query: string;
  reading?: boolean;
}) {
  const filter = useComments((s) => s.filter);
  const sort = useComments((s) => s.sort);
  return (
    <div className="flex flex-col gap-2" data-slot="comments-filters">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="text-muted-foreground pointer-events-none absolute start-2 top-1/2 size-4 -translate-y-1/2"
          />
          <Input
            type="search"
            aria-label={PANEL_LABELS.search}
            placeholder={PANEL_LABELS.search}
            data-slot="comments-search"
            className="bg-card ps-8"
            value={query}
            onChange={(event) => search.set({ query: event.target.value })}
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={PANEL_LABELS.filters}
              icon={<ListFilter />}
              variant={
                filter.people === "everyone" && sort === "position"
                  ? reading
                    ? "ghost"
                    : "outline"
                  : "secondary"
              }
              size="icon-sm"
              data-slot="comments-filter-menu"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{PANEL_LABELS.people}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={filter.people}
              onValueChange={(people) =>
                comments.setFilter({ people: people as PeopleFilter })
              }
            >
              <DropdownMenuRadioItem value="everyone">
                {PANEL_LABELS.everyone}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="mine">
                {PANEL_LABELS.mine}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="mentions">
                {PANEL_LABELS.mentions}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{PANEL_LABELS.sort}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(next) => comments.setSort(next as ThreadSort)}
            >
              <DropdownMenuRadioItem value="position">
                {PANEL_LABELS.position}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="recent">
                {PANEL_LABELS.recent}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ToggleGroup
        data-slot="comments-status-filter"
        type="single"
        variant="segmented"
        size="sm"
        aria-label={PANEL_LABELS.status}
        className="w-full"
        value={filter.status}
        onValueChange={(status) => {
          if (status) comments.setFilter({ status: status as StatusFilter });
        }}
      >
        <ToggleGroupItem value="open" className="flex-1">
          {PANEL_LABELS.open}
        </ToggleGroupItem>
        <ToggleGroupItem value="resolved" className="flex-1">
          {PANEL_LABELS.resolved}
        </ToggleGroupItem>
        <ToggleGroupItem value="all" className="flex-1">
          {PANEL_LABELS.all}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

/** The fixed rows above the list, on the panel's tinted surface. */
const BAND_CLASS = "flex shrink-0 flex-col gap-3 px-3 pt-3 pb-3";

/** A notice in the fixed rows. */
const NOTICE_CLASS =
  "border-border bg-card flex items-start gap-2 rounded-md border px-3 py-2";

/** DG-541: a notice that access was lost reads as an alert, not as a note. */
const ALERT_CLASS =
  "border-destructive bg-destructive/10 flex items-start gap-2 rounded-md border px-3 py-2";

/** The list's own scroll container, under the fixed rows. */
const TRACK_CLASS =
  "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pt-2 pb-3";

/**
 * DG-273: the heading over the comments: the title, how many threads there are, and the faces
 * of the people who wrote in them (the first five, in the order the list holds them).
 */
export function CommentsHeading() {
  const threads = useComments((s) => s.threads);
  const ids: string[] = [];
  for (const thread of threads)
    for (const id of thread.participantIds ?? [thread.createdBy])
      if (!ids.includes(id)) ids.push(id);
  return (
    <span
      data-slot="comments-heading"
      className="flex min-w-0 items-center gap-2"
    >
      <span>{PANEL_LABELS.title}</span>
      {threads.length > 0 ? (
        <Badge
          variant="outline"
          data-slot="comments-count"
          aria-label={PANEL_LABELS.count(threads.length)}
          className="tabular-nums"
        >
          {threads.length}
        </Badge>
      ) : null}
      <ParticipantStack
        ids={ids.slice(0, 5)}
        total={ids.length}
        max={4}
        heading
      />
    </span>
  );
}

/**
 * DG-218, DG-273: a surface without the canvas's right-click menu starts a comment from a
 * field-like button with the person's face, as the composer looks once it opens.
 */
function AddField({ start, busy }: { start: PanelStart; busy: boolean }) {
  const subject = useManagedSession()?.subject ?? null;
  return (
    <button
      type="button"
      data-slot="comments-add"
      disabled={busy}
      onClick={() => start.run()}
      className="border-input bg-card text-muted-foreground text-body hover:border-primary focus-ring flex items-center gap-2 rounded-lg border px-2 py-1.5 text-start motion-safe:transition-colors disabled:opacity-50"
    >
      {subject ? (
        <PersonFace subjectId={subject.id} name={subject.displayName} />
      ) : null}
      {PANEL_LABELS.add}
    </button>
  );
}

/** A thread's card in the list, expanded in place when it is the open thread. */
function ListedCard({
  thread,
  number,
  readOnly,
  canReattach,
  reading,
}: {
  thread: CommentThreadSummary;
  number: number;
  readOnly: boolean;
  canReattach?: boolean;
  reading: boolean;
}) {
  const openThreadId = useComments((s) => s.openThreadId);
  const focusedThreadId = useComments((s) => s.focusedThreadId);
  const host = useComments((s) => s.host);
  const shown = host?.shownPublication ?? null;
  // Read for the open card's latest state (Resolve, Reopen, an edit).
  useComments((s) => s.view);
  const opened =
    openThreadId === thread.id ? openProps(thread, readOnly) : null;
  return (
    <ThreadCard
      thread={opened?.thread ?? thread}
      number={number}
      shownPublication={shown}
      focused={focusedThreadId === thread.id}
      canReattach={canReattach}
      canReply={!readOnly}
      open={opened?.open}
      body={opened?.body}
      reading={reading}
    />
  );
}

/** The open thread's parts for its card: replies, actions, reply field (or why not yet). */
function OpenParts({
  readOnly,
  assetHash,
}: {
  readOnly: boolean;
  assetHash: string;
}) {
  const view = useComments((s) => s.view);
  const busy = useComments((s) => s.busy);
  const rights = useRights();
  if (view?.status === "ready" && view.data)
    return (
      <ThreadView
        key={view.data.thread.id}
        view={view.data}
        rights={rights}
        assetHash={assetHash}
        busy={busy}
        readOnly={readOnly}
      />
    );
  return (
    <Text
      variant="meta"
      tone="muted"
      role={view?.status === "error" ? "alert" : undefined}
      className="col-span-2 px-3 pb-3"
    >
      {view?.status === "error" ? view.error : THREAD_LABELS.loading}
    </Text>
  );
}

/** What an open card adds: its parts, its first comment in full, its latest state. */
function openProps(thread: CommentThreadSummary, readOnly: boolean) {
  const state = comments.store.get();
  const data = state.view?.status === "ready" ? state.view.data : null;
  const fresh = data && data.thread.id === thread.id ? data : null;
  const away = state.elsewhere[thread.id];
  return {
    // DG-208: a thread posted here on a figure links to the figure's own asset.
    open: (
      <OpenParts
        readOnly={readOnly}
        assetHash={
          away ? usedInHref(away.documentId) : (state.host?.assetHash ?? "")
        }
      />
    ),
    body: fresh?.entries[0]?.body,
    thread: fresh ? { ...thread, ...fresh.thread } : thread,
  };
}

function ThreadList({
  query,
  start,
  readOnly = false,
  onScrolled,
  reading,
}: {
  query: string;
  start?: PanelStart;
  readOnly?: boolean;
  /** The list has scrolled under the fixed rows. */
  onScrolled: (scrolled: boolean) => void;
  /** The reader panel's list: its cards' faces are smaller. */
  reading: boolean;
}) {
  const state = useComments((s) => s);
  const rights = useRights();
  const numbers = threadNumbers(state.threads);
  const listed = panelThreads(state, query);
  const orphaned = orphanedList(state);
  const data = state.view?.status === "ready" ? state.view.data : null;
  // The open thread is listed nowhere here (a figure's thread, a deep link): it shows on top.
  const apart =
    state.openThreadId !== null &&
    !listed.some((t) => t.id === state.openThreadId) &&
    !orphaned.some((t) => t.id === state.openThreadId)
      ? state.openThreadId
      : null;
  return (
    <>
      <div
        className={TRACK_CLASS}
        data-slot="comments-scroll"
        onScroll={(event) => onScrolled(event.currentTarget.scrollTop > 0)}
      >
        {state.only ? (
          <div
            role="status"
            data-slot="comments-only"
            className="flex items-center gap-2"
          >
            <Text variant="caption" className="flex-1">
              {PANEL_LABELS.only(state.only.length)}
            </Text>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => comments.showAll()}
            >
              {PANEL_LABELS.showAll}
            </Button>
          </div>
        ) : null}
        {apart ? (
          <ul className="flex flex-col gap-2" data-slot="comments-open-apart">
            {data && data.thread.id === apart ? (
              <ListedCard
                thread={data.thread as CommentThreadSummary}
                number={
                  state.elsewhere[apart]?.number ?? numbers.get(apart) ?? 0
                }
                readOnly={readOnly}
                reading={reading}
              />
            ) : (
              <li className={cn(CARD_CLASS, "py-3")}>
                <OpenParts readOnly={readOnly} assetHash="" />
              </li>
            )}
          </ul>
        ) : null}
        {state.load === "loading" ? (
          <Text variant="meta" tone="muted">
            {PANEL_LABELS.loading}
          </Text>
        ) : state.load === "error" ? (
          <Text role="alert" variant="caption">
            {state.error}
          </Text>
        ) : listed.length === 0 ? (
          state.threads.length === 0 ? (
            // A new comment being written above needs no hint how to start one.
            apart ||
            (state.composer && !state.composer.floating && !readOnly) ? null : (
              <div data-slot="comments-empty">
                <StatePanel
                  kind="empty"
                  illustration={<EmptyListIllustration size="5rem" />}
                  title={PANEL_LABELS.empty}
                  description={
                    readOnly
                      ? undefined
                      : (start?.empty ?? PANEL_LABELS.emptyHint)
                  }
                />
              </div>
            )
          ) : (
            <Text variant="meta" tone="muted" data-slot="comments-empty">
              {PANEL_LABELS.emptyFiltered}
            </Text>
          )
        ) : (
          <ul className="flex flex-col gap-2" data-slot="comments-list">
            {listed.map((thread) => (
              <ListedCard
                key={thread.id}
                thread={thread}
                number={numbers.get(thread.id) ?? 0}
                readOnly={readOnly}
                reading={reading}
              />
            ))}
          </ul>
        )}
        {state.truncated ? (
          <Text variant="meta" tone="muted">
            {PANEL_LABELS.truncated}
          </Text>
        ) : null}
        {orphaned.length > 0 ? (
          <section
            aria-labelledby="comments-orphaned"
            data-slot="comments-orphaned"
            className="flex flex-col gap-2"
          >
            <Text id="comments-orphaned" variant="eyebrow" as="div">
              {PANEL_LABELS.orphaned}
            </Text>
            <Text variant="meta" tone="muted">
              {PANEL_LABELS.orphanedHint}
            </Text>
            <ul className="flex flex-col gap-2">
              {orphaned.map((thread) => (
                <ListedCard
                  key={thread.id}
                  thread={thread}
                  number={numbers.get(thread.id) ?? 0}
                  readOnly={readOnly}
                  reading={reading}
                  canReattach={!readOnly && canResolve(thread, rights)}
                />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

/**
 * The panel's content: a new comment, or the list with the open thread in place (also shown
 * inline, DG-218). DG-218: `readOnly` (presentation mode) reads the threads and writes
 * nothing: no composer, no reply, resolve, edit, delete, mute or re-attach.
 */
export function CommentsPanelBody({
  start,
  readOnly = false,
  appearance = "panel",
}: {
  start?: PanelStart;
  readOnly?: boolean;
  /** The document's flat conversation treatment; other inspectors keep their card presentation. */
  appearance?: "panel" | "reading";
}) {
  const composer = useComments((s) => s.composer);
  const host = useComments((s) => s.host);
  const notice = useComments((s) => s.notice);
  // DG-229: a refusal that names the story a part comes from links there.
  const source = sourceStoryOf(notice);
  const lost = useComments(accessLost);
  const reattaching = useComments((s) => s.reattaching);
  const reattachingStory = useComments((s) => {
    const thread = s.threads.find((t) => t.id === s.reattaching);
    return thread ? isStoryPlace(thread.anchor) : false;
  });
  const busy = useComments((s) => s.busy);
  const query = useSearch(host?.documentId ?? "");
  const [scrolled, setScrolled] = useState(false);
  if (!host) return null;
  // A comment begun on a document's passage is written in its floating card, not here.
  const writing = composer !== null && !composer.floating && !readOnly;
  return (
    <div
      className="bg-surface-muted flex h-full min-h-0 flex-1 flex-col"
      data-slot="comments-body"
      data-appearance={appearance}
    >
      <div
        className={cn(
          BAND_CLASS,
          "border-b motion-safe:transition-[border-color,box-shadow]",
          scrolled ? "border-border shadow-sm" : "border-transparent",
        )}
      >
        {notice ? (
          <div
            role={lost ? "alert" : "status"}
            data-slot={lost ? "comments-access-lost" : undefined}
            className={lost ? ALERT_CLASS : NOTICE_CLASS}
          >
            {lost ? (
              <TriangleAlert
                aria-hidden
                className="text-destructive-text mt-0.5 size-4 shrink-0"
              />
            ) : null}
            <Text variant="caption" className="min-w-0 flex-1">
              {notice}
              {source ? (
                <>
                  {" "}
                  <a
                    data-slot="comments-source-link"
                    href={usedInHref(source.documentId)}
                    className="font-medium underline underline-offset-2 focus-ring"
                  >
                    {PANEL_LABELS.openSource}
                  </a>
                </>
              ) : null}
            </Text>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="shrink-0"
              onClick={() => comments.dismissNotice()}
            >
              {PANEL_LABELS.dismiss}
            </Button>
          </div>
        ) : null}
        {reattaching && !readOnly ? (
          <div
            role="status"
            data-slot="comments-reattaching"
            className={NOTICE_CLASS}
          >
            <Text variant="caption" className="flex-1">
              {reattachingStory
                ? PANEL_LABELS.reattachingStory
                : PANEL_LABELS.reattaching}
            </Text>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => comments.cancelReattach()}
            >
              {PANEL_LABELS.cancel}
            </Button>
          </div>
        ) : null}
        {writing ? (
          <section
            aria-label={PANEL_LABELS.newOn(composer.label)}
            data-slot="comments-new"
            className="border-card-border bg-card flex flex-col gap-2 rounded-lg border p-3 shadow-sm"
          >
            <Text variant="meta" tone="muted">
              {PANEL_LABELS.newOn(composer.label)}
            </Text>
            <CommentComposer
              kind="thread"
              documentId={composer.documentId ?? host.documentId}
              autoFocus
              onCancel={() => comments.cancelComposer()}
            />
          </section>
        ) : start && !readOnly ? (
          <AddField start={start} busy={busy} />
        ) : null}
        <ListFilters query={query} reading={appearance === "reading"} />
      </div>
      <ThreadList
        query={query}
        start={readOnly ? undefined : start}
        readOnly={readOnly}
        onScrolled={setScrolled}
        reading={appearance === "reading"}
      />
    </div>
  );
}

/**
 * DG-272: where the comments dock. The page's panel offers them while it is mounted
 * (`offered`); a document's contents panel claims them (`claims`) and shows them as its
 * Comments tab, and the page's panel draws nothing meanwhile.
 */
export const commentsDock = createStore({ offered: false, claims: 0 });

export function useCommentsDock(): { offered: boolean; claims: number } {
  return useSyncExternalStore(
    commentsDock.subscribe,
    commentsDock.get,
    commentsDock.get,
  );
}

/** Claims the dock for as long as `claim` holds (the contents panel lists headings). */
export function useClaimCommentsDock(claim: boolean): void {
  useEffect(() => {
    if (!claim) return;
    commentsDock.set((dock) => ({ claims: dock.claims + 1 }));
    return () => commentsDock.set((dock) => ({ claims: dock.claims - 1 }));
  }, [claim]);
}

/** The comments are open: the panel was asked for, the marks are on and a page is bound. */
export function useCommentsOpen(): boolean {
  return useComments((s) => s.panelOpen && s.visible && s.host !== null);
}

/**
 * Opened by the toggle (not by a new comment, whose field takes focus): focus the comments'
 * first control inside `region`.
 */
export function useFocusCommentsOnOpen(
  open: boolean,
  region: { current: HTMLElement | null },
): void {
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const root = region.current;
      if (!root || root.contains(document.activeElement)) return;
      if (comments.store.get().composer) return;
      root
        .querySelector<HTMLElement>(
          "[data-slot=comments-body] button, [data-slot=comments-body] [tabindex]",
        )
        ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, region]);
}

export function CommentsPanel({ overlay }: { overlay: boolean }) {
  const claimed = useCommentsDock().claims > 0;
  const open = useCommentsOpen() && !claimed;
  const region = useRef<HTMLElement>(null);
  useEffect(() => {
    commentsDock.set({ offered: true });
    return () => commentsDock.set({ offered: false });
  }, []);
  useLayer(open, "comments-panel", () => comments.closePanel());
  useFocusCommentsOnOpen(open, region);

  if (claimed) return null;
  return (
    <aside
      ref={region}
      role="region"
      data-slot="comments-panel"
      data-state={open ? "open" : "closed"}
      aria-label={PANEL_LABELS.title}
      aria-hidden={open ? undefined : true}
      className={cn(
        "flex h-full min-h-0 shrink-0",
        overlay && "absolute inset-0 z-10",
        overlay && !open && "pointer-events-none",
      )}
    >
      <InspectorPanel
        closeLabel={PANEL_LABELS.close}
        open={open}
        onOpenChange={(next) => {
          if (!next) comments.closePanel();
        }}
        onClose={() => comments.closePanel()}
        title={<CommentsHeading />}
        width={overlay ? PANEL_OVERLAY_WIDTH : undefined}
        className={overlay ? PANEL_OVERLAY_CLASS : undefined}
      >
        {open ? (
          // The body runs to the panel's edges, past the inspector's padding.
          <div className="-m-4 flex h-[calc(100%+2rem)] flex-col">
            <CommentsPanelBody />
          </div>
        ) : (
          <span />
        )}
      </InspectorPanel>
    </aside>
  );
}
