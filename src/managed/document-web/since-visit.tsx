/**
 * DG-379 (RS-33 contract 3 §4, decision D9): "changed since your last visit" in the Web reader.
 *
 * The page asks the server once per shown version (`getDocumentChangedSinceVisit`, the
 * publication a reader reads or the head revision an author reads, as the page loaded it) and
 * hands the answer down (`SinceVisitContext`). The server alone decides whether there is
 * anything to say: no previous view, the same revision, the owner's own draft views, or no
 * section whose text differs, all answer `previous: null` and nothing is drawn: no line, no
 * dots, no room kept. A failed read draws nothing either.
 *
 * - The line, under the masthead's trust strip (`SinceVisitNotice`, drawn by `DocumentHero`):
 *   "N sections changed since you read this on (date)", the date written like the masthead's
 *   other dates (`coverFields`), with a link to the first changed heading in document order.
 * - The dots: one per chapter of the outline that holds a change, however many of its sections
 *   changed (`changedChapters`; `outline.expected.json`, `changed`). A changed heading the
 *   outline does not list marks the chapter it stands in, as the reading position does. Each dot
 *   carries its words for assistive technology, never colour alone (`ChangedDot`).
 */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ProseLink } from "@elabs-ai/components-ui";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import { coverFields } from "../document-export/cover-fields";
import type { DocumentChangedSinceVisit } from "../guards";
import { outlineOf } from "./web-outline";
import type { WebMenu } from "./web-menu";

/** The strings, in one place (`conventions/i18n-strings`). */
export const SINCE_VISIT_LABELS = {
  count: (n: number) => `${n} ${n === 1 ? "section" : "sections"} changed`,
  since: (date: string) => `since you read this on ${date}`,
  first: "Go to the first change",
  dot: "Changed since your last visit",
} as const;

/** What the page shows: the headings changed since the reader's previous view, and its end. */
export interface SinceVisit {
  /** Heading ids of the shown revision, in document order; never empty. */
  changed: readonly string[];
  /** When the previous view ended (ISO). */
  endedAt: string;
  /** Where the link to the first change goes. */
  href: string;
  /** Tests fix these; default: the browser's. */
  locale?: string;
  timeZone?: string;
}

/** The answer as the page draws it; null when there is nothing to show. */
export function sinceVisitOf(
  answer: DocumentChangedSinceVisit | null | undefined,
  href: (id: string) => string,
): SinceVisit | null {
  if (!answer?.previous || answer.changed.length === 0) return null;
  return {
    changed: answer.changed,
    endedAt: answer.previous.endedAt,
    href: href(answer.changed[0]!),
  };
}

/** The line's two parts, or null when it says nothing (no change, or a date that cannot be read). */
export function sinceVisitLine(
  since: SinceVisit | null | undefined,
): { count: string; since: string } | null {
  if (!since || since.changed.length === 0) return null;
  const ended = new Date(since.endedAt);
  if (Number.isNaN(ended.getTime())) return null;
  const { date } = coverFields({
    frontMatter: null,
    name: "",
    exportDate: ended,
    locale: since.locale,
    timeZone: since.timeZone,
  });
  return {
    count: SINCE_VISIT_LABELS.count(since.changed.length),
    since: SINCE_VISIT_LABELS.since(date),
  };
}

/** The page's answer; null (the default): nothing to show, as off a hosted document page. */
export const SinceVisitContext = createContext<SinceVisit | null>(null);

export function useSinceVisit(): SinceVisit | null {
  return useContext(SinceVisitContext);
}

/**
 * The menu groups (chapters, `menu.groups` indices) of `text` that hold a heading of `changed`:
 * a listed chapter or section marks its chapter (`outlineOf`); a heading the outline does not
 * list (deeper than a section, hidden) marks the chapter it stands in, the last one that starts
 * at or before it. A heading before the first chapter marks none.
 */
export function changedChapters(
  menu: WebMenu,
  text: string,
  changed: Iterable<string>,
): Set<number> {
  const ids = [...changed];
  const dots = new Set<number>();
  if (ids.length === 0) return dots;
  const listed = new Set<string>();
  for (const chapter of outlineOf(menu, ids)) {
    if (chapter.changed) dots.add(chapter.group);
    if (chapter.id !== null) listed.add(chapter.id);
    for (const section of chapter.sections)
      if (section.id !== null) listed.add(section.id);
  }
  const rest = new Set(ids.filter((id) => !listed.has(id)));
  if (rest.size === 0) return dots;
  const { headings } = parseDocumentBody(text, documentBodyStart(text)) as {
    headings: { id: string | null; range: [number, number] }[];
  };
  for (const heading of headings) {
    if (heading.id === null || !rest.has(heading.id)) continue;
    rest.delete(heading.id);
    let holder = -1;
    menu.groups.forEach((group, index) => {
      if (group.offset <= heading.range[0]) holder = index;
    });
    if (holder >= 0) dots.add(holder);
  }
  return dots;
}

/** The version a page shows, as `getDocumentChangedSinceVisit` names it. */
export type SinceVisitShown =
  { publicationId: string } | { revisionId: string };

/**
 * The version to ask about, or null when the page draws no Web reader for it (owner rule: Web
 * presentation only): the Pages view, a document being edited, a research bundle, and every kind
 * but the Markdown reader's (`doc`: not a project's or product's page, a picture, a template or a
 * story) ask nothing. A reader's publication wins over the head revision.
 */
export function sinceVisitShown({
  view,
  kind,
  parts,
  editing,
  publicationId,
  revisionId,
}: {
  view: string;
  kind: string | null | undefined;
  parts: boolean;
  editing: boolean;
  publicationId: string | null;
  revisionId: string | null;
}): SinceVisitShown | null {
  if (view !== "web" || kind !== "doc" || parts || editing) return null;
  if (publicationId !== null) return { publicationId };
  if (revisionId !== null) return { revisionId };
  return null;
}

/**
 * The page's read of what changed since the reader's previous view, for `documentId` shown as
 * `shown`; null without either, while the first answer is on its way and after a failure. Asked
 * once per version: leaving the Web view and coming back asks nothing new. An answer is kept
 * only while it still describes what is shown: a newer head revision of the same draft keeps it
 * until its own comes (an autosave must not make the line blink); another publication drops it
 * at once, so no dot marks a section of a version no longer shown.
 */
export function useChangedSinceVisit(
  documentId: string | null | undefined,
  shown: SinceVisitShown | null,
  read: (
    documentId: string,
    shown: SinceVisitShown,
    signal: AbortSignal,
  ) => Promise<DocumentChangedSinceVisit>,
  href: (id: string) => string,
): SinceVisit | null {
  const key =
    !documentId || !shown
      ? null
      : "publicationId" in shown
        ? `p:${shown.publicationId}`
        : `r:${shown.revisionId}`;
  /** What an answer describes: one publication, or the document's draft (any head revision). */
  const keep =
    !documentId || !shown
      ? null
      : "publicationId" in shown
        ? `p:${shown.publicationId}`
        : `d:${documentId}`;
  const [answer, setAnswer] = useState<{
    documentId: string;
    key: string;
    keep: string;
    since: SinceVisit | null;
  } | null>(null);
  const latest = useRef({ read, href, shown, answer });
  latest.current = { read, href, shown, answer };
  useEffect(() => {
    if (!documentId || key === null || keep === null || !latest.current.shown)
      return;
    const held = latest.current.answer;
    if (held && held.documentId === documentId && held.key === key) return;
    const controller = new AbortController();
    const { read: ask, href: to, shown: what } = latest.current;
    ask(documentId, what, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted)
          setAnswer({ documentId, key, keep, since: sinceVisitOf(result, to) });
      },
      () => {
        if (!controller.signal.aborted)
          setAnswer({ documentId, key, keep, since: null });
      },
    );
    return () => controller.abort();
  }, [documentId, key, keep]);
  return answer && documentId && answer.documentId === documentId && keep
    ? answer.keep === keep
      ? answer.since
      : null
    : null;
}

/**
 * The line under the masthead's trust strip; nothing (no element) when there is nothing to say.
 */
export function SinceVisitNotice() {
  const since = useSinceVisit();
  const line = sinceVisitLine(since);
  if (!since || !line) return null;
  return (
    <p
      data-part="since"
      className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-border bg-muted text-muted-foreground"
    >
      <strong className="font-semibold text-foreground">{line.count}</strong>
      <span>{line.since}</span>
      <ProseLink href={since.href} data-slot="since-visit-first">
        {SINCE_VISIT_LABELS.first}
      </ProseLink>
    </p>
  );
}

/** A chapter's dot: a shape and its words, never colour alone. */
export function ChangedDot() {
  return (
    <span
      data-part="changed"
      data-changed=""
      title={SINCE_VISIT_LABELS.dot}
      className="inline-flex shrink-0 items-center"
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
      <span className="sr-only">{SINCE_VISIT_LABELS.dot}</span>
    </span>
  );
}
