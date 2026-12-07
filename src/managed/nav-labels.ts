/**
 * The managed sidebar's words (DG-56, DG-127), shared by the tree, the Home folder tiles and the
 * one action host (DG-153) without either importing the other.
 */
import { AREA_LABELS } from "./areas";
import { TRASH_COPY } from "../shell/copy";

export const NAV_LABELS = {
  personal: AREA_LABELS.personal,
  shared: AREA_LABELS.shared,
  public: AREA_LABELS.public,
  personalPlaceholder: "Your Personal area will appear here.",
  personalEmpty: "Nothing here yet. Create a folder or a diagram.",
  sharedEmpty: "Nothing is shared with you yet.",
  publicEmpty: "Nothing is public yet.",
  catalogEmpty: "The catalog is empty.",
  loading: "Loading…",
  retry: "Try again",
  moreFolders: "Load more folders",
  moreDocuments: "Load more diagrams",
  emptyFolder: "No diagrams",
  /** DG-157: an open Media folder under a document with no folders or pictures. */
  mediaEmpty: "No pictures yet",
  catalog: "Catalog",
  trash: "Trash",
  reviews: "Reviews",
  reviewsAndTrash: "Reviews & Trash",
  /** DG-325: the Design area's entry beside Reviews (RS-27 decision H1). */
  design: "Design",
  restricted: "Restricted folder",
  /**
   * Issue #26: a colleague's shared folder shows its owner's avatar at the end of its row; the
   * avatar's name and the line in its card.
   */
  ownerCard: (name: string) => `Owner: ${name}`,
  ownerCardFolder: "Shares this folder from their Personal area",
  ownerCardPersonal: "Shares their Personal area with you",
  privateDraft: "Private draft",
  personalActions: "Actions for your Personal area",
  folderActions: (name: string) => `Actions for folder ${name}`,
  documentActions: (title: string) => `Actions for ${title}`,
  expand: (name: string) => `Expand ${name}`,
  collapse: (name: string) => `Collapse ${name}`,
  /** DG-153: the explorer's menus open a folder in the browser, a document in its tab. */
  open: "Open",
  /** DG-153: a tree row's menus open the explorer on its folder (owner 2026-10-17). */
  showInExplorer: "Show in Explorer",
  /** DG-153: a catalog vendor's or entry's one menu entry in the explorer. */
  openOnCatalog: "Open on the Catalog page",
  newDiagram: "New asset…",
  importFile: "Import file…",
  newFolder: "New folder…",
  share: "Share…",
  access: "Access…",
  move: "Move to…",
  delete: TRASH_COPY.menu,
  deleteFolder: "Delete folder…",
  renameFolder: "Rename folder…",
  renameFolderTitle: "Rename folder",
  renameFolderDescription: (folder: string) =>
    `Give “${folder}” a new name. Its contents and access stay the same.`,
  renameFolderLabel: "Folder name",
  renameFolderSubmit: "Rename",
  renameFolderWorking: "Renaming…",
  renameDocument: "Rename…",
  renameDocumentTitle: "Rename",
  renameDocumentDescription: (title: string) =>
    `Give “${title}” a new name. This changes the name shown in Atlas, not the diagram’s own title.`,
  renameDocumentLabel: "Name",
  newDiagramTitle: "New diagram",
  newDiagramDescription: (folder: string) =>
    `The diagram is created in “${folder}”.`,
  newDiagramLabel: "Title",
  create: "Create",
  newFolderTitle: "New folder",
  newFolderDescription: (folder: string) =>
    `The folder is created inside “${folder}” and stays private until you share it.`,
  newFolderSharedDescription: (folder: string) =>
    `The folder is created inside “${folder}” with the same access as “${folder}”. You become its owner.`,
  newFolderLabel: "Name",
  libraryNavigation: "Library navigation",
  newComponent: "New component…",
  newTemplate: "New template…",
  noComponents: "No components",
  noTemplates: "No templates",
  noMatches: (query: string) => `No diagrams match “${query}”.`,
  matchCount: (n: number) =>
    n === 1 ? "1 result found" : `${n} results found`,
} as const;
