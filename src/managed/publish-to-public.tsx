/**
 * DG-128 "Publish to Public…": a person proposes a document from their Personal area into a
 * Public folder. The proposal targets the folder; an administrator or a co-owner of that folder
 * (DG-134) approves it in Review, which creates the Public document with its first publication.
 * The Personal document stays where it is, and its later proposals go to that Public document.
 *
 * The choice offers the Public sections of the document's kind, from the fixed folders' slots
 * (never a folder name; DG-298, owner decision 2026-11-01): a diagram, component, document,
 * picture or story goes under Public/Assets (offered first), Templates or Examples; a
 * story template under Templates; a product only under Products and a project only under
 * Projects; and a catalog entry directly into Public/Catalog (DG-129), never a subfolder of it. The server checks the placement again on submit and on
 * approval, and refuses a catalog file that another Public catalog entry already provides.
 *
 * Owner request 2026-11-06: the dialog goes in steps (`proposals.tsx`): Where, a searchable tree
 * of the Public folders offered here, and Review and send. It starts on the Public folder that
 * mirrors the document's own (`mirrorFolderId`) and names who reviews it (`folderReviewers`).
 * Every folder below an offered fixed folder is offered, as the server's placement rule allows
 * (`refusedSlots` in `asset-kinds.mjs`): no folder name is refused. A product or a project has
 * one section, so its dialog has the Review step alone.
 */
import { PUBLISH_COPY } from "../shell/copy";
import type { PublicArea } from "./areas";
import type {
  DocumentKind,
  FolderSlot,
  ManagedDocument,
  ManagedFolder,
} from "./guards";
import { destinationOptions, type DestinationOption } from "./move-dialog";

export const PUBLISH_LABELS = {
  menu: PUBLISH_COPY.toPublic,
  title: PUBLISH_COPY.toPublicTitle,
  /** The dialog's titles by what is published (owner request 2026-11-06). */
  titleDocument: "Publish document to Public",
  titleProduct: "Publish product to Public",
  titleProject: "Publish project to Public",
  titleTable: "Publish table to Public",
  titleWorkbook: "Publish workbook to Public",
  /** DG-588: the table itself may go, so nothing here says that a copy stays behind. */
  descriptionTable:
    "Once it is approved, it appears in the Public folder you choose.",
  designArea: "Design",
  description:
    "Once it is approved, a copy appears in the Public folder you choose. This document stays in Personal as your draft.",
  whoText: "Everyone who can see that Public folder.",
  send: "Send for review",
  sending: "Sending…",
  choose: "Choose a Public folder.",
  /** Who approves a proposal into a folder whose co-owners are not loaded. */
  reviewers: "Reviewed by an administrator or a co-owner of that folder.",
  /** The words for each kind in "Pick the Public folder your … goes into." */
  noun: {
    diagram: "diagram",
    component: "component",
    "catalog-entry": "catalog entry",
    doc: "document",
    image: "picture",
    story: "story",
    "story-template": "story template",
    project: "project",
    product: "product",
    theme: "theme",
    "document-design": "document design",
    whiteboard: "whiteboard",
    chart: "chart",
    "design-package": "theme package",
    table: "table",
    workbook: "workbook",
    form: "form",
  } satisfies Record<DocumentKind, string>,
} as const;

/** What the publish dialog and the bar's badge say about a new design of one kind. */
export interface NewDesignWords {
  /** The Design section it is proposed into, as Design names it. */
  section: string;
  title: string;
  description: string;
  who: string;
  youOwn: string;
  noteHint: string;
  reviewFooter: string;
}

const newDesignWords = (
  noun: string,
  section: string,
  who: string,
  kept = "",
): NewDesignWords => ({
  section,
  title: `Suggest a new ${noun}`,
  description: `Once a design owner approves it, it is published as a new ${noun} in Design › ${section}. ${kept}This draft stays in Personal.`,
  who,
  youOwn: `You own the new ${noun}.`,
  noteHint: `A design owner of ${section} reads this before approving.`,
  reviewFooter: `A design owner of ${section} approves it before anyone else sees it.`,
});

/**
 * DG-327, DG-548: a new design's draft is proposed into its one Design section; a draft of a
 * published design is a copy and goes through Suggest changes to its source instead. A theme
 * package is reviewed by the owners of every design it holds (DG-547).
 */
export const NEW_DESIGN_WORDS: Partial<Record<DocumentKind, NewDesignWords>> = {
  theme: newDesignWords(
    "theme",
    "Themes",
    "Everyone who chooses a theme for their work.",
    "Base stays as it is. ",
  ),
  "story-template": newDesignWords(
    "story design",
    "Story designs",
    "Everyone who chooses a design for a story.",
  ),
  "document-design": newDesignWords(
    "document design",
    "Document designs",
    "Everyone who chooses a design for a document.",
  ),
  "design-package": {
    ...newDesignWords(
      "theme package",
      "Themes",
      "Everyone who chooses a design for their work.",
    ),
    description:
      "Once the design owners approve it, the package and every design in it are published in Design together. The drafts stay in Personal.",
    noteHint:
      "The design owners of every design in it read this before approving.",
    reviewFooter:
      "The design owners of every design in it approve it before anyone else sees it.",
  },
};

/**
 * A new design's draft: a design in the person's own Personal area that is neither a copy of a
 * published one nor already published from here.
 */
export function isNewDesignDraft(
  document: Partial<Pick<ManagedDocument, "kind" | "publishedAs">> & {
    lineage?: unknown;
  },
  inPersonal: boolean,
): boolean {
  return (
    inPersonal &&
    document.kind !== undefined &&
    NEW_DESIGN_WORDS[document.kind] !== undefined &&
    (document.lineage ?? null) === null &&
    (document.publishedAs ?? null) === null
  );
}

/**
 * The fixed Public folders each kind may be proposed into, in the order offered: with their
 * subfolders. Catalog entries go to the Catalog area (DG-299): its root and every folder below it. DG-298:
 * Assets, Templates and Examples take any kind; Products takes only products and Projects only
 * projects, and neither is offered to another kind. The server's asset-kind registry
 * (`proposalSlots`) holds the same lists.
 */
const ANY_KIND: readonly FolderSlot[] = Object.freeze([
  "public-assets",
  "public-templates",
  "public-examples",
]);

export const PUBLIC_SLOTS: Record<DocumentKind, readonly FolderSlot[]> = {
  diagram: ANY_KIND,
  component: ANY_KIND,
  "catalog-entry": ["catalog-root"],
  doc: ANY_KIND,
  image: ANY_KIND,
  story: ANY_KIND,
  // DG-323: a story design goes to Design › Story designs (the server's `proposalSlots`).
  "story-template": ["design-stories"],
  // DG-260: a Project goes public with its whole folder (Publish folder…), into Public/Projects.
  project: ["public-projects"],
  // DG-256: a Product goes public with its whole folder, into Public/Products.
  product: ["public-products"],
  // DG-327, DG-548: a new design goes to its own Design section, never into Public.
  theme: ["design-themes"],
  "document-design": ["design-documents"],
  // DG-533: a whiteboard goes where a document goes (the server's `proposalSlots`).
  whiteboard: ANY_KIND,
  // DG-554: a chart too.
  chart: ANY_KIND,
  // DG-548: a new theme package goes to Design › Themes, which lists packages; a change to a
  // published one is proposed from its draft.
  "design-package": ["design-themes"],
  // DG-584: a table goes where a chart goes (the server's `proposalSlots`).
  table: ANY_KIND,
  // DG-587: a workbook too.
  workbook: ANY_KIND,
  // DG-590: no Public place takes a form yet (the server's `refusedSlots`).
  form: [],
};

/**
 * Whether Publish to Public… is offered: a document in the person's own Personal area that is
 * not a private copy and has not been published into Public yet (its later changes go through
 * Suggest changes to that Public document).
 */
export function publishToPublicOffered(
  document: Pick<ManagedDocument, "kind" | "lineage" | "publishedAs">,
  inPersonal: boolean,
): boolean {
  return (
    inPersonal &&
    document.lineage === null &&
    (document.publishedAs ?? null) === null
  );
}

/** The Public folders a document of `kind` may be proposed into, as far as they are loaded. */
export function publicDestinations(
  kind: DocumentKind,
  area: PublicArea | null,
  folders: readonly ManagedFolder[],
): DestinationOption[] {
  if (area?.status !== "ready") return [];
  // DG-299: `area` is the Catalog area for a catalog entry; any folder of its tree takes one.
  if (kind === "catalog-entry")
    return destinationOptions(folders, [area.root], new Set());
  const tops = PUBLIC_SLOTS[kind].flatMap((slot) => {
    // DG-323: a Design section has the Design root as its parent, which `area` (Public) is not.
    const top = folders.find(
      (f) =>
        f.slot === slot &&
        (f.parentId === area.root.id || slot.startsWith("design-")),
    );
    return top ? [top] : [];
  });
  return destinationOptions(folders, tops, new Set());
}
