/**
 * DG-153 — the explorer's item menus (concept RS-11 §6.6): a right-click (also Shift+F10 and
 * the context-menu key) on a tile or row offers what that folder's or document's "…" menu in
 * the tree offers, plus Open and the File menu's items that apply to a listed document (Make a
 * copy, Suggest changes or Publish, Publish to Public, History, Used in). The items come from the
 * tree's own builders (`folderMenuItems`, `documentMenuItems`) with surface "explorer", and the
 * entries from `menu-entries.tsx`, so no surface keeps a second list; the detail panel's
 * buttons use the same entries. A catalog vendor or entry offers "Open on the Catalog page"
 * (`catalogMenuEntries`), and an entry a product may be made from "Create product from this
 * entry" to those who create products in Public › Products (DG-259).
 *
 * Dragging an item and dropping onto a folder item (§6.7) follow the same menus: a folder takes
 * an item only when the item's menu offers Move, through the tree's own hook (`useFolderDrop`).
 * Catalog items are never dragged and take no drop.
 */
import {
  createContext,
  useContext,
  useRef,
  type DragEvent,
  type ReactNode,
} from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { mayBePersonalRoot } from "../managed/areas";
import { setDragging, startDrag, type DragItem } from "../managed/drop-move";
import { useFolderDrop } from "../managed/folder-drop";
import {
  documentAudienceBeforeOpen,
  useFolderAudience,
} from "../managed/folder-audience";
import {
  actionsForFolder,
  entryProductFolder,
  restoreMenuFocus,
  treeFocusReturn,
  useFolderActions,
  type FocusReturn,
  type FolderActionSets,
  type FolderActions,
} from "../managed/folder-actions";
import {
  bothBeforeOpen,
  documentWatchBeforeOpen,
  useDocumentWatchStates,
  useHeldContextMenu,
} from "../managed/document-watch";
import type {
  ManagedDocument,
  ManagedFolder,
  WatchState,
} from "../managed/guards";
import { featurable, useHomeFeaturedIds } from "../managed/home-featured-menu";
import {
  MenuEntryItems,
  catalogMenuEntries,
  documentSurfaceEntries,
  folderSurfaceEntries,
  folderSurfaceOf,
  itemSurfaceOf,
  openMenuFromKeys,
  personalRootActions,
  type CatalogMenuItem,
  type MenuEntry,
  type MenuHandlers,
} from "../managed/menu-entries";
import {
  folderMenuItems,
  libraryText,
  listedDocumentItems,
  type DocumentMenuItem,
  type FolderMenuItem,
  type MenuSurface,
} from "../managed/navigation";
import {
  approvesOwnProposal,
  withProposeLabel,
} from "../managed/self-approval";
import { ownsFolder, useManagedSession } from "../managed/session";
import type { FolderListing } from "../managed/store";
import type { MoveTarget } from "../managed/move-destinations";
import { useKnownFolders } from "../managed/store";
import {
  arrangementEntries,
  endSharedDrag,
  sharedItemEntries,
  sharedWritable,
  startSharedDrag,
  useSharedDrop,
} from "../managed/shared-with-me-tree";
import type { SharedDrag } from "../managed/shared-tree";
import { focusSoon } from "../shell/focus";
import type { ManagedSession } from "../managed/session-api";
import { createProductFromEntry } from "../managed/product/create-from-catalog";
import { productFromEntryReference } from "../managed/product/product-create";
import { catalogItemHref } from "./explorer-catalog";
import { explorerActions } from "./explorer-store";
import {
  MediaEntryItems,
  mediaEntries,
  type MediaEntry,
} from "./media-actions";
import { mediaMenuItems, type MediaMenuItem } from "./explorer-media";
import { blockMenuItems } from "./explorer-blocks";
import { blocksEntries } from "./explorer-blocks-actions";
import {
  explorerDragItem,
  explorerDropTarget,
  type ExplorerItem,
} from "./explorer-items";

const BROWSER_SELECTOR = '[data-slot="explorer-browser"]';

/**
 * The browser item beside `id`: the next one, else the previous one (`null`: it is the only
 * item, or it is not drawn). Read before a Delete's dialog opens, while the item is still there.
 */
function neighbourOf(id: string): string | null {
  if (typeof document === "undefined") return null;
  const ids = [
    ...document.querySelectorAll<HTMLElement>(
      `${BROWSER_SELECTOR} [data-explorer-item]`,
    ),
  ].map((item) => item.getAttribute("data-explorer-item"));
  const at = ids.indexOf(id);
  return at < 0 ? null : (ids[at + 1] ?? ids[at - 1] ?? null);
}

/**
 * How the explorer's dialogs hand focus back: as the tree's (`treeFocusReturn`), except that a
 * document's Rename or Delete, opened from an item (F2, Delete, its menus, its card), hands focus
 * back to that item. Once a deleted item is gone, focus goes to the item beside it (the next,
 * else the previous: the one the person would reach with an arrow key), else to the browser's
 * keyboard item, else the browser.
 */
export const explorerFocusReturn: FocusReturn = (request) => {
  if (request.kind === "rename-document") return () => restoreMenuFocus();
  if (request.kind === "delete-document" || request.kind === "delete-folder") {
    // Named now: by the time the dialog closes the listing is about to change.
    const neighbour = neighbourOf(request.target.id);
    const folderDialog = request.kind === "delete-folder";
    const handOff = () => {
      // Not the deleted item, which stays drawn until the listing reloads.
      const gone = CSS.escape(request.target.id);
      const keyboardItem = () =>
        document.querySelector<HTMLElement>(
          `${BROWSER_SELECTOR} [data-explorer-item][tabindex="0"]:not([data-explorer-item="${gone}"])`,
        );
      focusSoon(
        () =>
          neighbour === null
            ? keyboardItem()
            : document.querySelector<HTMLElement>(
                `${BROWSER_SELECTOR} [data-explorer-item="${CSS.escape(neighbour)}"]`,
              ),
        () =>
          keyboardItem() ??
          document.querySelector<HTMLElement>(BROWSER_SELECTOR),
      );
    };
    return (done) => {
      if (!done) {
        restoreMenuFocus();
        return;
      }
      restoreMenuFocus(false);
      // A deleted folder's dialog hands focus to the parent's tree row right after it reports
      // this close, and the latest hand-off wins: take focus after that one, in the browser.
      if (folderDialog) setTimeout(handOff, 0);
      else handOff();
    };
  }
  return treeFocusReturn(request);
};

/** A folder's menu: the actions it resolves to and the items they offer. */
export interface FolderMenu {
  actions: FolderActions;
  items: FolderMenuItem[];
}

/**
 * A folder's menu as the tree resolves it (`FolderNode`): its area's actions, the library
 * "New…" label, and for the Personal root the Personal row's own actions.
 */
export function folderMenu(
  session: ManagedSession | null,
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
  sets: FolderActionSets,
  surface: MenuSurface = "explorer",
): FolderMenu {
  const root = folder.id === sets.personalRootId;
  const area = actionsForFolder(folder, known, sets);
  const own = root ? personalRootActions(area, folder, known) : area;
  const owned =
    root || (own.owns ? own.owns(folder) : ownsFolder(session, folder));
  const { newLabel } = libraryText(folder, known);
  const actions = newLabel ? { ...own, newLabel } : own;
  return {
    actions,
    items: folderMenuItems(
      actions,
      owned,
      mayBePersonalRoot(folder),
      folder.slot !== undefined,
      surface,
      folder,
    ),
  };
}

/** A listed document's menu: its folder's actions and the items offered. */
export interface DocumentMenu {
  actions: FolderActions;
  items: DocumentMenuItem[];
}

/**
 * A listed document's menu: its folder's actions (the tree's row menu) and, in the explorer,
 * the File menu's items, gated as the File menu gates them (`documentPermissions`) for a draft;
 * a library entry the person only reads is gated as the published page is.
 */
export function documentMenu(
  session: ManagedSession | null,
  listing: FolderListing,
  draft: ManagedDocument | null,
  known: readonly ManagedFolder[],
  sets: FolderActionSets,
  surface: MenuSurface = "explorer",
  /** DG-210: the person's Watch state for it, `null` while unknown (no Watch or Mute). */
  watch: WatchState | null = null,
  /** DG-315: whether someone else reads a Personal folder (`useFolderAudience`). */
  audience: (folderId: string, documentId?: string) => boolean = () => false,
): DocumentMenu {
  const parent = known.find((folder) => folder.id === listing.folderId);
  const actions: FolderActions = parent
    ? actionsForFolder(parent, known, sets)
    : {};
  return {
    actions,
    items: listedDocumentItems(
      session,
      listing,
      draft,
      actions,
      known,
      surface,
      watch,
      audience,
    ),
  };
}

/** The items an explorer item's menu offers (pure; what `ItemContextMenu` shows). */
export function explorerMenuItems(
  session: ManagedSession | null,
  item: ExplorerItem,
  known: readonly ManagedFolder[],
  sets: FolderActionSets,
  surface: MenuSurface = "explorer",
): (FolderMenuItem | DocumentMenuItem | CatalogMenuItem | MediaMenuItem)[] {
  if (item.kind === "media-folder" || item.kind === "media-item")
    return mediaMenuItems(item);
  // DG-300: an own Shared folder's menu is the arrangement's own (`arrangementEntries`).
  if (item.kind === "shared-folder") return [];
  // DG-165: a block's Open, and for a writer Rename… and Delete….
  if (item.kind === "block-item") return blockMenuItems(item);
  if (item.kind === "folder")
    return folderMenu(session, item.folder, known, sets, surface).items;
  if (item.kind === "document")
    return documentMenu(session, item.listing, item.draft, known, sets, surface)
      .items;
  return ["open-catalog"];
}

const MenuHandlersContext = createContext<MenuHandlers>({});

/** What Open, History and Used in do in the explorer's menus and detail panel. */
export function ExplorerMenuHandlers({
  handlers,
  children,
}: {
  handlers: MenuHandlers;
  children: ReactNode;
}) {
  return (
    <MenuHandlersContext.Provider value={handlers}>
      {children}
    </MenuHandlersContext.Provider>
  );
}

/**
 * DG-154: the multi-selection a drag starting on item `id` carries — its Move targets when `id`
 * is selected and every selected item may move, else `null` (the item moves alone). Asked at
 * drag start, so it is current; a drop onto a folder then opens the batch Move dialog. The
 * browser and the columns provide it.
 */
type SelectionDrag = (id: string) => readonly MoveTarget[] | null;
const SelectionDragContext = createContext<SelectionDrag>(() => null);

export const SelectionDragProvider = SelectionDragContext.Provider;

/** An entry of any explorer item's menu or card: a library, catalog or Media entry. */
export type ExplorerEntry = MenuEntry | MediaEntry;

/** An item's menu: its entries, and the folder actions they come from (none for a catalog item). */
export interface ItemMenu {
  entries: ExplorerEntry[];
  actions: FolderActions;
}

const NO_ACTIONS: FolderActions = {};

/**
 * DG-210: a document item's menu reads its Watch state before it opens, so its first open lists
 * Watch and Mute: `null` when there is nothing to wait for (not a document, or the state known),
 * else a promise the menu waits on (`documentWatchBeforeOpen`, bounded).
 */
export function readItemWatch(item: ExplorerItem): Promise<void> | null {
  return item.kind === "document"
    ? bothBeforeOpen(
        documentWatchBeforeOpen(item.listing.id),
        // DG-315: and its own grants, so Publish… shows where it is shared on its own.
        documentAudienceBeforeOpen(item.draft),
      )
    : null;
}

/**
 * A catalog vendor's or entry's menu entries: Open on the Catalog page, and DG-259's "Create
 * product from this entry" where `entryProductFolder` names the folder it goes to.
 */
export function catalogItemEntries(
  item: Extract<ExplorerItem, { kind: "catalog-folder" | "catalog-entry" }>,
  known: readonly ManagedFolder[],
  sets: FolderActionSets,
  handlers: MenuHandlers = {},
  create: (
    folder: ManagedFolder,
    catalog: string,
  ) => unknown = createProductFromEntry,
): MenuEntry[] {
  const target =
    item.kind === "catalog-entry"
      ? entryProductFolder(item.entry, known, sets)
      : null;
  return catalogMenuEntries(
    catalogItemHref(item),
    handlers,
    target && item.kind === "catalog-entry"
      ? () => void create(target, productFromEntryReference(item.entry))
      : undefined,
  );
}

function itemMenu(
  item: ExplorerItem | null,
  surface: MenuSurface,
  session: ManagedSession | null,
  known: readonly ManagedFolder[],
  sets: FolderActionSets,
  handlers: MenuHandlers,
  watches: Readonly<Record<string, WatchState>>,
  audience: (folderId: string, documentId?: string) => boolean,
  /** DG-494-C2: the featured publication ids (`useHomeFeaturedIds`), `null` while unknown. */
  featuredIds: readonly string[] | null = null,
): ItemMenu {
  if (item?.kind === "shared-folder")
    return {
      entries: item.folder
        ? (arrangementEntries(
            item.folder,
            sharedWritable(session),
          ) as MenuEntry[])
        : [],
      actions: NO_ACTIONS,
    };
  if (item?.kind === "folder") {
    const { actions, items } = folderMenu(
      session,
      item.folder,
      known,
      sets,
      surface,
    );
    const entries = folderSurfaceEntries(
      folderSurfaceOf(surface),
      item.folder,
      actions,
      items,
      known,
      handlers,
    );
    return {
      // DG-300: a folder shared with the person also moves within their Shared with me.
      entries: item.sharedTop
        ? [
            ...entries,
            ...(sharedItemEntries(
              item.folder,
              sharedWritable(session),
            ) as MenuEntry[]),
          ]
        : entries,
      actions,
    };
  }
  if (item?.kind === "document") {
    const watch = watches[item.listing.id] ?? null;
    const { actions, items } = documentMenu(
      session,
      item.listing,
      item.draft,
      known,
      sets,
      surface,
      watch,
      audience,
    );
    return {
      // Publish… for someone who may approve their own change, else Suggest changes….
      entries: withProposeLabel(
        documentSurfaceEntries(
          itemSurfaceOf(surface),
          item.listing,
          item.draft,
          actions,
          items,
          handlers,
          watch,
          featurable(session, item.listing, known) ? featuredIds : undefined,
        ),
        item.draft !== null && approvesOwnProposal(session, item.draft, known),
      ),
      actions,
    };
  }
  if (item?.kind === "media-folder" || item?.kind === "media-item")
    return { entries: mediaEntries(item), actions: NO_ACTIONS };
  if (item?.kind === "block-item")
    return { entries: blocksEntries(item), actions: NO_ACTIONS };
  if (item)
    return {
      entries: catalogItemEntries(item, known, sets, handlers),
      actions: NO_ACTIONS,
    };
  return { entries: [], actions: NO_ACTIONS };
}

/**
 * The menu of any item the browser lists, resolved when needed (F2 and Delete in the browser's
 * one key handler run the item's own Rename and Delete entries, so their dialogs ask first).
 */
export function useItemMenuResolver(
  surface: MenuSurface = "explorer",
): (item: ExplorerItem) => ItemMenu {
  const session = useManagedSession();
  const known = useKnownFolders();
  const sets = useFolderActions(explorerFocusReturn);
  const handlers = useContext(MenuHandlersContext);
  const watches = useDocumentWatchStates();
  const audience = useFolderAudience();
  const featuredIds = useHomeFeaturedIds(session);
  return (item) =>
    itemMenu(
      item,
      surface,
      session,
      known,
      sets,
      handlers,
      watches,
      audience,
      featuredIds,
    );
}

/** The entries for an explorer item on `surface`. */
export function useItemEntries(
  item: ExplorerItem | null,
  surface: MenuSurface = "explorer",
): ExplorerEntry[] {
  const session = useManagedSession();
  const known = useKnownFolders();
  const sets = useFolderActions(explorerFocusReturn);
  const handlers = useContext(MenuHandlersContext);
  const watches = useDocumentWatchStates();
  const audience = useFolderAudience();
  const featuredIds = useHomeFeaturedIds(session);
  return itemMenu(
    item,
    surface,
    session,
    known,
    sets,
    handlers,
    watches,
    audience,
    featuredIds,
  ).entries;
}

/**
 * An item's drag and drop (§6.7): a folder takes it when its menu offers Move (the Personal root
 * never is), and a folder item takes a drop as the tree's folder rows do. DG-537: a document is
 * dragged without Move too, to be placed on a whiteboard, except on a phone.
 */
export function useItemDrag(item: ExplorerItem) {
  const session = useManagedSession();
  const known = useKnownFolders();
  const sets = useFolderActions(explorerFocusReturn);
  const handlers = useContext(MenuHandlersContext);
  const watches = useDocumentWatchStates();
  const audience = useFolderAudience();
  const selectionDrag = useContext(SelectionDragContext);
  const isMobile = useIsMobile();
  const featuredIds = useHomeFeaturedIds(session);
  const { entries, actions } = itemMenu(
    item,
    "explorer",
    session,
    known,
    sets,
    handlers,
    watches,
    audience,
    featuredIds,
  );
  const folderDrop = useFolderDrop(
    // A folder shared with the person is placed by the arrangement's drag, never by Move.
    item.kind === "folder" && item.sharedTop ? null : explorerDropTarget(item),
    actions,
  );
  // DG-300: an own Shared folder and the group take the arrangement's drag only.
  const sharedDrop = useSharedDrop(
    item.kind === "shared-folder" ? (item.folder?.id ?? "everyone") : "none",
  );
  const sharedDrag: SharedDrag | null =
    item.kind === "shared-folder" && item.folder
      ? { kind: "folder", id: item.folder.id }
      : item.kind === "folder" && item.sharedTop
        ? { kind: "item", id: item.id }
        : null;
  if (
    item.kind === "shared-folder" ||
    (item.kind === "folder" && item.sharedTop)
  )
    return {
      dragProps:
        sharedDrag && sharedWritable(session)
          ? {
              draggable: true as const,
              onDragStart: (event: DragEvent<HTMLElement>) =>
                startSharedDrag(event, sharedDrag),
              onDragEnd: endSharedDrag,
            }
          : {},
      dropping: item.kind === "shared-folder" ? sharedDrop.dropping : false,
      dropProps: item.kind === "shared-folder" ? sharedDrop.dropProps : {},
    };
  const { dropping, dropProps } = folderDrop;
  const drag = explorerDragItem(item);
  const movable =
    drag !== null &&
    entries.some((entry) => entry.id === "move") &&
    // A colleague's draft this person only reads is listed with its Move.
    !(item.kind === "document" && item.draft?.canEdit === false) &&
    !(item.kind === "folder" && mayBePersonalRoot(item.folder));
  const placeable = drag?.kind === "document" && !isMobile;
  const dragProps =
    drag && (movable || placeable)
      ? {
          draggable: true as const,
          onDragStart(event: DragEvent<HTMLElement>) {
            if (!movable) return startDrag(event.dataTransfer, drag);
            // `selectionDrag` answers only for a selection whose every item may be moved.
            const mark = (entry: DragItem) => ({ ...entry, movable: true });
            startDrag(
              event.dataTransfer,
              mark(drag),
              selectionDrag(item.id)?.map(mark) ?? null,
            );
          },
          onDragEnd() {
            setDragging(null);
          },
        }
      : {};
  return { dragProps, dropping, dropProps };
}

/**
 * A tile's or row's right-click menu. Opening it selects the item; after a dialog chosen from
 * it, focus goes back to the item. Without entries the item keeps the browser's own menu.
 */
export function ItemContextMenu({
  item,
  surface = "explorer",
  children,
}: {
  item: ExplorerItem;
  surface?: MenuSurface;
  children: ReactNode;
}) {
  const entries = useItemEntries(item, surface);
  const trigger = useRef<HTMLElement | null>(null);
  // An entry was chosen: it moves focus itself (its dialog, the opened folder or document).
  const chosen = useRef(false);
  // DG-210: the open waits for the Watch state.
  const held = useHeldContextMenu();
  if (entries.length === 0) return <>{children}</>;
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onKeyDown={openMenuFromKeys}
        onPointerDown={(event) => {
          // A long press opens the menu without a contextmenu event: the read starts here.
          if (event.pointerType !== "mouse") void readItemWatch(item);
        }}
        onContextMenu={(event) => {
          trigger.current =
            event.currentTarget instanceof HTMLElement
              ? event.currentTarget
              : null;
          explorerActions.select(item.id);
          held(event, () => readItemWatch(item));
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        data-item-menu={item.id}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (chosen.current) chosen.current = false;
          // Dismissed: the item it was opened from takes focus back.
          else trigger.current?.focus();
        }}
      >
        {item.kind === "media-folder" ||
        item.kind === "media-item" ||
        item.kind === "block-item" ? (
          <MediaEntryItems
            entries={entries as MediaEntry[]}
            trigger={() => trigger.current}
            onChoose={() => {
              chosen.current = true;
            }}
          />
        ) : (
          <MenuEntryItems
            as="context"
            entries={entries as MenuEntry[]}
            trigger={() => trigger.current}
            onChoose={() => {
              chosen.current = true;
            }}
          />
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
