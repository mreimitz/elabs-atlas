/**
 * DG-153 — one list of menu entries for a folder or a document, whatever draws it: the tree's
 * "…" menus and right-click menus, the explorer's right-click menus and its detail panel's
 * buttons. `folderMenuItems` and `documentMenuItems` decide which items apply; this gives each
 * its words, icon and what it does, so no surface keeps a second list.
 *
 * DG-187 — the one item-actions and the one folder-actions definition (`ITEM_ACTIONS`,
 * `FOLDER_ACTIONS`): every entry a diagram, document, component or folder menu may show, in
 * fixed groups and a fixed order, each with one label and one icon. A surface names itself
 * (`ItemSurface`, `FolderSurface`) and says what it can run (its offers); the builders
 * (`itemActionEntries`, `folderActionEntries`) only ever drop entries, never move or add one.
 * `menuOrderProblems` says whether a list of entry ids keeps to the definition.
 */
import { Fragment, useEffect, type KeyboardEvent, type ReactNode } from "react";
import {
  Bell,
  BellOff,
  BookCheck,
  ClipboardCopy,
  Copy,
  Download,
  FileUp,
  FilePlus,
  FolderInput,
  FolderKanban,
  FolderLock,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Merge,
  Globe,
  History,
  Library,
  Link,
  Network,
  Package,
  PencilLine,
  Pin,
  PinOff,
  Plus,
  LayoutTemplate,
  NotebookTabs,
  Replace,
  Send,
  Share2,
  SlidersHorizontal,
  Star,
  StarOff,
  Trash2,
  Upload,
  Users,
  type LucideIcon,
} from "lucide-react";
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { MEDIA_LABELS } from "../explorer/explorer-media";
import { openAction, type ActionRequest } from "./action-host";
import { kindListIcon } from "./asset-kinds";
import { COPY_LABELS, copyMenuLabel } from "./copy-document";
import { copyDocumentLink } from "./copy-document-link";
import { MANAGED_FILE_LABELS } from "./document-permissions";
import {
  TAKE_BACK_LABELS,
  TEMPLATE_LABELS,
  WORKBOOK_LABELS,
} from "./tables/labels";
import {
  rememberMenuTrigger,
  treeFocusReturn,
  inCatalogTree,
  type FolderActions,
} from "./folder-actions";
import type {
  DocumentKind,
  ManagedDocument,
  ManagedFolder,
  WatchState,
} from "./guards";
import type { FolderListing } from "./library-collections";
import { MARKDOWN_IMPORT_LABELS } from "./markdown-import";
import { PIN_LABELS, type PinRef } from "./home/pins-model";
import { pinEntryState, pinsActions, usePins } from "./home/pins-store";
import { NAV_LABELS } from "./nav-labels";
import type {
  DocumentMenuItem,
  FolderMenuItem,
  MenuSurface,
} from "./navigation";
import { FOLDER_PUBLISH_LABELS } from "./folder-publications";
import { PROJECT_CREATE_LABELS } from "./project/project-create";
import { PRODUCT_CREATE_LABELS } from "./product/product-create";
import { PUBLISH_COPY, TRASH_COPY } from "../shell/copy";
import { NEW_DESIGN_WORDS } from "./publish-to-public";
import { USED_IN_LABELS } from "./used-in";
import { WHITEBOARD_MERGE_MENU_LABEL } from "./whiteboard-merge/merge-labels";
import { WATCH_LABELS, watchOffers } from "./document-watch";
import { HOME_FEATURED_LABELS, homeFeaturedOffers } from "./home-featured-menu";

/** A catalog vendor's or entry's one entry in the explorer (DG-153). */
export type CatalogMenuItem = "open-catalog";

/** A tree row's Show in Explorer (DG-153, owner 2026-10-17). */
export type ShowMenuItem = "show-in-explorer";

/**
 * Anything `MenuEntryItems` draws: a menu entry, or the explorer's own "New…" items whose ids
 * no folder or document menu has (DG-157's Media upload and folder).
 */
export type DrawnMenuEntry = Omit<MenuEntry, "id"> & { id: string };

export interface MenuEntry {
  id: ItemActionId | FolderActionId;
  label: string;
  Icon: LucideIcon;
  /**
   * The entry opens a dialog: the menu leaves focus to it, and the element the menu was opened
   * from gets it back when the dialog closes.
   */
  dialog: boolean;
  /** Run it; `trigger` is where focus goes back after its dialog (`null`: nowhere). */
  run: (trigger: HTMLElement | null) => void;
  /** The entry goes to this address: a surface that draws links (the detail card) links it. */
  href?: string;
  /**
   * DG-493: Pin to Home / Unpin from Home. What it says follows the person's pins when the menu
   * opens (`MenuEntryItems`), so no surface rebuilds its entries when a pin changes.
   */
  pin?: PinRef;
}

/** What Open, History and Used in do where they are offered (the explorer). */
export interface MenuHandlers {
  openFolder?: (folder: ManagedFolder) => void;
  openDocument?: (id: string) => void;
  /** Show a document's History or Used in tab of the Details panel. */
  showSection?: (id: string, section: "history" | "used-in") => void;
  /** Go to a catalog vendor's or entry's address on the Catalog page. */
  openCatalog?: (href: string) => void;
}

/** DG-187: the words the two definitions add; every other label is the existing one. */
export const ACTION_MENU_LABELS = {
  /** Owner 2026-10-24: a diagram's Import file becomes this, asked before replacing. */
  replaceContent: "Replace content…",
  /** Owner 2026-10-24: a document's counterpart of Replace content (DG-201). */
  replaceFromMarkdown: "Replace from Markdown…",
  /** Owner 2026-11-29: the document's flattened Markdown to the clipboard. */
  copyMarkdown: "Copy Markdown",
  /** The folder menu's submenu of things to create. */
  newSubmenu: "New",
} as const;

// ---------------------------------------------------------------------------------------------
// DG-187: the item-actions definition.

/** The item menu's groups, in their one order (RS-16 C3). */
export const ITEM_ACTION_GROUPS = [
  "open",
  "edit",
  "share",
  "place",
  "destructive",
] as const;
export type ItemActionGroup = (typeof ITEM_ACTION_GROUPS)[number];

export type ItemActionId =
  | "open"
  | "show-in-explorer"
  | "open-catalog"
  | "copy-link"
  | "copy-markdown"
  | "pin"
  | "rename"
  | "properties"
  | "copy"
  | "create-product"
  | "export"
  | "replace-content"
  | "replace-markdown"
  | "access"
  | "submit"
  | "publish"
  | "publications"
  | "feature-home"
  | "unfeature-home"
  | "watch"
  | "mute"
  | "move"
  | "move-to-library"
  | "table-beside"
  | "save-template"
  | "take-back"
  | "merge"
  | "history"
  | "used-in"
  | "delete";

export interface ItemActionDefinition {
  id: ItemActionId;
  group: ItemActionGroup;
  label: string;
  /** Its one icon; `"kind"`: the item's own kind icon (Open). */
  Icon: LucideIcon | "kind";
  /** Whether it opens a dialog, unless the surface's offer says otherwise. */
  dialog: boolean;
  /** Offered only for these kinds (every kind when absent). */
  kinds?: readonly DocumentKind[];
  /** Defined but never shown until this item lands. */
  heldBackUntil?: string;
}

/**
 * Every entry an item menu may show, in order. Open first; then editing the item itself, with
 * Replace content after Export (owner 2026-10-24); then who sees it; then where it lives and
 * what uses it; Move to Trash last.
 */
export const ITEM_ACTIONS: readonly ItemActionDefinition[] = [
  {
    id: "open",
    group: "open",
    label: NAV_LABELS.open,
    Icon: "kind",
    dialog: false,
  },
  {
    id: "show-in-explorer",
    group: "open",
    label: NAV_LABELS.showInExplorer,
    Icon: FolderOpen,
    dialog: false,
  },
  {
    id: "open-catalog",
    group: "open",
    label: NAV_LABELS.openOnCatalog,
    Icon: Library,
    dialog: false,
  },
  {
    id: "copy-link",
    group: "open",
    label: MANAGED_FILE_LABELS.copyLink,
    Icon: Link,
    dialog: false,
  },
  // Owner 2026-11-29: moved here from the Web view's masthead; a document's flattened Markdown.
  {
    id: "copy-markdown",
    group: "open",
    label: ACTION_MENU_LABELS.copyMarkdown,
    Icon: ClipboardCopy,
    dialog: false,
    kinds: ["doc"],
  },
  // DG-493: one entry for pinning and unpinning; its words follow the person's pins.
  {
    id: "pin",
    group: "open",
    label: PIN_LABELS.pin,
    Icon: Pin,
    dialog: false,
  },
  {
    id: "rename",
    group: "edit",
    label: NAV_LABELS.renameDocument,
    Icon: PencilLine,
    dialog: true,
  },
  {
    id: "properties",
    group: "edit",
    label: MANAGED_FILE_LABELS.properties,
    Icon: SlidersHorizontal,
    dialog: true,
  },
  // No dialog: the copy is made and opened at once.
  {
    id: "copy",
    group: "edit",
    label: COPY_LABELS.menu,
    Icon: Copy,
    dialog: false,
  },
  // DG-259: a catalog entry's product in Public › Products, made at once (no dialog).
  {
    id: "create-product",
    group: "edit",
    label: PRODUCT_CREATE_LABELS.fromEntryMenu,
    Icon: Package,
    dialog: false,
    kinds: ["catalog-entry"],
  },
  {
    id: "export",
    group: "edit",
    label: MANAGED_FILE_LABELS.exportYaml,
    Icon: Download,
    dialog: false,
    // Only the kinds with YAML to save (`barControls(kind).export`): not a document or an image.
    kinds: ["diagram", "component", "catalog-entry"],
  },
  {
    id: "replace-content",
    group: "edit",
    label: ACTION_MENU_LABELS.replaceContent,
    Icon: Replace,
    dialog: true,
    kinds: ["diagram", "component"],
  },
  {
    id: "replace-markdown",
    group: "edit",
    label: ACTION_MENU_LABELS.replaceFromMarkdown,
    Icon: Replace,
    dialog: true,
    kinds: ["doc"],
  },
  {
    id: "access",
    group: "share",
    label: NAV_LABELS.access,
    Icon: Users,
    dialog: true,
  },
  {
    id: "submit",
    group: "share",
    // Suggest changes…; an offer says Publish… where the person may approve it (`proposeCopy`).
    label: PUBLISH_COPY.propose,
    Icon: Send,
    dialog: true,
  },
  {
    id: "publish",
    group: "share",
    label: PUBLISH_COPY.toPublic,
    Icon: Globe,
    dialog: true,
  },
  // DG-588: a published table or workbook comes back to its author's own.
  {
    id: "take-back",
    group: "share",
    label: TAKE_BACK_LABELS.menu,
    Icon: FolderLock,
    dialog: true,
    kinds: ["table", "workbook"],
  },
  {
    id: "publications",
    group: "share",
    label: PUBLISH_COPY.versions,
    Icon: BookCheck,
    dialog: true,
  },
  // DG-494-C2: administrators only, in a Public publication's menu; an offer says which one.
  {
    id: "feature-home",
    group: "share",
    label: HOME_FEATURED_LABELS.feature,
    Icon: Star,
    dialog: false,
  },
  {
    id: "unfeature-home",
    group: "share",
    label: HOME_FEATURED_LABELS.stop,
    Icon: StarOff,
    dialog: false,
  },
  // DG-210: whose inbox the document's comments reach; an offer says Unwatch or Unmute.
  {
    id: "watch",
    group: "share",
    label: WATCH_LABELS.watch,
    Icon: Bell,
    dialog: false,
  },
  {
    id: "mute",
    group: "share",
    label: WATCH_LABELS.mute,
    Icon: BellOff,
    dialog: false,
  },
  {
    id: "move",
    group: "place",
    label: NAV_LABELS.move,
    Icon: FolderInput,
    dialog: true,
  },
  // DG-574: a chart that belongs to a document, in place of Move to….
  {
    id: "move-to-library",
    group: "place",
    label: MANAGED_FILE_LABELS.toLibrary,
    Icon: Library,
    dialog: false,
    kinds: ["chart"],
  },
  // DG-587: a table standing alone gets company: a workbook around it, with one more table.
  {
    id: "table-beside",
    group: "place",
    label: WORKBOOK_LABELS.addBeside,
    Icon: NotebookTabs,
    dialog: true,
    kinds: ["table"],
  },
  // DG-587: later tables start from it; a table of a workbook takes the whole workbook along.
  {
    id: "save-template",
    group: "place",
    label: TEMPLATE_LABELS.menu,
    Icon: LayoutTemplate,
    dialog: true,
    kinds: ["table", "workbook"],
  },
  // DG-543: the board moves into another whiteboard, its uses follow, and it goes to Trash.
  {
    id: "merge",
    group: "place",
    label: WHITEBOARD_MERGE_MENU_LABEL,
    Icon: Merge,
    dialog: true,
    kinds: ["whiteboard"],
  },
  {
    id: "history",
    group: "place",
    label: MANAGED_FILE_LABELS.history,
    Icon: History,
    dialog: false,
  },
  {
    id: "used-in",
    group: "place",
    label: USED_IN_LABELS.menu,
    Icon: Network,
    dialog: false,
  },
  {
    id: "delete",
    group: "destructive",
    label: TRASH_COPY.menu,
    Icon: Trash2,
    dialog: true,
  },
];

/** Where an item menu is drawn. */
export type ItemSurface =
  /** A Home recent card's "…". */
  | "home-card"
  /** The explorer's row and tile "…", right-click and detail card. */
  | "explorer"
  /** A sidebar tree row's "…" and right-click. */
  | "tree-row"
  /** The breadcrumb title menu of an open diagram or document (the File menu). */
  | "title";

/** Entries that act on the document open on the page, so only its title menu has them. */
const PAGE_ONLY: readonly ItemActionId[] = [
  "copy-markdown",
  "properties",
  "export",
  "replace-content",
  "replace-markdown",
  "publications",
  "move-to-library",
  "table-beside",
  "save-template",
  "take-back",
  "merge",
];

/**
 * What each surface hides: the one per-surface context. A row elsewhere opens the item, the
 * page is already on it; the tree opens the explorer, the explorer is already open.
 */
export const ITEM_SURFACE_HIDES: Readonly<
  Record<ItemSurface, readonly ItemActionId[]>
> = {
  "home-card": [...PAGE_ONLY, "show-in-explorer"],
  explorer: [...PAGE_ONLY, "show-in-explorer"],
  "tree-row": [...PAGE_ONLY, "open"],
  // The File menu is the open page's own; pins are chosen where an item is listed (DG-493).
  title: ["open", "show-in-explorer", "open-catalog", "pin"],
};

/** What a surface can run for one entry; an entry without an offer is not shown. */
export interface ActionOffer {
  run: (trigger: HTMLElement | null) => void;
  /** Overrides the definition's `dialog` where this surface runs it differently. */
  dialog?: boolean;
  /** Shown but unavailable, with the reason as its caption (the title menu's Submit). */
  disabledReason?: string;
  href?: string;
  /** The words, where the offer makes something else ("New component…" for New diagram). */
  label?: string;
  /** DG-493: the item the entry pins or unpins. */
  pin?: PinRef;
}

export type ItemActionOffers = Partial<Record<ItemActionId, ActionOffer>>;

export interface ItemActionEntry extends MenuEntry {
  id: ItemActionId;
  group: ItemActionGroup;
  disabledReason?: string;
}

/** An item entry's one icon for an item of `kind`. */
export function itemActionIcon(
  id: ItemActionId,
  kind: DocumentKind,
): LucideIcon {
  const { Icon } = itemDefinition(id);
  return Icon === "kind" ? kindListIcon(kind) : Icon;
}

function offered<Id extends string, Group extends string>(
  definition: { id: Id; group: Group; label: string; dialog: boolean },
  Icon: LucideIcon,
  offer: ActionOffer,
  label = offer.label ?? definition.label,
) {
  return {
    id: definition.id,
    group: definition.group,
    label,
    Icon,
    dialog: offer.dialog ?? definition.dialog,
    run: offer.run,
    ...(offer.href === undefined ? {} : { href: offer.href }),
    ...(offer.pin === undefined ? {} : { pin: offer.pin }),
    ...(offer.disabledReason === undefined
      ? {}
      : { disabledReason: offer.disabledReason }),
  };
}

/**
 * The item menu for an item of `subject.kind` on `surface`: the definition's entries in its
 * order, without those the surface hides, those the kind does not take, those held back, and
 * those the surface cannot run (no offer).
 */
export function itemActionEntries(
  surface: ItemSurface,
  subject: { kind: DocumentKind },
  offers: ItemActionOffers,
): ItemActionEntry[] {
  const hidden = new Set(ITEM_SURFACE_HIDES[surface]);
  return ITEM_ACTIONS.flatMap((definition): ItemActionEntry[] => {
    const offer = offers[definition.id];
    if (!offer || hidden.has(definition.id)) return [];
    if (definition.heldBackUntil) return [];
    if (definition.kinds && !definition.kinds.includes(subject.kind)) return [];
    return [
      offered(definition, itemActionIcon(definition.id, subject.kind), offer),
    ];
  });
}

// ---------------------------------------------------------------------------------------------
// DG-187: the folder-actions definition.

/** The folder menu's groups, in their one order; "new" is drawn as a submenu. */
export const FOLDER_ACTION_GROUPS = [
  "own",
  "new",
  "access",
  "destructive",
] as const;
export type FolderActionGroup = (typeof FOLDER_ACTION_GROUPS)[number];

/** The groups drawn as a submenu, with its label. */
export const FOLDER_SUBMENUS: Readonly<
  Partial<Record<FolderActionGroup, string>>
> = { new: ACTION_MENU_LABELS.newSubmenu };

export type FolderActionId =
  | "open"
  | "show-in-explorer"
  | "open-catalog"
  | "pin"
  | "rename"
  | "move"
  | "new-diagram"
  | "import-file"
  | "import-folder"
  | "new-folder"
  | "new-project"
  | "new-product"
  | "new-product-from-catalog"
  | "upload-pictures"
  | "new-media-folder"
  | "share"
  | "access"
  | "publish-folder"
  | "delete";

export interface FolderActionDefinition {
  id: FolderActionId;
  group: FolderActionGroup;
  label: string;
  Icon: LucideIcon;
  dialog: boolean;
  /** Never offered in a catalog folder, which holds catalog entries, not diagrams. */
  notInCatalog?: boolean;
}

/**
 * Every entry a folder menu may show, in order: the folder's own actions, then the New
 * submenu, then who may see it, then Delete.
 */
export const FOLDER_ACTIONS: readonly FolderActionDefinition[] = [
  {
    id: "open",
    group: "own",
    label: NAV_LABELS.open,
    Icon: FolderOpen,
    dialog: false,
  },
  {
    id: "show-in-explorer",
    group: "own",
    label: NAV_LABELS.showInExplorer,
    Icon: FolderOpen,
    dialog: false,
  },
  {
    id: "open-catalog",
    group: "own",
    label: NAV_LABELS.openOnCatalog,
    Icon: Library,
    dialog: false,
  },
  {
    id: "pin",
    group: "own",
    label: PIN_LABELS.pin,
    Icon: Pin,
    dialog: false,
  },
  {
    id: "rename",
    group: "own",
    label: NAV_LABELS.renameFolder,
    Icon: PencilLine,
    dialog: true,
  },
  {
    id: "move",
    group: "own",
    label: NAV_LABELS.move,
    Icon: FolderInput,
    dialog: true,
  },
  {
    id: "new-diagram",
    group: "new",
    label: NAV_LABELS.newDiagram,
    Icon: FilePlus,
    dialog: true,
    notInCatalog: true,
  },
  // The file picker is not a dialog: focus goes back to where the menu was opened.
  {
    id: "import-file",
    group: "new",
    label: NAV_LABELS.importFile,
    Icon: FileUp,
    dialog: false,
    notInCatalog: true,
  },
  // DG-201: a folder of Markdown files or a .zip of them (`import-folder-dialog.tsx`).
  {
    id: "import-folder",
    group: "new",
    label: MARKDOWN_IMPORT_LABELS.menuItem,
    Icon: FolderUp,
    dialog: true,
    notInCatalog: true,
  },
  {
    id: "new-folder",
    group: "new",
    label: NAV_LABELS.newFolder,
    Icon: FolderPlus,
    dialog: true,
  },
  // DG-260: a project folder and its file (`create-project-dialog.tsx`).
  {
    id: "new-project",
    group: "new",
    label: PROJECT_CREATE_LABELS.menu,
    Icon: FolderKanban,
    dialog: true,
  },
  // DG-256: a product folder and its file (`create-product-dialog.tsx`).
  {
    id: "new-product",
    group: "new",
    label: PRODUCT_CREATE_LABELS.menu,
    Icon: Package,
    dialog: true,
  },
  // DG-259: a product from a catalog entry, chosen in the reference picker.
  {
    id: "new-product-from-catalog",
    group: "new",
    label: PRODUCT_CREATE_LABELS.fromCatalogMenu,
    Icon: Library,
    dialog: true,
  },
  {
    id: "upload-pictures",
    group: "new",
    label: MEDIA_LABELS.uploadPictures,
    Icon: Upload,
    dialog: true,
  },
  {
    id: "new-media-folder",
    group: "new",
    label: MEDIA_LABELS.newFolder,
    Icon: FolderPlus,
    dialog: true,
  },
  {
    id: "share",
    group: "access",
    label: NAV_LABELS.share,
    Icon: Share2,
    dialog: true,
  },
  {
    id: "access",
    group: "access",
    label: NAV_LABELS.access,
    Icon: Users,
    dialog: true,
  },
  {
    id: "publish-folder",
    group: "access",
    label: FOLDER_PUBLISH_LABELS.menu,
    Icon: Globe,
    dialog: true,
  },
  {
    id: "delete",
    group: "destructive",
    label: NAV_LABELS.deleteFolder,
    Icon: Trash2,
    dialog: true,
  },
];

/** Where a folder menu is drawn. */
export type FolderSurface =
  /** A sidebar tree row's "…" and right-click, the Personal root's included. */
  | "sidebar"
  /** The explorer's tree, rows, tiles, background and detail card. */
  | "explorer"
  /** The explorer's New button and the Catalog page's "+": the New submenu alone. */
  | "new-menu";

const NOT_NEW = FOLDER_ACTIONS.filter((entry) => entry.group !== "new").map(
  (entry) => entry.id,
);

/** What each folder surface hides (the one per-surface context). */
export const FOLDER_SURFACE_HIDES: Readonly<
  Record<FolderSurface, readonly FolderActionId[]>
> = {
  sidebar: ["open", "open-catalog"],
  explorer: ["show-in-explorer"],
  "new-menu": NOT_NEW,
};

/**
 * What the folder itself decides. `catalog`: it is a catalog folder or below one, where the
 * New submenu offers no New diagram or Import file. `newLabel`: New diagram's words where it
 * makes something else ("New component…", "New template…").
 */
export interface FolderActionContext {
  catalog?: boolean;
  newLabel?: string;
}

export type FolderActionOffers = Partial<Record<FolderActionId, ActionOffer>>;

export interface FolderActionEntry extends MenuEntry {
  id: FolderActionId;
  group: FolderActionGroup;
  disabledReason?: string;
}

/**
 * The folder menu on `surface`: the definition's entries in its order, without those the
 * surface hides, those the folder's context rules out and those the surface cannot run.
 */
export function folderActionEntries(
  surface: FolderSurface,
  context: FolderActionContext,
  offers: FolderActionOffers,
): FolderActionEntry[] {
  const hidden = new Set(FOLDER_SURFACE_HIDES[surface]);
  return FOLDER_ACTIONS.flatMap((definition): FolderActionEntry[] => {
    const offer = offers[definition.id];
    if (!offer || hidden.has(definition.id)) return [];
    if (definition.notInCatalog && context.catalog) return [];
    // New diagram's words, where it makes something else: the offer's own, else the context's.
    const label =
      offer.label ??
      (definition.id === "new-diagram" && context.newLabel
        ? context.newLabel
        : definition.label);
    return [offered(definition, definition.Icon, offer, label)];
  });
}

/** Built entries split into their groups, in order, empty groups left out. */
export function groupActionEntries<
  Group extends string,
  Entry extends { group: Group },
>(
  entries: readonly Entry[],
  groups: readonly Group[],
): { group: Group; entries: Entry[] }[] {
  return groups
    .map((group) => ({
      group,
      entries: entries.filter((entry) => entry.group === group),
    }))
    .filter((part) => part.entries.length > 0);
}

/**
 * What is wrong with a menu's entry ids against the definition: an id it does not define, or
 * one out of its order (a repeat included). Empty: the menu only hides entries.
 */
export function menuOrderProblems(
  menu: "item" | "folder",
  ids: readonly string[],
): string[] {
  const order: readonly string[] = (
    menu === "item" ? ITEM_ACTIONS : FOLDER_ACTIONS
  ).map((entry) => entry.id);
  const problems: string[] = [];
  let last = -1;
  for (const id of ids) {
    const at = order.indexOf(id);
    if (at < 0) problems.push(`${id}: not defined by the ${menu} actions`);
    else if (at <= last)
      problems.push(`${id}: out of order, after ${order[last]}`);
    else last = at;
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// The offers for a managed folder or listed document, and the lists the surfaces draw today.

/**
 * The Personal root's own actions (the sidebar's Personal row, the explorer's Personal folder):
 * "New diagram…", "Import file…" and "Import folder…" start at the root itself (Personal
 * has no fixed folders, DG-297); the root is never shared, renamed, moved or deleted.
 */
export function personalRootActions(
  actions: FolderActions,
  root: ManagedFolder,
  known: readonly ManagedFolder[] = [],
): FolderActions {
  // The root resolves like any Personal folder, so New project…/New product… follow the same
  // gate (the server accepts the own Personal root as parent).
  const here = actions.within ? actions.within(root, known) : actions;
  const { newDiagram, importFile, importFolder } = here;
  return {
    ...here,
    newDiagram: newDiagram && ((_, kind) => newDiagram(root, kind)),
    importFile: importFile && (() => importFile(root)),
    importFolder: importFolder && (() => importFolder(root)),
    share: undefined,
    access: undefined,
    move: undefined,
    publishFolder: undefined,
    deleteFolder: undefined,
    renameFolder: undefined,
  };
}

/** A dialog entry: remember the trigger for the focus return, then ask for the dialog. */
const viaDialog =
  (run: () => void) =>
  (trigger: HTMLElement | null): void => {
    rememberMenuTrigger(trigger);
    run();
  };

/** A request through the one action host, handing focus back as the tree's dialogs do. */
function request(next: ActionRequest): void {
  const onClosed = treeFocusReturn(next);
  openAction(onClosed ? { ...next, onClosed } : next);
}

/** What one folder menu item runs on `folder`, with the folder's `actions`. */
function folderOffer(
  id: FolderMenuItem,
  folder: ManagedFolder,
  actions: FolderActions,
  handlers: MenuHandlers,
): ActionOffer {
  switch (id) {
    case "open":
      return { run: () => handlers.openFolder?.(folder) };
    case "new-diagram":
      return { run: viaDialog(() => actions.newDiagram?.(folder)) };
    case "import-file":
      return { run: () => actions.importFile?.(folder) };
    case "import-folder":
      return { run: viaDialog(() => actions.importFolder?.(folder)) };
    case "new-folder":
      return { run: viaDialog(() => actions.newFolder?.(folder)) };
    case "new-project":
      return { run: viaDialog(() => actions.newProject?.(folder)) };
    case "new-product":
      return { run: viaDialog(() => actions.newProduct?.(folder)) };
    case "new-product-from-catalog":
      return {
        run: viaDialog(() => actions.newProductFromCatalog?.(folder)),
      };
    case "share":
      return { run: viaDialog(() => actions.share?.(folder)) };
    case "access":
      return { run: viaDialog(() => actions.access?.(folder)) };
    case "rename":
      return { run: viaDialog(() => actions.renameFolder?.(folder)) };
    case "move":
      return { run: viaDialog(() => actions.move?.(folder)) };
    case "publish-folder":
      return { run: viaDialog(() => actions.publishFolder?.(folder)) };
    case "delete":
      return { run: viaDialog(() => actions.deleteFolder?.(folder)) };
  }
}

/** DG-493: pin or unpin `ref`; the entry's words come from `MenuEntryItems`. */
function pinOffer(ref: PinRef): ActionOffer {
  return { run: () => void pinsActions.toggle(ref), pin: ref };
}

/**
 * The offers for `items` on `folder` (`folderMenuItems` decides the items, `actionsForFolder`
 * the actions), for `folderActionEntries`. `known`: the loaded folders. What the folder decides
 * is carried here, so no surface can forget it: a catalog folder (or below one) is offered no
 * New diagram or Import file, and New diagram says "New component…" or "New template…" where
 * `actions.newLabel` says so.
 */
export function folderOffers(
  folder: ManagedFolder,
  actions: FolderActions,
  items: readonly FolderMenuItem[],
  known: readonly ManagedFolder[],
  handlers: MenuHandlers = {},
): FolderActionOffers {
  const offers: FolderActionOffers = {};
  const catalog = inCatalogTree(folder, known);
  for (const id of items) {
    if (catalog && folderDefinition(id).notInCatalog) continue;
    const offer = folderOffer(id, folder, actions, handlers);
    offers[id] =
      id === "new-diagram" && actions.newLabel
        ? { ...offer, label: actions.newLabel }
        : offer;
  }
  // DG-493: every folder but an area root (the Public root, a Personal root) and a catalog
  // folder may be pinned, whatever else the surface offers it.
  if (folder.parentId !== null && !catalog)
    offers.pin = pinOffer({ type: "folder", id: folder.id });
  return offers;
}

/** Where a tree or explorer menu is drawn, as the folder menu names it. */
export function folderSurfaceOf(surface: MenuSurface): FolderSurface {
  return surface === "tree" ? "sidebar" : "explorer";
}

/** Where a tree or explorer menu is drawn, as the item menu names it. */
export function itemSurfaceOf(surface: MenuSurface): ItemSurface {
  return surface === "tree" ? "tree-row" : "explorer";
}

/**
 * The folder menu `surface` draws for `folder`: what the folder offers (`items`, the tree's
 * gating), ordered and trimmed by `FOLDER_ACTIONS` and the surface's hides. Every folder surface
 * builds its entries here, so none keeps its own order.
 */
export function folderSurfaceEntries(
  surface: FolderSurface,
  folder: ManagedFolder,
  actions: FolderActions,
  items: readonly FolderMenuItem[],
  known: readonly ManagedFolder[],
  handlers: MenuHandlers = {},
): FolderActionEntry[] {
  return folderActionEntries(
    surface,
    {},
    folderOffers(folder, actions, items, known, handlers),
  );
}

function folderDefinition(id: FolderActionId): FolderActionDefinition {
  const definition = FOLDER_ACTIONS.find((entry) => entry.id === id);
  if (!definition) throw new Error(`No folder action "${id}"`);
  return definition;
}

function itemDefinition(id: ItemActionId): ItemActionDefinition {
  const definition = ITEM_ACTIONS.find((entry) => entry.id === id);
  if (!definition) throw new Error(`No item action "${id}"`);
  return definition;
}

/** What one document menu item runs on a listed document (`draft`: its authoring entry). */
function documentOffer(
  id: Exclude<DocumentMenuItem, "watch" | "mute">,
  listing: FolderListing,
  draft: ManagedDocument | null,
  actions: FolderActions,
  handlers: MenuHandlers,
): ActionOffer {
  const onDraft =
    (run: (document: ManagedDocument) => void) =>
    (trigger: HTMLElement | null): void => {
      if (!draft) return;
      rememberMenuTrigger(trigger);
      run(draft);
    };
  switch (id) {
    case "open":
      return { run: () => handlers.openDocument?.(listing.id) };
    case "copy-link":
      return {
        run: () =>
          void copyDocumentLink({
            id: listing.id,
            title: listing.title,
            kind: listing.kind,
          }),
      };
    case "access":
      return {
        run: onDraft((document) => actions.documentAccess?.(document)),
      };
    case "rename":
      return {
        run: onDraft((document) => actions.renameDocument?.(document)),
      };
    case "move":
      return { run: onDraft((document) => actions.moveDocument?.(document)) };
    case "copy":
      return {
        // DG-315: "Make a copy" inside Personal, "Copy to Personal" anywhere else.
        label: copyMenuLabel(actions.personal === true),
        run: () => request({ kind: "copy", document: listing }),
      };
    case "submit":
      // DG-315: a reader's Suggest changes… (a library entry) makes their copy and opens it to
      // edit; from that copy the suggestion goes to this document.
      if (!draft)
        return {
          dialog: false,
          run: () =>
            request({ kind: "copy", document: listing, suggest: true }),
        };
      return {
        run: onDraft((document) => request({ kind: "submit", document })),
      };
    case "publish":
      return {
        // DG-548: a new design goes to its Design section, never to Public.
        ...(NEW_DESIGN_WORDS[listing.kind]
          ? { label: PUBLISH_COPY.propose }
          : {}),
        run: onDraft((document) => request({ kind: "publish", document })),
      };
    case "history":
      return { run: () => handlers.showSection?.(listing.id, "history") };
    case "used-in":
      return { run: () => handlers.showSection?.(listing.id, "used-in") };
    case "delete":
      return {
        run: onDraft((document) => actions.deleteDocument?.(document)),
      };
  }
}

/**
 * The offers for `items` on a listed document (`documentMenuItems` decides the items), for
 * `itemActionEntries`. `draft`: its authoring entry (`null` for a library entry, which is
 * offered only Open, Make a copy, Used in, Watch and Mute); `watch`: the person's Watch state
 * (DG-210), `null` while unknown.
 */
export function documentOffers(
  listing: FolderListing,
  draft: ManagedDocument | null,
  actions: FolderActions,
  items: readonly DocumentMenuItem[],
  handlers: MenuHandlers = {},
  watch: WatchState | null = null,
  /** DG-494-C2: the featured publication ids when the caller may feature this one, else `undefined`. */
  featuredIds?: readonly string[] | null,
): ItemActionOffers {
  const offers: ItemActionOffers = {};
  if (featuredIds !== undefined)
    Object.assign(offers, homeFeaturedOffers(listing, featuredIds));
  for (const id of items) {
    if (id === "watch" || id === "mute") {
      // Each toggles its own state, so neither is offered while the state is unknown.
      if (watch !== null) offers[id] = watchOffers(listing, watch)[id];
      continue;
    }
    offers[id] = documentOffer(id, listing, draft, actions, handlers);
  }
  // DG-493: every listed document may be pinned, whatever else the surface offers it.
  offers.pin = pinOffer({ type: "document", id: listing.id });
  return offers;
}

/**
 * The item menu `surface` draws for a listed document: what it offers (`items`, the tree's and
 * explorer's gating), ordered and trimmed by `ITEM_ACTIONS` and the surface's hides. `draft`:
 * its authoring entry (`null` for a library entry).
 */
export function documentSurfaceEntries(
  surface: ItemSurface,
  listing: FolderListing,
  draft: ManagedDocument | null,
  actions: FolderActions,
  items: readonly DocumentMenuItem[],
  handlers: MenuHandlers = {},
  watch: WatchState | null = null,
  featuredIds?: readonly string[] | null,
): ItemActionEntry[] {
  return itemActionEntries(
    surface,
    { kind: listing.kind },
    documentOffers(
      listing,
      draft,
      actions,
      items,
      handlers,
      watch,
      featuredIds,
    ),
  );
}

/**
 * A catalog vendor's or entry's entries (DG-153): "Open on the Catalog page", at `href`, and,
 * for an entry a product may be made from where the caller creates one (DG-259,
 * `productFromEntryAllowed`, `catalogProductFolder`), "Create product from this entry"
 * (`createProduct`). Catalog items are read-only in the explorer: never renamed, moved or
 * deleted there.
 */
export function catalogMenuEntries(
  href: string,
  handlers: MenuHandlers = {},
  createProduct?: () => void,
): MenuEntry[] {
  return itemActionEntries(
    "explorer",
    { kind: "catalog-entry" },
    {
      "open-catalog": { run: () => handlers.openCatalog?.(href), href },
      ...(createProduct ? { "create-product": { run: createProduct } } : {}),
    },
  );
}

/**
 * Shift+F10 and the context-menu key open a right-click menu from the keyboard (concept RS-11
 * §6.6). Radix opens its menu on the browser's `contextmenu` event, which Chrome on macOS never
 * sends for these keys, so a trigger's key handler sends one at the focused element, by its
 * lower left corner. The key's default is prevented, so a browser that would send its own sends
 * none, and an enclosing trigger (the explorer's background) leaves the key to the inner one.
 */
export function openMenuFromKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey)
    return;
  const menuKey =
    event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
  if (!menuKey) return;
  const target = (event.target as HTMLElement | null) ?? event.currentTarget;
  const box = target.getBoundingClientRect();
  event.preventDefault();
  target.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: box.left + Math.min(box.width / 2, 24),
      clientY: box.bottom,
    }),
  );
}

/**
 * DG-493: Pin to Home as a menu item. Its words follow the person's pins, read once when the first
 * menu with the entry opens: "Unpin from Home" for a pinned item, unavailable while the list is
 * unknown and at eight pins (a disabled item takes no pointer events, so a wrapper carries the
 * reason as a tooltip).
 */
function PinEntryItem({
  entry,
  pin,
  Item,
  trigger,
  onDialog,
  onChoose,
}: {
  /** The entry's id, as every drawn item carries it (what a test reading the tree looks for). */
  "data-menu-entry": string;
  entry: DrawnMenuEntry;
  pin: PinRef;
  Item: typeof DropdownMenuItem | typeof ContextMenuItem;
  trigger: () => HTMLElement | null;
  onDialog?: () => void;
  onChoose?: () => void;
}) {
  const pins = usePins();
  useEffect(() => {
    void pinsActions.ensureLoaded();
  }, []);
  const state = pinEntryState(pins, pin);
  const Icon = state.phase === "pinned" ? PinOff : entry.Icon;
  const label = state.phase === "pinned" ? PIN_LABELS.unpin : entry.label;
  const row = (
    <Item
      data-menu-entry={entry.id}
      disabled={state.phase === "unknown" || state.phase === "full"}
      onSelect={() => {
        onChoose?.();
        if (entry.dialog) onDialog?.();
        entry.run(trigger());
      }}
    >
      <Icon aria-hidden="true" />
      {label}
    </Item>
  );
  return state.phase === "full" ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <div data-menu-entry-reason="pin-full">{row}</div>
      </TooltipTrigger>
      <TooltipContent side="right">{PIN_LABELS.full}</TooltipContent>
    </Tooltip>
  ) : (
    row
  );
}

/**
 * The entries as menu items, in a dropdown ("…") or a right-click menu. `trigger`: where focus
 * goes back after an entry's dialog; `onDialog` runs as a dialog entry is chosen, so the menu
 * can leave focus to the dialog; `onChoose` runs as any entry is chosen.
 */
export function MenuEntryItems({
  entries,
  as,
  trigger,
  onDialog,
  onChoose,
}: {
  entries: readonly DrawnMenuEntry[];
  as: "dropdown" | "context";
  trigger: () => HTMLElement | null;
  onDialog?: () => void;
  onChoose?: () => void;
}): ReactNode {
  const Item = as === "dropdown" ? DropdownMenuItem : ContextMenuItem;
  const item = (entry: DrawnMenuEntry) =>
    entry.pin ? (
      <PinEntryItem
        key={entry.id}
        data-menu-entry={entry.id}
        entry={entry}
        pin={entry.pin}
        Item={Item}
        trigger={trigger}
        onDialog={onDialog}
        onChoose={onChoose}
      />
    ) : (
      <Item
        key={entry.id}
        data-menu-entry={entry.id}
        onSelect={() => {
          onChoose?.();
          if (entry.dialog) onDialog?.();
          entry.run(trigger());
        }}
      >
        <entry.Icon aria-hidden="true" />
        {entry.label}
      </Item>
    );
  const parts = submenuParts(entries);
  if (parts.length === 1 && !parts[0]!.submenu)
    return parts[0]!.entries.map(item);
  const Sub = as === "dropdown" ? DropdownMenuSub : ContextMenuSub;
  const SubTrigger =
    as === "dropdown" ? DropdownMenuSubTrigger : ContextMenuSubTrigger;
  const SubContent =
    as === "dropdown" ? DropdownMenuSubContent : ContextMenuSubContent;
  return parts.map((part, index) =>
    part.submenu ? (
      <Sub key={`sub-${part.submenu.group}`}>
        <SubTrigger data-menu-sub={part.submenu.group}>
          <Plus aria-hidden="true" />
          {part.submenu.label}
        </SubTrigger>
        <SubContent data-menu-sub-content={part.submenu.group}>
          {part.entries.map(item)}
        </SubContent>
      </Sub>
    ) : (
      <Fragment key={`part-${index}`}>{part.entries.map(item)}</Fragment>
    ),
  );
}

/**
 * The entries as they are drawn (DG-187 milestone 3): a folder menu's New group
 * (`FOLDER_SUBMENUS`) becomes one submenu in its place, its entries in order inside; every other
 * entry stays where it is. A menu that is only the New group (the explorer's New button, the
 * Catalog page's "+") stays flat. Pure, for the tests.
 */
export function submenuParts<Entry extends DrawnMenuEntry>(
  entries: readonly Entry[],
): {
  submenu?: { group: FolderActionGroup; label: string };
  entries: Entry[];
}[] {
  const groupOf = (entry: Entry): string | undefined =>
    (entry as { group?: string }).group;
  const nested = (entry: Entry) => {
    const group = groupOf(entry) as FolderActionGroup | undefined;
    return group !== undefined && FOLDER_SUBMENUS[group] !== undefined
      ? group
      : undefined;
  };
  const parts: ReturnType<typeof submenuParts<Entry>> = [];
  const mixed = entries.some((entry) => nested(entry) === undefined);
  for (const entry of entries) {
    const group = mixed ? nested(entry) : undefined;
    const last = parts[parts.length - 1];
    if (group !== undefined) {
      const open = parts.find((part) => part.submenu?.group === group);
      if (open) open.entries.push(entry);
      else
        parts.push({
          submenu: { group, label: FOLDER_SUBMENUS[group]! },
          entries: [entry],
        });
    } else if (last && !last.submenu) last.entries.push(entry);
    else parts.push({ entries: [entry] });
  }
  return parts.length > 0 ? parts : [{ entries: [] }];
}
