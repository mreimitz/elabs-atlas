/**
 * The wording of a managed document's page, by kind: diagrams keep their wording, a Markdown
 * document says "document", and an unknown kind keeps the diagram wording.
 */
import type { DocumentKind } from "./guards";
import { workspaceFor } from "./markdown-document-workspace";

export const DOCUMENT_LABELS = {
  loading: "Opening the diagram…",
  /** DG-285 (RS-24 A17): a slow open says so, and does not claim that it failed. */
  slow: "This is taking longer than expected.",
  failed: "This diagram could not be opened",
  /** DG-285 (RS-24 A17): unknown or not readable (the server answers both with one 404). */
  missing: "This diagram is not available",
  missingDetail:
    "It may have been deleted or moved, or you may not have access to it. Ask whoever sent you the link.",
  /** DG-285 (A17): readable before, refused now (403): access was taken away. */
  denied: "You no longer have access to this diagram",
  deniedDetail:
    "Who may open it changed. Ask its owner or a folder owner for access.",
  retry: "Try again",
  home: "Open Home",
  conflict:
    "Someone else saved this diagram meanwhile. Keep your text or take theirs first.",
  blocked: (title: string) => `Your changes to “${title}” are not saved`,
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this diagram.`,
  goBack: (title: string) => `Back to ${title}`,
  discard: "Discard changes and open",
  leaveTitle: "Leave editing and lose your latest changes?",
  leaveDescription:
    "Your latest changes are not saved: a shared diagram is saved only while it has no problems. If you leave editing now they will be lost. Keep editing to fix the problems and save them.",
  leaveConfirm: "Discard changes",
  leaveKeep: "Keep editing",
} as const;

/**
 * DG-536: the question before a whiteboard is left, or its tab closed, while `count` images are on
 * their way onto it. Only those are dropped: the text is kept and saved.
 */
export function uploadQuestion(verb: "Leave" | "Close", count: number) {
  const one = count === 1;
  return {
    title: `${verb} without the ${one ? "image" : "images"}?`,
    description: `${one ? "1 image is" : `${count} images are`} still being added to this whiteboard. If you ${verb.toLowerCase()} now, ${one ? "it" : "they"} will not be added. Nothing else is dropped.`,
    confirm: verb,
  };
}

/** DG-536: what the question about unsaved text adds while `count` images are on their way. */
export const uploadsLostToo = (count: number) =>
  count === 0
    ? ""
    : ` ${count === 1 ? "1 image is" : `${count} images are`} still being added and will also be lost.`;

/** DG-136: the strings that name what a Markdown document is, where they differ. */
export const MARKDOWN_DOCUMENT_LABELS = {
  ...DOCUMENT_LABELS,
  loading: "Opening the document…",
  failed: "This document could not be opened",
  /** DG-285 (RS-24 A17): unknown or not readable (the server answers both with one 404). */
  missing: "This document is not available",
  missingDetail:
    "It may have been deleted or moved, or you may not have access to it. Ask whoever sent you the link.",
  /** DG-285 (A17): readable before, refused now (403): access was taken away. */
  denied: "You no longer have access to this document",
  deniedDetail:
    "Who may open it changed. Ask its owner or a folder owner for access.",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this document.`,
  conflict:
    "Someone else saved this document meanwhile. Keep your text or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved: a shared document is saved only while its front matter has no problems. If you leave editing now they will be lost. Keep editing to fix the problems and save them.",
} as const;

/** The strings that name a story, where they differ; its problems may be in any slide. */
export const STORY_DOCUMENT_LABELS = {
  ...MARKDOWN_DOCUMENT_LABELS,
  loading: "Opening the story…",
  failed: "This story could not be opened",
  missing: "This story is not available",
  denied: "You no longer have access to this story",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this story.`,
  conflict:
    "Someone else saved this story meanwhile. Keep your text or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved: a shared story is saved only while it has no problems. If you leave editing now they will be lost. Keep editing to fix the problems and save them.",
} as const;

/** DG-555: the strings that name a chart, where they differ. */
export const CHART_DOCUMENT_LABELS = {
  ...DOCUMENT_LABELS,
  loading: "Opening the chart…",
  failed: "This chart could not be opened",
  missing: "This chart is not available",
  denied: "You no longer have access to this chart",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this chart.`,
  conflict:
    "Someone else saved this chart meanwhile. Keep your text or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved: a chart is saved only while it has no problems. If you leave editing now they will be lost. Keep editing to fix the problems and save them.",
} as const;

/** DG-587: the strings that name a table, where they differ. */
export const TABLE_DOCUMENT_LABELS = {
  ...DOCUMENT_LABELS,
  loading: "Opening the table…",
  failed: "This table could not be opened",
  missing: "This table is not available",
  denied: "You no longer have access to this table",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this table.`,
  conflict:
    "Someone else saved this table meanwhile. Keep your version or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved. If you leave now they will be lost. Keep editing to save them.",
} as const;

/** DG-587: the strings that name a workbook, where they differ. */
export const WORKBOOK_DOCUMENT_LABELS = {
  ...DOCUMENT_LABELS,
  loading: "Opening the workbook…",
  failed: "This workbook could not be opened",
  missing: "This workbook is not available",
  denied: "You no longer have access to this workbook",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this workbook.`,
  conflict:
    "Someone else saved this workbook meanwhile. Keep your version or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved. If you leave now they will be lost. Keep editing to save them.",
} as const;

/** DG-534: the strings that name a whiteboard, where they differ. */
export const WHITEBOARD_DOCUMENT_LABELS = {
  ...DOCUMENT_LABELS,
  loading: "Opening the whiteboard…",
  failed: "This whiteboard could not be opened",
  missing: "This whiteboard is not available",
  denied: "You no longer have access to this whiteboard",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this whiteboard.`,
  conflict:
    "Someone else saved this whiteboard meanwhile. Keep your version or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved: a whiteboard is saved only while it has no problems. If you leave editing now they will be lost. Keep editing to fix the problems and save them.",
} as const;

/** DG-145: the strings that name what an Image asset is, where they differ. */
export const IMAGE_DOCUMENT_LABELS = {
  ...DOCUMENT_LABELS,
  loading: "Opening the image…",
  failed: "This image could not be opened",
  /** DG-285 (RS-24 A17): unknown or not readable (the server answers both with one 404). */
  missing: "This image is not available",
  missingDetail:
    "It may have been deleted or moved, or you may not have access to it. Ask whoever sent you the link.",
  /** DG-285 (A17): readable before, refused now (403): access was taken away. */
  denied: "You no longer have access to this image",
  deniedDetail:
    "Who may open it changed. Ask its owner or a folder owner for access.",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this image.`,
  conflict:
    "Someone else saved this image meanwhile. Keep your text or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved: an image's description is saved only while it has no problems. If you leave editing now they will be lost. Keep editing to fix the problems and save them.",
} as const;

/** DG-260: the strings that name a Project, where they differ. */
export const PROJECT_DOCUMENT_LABELS = {
  ...DOCUMENT_LABELS,
  loading: "Opening the project…",
  failed: "This project could not be opened",
  /** DG-285 (RS-24 A17): unknown or not readable (the server answers both with one 404). */
  missing: "This project is not available",
  missingDetail:
    "It may have been deleted or moved, or you may not have access to it. Ask whoever sent you the link.",
  /** DG-285 (A17): readable before, refused now (403): access was taken away. */
  denied: "You no longer have access to this project",
  deniedDetail:
    "Who may open it changed. Ask its owner or a folder owner for access.",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this project.`,
  conflict:
    "Someone else saved this project meanwhile. Keep your text or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved: a project file is saved only while it has no problems. If you leave editing now they will be lost. Keep editing to fix the problems and save them.",
} as const;

/** DG-256: the same strings for a Product's file. */
export const PRODUCT_DOCUMENT_LABELS = {
  ...DOCUMENT_LABELS,
  loading: "Opening the product…",
  failed: "This product could not be opened",
  /** DG-285 (RS-24 A17): unknown or not readable (the server answers both with one 404). */
  missing: "This product is not available",
  missingDetail:
    "It may have been deleted or moved, or you may not have access to it. Ask whoever sent you the link.",
  /** DG-285 (A17): readable before, refused now (403): access was taken away. */
  denied: "You no longer have access to this product",
  deniedDetail:
    "Who may open it changed. Ask its owner or a folder owner for access.",
  blockedDetail: (status: string) =>
    `${status} Go back to keep working on them, or discard them and open this product.`,
  conflict:
    "Someone else saved this product meanwhile. Keep your text or take theirs first.",
  leaveDescription:
    "Your latest changes are not saved: a product file is saved only while it has no problems. If you leave editing now they will be lost. Keep editing to fix the problems and save them.",
} as const;

/** The page's strings, whatever the kind. */
export interface DocumentLabels {
  readonly loading: string;
  readonly slow: string;
  readonly failed: string;
  readonly missing: string;
  readonly missingDetail: string;
  readonly denied: string;
  readonly deniedDetail: string;
  readonly retry: string;
  readonly home: string;
  readonly conflict: string;
  readonly blocked: (title: string) => string;
  readonly blockedDetail: (status: string) => string;
  readonly goBack: (title: string) => string;
  readonly discard: string;
  readonly leaveTitle: string;
  readonly leaveDescription: string;
  readonly leaveConfirm: string;
  readonly leaveKeep: string;
}

/** The page's strings for a document of `kind` (the diagram wording while the kind is not known, as before kinds existed). */
export function documentLabels(
  kind: DocumentKind | null | undefined,
): DocumentLabels {
  if (kind === "image") return IMAGE_DOCUMENT_LABELS;
  if (kind === "project") return PROJECT_DOCUMENT_LABELS;
  if (kind === "product") return PRODUCT_DOCUMENT_LABELS;
  if (kind === "story") return STORY_DOCUMENT_LABELS;
  if (kind === "chart") return CHART_DOCUMENT_LABELS;
  if (kind === "whiteboard") return WHITEBOARD_DOCUMENT_LABELS;
  if (kind === "table") return TABLE_DOCUMENT_LABELS;
  if (kind === "workbook") return WORKBOOK_DOCUMENT_LABELS;
  return kind && workspaceFor(kind) === "markdown"
    ? MARKDOWN_DOCUMENT_LABELS
    : DOCUMENT_LABELS;
}
