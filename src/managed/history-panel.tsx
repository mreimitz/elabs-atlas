/**
 * DG-77, DG-190, DG-213: a managed document's history, shown in the Details panel's Versions tab
 * (`details-panel.tsx`) beside the document, which stays visible.
 *
 * - DG-213: the history is a release timeline (`GET /documents/{id}/history`, DG-212), loaded
 *   page by page (50 at a time) and filtered on the server (All, Published, With comments, Mine,
 *   and a search in summaries). It is cut into days (`history-groups.ts`), with autosave
 *   sessions collapsed by their kind; each version is a `TimelineEntry`
 *   (`history/timeline-entry.tsx`). Arrow keys move between entries, Enter opens one.
 * - Compare: tick two versions and press Compare in the compare bar (`history/compare-bar.tsx`),
 *   or Compare with previous on any entry; both open DG-214's compare review
 *   (`#m/doc/<id>&compare=<from>..<to>`), which replaced the comparison this panel drew itself.
 * - Restore appends the selected revision as a new draft under the document `If-Match`.
 *   Published content changes only after a proposal is approved (owner decision on DG-77).
 * - A page that has not answered after 8 seconds shows "Could not load" with Retry
 *   (`timed-loader.ts`).
 *
 * `CompareResult` and `BundleCompare` (DG-146 step 7) stay here for the review and update views
 * that draw a server comparison.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  Badge,
  Button,
  ConfirmDialog,
  Input,
  StatePanel,
  Text,
  TimelineRoot,
  ToggleGroup,
  ToggleGroupItem,
  cn,
  toast,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { managedErrorMessage } from "./client";
import type { DocumentKind, ManagedCompare, ManagedDocument } from "./guards";
import { formatWhen } from "./session";
import { managedClient } from "./store";
import { exactDiffTexts } from "./exact-diff";
import type { BundlePartMark, BundlePick } from "./bundle-parts";
import { BUNDLE_PARTS_LABELS, BundlePartsList } from "./bundle-parts-list";
import { partDiff, partDiffMarks, type PartDiffEntry } from "./part-diff";
import { isMarkdownDiff } from "./markdown-source";
import { groupByDay, localDayKey } from "./history-groups";
import { createPager, usePager } from "./pager";
import { LOADER_TIMEOUT_MS } from "./timed-loader";
import { LoadFailure, LoadFailureLine } from "./load-failure";
import { YamlDiff } from "./yaml-diff";
import { navigate, useRoute, type Route } from "../routes/use-hash";
import { managedPath } from "../state/managed-path";
import type { ComparePair } from "../history/compare/compare-link";
import {
  HISTORY_FILTERS,
  HISTORY_PAGE_LIMIT,
  historyClient,
  historySearchText,
  type HistoryEntry,
  type HistoryFilter,
} from "../history/history-client";
import {
  AutosaveSession,
  TimelineEntry,
  entryAuthor,
} from "../history/timeline-entry";
import {
  CompareBar,
  comparePairOf,
  tickSelection,
} from "../history/compare-bar";
import {
  clearHistoryReveal,
  historyUrl,
  useHistoryReveal,
} from "../history/history-link";

/** One page of the timeline (DG-213: the contract's default, 50). */
export const REVISION_PAGE_LIMIT = HISTORY_PAGE_LIMIT;
/** How long the search box waits after the last key before asking the server. */
export const HISTORY_SEARCH_DELAY_MS = 300;

export const HISTORY_LABELS = {
  title: "Saved versions",
  description:
    "Every saved version, newest first. Tick two versions to compare them.",
  loading: "Loading versions…",
  failed: "Versions could not be loaded",
  retry: "Try again",
  more: "Load older versions",
  empty: "No versions yet.",
  noMatch: "No versions match.",
  filters: "Show versions",
  filter: {
    all: "All",
    published: "Published",
    comments: "With comments",
    mine: "Mine",
  } satisfies Record<HistoryFilter, string>,
  search: "Search version summaries",
  searchPlaceholder: "Search summaries",
  today: "Today",
  yesterday: "Yesterday",
  you: "You",
  colleague: "Another author",
  noSummary: "No description",
  restoreTitle: "Restore this version as a new draft?",
  restoreDescription: (when: string) =>
    `Atlas adds the version of ${when} as a new draft on top of the history. No version is removed. If this diagram is published, readers keep seeing the published version until a proposal with this change is approved.`,
  restoreConfirm: "Restore as new draft",
  restoreSummary: (when: string) => `Restored the version of ${when}`,
  restored: "Restored as a new draft",
  restoredDetail:
    "Published content changes only after a proposal is approved.",
  restoreFailed: "The version was not restored.",
  linkCopied: "Link copied",
  linkFailed: "The link could not be copied.",
  changes: "Structured changes",
  noChanges: "No structured changes.",
  semanticUnavailable:
    "Structured changes are not available for these versions. The exact text difference below is complete.",
  diff: "Exact YAML difference",
  diffLabel: "Exact unified YAML difference",
  diffEditorLabel: "YAML before and after",
  markdownSemanticUnavailable:
    "A Markdown document has no structural comparison. The exact text difference below is complete.",
  markdownDiff: "Exact Markdown difference",
  markdownDiffLabel: "Exact unified Markdown difference",
  markdownDiffEditorLabel: "Markdown before and after",
  identical: "The two versions have identical text.",
  /** Shown while one part of a research bundle is compared: back to the whole text. */
  wholeDocument: "Whole document",
  /** The diff editor's name while one part is compared, named as its list row reads. */
  markdownPartDiffEditorLabel: (part: string) =>
    `Markdown before and after: ${part}`,
  /** Said (politely) when a pick changes what the diff editor compares. */
  comparingPart: (part: string) => `Comparing ${part} only`,
  comparingWhole: "Comparing the whole document",
} as const;

const CHANGE_LABEL = {
  added: "Added",
  removed: "Removed",
  changed: "Changed",
} as const;

const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });

/** A day header: Today, Yesterday, else the date in the reader's locale. */
export function dayLabel(day: string, now: Date = new Date()): string {
  const today = localDayKey(now.toISOString());
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  if (day === today) return HISTORY_LABELS.today;
  if (day === localDayKey(before.toISOString()))
    return HISTORY_LABELS.yesterday;
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return DAY.format(new Date(y, m - 1, d));
}

/** Arrow keys, Home and End move between the timeline's entries (`data-history-nav`). */
export function nextNavIndex(
  key: string,
  index: number,
  count: number,
): number | null {
  if (count === 0) return null;
  switch (key) {
    case "ArrowDown":
      return Math.min(index + 1, count - 1);
    case "ArrowUp":
      return Math.max(index - 1, 0);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * The Details panel's Versions tab: the release timeline, its filters, the compare bar and
 * restore. It loads while `open`; a page that has not answered after 8 seconds shows "Could not
 * load" with Retry.
 */
export function HistoryVersions({
  open,
  document,
  etag,
  canRestore,
  subjectId,
  onRestored,
}: {
  /** The tab is shown: (re)load from the first page. */
  open: boolean;
  document: ManagedDocument;
  etag: string;
  canRestore: boolean;
  subjectId: string | null;
  onRestored: () => void;
}) {
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(
      () => setQuery(historySearchText(search)),
      HISTORY_SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [search]);

  const pager = useMemo(
    () =>
      createPager<HistoryEntry>(
        (cursor, signal) =>
          historyClient().list(document.id, {
            cursor,
            limit: REVISION_PAGE_LIMIT,
            filter,
            q: query,
            signal,
          }),
        { timeoutMs: LOADER_TIMEOUT_MS },
      ),
    [document.id, filter, query],
  );
  const { items, cursor, status, error } = usePager<HistoryEntry>(pager);
  const [selected, setSelected] = useState<HistoryEntry[]>([]);
  const [swapped, setSwapped] = useState(false);
  const [restoring, setRestoring] = useState<HistoryEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const route = useRoute();
  const reveal = useHistoryReveal(document.id);

  // (Re)load from the first page whenever the panel opens, the head moves or the filter changes.
  useEffect(() => {
    if (!open) return;
    void pager.load();
    return () => pager.abort();
  }, [open, pager, document.headRevisionId]);
  // A new head or another document starts a new selection.
  useEffect(() => {
    setSelected([]);
    setSwapped(false);
  }, [document.id, document.headRevisionId]);

  const byId = useMemo(
    () => new Map(items.map((entry) => [entry.id, entry])),
    [items],
  );
  const days = useMemo(
    () => groupByDay(items, document.headRevisionId),
    [items, document.headRevisionId],
  );

  const setOpen = (id: string, next: boolean) =>
    setExpanded((current) => {
      const copy = new Set(current);
      if (next) copy.add(id);
      else copy.delete(id);
      return copy;
    });

  // A history link (`&history=<id>`): open its entry (and its session) and focus it once listed.
  useEffect(() => {
    if (reveal === null || !byId.has(reveal)) return;
    const groupId = days
      .flatMap((day) => day.entries)
      .flatMap((entry) =>
        entry.kind === "group" &&
        entry.revisions.some((member) => member.id === reveal)
          ? [entry.id]
          : [],
      )[0];
    setExpanded((current) => {
      const copy = new Set(current);
      copy.add(reveal);
      if (groupId) copy.add(groupId);
      return copy;
    });
    clearHistoryReveal();
    requestAnimationFrame(() => {
      const toggle = listRef.current?.querySelector<HTMLElement>(
        `[data-revision-id="${reveal}"] [data-slot="history-entry-toggle"]`,
      );
      toggle?.scrollIntoView({ block: "nearest" });
      toggle?.focus();
    });
  }, [reveal, byId, days]);

  const docRoute = (): Extract<Route, { kind: "doc" }> => {
    const path = managedPath(document.id);
    if (route.kind === "doc" && route.path === path) {
      const { compare: _compare, history: _history, ...rest } = route;
      return rest;
    }
    return { kind: "doc", path };
  };
  const openCompare = (pair: ComparePair) =>
    navigate({ ...docRoute(), compare: pair });

  const pair =
    selected.length === 2
      ? comparePairOf(
          { ...selected[0]!, index: items.indexOf(selected[0]!) },
          { ...selected[1]!, index: items.indexOf(selected[1]!) },
          swapped,
        )
      : null;
  const whenOf = (id: string) => {
    const entry = selected.find((value) => value.id === id);
    return entry ? formatWhen(entry.createdAt) : null;
  };

  const tick = (entry: HistoryEntry, checked: boolean) =>
    setSelected((current) => {
      const ids = tickSelection(
        current.map((value) => value.id),
        entry.id,
        checked,
      );
      const known = new Map(current.map((value) => [value.id, value]));
      known.set(entry.id, entry);
      return ids.map((id) => known.get(id)!);
    });

  const copyLink = async (entry: HistoryEntry) => {
    try {
      await navigator.clipboard.writeText(
        historyUrl(window.location, document.id, entry.id),
      );
      toast.success(HISTORY_LABELS.linkCopied);
    } catch {
      toast.error(HISTORY_LABELS.linkFailed);
    }
  };

  const restore = async (revision: HistoryEntry) => {
    setBusy(true);
    try {
      await managedClient().restoreRevision(
        document.id,
        {
          revisionId: revision.id,
          expectedRevisionId: document.headRevisionId,
          summary: HISTORY_LABELS.restoreSummary(
            formatWhen(revision.createdAt),
          ),
        },
        etag,
      );
      toast.success(HISTORY_LABELS.restored, {
        description: HISTORY_LABELS.restoredDetail,
      });
      setRestoring(null);
      onRestored();
    } catch (caught) {
      toast.error(HISTORY_LABELS.restoreFailed, {
        description: managedErrorMessage(caught),
      });
    } finally {
      setBusy(false);
    }
  };

  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!target.matches("[data-history-nav]")) return;
    const all = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>("[data-history-nav]") ??
        [],
    );
    const next = nextNavIndex(event.key, all.indexOf(target), all.length);
    if (next === null) return;
    event.preventDefault();
    all[next]?.focus();
  };

  const renderEntry = (entry: HistoryEntry) => {
    const current = entry.id === document.headRevisionId;
    return (
      <TimelineEntry
        key={entry.id}
        entry={entry}
        document={document}
        current={current}
        subjectId={subjectId}
        expanded={expanded.has(entry.id)}
        onExpandedChange={(next) => setOpen(entry.id, next)}
        checked={selected.some((value) => value.id === entry.id)}
        onCheckedChange={(checked) => tick(entry, checked)}
        restoredFromAt={
          entry.restoredFromRevisionId
            ? (byId.get(entry.restoredFromRevisionId)?.createdAt ?? null)
            : undefined
        }
        canEditSummary={
          canRestore &&
          subjectId !== null &&
          // The server's flag is the edit route's own rule (folder owners too); an older server
          // without it leaves the author and the document owner.
          (entry.canEditSummary ??
            (entry.actorId === subjectId || document.ownerId === subjectId))
        }
        onSummarySaved={(saved) => pager.replace(saved)}
        onRestore={
          canRestore && !current ? () => setRestoring(entry) : undefined
        }
        onComparePrevious={
          entry.parentRevisionId
            ? () => openCompare({ from: entry.parentRevisionId!, to: entry.id })
            : undefined
        }
        onOpenElement={(item) => {
          if (item.id === null) return;
          if (document.kind !== "doc") {
            navigate({ ...docRoute(), focus: item.id });
            return;
          }
          // DG-213: a document's heading opens at its section (DG-147's plain-document link).
          const { part: _part, focus: _focus, ...rest } = docRoute();
          navigate({ ...rest, section: item.id });
        }}
        onCopyLink={() => void copyLink(entry)}
      />
    );
  };

  const filtered = filter !== "all" || query !== "";

  return (
    <>
      <div data-slot="managed-history" className="flex flex-col gap-3">
        <Text variant="meta" tone="muted">
          {HISTORY_LABELS.description}
        </Text>
        <div className="flex flex-col gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={filter}
            aria-label={HISTORY_LABELS.filters}
            data-slot="history-filters"
            className="flex-wrap justify-start"
            onValueChange={(value) => {
              if (HISTORY_FILTERS.includes(value as HistoryFilter))
                setFilter(value as HistoryFilter);
            }}
          >
            {HISTORY_FILTERS.map((value) => (
              <ToggleGroupItem key={value} value={value}>
                {HISTORY_LABELS.filter[value]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Input
            type="search"
            value={search}
            data-slot="history-search"
            aria-label={HISTORY_LABELS.search}
            placeholder={HISTORY_LABELS.searchPlaceholder}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div ref={listRef} onKeyDown={onListKey}>
          {status === "error" && items.length === 0 ? (
            <LoadFailure message={error} onRetry={() => void pager.retry()} />
          ) : (status === "loading" || status === "idle") &&
            items.length === 0 ? (
            <StatePanel kind="loading" title={HISTORY_LABELS.loading} />
          ) : status === "ready" && items.length === 0 ? (
            <Text tone="muted" data-slot="history-empty">
              {filtered ? HISTORY_LABELS.noMatch : HISTORY_LABELS.empty}
            </Text>
          ) : (
            <div
              className="flex flex-col gap-2"
              aria-label={HISTORY_LABELS.title}
            >
              {days.map((day) => (
                <section
                  key={day.day}
                  aria-labelledby={`history-day-${day.day}`}
                  className="flex flex-col gap-2"
                >
                  <h3
                    id={`history-day-${day.day}`}
                    data-slot="history-day"
                    className="sticky top-0 z-[1] bg-background py-1 text-meta font-medium text-muted-foreground"
                  >
                    {dayLabel(day.day)}
                  </h3>
                  <TimelineRoot variant="plain">
                    {day.entries.map((entry) =>
                      entry.kind === "revision" ? (
                        renderEntry(entry.revision)
                      ) : (
                        <AutosaveSession
                          key={entry.id}
                          id={entry.id}
                          count={entry.revisions.length}
                          author={entryAuthor(
                            entry.revisions[0]!,
                            subjectId,
                            document,
                          )}
                          actorId={entry.actorId}
                          newestAt={entry.newestAt}
                          oldestAt={entry.oldestAt}
                          expanded={expanded.has(entry.id)}
                          onExpandedChange={(next) => setOpen(entry.id, next)}
                        >
                          {entry.revisions.map(renderEntry)}
                        </AutosaveSession>
                      ),
                    )}
                  </TimelineRoot>
                </section>
              ))}
            </div>
          )}
          {items.length > 0 && status === "error" ? (
            <LoadFailureLine
              message={error}
              onRetry={() => void pager.retry()}
            />
          ) : null}
          {cursor && status !== "error" ? (
            <Button
              variant="outline"
              data-slot="managed-history-more"
              className="mt-3 w-full"
              disabled={status === "loading"}
              onClick={() => void pager.load(true)}
            >
              {status === "loading"
                ? HISTORY_LABELS.loading
                : HISTORY_LABELS.more}
            </Button>
          ) : null}
        </div>
        <CompareBar
          count={selected.length}
          fromLabel={pair ? whenOf(pair.from) : null}
          toLabel={pair ? whenOf(pair.to) : null}
          onSwap={() => setSwapped((value) => !value)}
          onCompare={() => {
            if (pair) openCompare(pair);
          }}
        />
      </div>
      <ConfirmDialog
        open={restoring !== null}
        onOpenChange={(next) => {
          if (!next && !busy) setRestoring(null);
        }}
        title={HISTORY_LABELS.restoreTitle}
        description={
          restoring
            ? HISTORY_LABELS.restoreDescription(formatWhen(restoring.createdAt))
            : ""
        }
        confirmLabel={HISTORY_LABELS.restoreConfirm}
        loading={busy}
        onConfirm={() => {
          if (restoring) void restore(restoring);
        }}
      />
    </>
  );
}

/**
 * Who saved a revision: "You", the author's display name when the server sends one (planned
 * optional `author`), or a neutral "Another author" (no identifier is ever shown).
 */
export function revisionAuthor(
  revision: { actorId: string; author?: { displayName: string } },
  subjectId: string | null,
): string {
  if (revision.actorId === subjectId) return HISTORY_LABELS.you;
  return revision.author?.displayName ?? HISTORY_LABELS.colleague;
}

/**
 * The server's comparison, unaltered: structured changes, then the exact texts side by side.
 * A diff that is not one whole-file hunk (never sent by this server) falls back to its raw lines.
 */
export function CompareResult({
  compare,
  kind,
}: {
  compare: Pick<ManagedCompare, "exactYamlDiff" | "changes" | "semanticStatus">;
  /**
   * The compared document's kind. Without it (a review, an update) a diff whose header names
   * `before.md` is Markdown, as the server writes it for a document.
   */
  kind?: DocumentKind;
}) {
  const markdown =
    kind === undefined ? isMarkdownDiff(compare.exactYamlDiff) : kind === "doc";
  const texts = useMemo(
    () => exactDiffTexts(compare.exactYamlDiff),
    [compare.exactYamlDiff],
  );
  const parts = useMemo(
    () => (markdown && texts ? partDiff(texts.before, texts.after) : null),
    [markdown, texts],
  );
  const marks = useMemo(() => (parts ? partDiffMarks(parts) : null), [parts]);
  // A pick (null: "Whole document") belongs to the comparison it was made in: another one opens
  // on its whole text with nothing said yet.
  const [pickedIn, setPickedIn] = useState<{
    diff: string;
    pick: BundlePick | null;
  } | null>(null);
  const picking = pickedIn?.diff === compare.exactYamlDiff ? pickedIn : null;
  const phone = useIsMobile();
  const lines = compare.exactYamlDiff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return (
    <div className="flex flex-col gap-4">
      <section
        aria-labelledby="compare-changes"
        className="flex flex-col gap-2"
      >
        <h3 id="compare-changes" className="font-medium">
          {HISTORY_LABELS.changes}
        </h3>
        {compare.semanticStatus === "unavailable" ? (
          <Text tone="muted">
            {markdown
              ? HISTORY_LABELS.markdownSemanticUnavailable
              : HISTORY_LABELS.semanticUnavailable}
          </Text>
        ) : compare.changes.length === 0 ? (
          <Text tone="muted">{HISTORY_LABELS.noChanges}</Text>
        ) : (
          <ul className="flex flex-col gap-1">
            {compare.changes.map((change, index) => (
              <li
                key={`${change.kind}:${change.path}:${index}`}
                className="flex flex-wrap items-center gap-2"
              >
                <Badge
                  variant={
                    change.change === "added"
                      ? "success"
                      : change.change === "removed"
                        ? "destructive"
                        : "secondary"
                  }
                >
                  {CHANGE_LABEL[change.change]}
                </Badge>
                <span className="text-meta text-muted-foreground">
                  {change.kind}
                </span>
                <code className="font-mono text-meta break-all">
                  {change.path}
                </code>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="compare-diff" className="flex flex-col gap-2">
        <h3 id="compare-diff" className="font-medium">
          {markdown ? HISTORY_LABELS.markdownDiff : HISTORY_LABELS.diff}
        </h3>
        {lines.length === 0 ? (
          <Text tone="muted">{HISTORY_LABELS.identical}</Text>
        ) : texts && parts && marks ? (
          <BundleCompare
            parts={parts}
            marks={marks}
            whole={texts}
            picked={picking?.pick ?? null}
            announce={picking !== null}
            onPick={(pick) =>
              setPickedIn({ diff: compare.exactYamlDiff, pick })
            }
            phone={phone}
          />
        ) : texts ? (
          <div
            data-slot="managed-diff"
            className="overflow-hidden rounded-md border border-border"
          >
            <YamlDiff
              before={texts.before}
              after={texts.after}
              label={
                markdown
                  ? HISTORY_LABELS.markdownDiffEditorLabel
                  : HISTORY_LABELS.diffEditorLabel
              }
              language={markdown ? "markdown" : "yaml"}
            />
          </div>
        ) : (
          <pre
            tabIndex={0}
            aria-label={
              markdown
                ? HISTORY_LABELS.markdownDiffLabel
                : HISTORY_LABELS.diffLabel
            }
            data-slot="managed-diff"
            className="max-h-[50dvh] overflow-auto rounded-md border border-border bg-muted p-3 font-mono text-meta focus-ring"
          >
            {lines.map((line, index) => (
              <span
                key={index}
                data-diff={diffKind(line)}
                className={cn(
                  "block whitespace-pre",
                  diffKind(line) === "add" && "bg-success/10 text-success-text",
                  diffKind(line) === "remove" &&
                    "bg-destructive/10 text-destructive",
                  diffKind(line) === "hunk" && "text-muted-foreground",
                )}
              >
                {line}
                {"\n"}
              </span>
            ))}
          </pre>
        )}
      </section>
    </div>
  );
}

/**
 * A research bundle's exact diff (DG-146 step 7), placed as the document page places its preview
 * and parts list (`BundlePreview`: the list on the right, below on a phone). The dialog or tab
 * around it sets no height, so the list bounds its own and a pick never scrolls it into view
 * (`reveal` false). The diff editor shows the picked entry's texts (`partDiff`: a part from its
 * marker line on) and names that entry, else the whole texts. A polite status, empty until the
 * first pick (`announce`), says what is compared. Hook-free: it draws from its props alone.
 */
export function BundleCompare({
  parts,
  marks,
  whole,
  picked,
  announce,
  onPick,
  phone,
}: {
  parts: readonly PartDiffEntry[];
  marks: ReadonlyMap<string | null, BundlePartMark>;
  whole: { before: string; after: string };
  /** The picked entry (and chapter), or null for the whole text. */
  picked: BundlePick | null;
  /** Whether a pick was made in this comparison; until then the status says nothing. */
  announce: boolean;
  onPick: (pick: BundlePick | null) => void;
  phone: boolean;
}) {
  const entry = picked
    ? parts.find((part) => part.path === picked.part)
    : undefined;
  const shown = entry ?? whole;
  // The part, never the chapter, as its list row reads (an untitled part: its path's last name;
  // the untitled topic: Topic).
  const name = entry
    ? (entry.title ?? entry.path ?? BUNDLE_PARTS_LABELS.topic)
    : null;
  const status = !announce
    ? ""
    : name === null
      ? HISTORY_LABELS.comparingWhole
      : HISTORY_LABELS.comparingPart(name);
  const back = (event: MouseEvent<HTMLButtonElement>) => {
    // The button leaves with the pick: the focus moves to the list's current row, or to its
    // first row when the current one is hidden in a closed branch.
    const list = event.currentTarget.parentElement;
    const row =
      list?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ??
      list?.querySelector<HTMLElement>('[role="treeitem"]');
    onPick(null);
    row?.focus();
  };
  return (
    <div
      data-slot="bundle-compare"
      className={cn(
        "flex h-full min-h-0 w-full min-w-0",
        phone ? "flex-col" : "flex-row",
      )}
    >
      {/* A column, so the diff takes the whole width beside the list. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          data-slot="managed-diff"
          className="overflow-hidden rounded-md border border-border"
        >
          <YamlDiff
            before={shown.before}
            after={shown.after}
            label={
              name === null
                ? HISTORY_LABELS.markdownDiffEditorLabel
                : HISTORY_LABELS.markdownPartDiffEditorLabel(name)
            }
            language="markdown"
          />
        </div>
      </div>
      <div
        data-slot="bundle-parts"
        className={cn(
          "shrink-0 overflow-auto bg-background p-2",
          phone
            ? "max-h-[40dvh] border-t"
            : "max-h-[min(60dvh,36rem)] w-64 border-s",
        )}
      >
        {entry && picked ? (
          <Button size="sm" variant="outline" className="mb-2" onClick={back}>
            {HISTORY_LABELS.wholeDocument}
          </Button>
        ) : null}
        <BundlePartsList
          entries={parts}
          marks={marks}
          selected={
            entry && picked
              ? { part: entry.path, chapter: picked.chapter?.offset ?? null }
              : null
          }
          onPick={onPick}
          reveal={false}
        />
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {status}
      </span>
    </div>
  );
}

/** A unified diff line's role; the leading `+`/`-` stays visible, so color is never the only cue. */
export function diffKind(
  line: string,
): "add" | "remove" | "hunk" | "header" | "context" {
  if (line.startsWith("+++") || line.startsWith("---")) return "header";
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "remove";
  return "context";
}
