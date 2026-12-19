/**
 * DG-489 steps 6 to 11: the pure parts of the Home page. What a Needs-you or Since row says and
 * where its one action goes, the state of an Earlier row, the filter of Earlier as a recent
 * read, New in Public's pick, and whether the person owns a document. No React, no request.
 * The product's name comes in as an argument: `pack/wording` reads the organization pack.
 */
import { withComment } from "../../comments/deep-link";
import { toHash } from "../../routes/use-hash";
import type {
  DocumentKind,
  HomeFeaturedItem,
  ManagedFolder,
  NeedsRow,
  PublishedDocumentItem,
  RecentWorkItem,
  SinceRow,
} from "../guards";
import { inPublicTree } from "../library-collections";
import { PROJECT_STAGE_LABELS } from "../project/project-descriptor";
import { whenLabel } from "./model";

/** The words of the page's slots, in one place (`conventions/i18n-strings`). */
export const HOME_PAGE_LABELS = {
  searchLabel: (product: string) => `Search ${product}`,
  searchPlaceholder: "Search diagrams, documents, stories and people",
  startFromTemplate: "Start from a template",
  continueTitle: "Continue",
  continueDescription:
    "What you or your assistant worked on last, on any device.",
  allRecent: "All recent",
  earlierTitle: "Earlier",
  earlierFilter: "Filter earlier work",
  earlierEmpty: "Nothing else here yet.",
  newInPublicTitle: "New in Public",
  newInPublicDescription: "The latest approved work across the workspace.",
  newInPublicEmpty: "Nothing is published in Public yet.",
  browsePublic: "Browse Public",
  you: "You",
  version: (n: number) => `version ${n}`,
  needsTitle: "Needs you",
  needsFailed:
    "Could not load what needs you. Your inbox still has everything.",
  needsMore: (n: number) => `${n} more in your inbox`,
  needsUnknownCount: "–",
  sinceTitle: "Since your last visit",
  inbox: "Inbox",
  nothingSince: (when: string) => `Nothing changed since ${when}.`,
  someone: "Someone",
  lastVisit: "your last visit",
  // DG-502: the row details the reads now carry.
  templateStep: (step: string) => ` · ${step} version`,
  folderShared: (who: string, title: string) =>
    `${who} shared the folder ${title} with you`,
  folderSharedBySomeone: (title: string) =>
    `The folder ${title} was shared with you`,
  projectMoved: (who: string, title: string, stage: string) =>
    `${who} moved ${title} to ${stage}`,
  featured: "Featured",
  viewsLast30Days: (n: number) =>
    `${n} ${n === 1 ? "view" : "views"} in the last 30 days`,
  announcementLabel: "Announcement",
  readTheNote: "Read the note",
  dismiss: "Dismiss",
} as const;

// ── Owns a document (concept section 3) ─────────────────────────────────────────────────

/**
 * The person owns a document when the recent read holds one without an `owner` (the server
 * leaves it out on the person's own work), or their "mine" listing holds any. A failed or
 * missing "mine" read counts as none; never browser storage.
 */
export function ownsDocumentFrom(
  recent: readonly Pick<RecentWorkItem, "owner">[],
  mine: { items: readonly unknown[] } | null,
): boolean {
  return (
    recent.some((entry) => entry.owner === undefined) ||
    (mine?.items.length ?? 0) > 0
  );
}

// ── Earlier ─────────────────────────────────────────────────────────────────────────────

/** Earlier's filters; each is one recent read with its own query. */
export const EARLIER_FILTERS = [
  ["all", "All"],
  ["diagram", "Diagrams"],
  ["doc", "Documents"],
  ["story", "Stories"],
  ["assistant", "By assistant"],
] as const;
export type EarlierFilter = (typeof EARLIER_FILTERS)[number][0];

/** The recent read's query for a filter (`null`: the page's own read serves "All"). */
export function earlierQuery(
  filter: EarlierFilter,
): { kind?: DocumentKind; by?: "assistant" } | null {
  if (filter === "all") return null;
  if (filter === "assistant") return { by: "assistant" };
  return { kind: filter };
}

/** "Opened yesterday", "Edited Nov 27", "Assistant edited 2 hours ago". */
export function earlierState(
  entry: Pick<RecentWorkItem, "lastAction" | "at">,
  now: Date | number,
): string {
  const when = whenLabel(entry.at, now).replace(/^on /, "");
  switch (entry.lastAction) {
    case "opened":
      return `Opened ${when}`;
    case "edited":
      return `Edited ${when}`;
    case "assistant-edited":
      return `Assistant edited ${when}`;
  }
}

// ── New in Public ───────────────────────────────────────────────────────────────────────

/** Cards New in Public shows. */
export const NEW_IN_PUBLIC_CARDS = 4;

/** Rows New in Public lists for a new user (DG-491, state image 02): a short list, no covers. */
export const NEW_IN_PUBLIC_ROWS = 3;

/** Kinds that are not work to read in Public (Catalog, pictures and designs have their own places). */
const NOT_PUBLIC_WORK: ReadonlySet<DocumentKind> = new Set([
  "catalog-entry",
  "image",
  "theme",
  "document-design",
  "design-package",
]);

/**
 * The newest approved work in Public: listed documents whose folder the loaded folders place in
 * the Public tree, newest publication first. The library listing's own order is unspecified.
 * Featured publications (DG-494) come first in their own order and are never repeated below;
 * the list is still `limit` long in all.
 */
export function newInPublic(
  items: readonly PublishedDocumentItem[],
  folders: readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[],
  limit = NEW_IN_PUBLIC_CARDS,
  featured: readonly HomeFeaturedItem[] = [],
): PublishedDocumentItem[] {
  const first = featured.slice(0, limit);
  const taken = new Set(first.map((item) => item.id));
  const rest = items
    .filter(
      (item) =>
        !taken.has(item.id) &&
        !NOT_PUBLIC_WORK.has(item.kind) &&
        inPublicTree(item.folderId, folders),
    )
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  return [...first, ...rest].slice(0, limit);
}

/**
 * The reader's wide card (DG-494, ruling 10): when a featured publication leads the list, it is
 * the wide card and the others (three) follow as ordinary cards; with none, `lead` is `null` and
 * all of them are ordinary. Only the reader gets a lead; every other person keeps the plain list.
 */
export function splitLead<T extends PublishedDocumentItem>(
  list: readonly T[],
  featured: readonly HomeFeaturedItem[],
  reader: boolean,
): { lead: HomeFeaturedItem | null; cards: T[] } {
  const head = list[0];
  const lead =
    reader && head
      ? (featured.find((item) => item.id === head.id) ?? null)
      : null;
  return { lead, cards: lead ? list.slice(1) : [...list] };
}

// ── Needs you ───────────────────────────────────────────────────────────────────────────

/** A row's one action: a link, or the starter-content flow the page runs itself. */
export type NeedsAction =
  { label: string; href: string } | { label: string; starterContent: true };

export interface NeedsRowText {
  title: string;
  detail: string;
  action: NeedsAction;
}

const actorName = (row: { actor: { displayName: string } | null }) =>
  row.actor?.displayName ?? HOME_PAGE_LABELS.someone;

const documentHref = (id: string) =>
  toHash({ kind: "managed", view: "document", id });

const quoted = (excerpt: string | null) => (excerpt ? ` · “${excerpt}”` : "");

/** The thread of a `mention:<threadId>` or `reply:<threadId>` row. */
const threadOf = (id: string) => id.slice(id.indexOf(":") + 1);

/** What one Needs-you row says, and its one action (concept section 5, state image 01). */
export function needsRowText(row: NeedsRow): NeedsRowText {
  const doc = row.document;
  switch (row.kind) {
    case "mention":
    case "reply":
      return {
        title:
          row.kind === "mention"
            ? `${actorName(row)} mentioned you`
            : `${actorName(row)} replied to you`,
        detail: `${doc?.title ?? ""}${quoted(row.excerpt)}`,
        action: {
          label: "Reply",
          href: doc
            ? withComment(documentHref(doc.documentId), threadOf(row.id))
            : toHash({ kind: "managed", view: "reviews" }),
        },
      };
    case "review-request": {
      const folder = row.folderPublication;
      return {
        title: `${actorName(row)} asked for a review`,
        detail: `${folder?.name ?? doc?.title ?? ""} · proposed for Public`,
        action: {
          label: "Review",
          href: folder
            ? toHash({ kind: "managed", view: "folder-review", id: folder.id })
            : row.id.startsWith("review-request:proposal:")
              ? toHash({
                  kind: "managed",
                  view: "review",
                  id: row.id.slice("review-request:proposal:".length),
                })
              : toHash({ kind: "managed", view: "reviews" }),
        },
      };
    }
    case "takeover-request":
      return {
        title: `${actorName(row)} asked to take over`,
        detail: doc?.title ?? "",
        action: {
          label: "Open",
          href: doc
            ? documentHref(doc.documentId)
            : toHash({ kind: "managed", view: "reviews" }),
        },
      };
    case "project-application":
      return {
        title: `${actorName(row)} asked to join a project`,
        detail: row.project?.title ?? "",
        action: {
          label: "Open",
          href: row.project
            ? documentHref(row.project.documentId)
            : toHash({ kind: "managed", view: "projects" }),
        },
      };
    case "template-update": {
      const template = row.template;
      return {
        title:
          `${template?.title ?? ""} ${template?.version ?? ""} is available`.trim(),
        detail:
          (row.count === 1
            ? "1 of your stories follows this template"
            : `${row.count} of your stories follow this template`) +
          (template?.step ? HOME_PAGE_LABELS.templateStep(template.step) : ""),
        action: {
          label: "See what changes",
          href: template
            ? toHash({
                kind: "managed",
                view: "publication",
                id: template.publicationId,
              })
            : toHash({ kind: "settings" }),
        },
      };
    }
    case "starter-content":
      return {
        title: "Starter content is unfinished",
        detail:
          "Administrator · examples and templates are partly added to Public",
        action: { label: "Finish adding", starterContent: true },
      };
    case "orphaned-folders":
      return {
        title:
          row.count === 1
            ? "1 folder has no owner"
            : `${row.count} folders have no owner`,
        detail: "Administrator · hand them to someone in Settings",
        // Handover lives on the Users tab (its "Needs new owner" filter).
        action: {
          label: "Open",
          href: toHash({ kind: "settings", tab: "users" }),
        },
      };
  }
}

/** Rows Needs you shows: all wide, two narrow; the rest stay in the inbox. */
export function needsShown<T>(
  rows: readonly T[],
  total: number,
  narrow: boolean,
): { rows: T[]; more: number } {
  const shown = narrow ? rows.slice(0, 2) : [...rows];
  return { rows: shown, more: Math.max(0, total - shown.length) };
}

// ── Since your last visit ───────────────────────────────────────────────────────────────

/** Where a Since row goes: a link, a folder in the Explorer, or nowhere. */
export type SinceTarget =
  { href: string } | { folderId: string } | Record<string, never>;

export interface SinceRowText {
  title: string;
  /** The row's second line (a kind note and the date), never empty. */
  detail: string;
  target: SinceTarget;
}

/** "Tuesday", "Nov 24", "2 hours ago": `whenLabel` without its leading "on". */
export const sinceWhen = (at: string, now: Date | number) =>
  whenLabel(at, now).replace(/^on /, "");

const capitalized = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** What one Since row says and where it goes (concept section 5, state image 01). */
export function sinceRowText(
  row: SinceRow,
  productName: string,
  now: Date | number,
): SinceRowText {
  const who = actorName(row);
  const title = row.target.title;
  const when = capitalized(sinceWhen(row.at, now));
  const targetOf = (): SinceTarget => {
    switch (row.target.type) {
      case "document":
      case "project":
        return { href: documentHref(row.target.id) };
      case "folder":
        return { folderId: row.target.id };
      case "release":
        return { href: toHash({ kind: "settings", release: row.target.id }) };
    }
  };
  switch (row.kind) {
    case "document-shared":
      return {
        title: row.actor
          ? `${who} shared ${title} with you`
          : `${title} was shared with you`,
        detail: when,
        target: targetOf(),
      };
    case "folder-shared":
      return {
        title: row.actor
          ? HOME_PAGE_LABELS.folderShared(who, title)
          : HOME_PAGE_LABELS.folderSharedBySomeone(title),
        detail: when,
        target: targetOf(),
      };
    case "folder-changes":
      return {
        title:
          row.count === 1
            ? `${who} changed 1 asset in ${title}`
            : `${who} changed ${row.count} assets in ${title}`,
        detail: when,
        target: targetOf(),
      };
    case "project-update":
      return {
        title: row.stage
          ? HOME_PAGE_LABELS.projectMoved(
              who,
              title,
              PROJECT_STAGE_LABELS[row.stage],
            )
          : `${who} updated ${title}`,
        detail: `Project you follow · ${when}`,
        target: targetOf(),
      };
    case "watched-publication":
      return {
        title: `${who} published ${title}`,
        detail: `Publication you watch · ${when}`,
        target: targetOf(),
      };
    case "product-update":
      return {
        title: `${productName} was updated. See what is new`,
        detail: row.headline ?? when,
        target: targetOf(),
      };
  }
}

/** "Nothing changed since Friday, Nov 27." from the mark the answer was cut at. */
export function nothingChangedSince(since: string): string {
  const at = new Date(since);
  if (!Number.isFinite(at.getTime()))
    return HOME_PAGE_LABELS.nothingSince(HOME_PAGE_LABELS.lastVisit);
  const day = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(at);
  return HOME_PAGE_LABELS.nothingSince(day);
}
