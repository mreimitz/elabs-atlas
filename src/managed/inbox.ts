/**
 * DG-143 owner inbox and DG-210 collaboration entries: the bell's badge and the popover's rows.
 * Pure: no React, no network. The server decides which entries the person may see and counts
 * them; this only words them, links them and groups them by document.
 */
import { withComment } from "../comments/deep-link";
import type {
  DocumentInboxEntry,
  InboxEntry,
  InboxUnread,
  SubjectDisplay,
} from "./guards";
import { PROJECT_STAGE_LABELS } from "./project/project-descriptor";
import { usedInHref } from "./used-in";

/** DG-289: the story player's address for a story, at its start. */
function storyPlayerHref(storyId: string): string {
  return `#story/${storyId}`;
}

export const INBOX_LABELS = {
  heading: "Inbox",
  /** The bell's accessible name, with the badge when anything is unread. */
  open: (badge: string | null) => (badge ? `Inbox, ${badge} unread` : "Inbox"),
  unread: "Unread",
  markRead: "Mark read",
  /** One "Mark read" per row: its accessible name says which entry. */
  markReadOf: (line: string) => `Mark read: ${line}`,
  markAllRead: "Mark all read",
  markFailed: "Could not mark it read",
  markAllFailed: "Could not mark all read",
  empty: "No notifications.",
  loading: "Loading notifications…",
  failed: "Notifications could not be loaded",
  retry: "Try again",
  more: "Load more",
  loadingMore: "Loading notifications…",
  budgetStop:
    "Atlas stopped looking before finding more items. Load more to continue.",
  republished: (part: string, version: number) =>
    `${part} was published as version ${version}`,
  withdrawn: (part: string) => `${part} was withdrawn`,
  // DG-294: a story's entry about a story whose shared section it shows. Links only, never an
  // Apply: a compatible republish already flows into the story (owner direction S9).
  /** Each link's accessible name says which entry, as "Mark read" does. */
  storyPartLinkOf: (label: string, line: string) => `${label}: ${line}`,
  whatChanged: "What changed",
  openSource: "Open source",
  previewStory: "Preview my story",
  overrideSourceChanged: (part: string) =>
    `The source of an override of ${part} changed`,
  // DG-210. `count` is how many events of the same kind the entry collapses (10-minute burst).
  commentNew: (who: string, count: number) =>
    count > 1 ? `${count} new comments` : `${who} commented`,
  commentReply: (who: string, count: number) =>
    count > 1 ? `${count} new replies` : `${who} replied`,
  commentMention: (who: string, count: number) =>
    count > 1 ? `${who} mentioned you ${count} times` : `${who} mentioned you`,
  commentResolved: (who: string, count: number) =>
    count > 1 ? `${count} comments resolved` : `${who} resolved a comment`,
  commentReopened: (who: string, count: number) =>
    count > 1 ? `${count} comments reopened` : `${who} reopened a comment`,
  takeoverRequest: (who: string) => `${who} asked to take over editing`,
  reviewRequested: (who: string) => `${who} asked for a review`,
  reviewDecided: (who: string) => `${who} reviewed your request`,
  // DG-276: a shared document was handed to the reader.
  ownerHandover: (who: string, title: string) =>
    `${who} made you the owner of ${title}`,
  // DG-261: a published project's stage moved.
  projectStage: (who: string, project: string, stage: string) =>
    `${who} moved ${project} to ${stage}`,
  // DG-262: applications to contribute and published releases.
  projectApplication: (who: string, project: string) =>
    `${who} applied to contribute to ${project}`,
  projectApproved: (who: string, project: string) =>
    `${who} approved your application to ${project}`,
  projectDeclined: (who: string, project: string) =>
    `${who} declined your application to ${project}`,
  projectRelease: (who: string, project: string, version: string | null) =>
    version
      ? `${who} published release ${version} of ${project}`
      : `${who} published the releases of ${project}`,
  approve: "Approve",
  decline: "Decline…",
  approveOf: (line: string) => `Approve: ${line}`,
  declineOf: (line: string) => `Decline: ${line}`,
  approved: "Application approved",
  declined: "Application declined",
  decideFailed: "Could not decide the application",
  // DG-309: a release fixed feedback the reader sent; the link opens its About entry.
  feedbackFixed: (version: string) => `Fixed in ${version}`,
  feedbackRelease: (version: string) => `What's new in ${version}`,
  // DG-228: a newer version of the brand template a story follows or pins, and a major version
  // a story followed (with how many problems it has under it, slide by slide on demand).
  // The line leads with the event; the story is the row's link (its title shows beside the line).
  templatePublished: (template: string, version: string) =>
    `${template} ${version} is available`,
  templateMigration: (
    template: string,
    version: string,
    total: number,
    slides: number,
  ) =>
    total === 0
      ? `No problems under ${template} ${version}`
      : `${count(total, "problem")}${
          slides > 0 ? ` on ${count(slides, "slide")}` : ""
        } under ${template} ${version}`,
  // DG-326: a theme's or document design's new major leaves this item on the version it has.
  designMajorStays: (design: string, version: string) =>
    `${design} ${version} is a new major version. This stays on the current one.`,
  designMajorFollows: (design: string, version: string) =>
    `${design} ${version} is a new major version. This now uses it.`,
  designMajor: (design: string, version: string) =>
    `${design} ${version} is a new major version.`,
  showSlides: (slides: number) => `Show the ${count(slides, "slide")}`,
  hideSlides: "Hide the slides",
  slidesOf: (line: string) => `Slides: ${line}`,
  slidesLoading: "Loading the slides…",
  slidesFailed: "The slides could not be loaded",
  wholeStory: "The story as a whole",
  slide: (number: number | null, title: string | null) =>
    number === null
      ? (title ?? "A slide")
      : title
        ? `Slide ${number} · ${title}`
        : `Slide ${number}`,
  moreProblems: (shown: number, total: number) =>
    `Showing ${shown} of ${total} problems.`,
} as const;

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/**
 * The bell's badge: none at zero unread (or before or after a failed count), the count, and
 * "<count>+" when the server stopped examining entries (`more`): it counts only the visible
 * unread entries among the newest 100 unread, so the true number may be higher.
 */
export function inboxBadge(count: InboxUnread | null): string | null {
  if (!count || count.unread === 0) return null;
  return count.more ? `${count.unread}+` : String(count.unread);
}

/**
 * The entry's plain-language sentence. A collaboration entry names the document too ("Lena
 * mentioned you on Checkout flow"); a part entry names the part, and its row links the document.
 */
export function inboxLine(entry: InboxEntry): string {
  if (entry.event === "feedback-fixed")
    return INBOX_LABELS.feedbackFixed(entry.release.version);
  return documentLine(entry);
}

function documentLine(entry: DocumentInboxEntry): string {
  const on = (text: string) => `${text} on ${entry.document.title}`;
  switch (entry.event) {
    case "part-republished":
      return INBOX_LABELS.republished(
        entry.part.title,
        entry.part.publicationNumber,
      );
    case "part-withdrawn":
      return INBOX_LABELS.withdrawn(entry.part.title);
    case "override-source-changed":
      return INBOX_LABELS.overrideSourceChanged(entry.part.title);
    case "comment-new":
      return on(INBOX_LABELS.commentNew(entry.actor.displayName, entry.count));
    case "comment-reply":
      return on(
        INBOX_LABELS.commentReply(entry.actor.displayName, entry.count),
      );
    case "comment-mention":
      return on(
        INBOX_LABELS.commentMention(entry.actor.displayName, entry.count),
      );
    case "comment-resolved":
      return on(
        INBOX_LABELS.commentResolved(entry.actor.displayName, entry.count),
      );
    case "comment-reopened":
      return on(
        INBOX_LABELS.commentReopened(entry.actor.displayName, entry.count),
      );
    case "lock-takeover-request":
      return on(INBOX_LABELS.takeoverRequest(entry.actor.displayName));
    case "owner-handover":
      return INBOX_LABELS.ownerHandover(
        entry.actor.displayName,
        entry.document.title,
      );
    case "review-requested":
      return on(INBOX_LABELS.reviewRequested(entry.actor.displayName));
    case "review-decided":
      return on(INBOX_LABELS.reviewDecided(entry.actor.displayName));
    case "project-stage":
      return INBOX_LABELS.projectStage(
        entry.actor.displayName,
        entry.document.title,
        PROJECT_STAGE_LABELS[entry.stage],
      );
    case "project-application":
      return INBOX_LABELS.projectApplication(
        entry.actor.displayName,
        entry.document.title,
      );
    case "project-application-approved":
      return INBOX_LABELS.projectApproved(
        entry.actor.displayName,
        entry.document.title,
      );
    case "project-application-declined":
      return INBOX_LABELS.projectDeclined(
        entry.actor.displayName,
        entry.document.title,
      );
    case "project-release":
      return INBOX_LABELS.projectRelease(
        entry.actor.displayName,
        entry.document.title,
        entry.version,
      );
    case "template-published":
      return INBOX_LABELS.templatePublished(
        entry.template.title,
        entry.template.version,
      );
    case "template-migration":
      if (
        entry.template.kind !== "story-template" &&
        entry.migration.diagnosticTotal === 0
      )
        return (
          entry.migration.outcome === "follows"
            ? INBOX_LABELS.designMajorFollows
            : entry.migration.outcome === "stays"
              ? INBOX_LABELS.designMajorStays
              : INBOX_LABELS.designMajor
        )(entry.template.title, entry.template.version);
      return INBOX_LABELS.templateMigration(
        entry.template.title,
        entry.template.version,
        entry.migration.diagnosticTotal,
        entry.migration.slides,
      );
  }
}

/**
 * What the entry quotes under its line: an applicant's note, a decline's comment, or (DG-309)
 * the titles of the reader's fixed feedback, one per line.
 */
export function inboxDetail(entry: InboxEntry): string | null {
  if (entry.event === "feedback-fixed")
    return entry.items.map((item) => item.title).join("\n");
  if (entry.event === "project-application") return entry.note;
  if (entry.event === "project-application-declined") return entry.comment;
  return null;
}

/**
 * Where the row goes: a comment entry opens its thread (DG-207 deep link), a review entry the
 * proposal's review page, a DG-309 fix notice its release in Settings › About, every other entry
 * the document (DG-261: a stage move's, the project page).
 */
export function inboxHref(entry: InboxEntry): string {
  if (entry.event === "feedback-fixed")
    return `#settings&release=${encodeURIComponent(entry.release.version)}`;
  const document = usedInHref(entry.document.documentId);
  if ("threadId" in entry) return withComment(document, entry.threadId);
  if ("proposalId" in entry) return `#m/review/${entry.proposalId}`;
  return document;
}

export interface InboxRow {
  id: string;
  line: string;
  /**
   * The owner's document the entry is about (the group key), and the link's text; a DG-309 fix
   * notice groups by `release:<version>` and its link names the release.
   */
  documentId: string;
  documentTitle: string;
  href: string;
  /** When the entry last changed: a burst's latest event, else when it was made. */
  createdAt: string;
  unread: boolean;
  /** DG-262: an applicant's note or a decline's comment, quoted under the line. */
  detail: string | null;
  /** DG-262: the application a `project-application` row approves or declines. */
  application: { projectDocumentId: string; applicationId: string } | null;
  /**
   * The person the line names (the entry's actor), shown with their avatar (owner rule: every
   * person shown has one); `null` for a part notice, which no person caused.
   */
  person: SubjectDisplay | null;
  /**
   * DG-228: a major template version's migration summary for the story (`documentId`); its
   * per-slide problems are read when the row is expanded (`getTemplateMigrationDetail`).
   */
  migration: {
    storyId: string;
    publicationId: string;
    slides: number;
    total: number;
  } | null;
  /**
   * DG-294: the links of a story's entry about a story whose shared section it shows. What
   * changed opens the source version the entry announces (DG-58 publication page), Open source
   * the source story, Preview my story the reader's own story in the player, which resolves the
   * source's newest publication at its start. A withdrawn source keeps only the preview, where
   * the section shows as unavailable. `null` for every other entry.
   */
  storyPart: {
    whatChanged: string | null;
    source: string | null;
    preview: string;
  } | null;
}

function storyPartLinks(entry: InboxEntry): InboxRow["storyPart"] {
  if (
    (entry.event !== "part-republished" && entry.event !== "part-withdrawn") ||
    entry.part.kind !== "story"
  )
    return null;
  const preview = storyPlayerHref(entry.document.documentId);
  if (entry.event === "part-withdrawn")
    return { whatChanged: null, source: null, preview };
  return {
    whatChanged: `#m/pub/${entry.part.publicationId}`,
    source: usedInHref(entry.part.documentId),
    preview,
  };
}

export function inboxRow(entry: InboxEntry): InboxRow {
  const fixed = entry.event === "feedback-fixed";
  return {
    id: entry.id,
    line: inboxLine(entry),
    documentId: fixed
      ? `release:${entry.release.version}`
      : entry.document.documentId,
    documentTitle: fixed
      ? INBOX_LABELS.feedbackRelease(entry.release.version)
      : entry.document.title,
    href: inboxHref(entry),
    createdAt: "updatedAt" in entry ? entry.updatedAt : entry.createdAt,
    unread: !entry.read,
    detail: inboxDetail(entry),
    application:
      entry.event === "project-application"
        ? {
            projectDocumentId: entry.document.documentId,
            applicationId: entry.applicationId,
          }
        : null,
    person: "actor" in entry ? entry.actor : null,
    migration:
      entry.event === "template-migration" && entry.migration.slides > 0
        ? {
            storyId: entry.document.documentId,
            publicationId: entry.template.publicationId,
            slides: entry.migration.slides,
            total: entry.migration.diagnosticTotal,
          }
        : null,
    storyPart: storyPartLinks(entry),
  };
}

/** The rows of one document, newest first. */
export interface InboxGroup {
  documentId: string;
  documentTitle: string;
  rows: InboxRow[];
}

/**
 * Rows grouped by document: groups in the order of their newest row, rows in the order given
 * (the server lists newest first).
 */
export function inboxGroups(rows: readonly InboxRow[]): InboxGroup[] {
  const groups = new Map<string, InboxGroup>();
  for (const row of rows) {
    const group = groups.get(row.documentId);
    if (group) group.rows.push(row);
    else
      groups.set(row.documentId, {
        documentId: row.documentId,
        documentTitle: row.documentTitle,
        rows: [row],
      });
  }
  return [...groups.values()];
}

/** Offer "Mark all read" while the count or a listed entry says something is unread. */
export function inboxHasUnread(
  count: InboxUnread | null,
  items: readonly Pick<InboxEntry, "read">[],
): boolean {
  return (
    inboxBadge(count) !== null || items.some((item) => item.read === false)
  );
}
