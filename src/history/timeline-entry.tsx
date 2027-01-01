/**
 * DG-213: one version in the history timeline (REVIEW-4 §2.1), and one collapsed autosave
 * session. Each is a `TimelineItem` of the design system's plain timeline: its dot says what the
 * version is (green: current draft, blue: published, grey: saved, dashed: autosave or session,
 * red ring: has problems); the words beside it say the same, so color is never the only cue.
 *
 * Collapsed, an entry shows who saved it, when, its summary, publication markers ("Published as
 * v1"), resolved and orphaned comment threads, and the digest as chips ("+2 nodes", "1 flow
 * changed"). Expanded, it lists the change rows (each with `diff`, which opens the compare review
 * against the previous version, and `open`, which shows a diagram element) and the actions:
 * Compare with previous, Restore as new draft…, Edit summary (inline), Copy link. DG-226: a
 * story's expanded entry first shows that version's scenes on its main route as pictures
 * (`story-scene-tiles.tsx`).
 */
import { useState, type KeyboardEvent, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  GitCompare,
  RotateCcw,
} from "lucide-react";
import {
  Badge,
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  Text,
  TimelineItem,
  TimelineRoot,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { managedErrorMessage } from "../managed/client";
import type { DocumentKind } from "../managed/guards";
import { PersonButton, type PersonAction } from "../managed/person-card";
import { formatWhen, useManagedSession } from "../managed/session";
import { StoryRevisionScenes } from "./story-scene-tiles";
import {
  historyClient,
  HISTORY_SUMMARY_MAX,
  type DigestItem,
  type HistoryEntry,
  type RevisionDigest,
} from "./history-client";

export const TIMELINE_LABELS = {
  current: "Current draft",
  invalid: "Has problems",
  you: "You",
  colleague: "Another author",
  atlas: "Atlas",
  noSummary: "No description",
  published: (number: number) => `Published as v${number}`,
  resolved: (n: number) => `Resolved ${n} ${n === 1 ? "comment" : "comments"}`,
  orphaned: (n: number) =>
    n === 1 ? "1 thread lost its anchor" : `${n} threads lost their anchor`,
  restoredFrom: (when: string) => `Restored from the version of ${when}`,
  restoredFromUnknown: "Restored from an earlier version",
  select: (when: string) => `Select the version of ${when} to compare`,
  changes: "Changes",
  noChanges: "No change details were recorded for this version.",
  moreChanges: (n: number) =>
    `${n} more ${n === 1 ? "change" : "changes"} not listed`,
  changeLabel: { added: "Added", changed: "Changed", removed: "Removed" },
  under: (heading: string) => `under ${heading}`,
  diff: "diff",
  diffLabel: (name: string) => `Show the difference for ${name}`,
  open: "open",
  openLabel: (name: string) => `Show ${name} in the diagram`,
  compareWithPrevious: "Compare with previous",
  // DG-665: the author's card.
  compare: "Compare",
  savedVersion: (when: string) => `Saved this version · ${when}`,
  /** Where the reader cannot know whether Atlas converted the version: its author is not its saver. */
  versionFrom: (when: string) => `Version from ${when}`,
  session: (title: string, from: string, to: string) =>
    `${title} · ${from === to ? from : `${from}–${to}`}`,
  restore: "Restore as new draft…",
  restoreLabel: (when: string) =>
    `Restore the version of ${when} as a new draft`,
  editSummary: "Edit summary",
  summaryField: "Summary of this version",
  save: "Save",
  cancel: "Cancel",
  summarySaved: "Summary saved",
  summaryFailed: "The summary was not saved.",
  copyLink: "Copy link",
  linkCopied: "Link copied",
  linkFailed: "The link could not be copied.",
  sessionTitle: (n: number) => `${n} autosaves while editing`,
  sessionSpan: (author: string, from: string, to: string) =>
    from === to ? `${author} · ${from}` : `${author} · ${from}–${to}`,
} as const;

/** The document facts an entry needs. */
export interface EntryDocument {
  id: string;
  kind: DocumentKind;
  ownerId: string;
  owner?: { id: string; displayName: string };
}

// ── Pure helpers ──────────────────────────────────────────────────────────────────────

const TIME = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });

/** A version's time of day (the day is its header's). */
export function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : TIME.format(date);
}

/**
 * Who saved a version: "You", the author's name from the entry (DG-213's additive `author`),
 * else the document owner's name when the owner saved it, else a neutral "Another author" (an
 * author no longer stored, or an older server; no identifier is ever shown). "Atlas" for a
 * version Atlas wrote itself (DG-557): it names the author of the version it converted, who did
 * not save it.
 */
export function entryAuthor(
  entry: Pick<HistoryEntry, "actorId" | "author" | "converted">,
  subjectId: string | null,
  document: Pick<EntryDocument, "ownerId" | "owner">,
): string {
  if (entry.converted) return TIMELINE_LABELS.atlas;
  if (entry.actorId === subjectId) return TIMELINE_LABELS.you;
  if (entry.author) return entry.author.displayName;
  if (document.owner && entry.actorId === document.owner.id)
    return document.owner.displayName;
  return TIMELINE_LABELS.colleague;
}

/**
 * DG-665: the author's face, opening into their card. It stands over the empty place the row's
 * toggle keeps for it (`FacePlace`): beside that button, never inside it, so that a click on the
 * face opens the card and not the version.
 */
function AuthorFace({
  actorId,
  author,
  line,
  actions,
  className,
}: {
  actorId: string | null;
  author: string;
  line: string;
  actions?: readonly PersonAction[];
  /** Where the toggle's place for it is. */
  className: string;
}) {
  const self = useManagedSession()?.subject;
  // The row says "You"; the card names the person.
  const name =
    actorId !== null && self?.id === actorId ? self.displayName : author;
  return (
    <span
      className={cn(
        "absolute flex h-[1lh] min-h-4 w-4 items-center justify-center text-meta",
        className,
      )}
    >
      <PersonButton
        person={{ subjectId: actorId, name }}
        size="2xs"
        place="history"
        line={line}
        actions={actions}
      />
    </span>
  );
}

/** The room in a row's toggle for the author's face. */
// On the last line when the words wrap, where the face is pinned.
const FacePlace = () => (
  <span aria-hidden="true" className="h-[1lh] min-h-4 w-4 shrink-0 self-end" />
);

function plural(kind: string, n: number): string {
  if (n === 1) return kind;
  if (/(s|x|ch|sh)$/.test(kind)) return `${kind}es`;
  if (/[^aeiou]y$/.test(kind)) return `${kind.slice(0, -1)}ies`;
  return `${kind}s`;
}

/**
 * The digest as chips, in the order added, changed, removed and, within each, by first
 * appearance: "+2 nodes", "1 flow changed", "−1 figure". When the digest counts more changes
 * than it lists (it lists at most 50), a last chip says how many more.
 */
export function digestChips(digest: RevisionDigest | null): string[] {
  if (!digest) return [];
  const counts = new Map<string, number>();
  for (const change of ["added", "changed", "removed"] as const)
    for (const item of digest.items)
      if (item.change === change) {
        const key = `${change}\n${item.kind}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
  const chips = [...counts].map(([key, n]) => {
    const [change, kind] = key.split("\n") as [DigestItem["change"], string];
    const noun = plural(kind, n);
    return change === "added"
      ? `+${n} ${noun}`
      : change === "removed"
        ? `−${n} ${noun}`
        : `${n} ${noun} changed`;
  });
  const total = digest.added + digest.changed + digest.removed;
  const more = total - digest.items.length;
  if (more > 0) chips.push(`${more} more`);
  return chips;
}

export type EntryDot =
  "invalid" | "current" | "published" | "autosave" | "saved";

/** The dot of one version, by precedence: problems, current draft, published, autosave, saved. */
export function entryDot(
  entry: Pick<HistoryEntry, "valid" | "publications" | "kind">,
  current: boolean,
): EntryDot {
  if (!entry.valid) return "invalid";
  if (current) return "current";
  if (entry.publications.length > 0) return "published";
  if (entry.kind === "autosave") return "autosave";
  return "saved";
}

// Classes on the item reach its node (`data-slot="timeline-item-node"`); tokens only.
const DOT_CLASS: Record<EntryDot, string> = {
  invalid:
    "[&>[data-slot=timeline-item-node]]:border-destructive [&>[data-slot=timeline-item-node]]:bg-background [&>[data-slot=timeline-item-node]]:ring-2 [&>[data-slot=timeline-item-node]]:ring-destructive/40",
  current:
    "[&>[data-slot=timeline-item-node]]:border-success [&>[data-slot=timeline-item-node]]:bg-success [&>[data-slot=timeline-item-node]]:ring-0",
  published:
    "[&>[data-slot=timeline-item-node]]:border-info [&>[data-slot=timeline-item-node]]:bg-info",
  autosave:
    "[&>[data-slot=timeline-item-node]]:border-dashed [&>[data-slot=timeline-item-node]]:border-border-strong [&>[data-slot=timeline-item-node]]:bg-background",
  saved:
    "[&>[data-slot=timeline-item-node]]:border-border-strong [&>[data-slot=timeline-item-node]]:bg-muted",
};

/**
 * Whether a change row can be shown in the open document: an element of a diagram
 * (`&focus=`), or, DG-213, a heading of a Markdown document that carries an id (`&section=`).
 */
export function canOpenChange(kind: DocumentKind, item: DigestItem): boolean {
  if (item.id === null || item.change === "removed") return false;
  if (kind === "doc") return item.kind === "heading";
  return (
    (kind === "diagram" || kind === "component") && item.kind !== "setting"
  );
}

// ── One version ───────────────────────────────────────────────────────────────────────

export interface TimelineEntryProps {
  entry: HistoryEntry;
  document: EntryDocument;
  current: boolean;
  subjectId: string | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** `undefined`: not a restore; `null`: a restore of a version not loaded. */
  restoredFromAt: string | null | undefined;
  canEditSummary: boolean;
  onSummarySaved: (entry: HistoryEntry) => void;
  onRestore?: () => void;
  onComparePrevious?: () => void;
  /** Opens the compare review against the previous version (a change row's `diff`). */
  onOpenElement?: (item: DigestItem) => void;
  onCopyLink: () => void;
}

export function TimelineEntry({
  entry,
  document,
  current,
  subjectId,
  expanded,
  onExpandedChange,
  checked,
  onCheckedChange,
  restoredFromAt,
  canEditSummary,
  onSummarySaved,
  onRestore,
  onComparePrevious,
  onOpenElement,
  onCopyLink,
}: TimelineEntryProps) {
  const when = `${formatWhen(entry.createdAt)} · ${formatTime(entry.createdAt)}`;
  const author = entryAuthor(entry, subjectId, document);
  const chips = digestChips(entry.digest);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.summary);
  const [saving, setSaving] = useState(false);
  const bodyId = `history-entry-${entry.id}-body`;

  const save = async () => {
    setSaving(true);
    try {
      const saved = await historyClient().editSummary(
        document.id,
        entry.id,
        draft,
      );
      toast.success(TIMELINE_LABELS.summarySaved);
      setEditing(false);
      onSummarySaved(saved);
    } catch (caught) {
      toast.error(TIMELINE_LABELS.summaryFailed, {
        description: managedErrorMessage(caught),
      });
    } finally {
      setSaving(false);
    }
  };
  const onEditKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!saving) void save();
    } else if (event.key === "Escape") {
      // The panel's own Escape (close) must not run while a summary is edited.
      event.preventDefault();
      event.stopPropagation();
      setEditing(false);
    }
  };

  return (
    <TimelineItem
      data-slot="managed-revision"
      data-revision-id={entry.id}
      data-kind={entry.kind}
      current={current}
      className={DOT_CLASS[entryDot(entry, current)]}
      detail={
        <Collapsible open={expanded} onOpenChange={onExpandedChange}>
          <div
            className={cn(
              "flex flex-col gap-1.5 rounded-md p-1",
              checked && "bg-accent",
            )}
          >
            <div className="flex items-start gap-2">
              <Checkbox
                id={`revision-${entry.id}`}
                checked={checked}
                aria-label={TIMELINE_LABELS.select(when)}
                onCheckedChange={(value) => onCheckedChange(value === true)}
                className="mt-0.5"
              />
              <div className="relative flex min-w-0 flex-1">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    data-slot="history-entry-toggle"
                    data-history-nav=""
                    aria-controls={bodyId}
                    className="focus-ring flex min-w-0 flex-1 items-start gap-1 rounded-sm text-start"
                  >
                    {expanded ? (
                      <ChevronDown
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      />
                    ) : (
                      <ChevronRight
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      />
                    )}
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span
                        data-slot="history-entry-summary"
                        className="font-medium break-words"
                      >
                        {entry.summary || TIMELINE_LABELS.noSummary}
                      </span>
                      <span className="flex items-center gap-1.5 text-meta text-muted-foreground">
                        <FacePlace />
                        <span data-slot="history-entry-author">{author}</span>
                        <span aria-hidden="true">·</span>
                        <time dateTime={entry.createdAt} title={when}>
                          {formatTime(entry.createdAt)}
                        </time>
                      </span>
                    </span>
                  </button>
                </CollapsibleTrigger>
                <AuthorFace
                  actorId={entry.converted ? null : entry.actorId}
                  author={author}
                  line={TIMELINE_LABELS.savedVersion(
                    formatTime(entry.createdAt),
                  )}
                  actions={
                    onComparePrevious
                      ? [
                          {
                            label: TIMELINE_LABELS.compare,
                            icon: <GitCompare aria-hidden="true" />,
                            onSelect: onComparePrevious,
                          },
                        ]
                      : undefined
                  }
                  className="start-5 bottom-0"
                />
              </div>
            </div>
            <EntryMarks
              entry={entry}
              current={current}
              chips={chips}
              restoredFromAt={restoredFromAt}
            />
          </div>
          <CollapsibleContent
            id={bodyId}
            data-slot="history-entry-body"
            className="flex flex-col gap-3 ps-7 pt-2"
          >
            {document.kind === "story" ? (
              <StoryRevisionScenes
                documentId={document.id}
                revisionId={entry.id}
                when={when}
              />
            ) : null}
            <ChangeRows
              entry={entry}
              kind={document.kind}
              onOpenElement={onOpenElement}
              onDiff={onComparePrevious}
            />
            {editing ? (
              <form
                data-slot="history-summary-form"
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!saving) void save();
                }}
              >
                <Input
                  autoFocus
                  value={draft}
                  maxLength={HISTORY_SUMMARY_MAX}
                  aria-label={TIMELINE_LABELS.summaryField}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={onEditKey}
                />
                <div className="flex gap-2">
                  <Button size="sm" type="submit" disabled={saving}>
                    {TIMELINE_LABELS.save}
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => setEditing(false)}
                  >
                    {TIMELINE_LABELS.cancel}
                  </Button>
                </div>
              </form>
            ) : null}
            <div
              data-slot="history-entry-actions"
              className="flex flex-wrap gap-2"
            >
              {onComparePrevious ? (
                <Button
                  size="sm"
                  variant="outline"
                  data-slot="history-compare-previous"
                  onClick={onComparePrevious}
                >
                  {TIMELINE_LABELS.compareWithPrevious}
                </Button>
              ) : null}
              {onRestore ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={TIMELINE_LABELS.restoreLabel(when)}
                  onClick={onRestore}
                >
                  {TIMELINE_LABELS.restore}
                </Button>
              ) : null}
              {canEditSummary && !editing ? (
                <Button
                  size="sm"
                  variant="outline"
                  data-slot="history-summary-edit"
                  onClick={() => {
                    setDraft(entry.summary);
                    setEditing(true);
                  }}
                >
                  {TIMELINE_LABELS.editSummary}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                data-slot="history-copy-link"
                onClick={onCopyLink}
              >
                {TIMELINE_LABELS.copyLink}
              </Button>
            </div>
          </CollapsibleContent>
        </Collapsible>
      }
    />
  );
}

/** The always-visible marks: pills, digest chips and the restore line. */
function EntryMarks({
  entry,
  current,
  chips,
  restoredFromAt,
}: {
  entry: HistoryEntry;
  current: boolean;
  chips: string[];
  restoredFromAt: string | null | undefined;
}) {
  const pills: ReactNode[] = [];
  if (current)
    pills.push(
      <Badge key="current" variant="success">
        {TIMELINE_LABELS.current}
      </Badge>,
    );
  for (const publication of entry.publications)
    pills.push(
      <Badge key={publication.id} variant="info" data-slot="history-published">
        {TIMELINE_LABELS.published(publication.number)}
      </Badge>,
    );
  if (!entry.valid)
    pills.push(
      <Badge key="invalid" variant="warning">
        {TIMELINE_LABELS.invalid}
      </Badge>,
    );
  if (entry.resolvedThreadCount > 0)
    pills.push(
      <Badge key="resolved" variant="success" data-slot="history-resolved">
        <Check aria-hidden="true" />
        {TIMELINE_LABELS.resolved(entry.resolvedThreadCount)}
      </Badge>,
    );
  if (entry.orphanedThreadCount > 0)
    pills.push(
      <Badge key="orphaned" variant="warning" data-slot="history-orphaned">
        {TIMELINE_LABELS.orphaned(entry.orphanedThreadCount)}
      </Badge>,
    );
  if (pills.length === 0 && chips.length === 0 && restoredFromAt === undefined)
    return null;
  return (
    <div className="flex flex-col gap-1.5 ps-6">
      {pills.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">{pills}</div>
      ) : null}
      {chips.length > 0 ? (
        <ul
          data-slot="history-digest"
          aria-label={TIMELINE_LABELS.changes}
          className="flex flex-wrap gap-1.5"
        >
          {chips.map((chip) => (
            <li key={chip}>
              <Badge
                variant="outline"
                data-slot="history-digest-chip"
                className="font-mono"
              >
                {chip}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {restoredFromAt !== undefined ? (
        <Text variant="meta" tone="muted">
          <RotateCcw aria-hidden="true" className="me-1 inline size-3" />
          {restoredFromAt
            ? TIMELINE_LABELS.restoredFrom(formatWhen(restoredFromAt))
            : TIMELINE_LABELS.restoredFromUnknown}
        </Text>
      ) : null}
    </div>
  );
}

/** The expanded entry's change rows, from its digest. */
function ChangeRows({
  entry,
  kind,
  onOpenElement,
  onDiff,
}: {
  entry: HistoryEntry;
  kind: DocumentKind;
  onOpenElement?: (item: DigestItem) => void;
  onDiff?: () => void;
}) {
  const digest = entry.digest;
  if (!digest || (digest.items.length === 0 && !digest.truncated))
    return (
      <Text variant="meta" tone="muted">
        {TIMELINE_LABELS.noChanges}
      </Text>
    );
  const more =
    digest.added + digest.changed + digest.removed - digest.items.length;
  return (
    <section className="flex flex-col gap-1">
      <Text variant="meta" className="font-medium">
        {TIMELINE_LABELS.changes}
      </Text>
      <ul data-slot="history-changes" className="flex flex-col gap-1">
        {digest.items.map((item, index) => (
          <li
            key={`${item.change}:${item.kind}:${item.id ?? ""}:${index}`}
            data-slot="history-change"
            className="flex flex-wrap items-center gap-1.5 text-meta"
          >
            <Badge
              variant={
                item.change === "added"
                  ? "success"
                  : item.change === "removed"
                    ? "destructive"
                    : "secondary"
              }
            >
              {TIMELINE_LABELS.changeLabel[item.change]}
            </Badge>
            <span className="font-mono text-muted-foreground">{item.kind}</span>
            <span className="min-w-0 break-words">{item.name}</span>
            {item.heading ? (
              <span className="text-muted-foreground">
                {TIMELINE_LABELS.under(item.heading)}
              </span>
            ) : null}
            {onDiff ? (
              <Button
                size="sm"
                variant="link"
                className="h-auto p-0"
                data-slot="history-change-diff"
                aria-label={TIMELINE_LABELS.diffLabel(item.name)}
                onClick={onDiff}
              >
                {TIMELINE_LABELS.diff}
              </Button>
            ) : null}
            {onOpenElement && canOpenChange(kind, item) ? (
              <Button
                size="sm"
                variant="link"
                className="h-auto p-0"
                data-slot="history-change-open"
                aria-label={TIMELINE_LABELS.openLabel(item.name)}
                onClick={() => onOpenElement(item)}
              >
                {TIMELINE_LABELS.open}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <Text variant="meta" tone="muted">
          {TIMELINE_LABELS.moreChanges(more)}
        </Text>
      ) : null}
    </section>
  );
}

// ── One autosave session ──────────────────────────────────────────────────────────────

export function AutosaveSession({
  id,
  count,
  author,
  actorId,
  newestAt,
  oldestAt,
  expanded,
  onExpandedChange,
  children,
}: {
  id: string;
  count: number;
  author: string;
  actorId: string;
  newestAt: string;
  oldestAt: string;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** The session's versions, as timeline entries. */
  children: ReactNode;
}) {
  const listId = `${id}-list`;
  return (
    <TimelineItem
      data-slot="managed-revision-group"
      className={DOT_CLASS.autosave}
      detail={
        <Collapsible open={expanded} onOpenChange={onExpandedChange}>
          <div className="relative">
            <CollapsibleTrigger asChild>
              <button
                type="button"
                data-slot="managed-revision-group-toggle"
                data-history-nav=""
                aria-controls={listId}
                className="focus-ring flex w-full items-start gap-1 rounded-sm p-1 text-start"
              >
                {expanded ? (
                  <ChevronDown
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                ) : (
                  <ChevronRight
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                )}
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">
                    {TIMELINE_LABELS.sessionTitle(count)}
                  </span>
                  <span className="flex items-center gap-1.5 text-meta text-muted-foreground">
                    <FacePlace />
                    <span data-slot="history-session-span">
                      {TIMELINE_LABELS.sessionSpan(
                        author,
                        formatTime(oldestAt),
                        formatTime(newestAt),
                      )}
                    </span>
                  </span>
                </span>
              </button>
            </CollapsibleTrigger>
            <AuthorFace
              actorId={actorId}
              author={author}
              line={TIMELINE_LABELS.session(
                TIMELINE_LABELS.sessionTitle(count),
                formatTime(oldestAt),
                formatTime(newestAt),
              )}
              className="start-6 bottom-1"
            />
          </div>
          <CollapsibleContent id={listId}>
            <TimelineRoot
              variant="plain"
              aria-label={TIMELINE_LABELS.sessionTitle(count)}
              className="pt-2"
            >
              {children}
            </TimelineRoot>
          </CollapsibleContent>
        </Collapsible>
      }
    />
  );
}
