/**
 * The client asset-kind registry (DG-136): one frozen table of what the UI shows and does
 * differently per document kind, so lists, trees, trash, recents and tabs read one place
 * instead of their own `kind === "component"` conditions. It mirrors the ids and labels of the
 * server registry (`server/managed/asset-kinds.mjs`) without importing it, and is keyed by
 * `DocumentKind` so a kind added to the contract is a compile error here until it is described.
 *
 * Fields:
 * - `label` and `plural`: the kind's name in the UI ("Document" for the stored kind `doc`).
 * - `icon`: the kind's own glyph, as a cover placeholder shows it.
 * - `listIcon`: the icon of a row in a sidebar, tile or result list. It is the kind's own icon
 *   for every kind (DG-286, acceptance check 15: the same kind shows the same icon everywhere).
 * - `catalog`: the kind has catalog behaviour (a catalog slot, never a diagram collection).
 * - `creatable`: the Create dialog offers to make one (DG-228: the Story step).
 * - `opensInDiagramEditor`: the kind is YAML in the diagram editor (compile, preview, component
 *   links, references, starters). A document is Markdown and is excluded from all of those.
 * - `ownedMedia` (DG-536): a document of the kind owns uploaded pictures (its Media), as the
 *   server registry's `ownedMedia` says; `managed-asset-kinds.test.mjs` keeps the two equal.
 *
 * DG-286 (concept §9): the one icon registry of Atlas. Besides the asset kinds it holds the
 * reference-only kinds (`REFERENCE_KINDS`): a diagram's story, one section of a document, a web
 * address, one element of a diagram, and the generic Atlas target (a page that is no asset, or a
 * target not read yet or unavailable). The picker, the media editor, DG-283's link icons, the
 * element edit modal's links, the node badge and the reader's node card take their icons from
 * here; `kind-icon-registry.test.mjs` fails when a second map of these kinds appears.
 *
 * DG-221: a kind described here is listed where it is stored. DG-228 D2: `creatable` marks the
 * kinds the Create dialog has a step for (a diagram or component, a document and a story);
 * every other kind is created by its own flow (a brand template DG-222, a project, a product).
 */
import {
  Box,
  Boxes,
  Clapperboard,
  File,
  FileBox,
  FileText,
  FileType,
  FolderKanban,
  Globe,
  Hash,
  ImageIcon,
  LayoutTemplate,
  ClipboardList,
  NotebookTabs,
  NotebookText,
  ChartLine,
  Package,
  Palette,
  Presentation,
  Shapes,
  Table,
  type LucideIcon,
} from "lucide-react";
import type { DocumentKind } from "./guards";

export interface AssetKindEntry {
  readonly id: DocumentKind;
  readonly label: string;
  readonly plural: string;
  readonly icon: LucideIcon;
  readonly listIcon: LucideIcon;
  readonly catalog: boolean;
  readonly creatable: boolean;
  readonly opensInDiagramEditor: boolean;
  readonly ownedMedia: boolean;
}

const ENTRIES: Record<DocumentKind, AssetKindEntry> = {
  diagram: Object.freeze({
    id: "diagram",
    label: "Diagram",
    plural: "Diagrams",
    icon: FileBox,
    listIcon: FileBox,
    catalog: false,
    creatable: true,
    opensInDiagramEditor: true,
    ownedMedia: false,
  }),
  component: Object.freeze({
    id: "component",
    label: "Component",
    plural: "Components",
    icon: Boxes,
    listIcon: Boxes,
    catalog: false,
    creatable: true,
    opensInDiagramEditor: true,
    ownedMedia: false,
  }),
  "catalog-entry": Object.freeze({
    id: "catalog-entry",
    label: "Catalog entry",
    plural: "Catalog entries",
    icon: FileText,
    listIcon: FileText,
    catalog: true,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  doc: Object.freeze({
    id: "doc",
    label: "Document",
    plural: "Documents",
    icon: NotebookText,
    listIcon: NotebookText,
    catalog: false,
    creatable: true,
    opensInDiagramEditor: false,
    ownedMedia: true,
  }),
  // DG-145: an Image asset, a YAML descriptor that links one image object. Only the server's
  // promote creates one; it is not opened in the diagram editor.
  image: Object.freeze({
    id: "image",
    label: "Image",
    plural: "Images",
    icon: ImageIcon,
    listIcon: ImageIcon,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-221, renamed by DG-287: a story (Markdown slides) and its brand template, listed where they are
  // stored; neither is opened in the diagram editor.
  story: Object.freeze({
    id: "story",
    label: "Story",
    plural: "Stories",
    icon: Presentation,
    listIcon: Presentation,
    catalog: false,
    creatable: true,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  "story-template": Object.freeze({
    id: "story-template",
    label: "Story template",
    plural: "Story templates",
    icon: LayoutTemplate,
    listIcon: LayoutTemplate,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-320: a theme and a document design, kept in the Design area (RS-27); neither opens in the
  // diagram editor, and each is created by its own flow (DG-322 onward).
  theme: Object.freeze({
    id: "theme",
    label: "Theme",
    plural: "Themes",
    icon: Palette,
    listIcon: Palette,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  "document-design": Object.freeze({
    id: "document-design",
    label: "Document design",
    plural: "Document designs",
    icon: FileType,
    listIcon: FileType,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-260: a Project, the YAML profile descriptor kept in its own project folder (RS-23); it
  // opens on its project page, never in the diagram editor.
  project: Object.freeze({
    id: "project",
    label: "Project",
    plural: "Projects",
    icon: FolderKanban,
    listIcon: FolderKanban,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-256: a Product, the YAML profile descriptor kept in its own product folder below
  // Public › Products (RS-22); it opens as its file, never in the diagram editor.
  product: Object.freeze({
    id: "product",
    label: "Product",
    plural: "Products",
    icon: Package,
    listIcon: Package,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-533: a whiteboard, one YAML board of objects, frames, layouts and steps (RS-40). The
  // server stores and checks it; the Create dialog makes one from a starter and the page shows it
  // and edits it (`src/whiteboard/`, DG-534).
  whiteboard: Object.freeze({
    id: "whiteboard",
    label: "Whiteboard",
    plural: "Whiteboards",
    icon: Shapes,
    listIcon: Shapes,
    catalog: false,
    creatable: true,
    opensInDiagramEditor: false,
    ownedMedia: true,
  }),
  // DG-554: a chart, one YAML source of a data table and the chart drawn from it (RS-42). The
  // server stores and checks it; the Create dialog makes one and its page shows and edits it
  // (`src/managed/charts/`, DG-555).
  chart: Object.freeze({
    id: "chart",
    label: "Chart",
    plural: "Charts",
    icon: ChartLine,
    listIcon: ChartLine,
    catalog: false,
    creatable: true,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-547: a theme package, a theme with its story designs and document designs under one
  // version number (RS-41). The server makes every package; a person changes one through its
  // draft and one proposal. It lives with its theme in the Design area, never created here.
  "design-package": Object.freeze({
    id: "design-package",
    label: "Theme package",
    plural: "Theme packages",
    icon: Palette,
    listIcon: Palette,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-584: a table, one YAML definition of its columns and views, its rows in the row store
  // (RS-45). The server stores and checks it; its page is `src/managed/tables/` (DG-585, mounted by
  // `document-view.tsx` as the chart's is). The Create window makes one, or several at once (DG-587).
  table: Object.freeze({
    id: "table",
    label: "Table",
    plural: "Tables",
    icon: Table,
    listIcon: Table,
    catalog: false,
    creatable: true,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-587 (RS-45): a workbook, whose page is the map of its tables. Made by the Create window's
  // Table type when several tables are chosen, so it is no type of its own there.
  workbook: Object.freeze({
    id: "workbook",
    label: "Workbook",
    plural: "Workbooks",
    icon: NotebookTabs,
    listIcon: NotebookTabs,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
  // DG-590 (RS-45): a form, the questions whose answers are rows of a table. The server stores and
  // checks it; nothing here creates or opens one until its page arrives.
  form: Object.freeze({
    id: "form",
    label: "Form",
    plural: "Forms",
    icon: ClipboardList,
    listIcon: ClipboardList,
    catalog: false,
    creatable: false,
    opensInDiagramEditor: false,
    ownedMedia: false,
  }),
};

export const ASSET_KINDS: Readonly<Record<DocumentKind, AssetKindEntry>> =
  Object.freeze(ENTRIES);

export const ASSET_KIND_IDS = Object.freeze(
  Object.keys(ASSET_KINDS) as DocumentKind[],
);

export const assetKind = (kind: DocumentKind): AssetKindEntry =>
  ASSET_KINDS[kind];
export const kindLabel = (kind: DocumentKind): string =>
  ASSET_KINDS[kind].label;
export const kindPlural = (kind: DocumentKind): string =>
  ASSET_KINDS[kind].plural;
export const kindIcon = (kind: DocumentKind): LucideIcon =>
  ASSET_KINDS[kind].icon;
export const kindListIcon = (kind: DocumentKind): LucideIcon =>
  ASSET_KINDS[kind].listIcon;
export const isCatalogKind = (kind: DocumentKind): boolean =>
  ASSET_KINDS[kind].catalog;
/** Whether a document of this kind is diagram YAML (as opposed to Markdown or catalog source). */
export const opensInDiagramEditor = (kind: DocumentKind): boolean =>
  ASSET_KINDS[kind].opensInDiagramEditor;
/** Whether a document of this kind owns uploaded pictures: a document and a whiteboard. */
export const ownsMedia = (kind: DocumentKind): boolean =>
  ASSET_KINDS[kind].ownedMedia;

/** The kinds a reference or link names that are no stored asset (DG-286, concept §9). */
export type ReferenceOnlyKind =
  "story" | "section" | "web" | "element" | "atlas";

const REFERENCE_KINDS: Readonly<Record<ReferenceOnlyKind, LucideIcon>> =
  Object.freeze({
    /** A diagram's story (it opens in present mode). */
    story: Clapperboard,
    /** One section of a document. */
    section: Hash,
    /** A web address outside Atlas. */
    web: Globe,
    /** One element of a diagram, embedded on its own. */
    element: Box,
    /** The generic Atlas target: a page that is no asset, or one not read yet or unavailable. */
    atlas: File,
  });

export const REFERENCE_KIND_IDS = Object.freeze(
  Object.keys(REFERENCE_KINDS) as ReferenceOnlyKind[],
);

/** The icon of a reference-only kind. */
export const referenceIcon = (kind: ReferenceOnlyKind): LucideIcon =>
  REFERENCE_KINDS[kind];
