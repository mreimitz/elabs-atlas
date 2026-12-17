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
  /**
   * DG-327: a new theme's draft is proposed into Design › Themes, its one section; a draft of a
   * published theme is a copy and goes through Suggest changes to its source instead.
   */
  titleTheme: "Suggest a new theme",
  descriptionTheme:
    "Once a design owner approves it, it is published as a new theme in Design › Themes. Base stays as it is, and this draft stays in Personal.",
  whoTextTheme: "Everyone who chooses a theme for their work.",
  youOwnTheme: "You own the new theme.",
  noteHintTheme: "A design owner of Themes reads this before approving.",
  reviewFooterTheme:
    "A design owner of Themes approves it before anyone else sees it.",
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
  } satisfies Record<DocumentKind, string>,
} as const;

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
  // DG-327: a new theme goes to Design › Themes. DG-320: a theme or a document design is never
  // published into Public; a document design's review into the Design area is a later item.
  theme: ["design-themes"],
  "document-design": [],
  // DG-533: a whiteboard goes where a document goes (the server's `proposalSlots`).
  whiteboard: ANY_KIND,
  // DG-554: a chart too.
  chart: ANY_KIND,
  // DG-547: a theme package is never published into Public: the server makes it in Design ›
  // Themes, and a change to it is proposed from its draft.
  "design-package": [],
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
