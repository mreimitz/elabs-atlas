/**
 * DG-143 owner inbox (owner decision 2026-10-15): a bell in the top bar, beside the theme
 * switcher, with an unread badge. It opens a small popover listing the entries, with "Mark read"
 * for one entry and "Mark all read"; there is no other inbox page. Modelled on the old problems
 * button (now `shell/edit-problems.tsx`). Shown only to a signed-in
 * person. No event stream exists, so the count is read when the bar mounts, every 15 seconds
 * while the page is visible (DG-210), when the page becomes visible again and when the popover
 * opens; the list when it opens, and the count again after every mark. Rows are grouped by
 * document (DG-210). DG-262: an application to contribute is decided from its row (Approve, or
 * Decline… with an optional comment); the decided row says so and reads as read. DG-228: a
 * major template version's row lists the story's problems slide by slide when it is expanded.
 * DG-294: a story's row about a story whose shared section it shows links What changed, Open
 * source and Preview my story; it offers no Apply (a compatible republish already flows in).
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import { Bell } from "lucide-react";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  StatePanel,
  StatusBadge,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { createStore, type Store } from "../state/create-store";
import { isAbort, managedErrorMessage, type ManagedClient } from "./client";
import type { Diagnostic, InboxEntry, InboxUnread } from "./guards";
import {
  INBOX_LABELS,
  inboxBadge,
  inboxGroups,
  inboxHasUnread,
  inboxRow,
  type InboxRow,
} from "./inbox";
import { createPager, usePager, type Pager, type PagerState } from "./pager";
import { DeclineApplicationDialog } from "./project/decline-application-dialog";
import { formatWhen, useManagedSession } from "./session";
import { PersonButton, withoutName } from "./person-card";
import { managedClient } from "./store";
import {
  sharedPollCadence,
  type PollCadence,
  type PollWake,
} from "../state/poll-cadence";

const INBOX_PAGE_LIMIT = 50;

/** DG-339: the change event that asks for the unread count again (it names only the reader). */
export const INBOX_WAKE: readonly PollWake[] = [{ type: "inbox.changed" }];

/**
 * Asks for the unread count on the page's shared poll cadence (DG-338): once when the page
 * becomes visible again, never while hidden; DG-339: on each `inbox.changed` event while the
 * tab's change stream is up, with a 60 s fallback (an entry a cascade deleted sends no event),
 * and every 30 s while the stream is down. Returns the stop function.
 */
export function pollInboxCount(
  refresh: () => void,
  { cadence = sharedPollCadence }: { cadence?: PollCadence } = {},
): () => void {
  return cadence.register(refresh, { wake: INBOX_WAKE });
}

/** The unread marker: the existing status badge, label only, in the calm info tone. */
const UNREAD_STATUS = { label: INBOX_LABELS.unread, tone: "info" } as const;

export interface InboxController {
  pager: Pager<InboxEntry>;
  /** The last unread count; `null` before it is known or after it failed (no badge). */
  count: Store<{ value: InboxUnread | null }>;
  refreshCount(): Promise<void>;
  /**
   * The bell mounted: read the count once per page load (the bell remounts with the shell on
   * every route and when tabs come and go). The cleanup abandons only the list request, never
   * the count.
   */
  attach(): () => void;
  /** The popover opened: read the count and the first page again. */
  open(): void;
  /** Mark one entry read; `true` when the server took it. */
  markRead(entryId: string): Promise<boolean>;
  /** Mark every entry read; `true` when the server took it. */
  markAllRead(): Promise<boolean>;
  /** DG-262: the application rows decided in this page load, by entry id. */
  decided: Store<{ value: Record<string, InboxDecision> }>;
  /**
   * DG-262: approve or decline the application a `project-application` entry carries, then mark
   * the entry read. Throws the server's refusal (a decided application answers 409).
   */
  decide(
    entryId: string,
    decision: "approve" | "decline",
    comment?: string,
  ): Promise<void>;
  /** Abandon requests in flight (unmount). */
  abort(): void;
}

export type InboxDecision = "approved" | "declined";

export function createInboxController(
  client: () => ManagedClient = managedClient,
  onError: (title: string, description: string) => void = (
    title,
    description,
  ) => void toast.error(title, { description }),
): InboxController {
  const pager = createPager<InboxEntry>((cursor, signal) =>
    client().inbox({ cursor, limit: INBOX_PAGE_LIMIT, signal }),
  );
  const count = createStore<{ value: InboxUnread | null }>({ value: null });
  const decided = createStore<{ value: Record<string, InboxDecision> }>({
    value: {},
  });
  let countRequest: AbortController | null = null;
  let countAsked = false;

  async function refreshCount(): Promise<void> {
    countAsked = true;
    countRequest?.abort();
    const request = new AbortController();
    countRequest = request;
    try {
      const value = await client().inboxUnread(request.signal);
      if (!request.signal.aborted) count.set({ value });
    } catch (error) {
      if (request.signal.aborted || isAbort(error)) return;
      // A failing count shows no badge and no error.
      count.set({ value: null });
    } finally {
      if (countRequest === request) countRequest = null;
    }
  }

  return {
    pager,
    count,
    refreshCount,
    attach() {
      if (!countAsked) void refreshCount();
      return () => pager.abort();
    },
    open() {
      void refreshCount();
      void pager.load();
    },
    async markRead(entryId) {
      let ok = true;
      try {
        await client().markInboxRead(entryId);
        const entry = pager.store.get().items.find((e) => e.id === entryId);
        if (entry) pager.replace({ ...entry, read: true });
      } catch (error) {
        ok = false;
        onError(INBOX_LABELS.markFailed, managedErrorMessage(error));
      }
      // Not awaited: the row's "Mark read" is gone as soon as the row reads as read, so focus
      // moves to the row's link now rather than after the count answers.
      void refreshCount();
      return ok;
    },
    async markAllRead() {
      let ok = true;
      try {
        await client().markAllInboxRead();
        pager.store.set((state) => ({
          items: state.items.map((entry) => ({ ...entry, read: true })),
        }));
      } catch (error) {
        ok = false;
        onError(INBOX_LABELS.markAllFailed, managedErrorMessage(error));
      }
      await refreshCount();
      return ok;
    },
    decided,
    async decide(entryId, decision, comment) {
      const entry = pager.store.get().items.find((e) => e.id === entryId);
      if (entry?.event !== "project-application") return;
      await client().decideApplication(
        entry.document.documentId,
        entry.applicationId,
        { decision, ...(comment ? { comment } : {}) },
      );
      decided.set((state) => ({
        value: {
          ...state.value,
          [entryId]: decision === "approve" ? "approved" : "declined",
        },
      }));
      if (!entry.read)
        try {
          await client().markInboxRead(entryId);
          pager.replace({ ...entry, read: true });
        } catch {
          // The decision stands; the row only stays unread.
        }
      void refreshCount();
    },
    abort() {
      countRequest?.abort();
      countRequest = null;
      pager.abort();
    },
  };
}

/**
 * A row's or the header's button is going away (or already went): keep keyboard focus inside
 * the list unless the person has moved it elsewhere meanwhile.
 */
function keepFocus(
  target: HTMLElement | null | undefined,
  from: HTMLElement,
): void {
  const active = document.activeElement;
  if (target?.isConnected && (active === document.body || active === from))
    target.focus();
}

/** DG-228: one slide's problems under a major template version, named as people name it. */
export interface MigrationSlideGroup {
  label: string;
  messages: string[];
}
export interface MigrationSlides {
  groups: MigrationSlideGroup[];
  shown: number;
  total: number;
}
export type LoadMigrationSlides = (
  migration: NonNullable<InboxRow["migration"]>,
  signal: AbortSignal,
) => Promise<MigrationSlides>;

/**
 * The recorded problems of one story under one major template publication, grouped per slide;
 * each slide is named by its place and title in the story revision that was examined (never by
 * its id). The story parser loads only when a row is expanded.
 */
export const loadMigrationSlides: LoadMigrationSlides = async (
  migration,
  signal,
) => {
  const client = managedClient();
  const detail = await client.getTemplateMigrationDetail(
    migration.storyId,
    migration.publicationId,
    signal,
  );
  let names = new Map<string, { number: number; title: string | null }>();
  try {
    const [{ parsePresentation }, { slideNames }, revision] = await Promise.all(
      [
        import("../../server/managed/story-source.mjs"),
        import("../story-player/compare/template-slide-diff"),
        client.getRevision(detail.documentId, detail.revisionId, signal),
      ],
    );
    names = slideNames(parsePresentation(revision.yaml).slides);
  } catch (error) {
    if (isAbort(error)) throw error;
    // Without the examined text the slides are listed unnamed, never by their ids.
  }
  return migrationSlideGroups(detail, names);
};

/** The detail's groups as rows: the story as a whole first, then the slides in story order. */
export function migrationSlideGroups(
  detail: {
    diagnosticTotal: number;
    slides: { slide: string | null; diagnostics: Diagnostic[] }[];
  },
  names: ReadonlyMap<string, { number: number; title: string | null }>,
): MigrationSlides {
  const groups = detail.slides
    .map((group) => {
      const name = group.slide === null ? null : names.get(group.slide);
      return {
        order: group.slide === null ? 0 : (name?.number ?? Infinity),
        label:
          group.slide === null
            ? INBOX_LABELS.wholeStory
            : INBOX_LABELS.slide(name?.number ?? null, name?.title ?? null),
        messages: group.diagnostics.map((d) => d.message),
      };
    })
    .sort((a, b) => a.order - b.order)
    .map(({ label, messages }) => ({ label, messages }));
  return {
    groups,
    shown: groups.reduce((n, group) => n + group.messages.length, 0),
    total: detail.diagnosticTotal,
  };
}

type SlidesState =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; slides: MigrationSlides };

/**
 * Problems grouped per slide, each slide named by its place and title (the inbox's migration row,
 * and a template proposal's review stories).
 */
export function MigrationSlideGroups({ slides }: { slides: MigrationSlides }) {
  return (
    <>
      <ul className="flex flex-col divide-y divide-border">
        {slides.groups.map((group, index) => (
          <li
            key={index}
            data-slot="managed-inbox-slide"
            className="flex min-w-0 flex-col gap-0.5 px-2 py-1.5"
          >
            <span
              className="truncate text-meta font-medium"
              title={group.label}
            >
              {group.label}
            </span>
            <ul className="flex flex-col gap-0.5">
              {group.messages.map((message, at) => (
                <li key={at}>
                  <Text
                    as="span"
                    variant="meta"
                    tone="muted"
                    className="break-words"
                  >
                    {message}
                  </Text>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {slides.shown < slides.total ? (
        <Text variant="meta" tone="muted" className="px-2 py-1.5">
          {INBOX_LABELS.moreProblems(slides.shown, slides.total)}
        </Text>
      ) : null}
    </>
  );
}

/**
 * DG-294: a story part row's links, in the row's meta text size. Links, not buttons: each opens a
 * page and changes nothing, so the row keeps no action besides Mark read.
 */
function StoryPartLinks({
  links,
  line,
  onNavigate,
}: {
  links: NonNullable<InboxRow["storyPart"]>;
  line: string;
  onNavigate: () => void;
}) {
  const all: { href: string | null; label: string }[] = [
    { href: links.whatChanged, label: INBOX_LABELS.whatChanged },
    { href: links.source, label: INBOX_LABELS.openSource },
    { href: links.preview, label: INBOX_LABELS.previewStory },
  ];
  const items = all.filter(
    (item): item is { href: string; label: string } => item.href !== null,
  );
  return (
    <Text
      as="p"
      variant="meta"
      data-slot="managed-inbox-story-part"
      className="flex flex-wrap gap-x-3 gap-y-1"
    >
      {items.map((item) => (
        <a
          key={item.label}
          href={item.href}
          onClick={() => onNavigate()}
          aria-label={INBOX_LABELS.storyPartLinkOf(item.label, line)}
          className="rounded-sm underline underline-offset-2 focus-ring"
        >
          {item.label}
        </a>
      ))}
    </Text>
  );
}

/** DG-228: a migration row's slide list, read the first time it is expanded. */
function MigrationSlideList({
  row,
  load,
}: {
  row: InboxRow & { migration: NonNullable<InboxRow["migration"]> };
  load: LoadMigrationSlides;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SlidesState>({ status: "loading" });
  // The detail belongs to one story under one publication; a refreshed row (a new object with
  // the same pair) neither re-reads nor drops a list already shown.
  const { storyId, publicationId } = row.migration;
  const migration = useRef(row.migration);
  migration.current = row.migration;
  useEffect(() => {
    if (!open || state.status === "ready") return;
    const controller = new AbortController();
    load(migration.current, controller.signal).then(
      (slides) => {
        if (!controller.signal.aborted) setState({ status: "ready", slides });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "failed", message: managedErrorMessage(error) });
      },
    );
    return () => controller.abort();
    // Read once per expansion; a ready list stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, load, storyId, publicationId]);
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="h-auto self-start px-1 py-0.5"
        data-slot="managed-inbox-slides-toggle"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={INBOX_LABELS.slidesOf(row.line)}
        onClick={() => setOpen((was) => !was)}
      >
        {open
          ? INBOX_LABELS.hideSlides
          : INBOX_LABELS.showSlides(row.migration.slides)}
      </Button>
      {open ? (
        <div
          id={listId}
          data-slot="managed-inbox-slides"
          className="max-h-60 overflow-y-auto rounded-md border border-border"
        >
          {state.status === "loading" ? (
            <Text variant="meta" tone="muted" role="status" className="p-2">
              {INBOX_LABELS.slidesLoading}
            </Text>
          ) : state.status === "failed" ? (
            <Text variant="meta" tone="muted" role="alert" className="p-2">
              {INBOX_LABELS.slidesFailed}: {state.message}
            </Text>
          ) : (
            <MigrationSlideGroups slides={state.slides} />
          )}
        </div>
      ) : null}
    </div>
  );
}

export function InboxRows({
  rows,
  onMarkRead,
  onNavigate,
  decided = {},
  onApprove,
  onDecline,
  loadMigration = loadMigrationSlides,
}: {
  rows: readonly InboxRow[];
  onMarkRead: (entryId: string) => Promise<boolean>;
  onNavigate: () => void;
  /** DG-262: application rows already decided, by entry id. */
  decided?: Readonly<Record<string, InboxDecision>>;
  onApprove?: (row: InboxRow) => void;
  onDecline?: (row: InboxRow) => void;
  /** DG-228: reads a migration row's slides when it is expanded. */
  loadMigration?: LoadMigrationSlides;
}) {
  const mark = (event: MouseEvent<HTMLButtonElement>, entryId: string) => {
    const button = event.currentTarget;
    const link = button.closest("li")?.querySelector<HTMLElement>("a[href]");
    void onMarkRead(entryId).then((ok) =>
      ok ? keepFocus(link, button) : undefined,
    );
  };
  return (
    <ul aria-label={INBOX_LABELS.heading} className="flex flex-col py-1">
      {inboxGroups(rows).map((group) => (
        <li
          key={group.documentId}
          data-slot="managed-inbox-group"
          className="border-b last:border-b-0"
        >
          <ul aria-label={group.documentTitle} className="flex flex-col">
            {group.rows.map((row) => (
              <li
                key={row.id}
                data-slot="managed-inbox-entry"
                data-unread={row.unread ? "true" : undefined}
                className="flex flex-col gap-1 px-3 py-2"
              >
                <div className="flex items-start gap-2">
                  {row.person ? (
                    <PersonButton
                      person={{
                        subjectId: row.person.id,
                        name: row.person.displayName,
                      }}
                      place="other"
                      line={withoutName(row.line, row.person.displayName)}
                    />
                  ) : null}
                  <span className="line-clamp-3 min-w-0 flex-1 break-words">
                    {row.line}
                  </span>
                  {row.unread ? (
                    <StatusBadge status={UNREAD_STATUS} size="sm" />
                  ) : null}
                </div>
                {row.detail ? (
                  <Text
                    as="p"
                    variant="meta"
                    tone="muted"
                    data-slot="managed-inbox-detail"
                    className="line-clamp-3 break-words whitespace-pre-line"
                  >
                    {row.detail}
                  </Text>
                ) : null}
                {row.migration ? (
                  <MigrationSlideList
                    row={{ ...row, migration: row.migration }}
                    load={loadMigration}
                  />
                ) : null}
                <a
                  href={row.href}
                  onClick={() => onNavigate()}
                  className="self-start rounded-sm underline underline-offset-2 focus-ring [overflow-wrap:anywhere]"
                >
                  {row.documentTitle}
                </a>
                {row.storyPart ? (
                  <StoryPartLinks
                    links={row.storyPart}
                    line={row.line}
                    onNavigate={onNavigate}
                  />
                ) : null}
                <div className="flex items-center gap-2">
                  <Text as="span" variant="meta" tone="muted">
                    <time dateTime={row.createdAt}>
                      {formatWhen(row.createdAt)}
                    </time>
                  </Text>
                  {row.application && decided[row.id] ? (
                    <Text
                      as="span"
                      variant="meta"
                      tone="muted"
                      role="status"
                      data-slot="managed-inbox-decided"
                    >
                      {decided[row.id] === "approved"
                        ? INBOX_LABELS.approved
                        : INBOX_LABELS.declined}
                    </Text>
                  ) : row.application && onApprove && onDecline ? (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-auto px-2 py-0.5"
                        data-slot="managed-inbox-approve"
                        aria-label={INBOX_LABELS.approveOf(row.line)}
                        onClick={() => onApprove(row)}
                      >
                        {INBOX_LABELS.approve}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-auto px-2 py-0.5"
                        data-slot="managed-inbox-decline"
                        aria-label={INBOX_LABELS.declineOf(row.line)}
                        onClick={() => onDecline(row)}
                      >
                        {INBOX_LABELS.decline}
                      </Button>
                    </>
                  ) : null}
                  {row.unread ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ms-auto h-auto px-1 py-0.5"
                      aria-label={INBOX_LABELS.markReadOf(row.line)}
                      onClick={(event) => mark(event, row.id)}
                    >
                      {INBOX_LABELS.markRead}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export function InboxPanel({
  headingId,
  count,
  list,
  onRetry,
  onMore,
  onMarkRead,
  onMarkAllRead,
  onNavigate,
  decided,
  onApprove,
  onDecline,
  loadMigration,
}: {
  /** The heading's id: the popover is labelled by it. */
  headingId: string;
  count: InboxUnread | null;
  list: Pick<
    PagerState<InboxEntry>,
    "items" | "cursor" | "status" | "error" | "emptyContinuation"
  >;
  onRetry: () => void;
  onMore: () => void;
  onMarkRead: (entryId: string) => Promise<boolean>;
  onMarkAllRead: () => Promise<boolean>;
  onNavigate: () => void;
  decided?: Readonly<Record<string, InboxDecision>>;
  onApprove?: (row: InboxRow) => void;
  onDecline?: (row: InboxRow) => void;
  loadMigration?: LoadMigrationSlides;
}) {
  const { items, cursor, status, error, emptyContinuation } = list;
  const listRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Text
          as="div"
          id={headingId}
          variant="caption"
          tone="muted"
          className="flex-1"
        >
          {INBOX_LABELS.heading}
        </Text>
        {inboxHasUnread(count, items) ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-auto px-1 py-0.5"
            onClick={(event) => {
              const button = event.currentTarget;
              void onMarkAllRead().then((ok) =>
                ok
                  ? keepFocus(
                      listRef.current?.querySelector<HTMLElement>("a[href]"),
                      button,
                    )
                  : undefined,
              );
            }}
          >
            {INBOX_LABELS.markAllRead}
          </Button>
        ) : null}
      </div>
      <div ref={listRef} className="flex max-h-80 flex-col overflow-y-auto">
        {status === "error" && items.length === 0 ? (
          <div className="p-3">
            <StatePanel
              kind="error"
              title={INBOX_LABELS.failed}
              description={error}
              actions={
                <Button onClick={() => onRetry()}>{INBOX_LABELS.retry}</Button>
              }
            />
          </div>
        ) : items.length === 0 && status !== "ready" ? (
          <div className="p-3">
            <StatePanel kind="loading" size="sm" title={INBOX_LABELS.loading} />
          </div>
        ) : items.length === 0 && !cursor ? (
          <Text tone="muted" className="px-3 py-2">
            {INBOX_LABELS.empty}
          </Text>
        ) : items.length === 0 ? null : (
          <InboxRows
            rows={items.map(inboxRow)}
            onMarkRead={onMarkRead}
            onNavigate={onNavigate}
            decided={decided}
            onApprove={onApprove}
            onDecline={onDecline}
            loadMigration={loadMigration}
          />
        )}
        {items.length > 0 && status === "error" ? (
          <div role="alert" className="flex flex-col gap-2 px-3 py-2">
            <Text tone="muted">{error}</Text>
            <Button variant="outline" onClick={() => onRetry()}>
              {INBOX_LABELS.retry}
            </Button>
          </div>
        ) : null}
        {emptyContinuation && status === "ready" ? (
          <Text variant="meta" tone="muted" role="status" className="px-3 py-2">
            {INBOX_LABELS.budgetStop}
          </Text>
        ) : null}
        {cursor && status !== "error" ? (
          <div className="px-3 py-2">
            <Button
              variant="outline"
              className="w-full"
              disabled={status === "loading"}
              onClick={() => onMore()}
            >
              {status === "loading"
                ? INBOX_LABELS.loadingMore
                : INBOX_LABELS.more}
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}

/** The applicant a `project-application` row names (its entry's actor). */
function declinedName(row: InboxRow, items: readonly InboxEntry[]): string {
  const entry = items.find((item) => item.id === row.id);
  return entry && "actor" in entry ? entry.actor.displayName : "";
}

/**
 * One controller per page load. The bell remounts whenever the shell does (every route, and
 * when tabs come and go), and its badge must neither blink nor be asked for again.
 */
let shared: InboxController | null = null;

function sharedInbox(): InboxController {
  return (shared ??= createInboxController());
}

/** Tests only: start over, optionally with a stand-in client; returns the new controller. */
export function resetSharedInbox(
  client?: () => ManagedClient,
): InboxController | null {
  shared?.abort();
  shared = client ? createInboxController(client) : null;
  return shared;
}

/** Whether the bell shows: only for a signed-in person on the hosted server. */
export function useInboxShown(): boolean {
  return useManagedSession() !== null;
}

/** The mounted bell's opener (DG-489: Home's "Inbox" link opens this popover, never a second). */
let inboxOpener: (() => void) | null = null;
/**
 * Shows the place that holds the bell when none is mounted: a phone keeps it in the sidebar
 * sheet, which draws nothing while closed (`InboxSidebarBridge`). Returns false when it cannot.
 */
let inboxRevealer: (() => boolean) | null = null;
/** Until when a bell that mounts opens at once, because a link asked while none was mounted. */
let inboxPendingUntil = 0;
const INBOX_PENDING_MS = 2000;

/**
 * Opens the bell's popover. When no bell is mounted, it reveals the place that holds one, and
 * that bell opens as it mounts; nothing when there is no such place.
 */
export function openInbox(): void {
  if (inboxOpener) return inboxOpener();
  if (inboxRevealer?.()) inboxPendingUntil = Date.now() + INBOX_PENDING_MS;
}

/** A mounted bell registers its opener; the returned function takes it back. */
export function registerInboxOpener(open: () => void): () => void {
  inboxOpener = open;
  if (inboxPendingUntil > Date.now()) {
    inboxPendingUntil = 0;
    open();
  }
  return () => {
    if (inboxOpener === open) inboxOpener = null;
  };
}

/** The shell registers how to reveal the bell's place; the returned function takes it back. */
export function registerInboxRevealer(reveal: () => boolean): () => void {
  inboxRevealer = reveal;
  return () => {
    if (inboxRevealer === reveal) inboxRevealer = null;
  };
}

/** The bell: only for a signed-in person. */
export function InboxButton() {
  return useInboxShown() ? <HostedInboxButton /> : null;
}

function HostedInboxButton() {
  const inbox = sharedInbox();
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const { value: count } = useSyncExternalStore(
    inbox.count.subscribe,
    inbox.count.get,
    inbox.count.get,
  );
  const list = usePager<InboxEntry>(inbox.pager);
  const { value: decided } = useSyncExternalStore(
    inbox.decided.subscribe,
    inbox.decided.get,
    inbox.decided.get,
  );
  const [declining, setDeclining] = useState<InboxRow | null>(null);
  const approve = (row: InboxRow) =>
    void inbox
      .decide(row.id, "approve")
      .then(() => toast.success(INBOX_LABELS.approved))
      .catch((error: unknown) =>
        toast.error(INBOX_LABELS.decideFailed, {
          description: managedErrorMessage(error),
        }),
      );
  useEffect(() => inbox.attach(), [inbox]);
  useEffect(() => registerInboxOpener(() => setOpen(true)), []);
  useEffect(() => pollInboxCount(() => void inbox.refreshCount()), [inbox]);
  useEffect(() => {
    if (!open) return;
    inbox.open();
    return () => inbox.pager.abort();
  }, [open, inbox]);
  const badge = inboxBadge(count);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size={badge ? "sm" : "icon-sm"}
          data-slot="managed-inbox-button"
          aria-label={INBOX_LABELS.open(badge)}
        >
          <Bell aria-hidden="true" />
          {badge ? (
            <StatusBadge status={UNREAD_STATUS} size="sm">
              {badge}
            </StatusBadge>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={content}
        align="end"
        data-slot="managed-inbox"
        aria-labelledby={headingId}
        className="flex w-96 max-w-[calc(100vw-2rem)] flex-col p-0"
        onOpenAutoFocus={(event) => {
          // The inbox, not its first face: that one would unroll over the row it stands in.
          event.preventDefault();
          content.current?.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          // Back from the inbox itself is the bell, not the end of the page.
          if (
            event.key !== "Tab" ||
            !event.shiftKey ||
            event.target !== content.current
          )
            return;
          event.preventDefault();
          setOpen(false);
        }}
      >
        <InboxPanel
          headingId={headingId}
          count={count}
          list={list}
          onRetry={() => void inbox.pager.retry()}
          onMore={() => void inbox.pager.load(true)}
          onMarkRead={inbox.markRead}
          onMarkAllRead={inbox.markAllRead}
          onNavigate={() => setOpen(false)}
          decided={decided}
          onApprove={approve}
          onDecline={(row) => {
            setOpen(false);
            setDeclining(row);
          }}
        />
      </PopoverContent>
      <DeclineApplicationDialog
        applicant={declining ? declinedName(declining, list.items) : ""}
        open={declining !== null}
        onOpenChange={(next) => (next ? undefined : setDeclining(null))}
        onSubmit={async (comment) => {
          if (!declining) return;
          await inbox.decide(declining.id, "decline", comment);
          toast.success(INBOX_LABELS.declined);
        }}
      />
    </Popover>
  );
}
