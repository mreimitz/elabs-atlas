/**
 * DG-143 "Used in": the documents that use this one, as rows for the File menu sheet and the
 * hover card. Pure: no React, no network. The server decides what the caller may see; this only
 * words it and merges pages.
 */
import type { ComponentFile } from "../spec/compose/resolver";
import type { UsedInEntry } from "./guards";

export const USED_IN_LABELS = {
  menu: "Used in",
  description: "Documents that use this one.",
  empty: "Not used in any diagram or document you can see.",
  loading: "Loading uses…",
  failed: "Uses could not be loaded",
  retry: "Try again",
  more: "Load more",
  loadingMore: "Loading uses…",
  latest: "Latest version",
  published: "Published version",
  allUses: "All uses",
  budgetStop:
    "Atlas stopped looking before finding more items. Load more to continue.",
  cardHeading: "Used in",
  /** Uses a person may know the number of, but not the names (a whiteboard's, DG-541). */
  hidden: (count: number, named: number) =>
    named > 0
      ? `${count} more that you cannot open`
      : `Used in ${count === 1 ? "1 place" : `${count} places`} that you cannot open`,
} as const;

const KIND_LABEL: Record<UsedInEntry["kind"], string> = {
  diagram: "Diagram",
  component: "Component",
  doc: "Document",
  product: "Product",
  story: "Story",
  whiteboard: "Whiteboard",
  chart: "Chart",
};

export interface UsedInRow {
  id: string;
  title: string;
  kind: string;
  /** "Latest version", "Published version" or both joined by " and "; "" when neither. */
  versions: string;
  href: string;
}

/** The page address of a hosted document. */
export function usedInHref(documentId: string): string {
  return `#m/doc/${documentId}`;
}

export function usedInVersions(
  entry: Pick<UsedInEntry, "latest" | "published">,
): string {
  const parts: string[] = [];
  if (entry.latest) parts.push(USED_IN_LABELS.latest);
  if (entry.published) parts.push(USED_IN_LABELS.published);
  return parts.join(" and ");
}

export function usedInRow(entry: UsedInEntry): UsedInRow {
  return {
    id: entry.documentId,
    title: entry.title,
    kind: KIND_LABEL[entry.kind],
    versions: usedInVersions(entry),
    href: usedInHref(entry.documentId),
  };
}

/** How many uses the hover card lists before it points to the component's page. */
export const USED_IN_CARD_LIMIT = 5;

export interface UsedInCardCut {
  rows: UsedInRow[];
  /** More uses exist than the card shows: end with an "All uses" link. */
  more: boolean;
  allUsesHref: string;
}

export function usedInCardCut(
  componentId: string,
  entries: readonly UsedInEntry[],
  nextCursor: string | null,
): UsedInCardCut {
  return {
    rows: entries.slice(0, USED_IN_CARD_LIMIT).map(usedInRow),
    more: nextCursor !== null || entries.length > USED_IN_CARD_LIMIT,
    allUsesHref: usedInHref(componentId),
  };
}

/** The document a hosted component file entry names (`ComponentSource`), else `null`. */
function sourceDocumentId(file: ComponentFile | undefined): string | null {
  if (!file || !("source" in file)) return null;
  const source = file.source as { documentId?: unknown } | undefined;
  return typeof source?.documentId === "string" ? source.documentId : null;
}

/**
 * The document whose uses a node's hover card lists: only in a hosted document, outside embedded
 * previews, and only for a component whose snapshot names its own workspace document. A catalog
 * part carries no such source.
 */
export function usedInCardComponentId(input: {
  managed: boolean;
  previewOnly: boolean;
  file: ComponentFile | undefined;
}): string | null {
  if (!input.managed || input.previewOnly) return null;
  return sourceDocumentId(input.file);
}
