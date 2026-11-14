/**
 * DG-143 reader marks: what changed in a document's parts since this reader last opened it.
 * Pure: no React, no network. The server records every visit and decides which parts changed
 * and which the reader may still read; this only picks the visit's source, words each change and
 * chooses its action. The marker, the list and the visit call are in `reader-marks-view.tsx`.
 */
import type { ManagedSession } from "../workspace/client";
import type { ViewSource, VisitSource } from "./client";
import type { DocumentKind, DocumentVisit, PartChange } from "./guards";
import { usedInHref } from "./used-in";

export const READER_MARKS_LABELS = {
  heading: "What changed",
  since: "Since your last visit",
  /** The marker on a changed part's embed. */
  updated: "Updated",
  /** Both versions are publications (the inbox's wording, "version {n}"). */
  republished: (title: string, from: number, to: number) =>
    `${title}: version ${from} to version ${to}`,
  /** Published now, a draft before: the inbox's own sentence. */
  published: (title: string, to: number) =>
    `${title} was published as version ${to}`,
  withdrawn: (title: string) => `${title} was withdrawn`,
  /** A draft now, or no publication numbers to name. */
  changed: (title: string) => `${title} was updated`,
  compare: "Compare",
  open: "Open",
  /** GitHub #19: the notice's own X; the changes count as seen. */
  close: "Close what changed",
  /** One action per row: its accessible name says which change. */
  compareOf: (line: string) => `Compare: ${line}`,
  openOf: (line: string) => `Open: ${line}`,
  // The comparison's dialog, worded as History's.
  compareTitle: "Compare versions",
  compareLoading: "Comparing…",
  compareFailed: "The versions could not be compared",
  retry: "Try again",
} as const;

const L = READER_MARKS_LABELS;

/** The visit a document page makes: its document and the source it shows. */
export type PageVisit = {
  documentId: string;
  viewSource?: ViewSource;
} & VisitSource;

/** What the page shows: the head revision, or the publication a reader reads. */
export interface ShownSource {
  documentId: string;
  revisionId: string;
  publicationId: string | null;
}

/**
 * The visit for what the page shows, or `null` when none is recorded: no hosted session (local
 * mode, a published page, nobody signed in) or nothing shown. A publication reader names the
 * publication; everyone else the head revision, as the page's references read does.
 */
export function pageVisit(
  session: ManagedSession | null,
  shown: ShownSource | null,
  viewSource?: ViewSource,
): PageVisit | null {
  if (!session || !shown) return null;
  const via = viewSource && viewSource !== "viewer" ? { viewSource } : {};
  return shown.publicationId
    ? {
        documentId: shown.documentId,
        publicationId: shown.publicationId,
        ...via,
      }
    : { documentId: shown.documentId, revisionId: shown.revisionId, ...via };
}

/**
 * When to visit again: a different document or a different publication. The head's revision is
 * not part of it, so a save (a new head revision) never records another visit.
 */
export function pageVisitKey(visit: PageVisit | null): string | null {
  if (!visit) return null;
  const via = visit.viewSource ? ` ${visit.viewSource}` : "";
  return "publicationId" in visit
    ? `${visit.documentId} publication ${visit.publicationId}${via}`
    : `${visit.documentId} head${via}`;
}

/** The body's one id for a page visit. */
export function visitSource(visit: PageVisit): VisitSource {
  return "publicationId" in visit
    ? { publicationId: visit.publicationId }
    : { revisionId: visit.revisionId };
}

/** The changes to show: none on a first visit (nothing to compare with) or before an answer. */
function shownChanges(visit: DocumentVisit | null): readonly PartChange[] {
  return !visit || visit.first ? [] : visit.changes;
}

/** The parts whose embeds carry the "Updated" marker. A part not listed is never marked. */
export function changedPartIds(
  visit: DocumentVisit | null,
): ReadonlySet<string> {
  return new Set(shownChanges(visit).map((change) => change.documentId));
}

/** The change in one short sentence. */
export function changeLine(
  change: Pick<PartChange, "title" | "from" | "to">,
): string {
  const { title, from, to } = change;
  if (to.status === "withdrawn") return L.withdrawn(title);
  if (to.status === "published" && to.publicationNumber !== null) {
    if (from.publicationNumber === null)
      return L.published(title, to.publicationNumber);
    if (from.publicationNumber !== to.publicationNumber)
      return L.republished(title, from.publicationNumber, to.publicationNumber);
  }
  return L.changed(title);
}

export type ChangeAction =
  /** History's comparison of the part's two revisions. */
  | {
      kind: "compare";
      documentId: string;
      documentKind: DocumentKind;
      fromRevisionId: string;
      toRevisionId: string;
    }
  /** The part's own page. */
  | { kind: "open"; href: string };

/**
 * Compare when the reader may read the part's history and it names two different revisions; else
 * Open (a withdrawal keeps its revision, so there is nothing to compare).
 */
export function changeAction(change: PartChange): ChangeAction {
  if (
    change.compare &&
    change.from.revisionId &&
    change.to.revisionId &&
    change.from.revisionId !== change.to.revisionId
  )
    return {
      kind: "compare",
      documentId: change.documentId,
      documentKind: change.kind,
      fromRevisionId: change.from.revisionId,
      toRevisionId: change.to.revisionId,
    };
  return { kind: "open", href: usedInHref(change.documentId) };
}

export interface WhatChangedRow {
  key: string;
  /** The changed part (GitHub #19: the change the reader reviewed). */
  documentId: string;
  line: string;
  action: ChangeAction;
}

/** The header list's rows, in the server's order; none on a first visit. */
export function whatChangedRows(visit: DocumentVisit | null): WhatChangedRow[] {
  return shownChanges(visit).map((change, index) => ({
    key: `${change.documentId}:${index}`,
    documentId: change.documentId,
    line: changeLine(change),
    action: changeAction(change),
  }));
}
