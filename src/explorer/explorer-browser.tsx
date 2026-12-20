/**
 * DG-153 — the explorer's browser (concept RS-11 §6.4, §6.8, §6.9): the current folder's
 * subfolders, then its documents, as Home's cover cards or as rows: both a read-only
 * `role="grid"`, so the selected item (`aria-selected`) is announced; or as Finder's columns
 * (`explorer-columns.tsx`, one per folder level, its own keys). A click selects, a double-click or Enter
 * opens: a folder becomes the current folder, a document opens in its tab. Backspace (the
 * parent folder) and Escape (clear the selection) work in every state, an empty folder too.
 * The listing is the tree's own (`managedNavActions`' per-folder pages), so the two never
 * disagree; "load more" shows while a folder has more pages. A right-click (Shift+F10, the
 * context-menu key) on an item offers its menu (`item-context-menu.tsx`); on the background,
 * New and View. F2 and Delete run the focused item's Rename and Delete entries (their dialogs
 * ask first). An item whose menu offers Move can be dragged onto a folder item, with the tree's
 * own drop feedback and rules (`useFolderDrop`). In the Public Catalog folder the catalog's
 * vendors are listed too (`explorer-catalog.ts`): Enter on a vendor or catalog folder shows its
 * folders and entries, Backspace goes back up, Enter on an entry opens it on the Catalog page. Multiple selection comes with a later step.
 * DG-202 (owner 2026-10-27): inside a vendor the grid draws its entries as the icon grid's tiles
 * (`IconTile`), under a search and a vendor filter; a search lists the vendor's matching entries
 * from all its folders, best first, and the keys, menus and Enter work on them as on any item.
 *
 * Every layout shows the person's sort (`explorer-sort.ts`): the list's column headers sort it
 * (Name, Kind, Owner, Created, Last edited, Status; `aria-sort` and an arrow on the sorted one),
 * as does the toolbar's Sort menu, the same state. A re-sort keeps the selection, and the focused
 * item keeps focus where it moved.
 *
 * Screen readers hear what the folder holds from one live region that is always mounted (S1).
 * The roving tab stop is the selected item, else the one focused last, else the first (m5).
 */
import {
  Fragment,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ArrowDown, ArrowUp, Lock, Plus, Search } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  ContextMenu,
  ContextMenuContent,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  Input,
  Skeleton,
  StatePanel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import {
  ICON_GRID_CLASS,
  IconTile,
  IconVendorSelect,
} from "../catalog/icon-grid";
import { COVER_GRID_COMPACT_CLASS } from "../home/landing-parts";
import { DROP_HIGHLIGHT } from "../managed/folder-drop";
import { FolderDesignBanner } from "./folder-design-banner";
import { useDesignChip } from "./design-names";
import type { ManagedFolder } from "../managed/guards";
import { MenuEntryItems, openMenuFromKeys } from "../managed/menu-entries";
import { mediaActions } from "../managed/media-store";
import { blocksActions } from "../managed/blocks-store";
import { managedNavActions } from "../managed/store";
import { focusSoon } from "../shell/focus";
import { ExplorerColumns } from "./explorer-columns";
import { ItemActionsMenu } from "./item-actions-menu";
import { PersonAvatar } from "../managed/person-avatar";
import {
  CellValue,
  ITEM_ATTR,
  ItemCard,
  ItemIcon,
  ItemSharedMark,
  itemTime,
  useCountWhenVisible,
  useFolderCount,
  useItemFacts,
  useItemSharing,
  type ItemProps,
} from "./explorer-item-parts";
import { EXPLORER_LABELS, SORT_KEY_LABELS } from "./explorer-labels";
import { ariaSort, type ExplorerSortKey } from "./explorer-sort";
import {
  explorerActions,
  explorerPlace,
  selectedIds,
  isExplorerLayout,
  useExplorer,
  type ExplorerLayout,
} from "./explorer-store";
import { MEDIA_LABELS, mediaLeaveTarget } from "./explorer-media";
import { useMediaBrowserListing, useMediaDocument } from "./media-actions";
import { BLOCKS_EXPLORER_LABELS } from "./explorer-blocks";
import { openBlockPage } from "./explorer-blocks-actions";
import { useBlocksBrowserListing } from "./explorer-blocks-listing";
import { useSharedBrowserListing } from "./shared-actions";
import {
  catalogItemHref,
  catalogParent,
  useBrowserListing,
  type BrowserListing,
} from "./explorer-catalog";
import { itemTags, type ExplorerItem } from "./explorer-items";
import {
  batchOffer,
  isSelectAllKey,
  itemsOf,
  selectionClick,
} from "./explorer-batch";
import { rememberedScroll, rememberScroll } from "./explorer-scroll";
import { openAction } from "../managed/action-host";
import { hasTag, TAG_LABELS, TagList } from "../managed/item-tags";
import {
  browserKeyAction,
  gridGroups,
  gridNeighbour,
  rovingTabStop,
} from "./explorer-keys";
import { isPanelEscape } from "./explorer-modal";
import { documentIdOf, ViewCount, ViewCountScope } from "../stats/view-count";
import { cardForItem, useGridProjectCards } from "./explorer-project-cards";
import { profilePageOf } from "../managed/profile/profile-folder";
import type { NewItem } from "./explorer-new-items";
import {
  ItemContextMenu,
  readItemWatch,
  useItemDrag,
  useItemEntries,
  SelectionDragProvider,
  useItemMenuResolver,
} from "./item-context-menu";

const BROWSER = '[data-slot="explorer-browser"]';

/**
 * Focus the browser's item that takes the keyboard (the selected one, else the first) once it
 * is on screen; an empty or still-loading folder focuses the browser itself.
 */
export function focusBrowser(): void {
  focusSoon(
    () =>
      document.querySelector<HTMLElement>(
        `${BROWSER} [${ITEM_ATTR}][tabindex="0"]`,
      ),
    () => document.querySelector<HTMLElement>(BROWSER),
  );
}

export interface ExplorerBrowserProps {
  folder: ManagedFolder;
  known: readonly ManagedFolder[];
  /** The current folder's "New…" items the person may use (empty: read-only). */
  newItems: readonly NewItem[];
  onEnterFolder: (folder: ManagedFolder) => void;
  onOpenDocument: (id: string) => void;
  /** Go to a catalog folder's or entry's address on the Catalog page (it closes the explorer). */
  onOpenCatalog: (href: string) => void;
  /**
   * The phone (concept RS-11 §6.8): always the list (a stored grid or columns choice too), narrowed to the name and the status (the
   * kind and owner go under the name), and no View choice in the background menu. The stored
   * layout is left as it is for the desktop.
   */
  phone?: boolean;
}

/**
 * Whether an event happened in the element whose handler runs, not in a portal drawn from inside
 * it (an item's right-click menu), whose events React passes up its own tree.
 */
function fromInside(event: {
  currentTarget: Element;
  target: EventTarget | null;
}): boolean {
  return (
    event.target instanceof Node && event.currentTarget.contains(event.target)
  );
}

/**
 * The background menu's trigger handlers. An open item menu is a portal whose events React passes
 * up through the background, so a right-click or Shift+F10 inside it would open the background
 * menu too: its keys are ignored, and its right-click is marked handled, which the trigger
 * honours (it opens only for an event not already prevented).
 *
 * A touch long-press is Radix's own gesture (a 700 ms timer started by a touch or pen press),
 * and a press reaches the background through React from an item and from an open item menu
 * alike. Only a press on the background itself may start the timer: the same press on an item
 * opens that item's menu, and inside an item's menu it must open nothing. A mouse press has no
 * long press, so it is left alone.
 */
export const backgroundMenuHandlers = {
  onPointerDown(event: PointerEvent<HTMLElement>): void {
    if (event.pointerType === "mouse") return;
    const onItem =
      event.target instanceof Element &&
      event.target.closest(`[${ITEM_ATTR}]`) !== null;
    if (!fromInside(event) || onItem) event.preventDefault();
  },
  onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (fromInside(event)) openMenuFromKeys(event);
  },
  onContextMenu(event: MouseEvent<HTMLElement>): void {
    if (!fromInside(event)) event.preventDefault();
  },
};

/**
 * DG-217: one screen of view counts. Every document row or card names its id and the scope asks
 * for the shown ones in one batched request (`stats/view-count.tsx`).
 */
export function ExplorerBrowser(props: ExplorerBrowserProps) {
  return (
    <ViewCountScope>
      <ExplorerBrowserView {...props} />
    </ViewCountScope>
  );
}

function ExplorerBrowserView({
  folder,
  known,
  newItems,
  onEnterFolder,
  onOpenDocument,
  onOpenCatalog,
  phone = false,
}: ExplorerBrowserProps) {
  const stored = useExplorer((s) => s.layout);
  const layout = phone ? "list" : stored;
  const selection = useExplorer((s) => s.selection);
  // DG-154: the multi-selection, when there is one (Mod-click, Shift-click, Mod+A).
  const multi = useExplorer(selectedIds);
  const media = useExplorer((s) => s.media);
  const shared = useExplorer((s) => s.shared);
  // DG-300: Media and Shared with me are views of their own, listed beside the library's folders.
  const blocks = useExplorer((s) => s.blocks);
  const apart = media !== null || shared !== null || blocks !== null;
  const libraryListing = useBrowserListing(apart ? null : folder, known);
  const mediaListing = useMediaBrowserListing(media);
  const sharedListing = useSharedBrowserListing(shared);
  const blocksListing = useBlocksBrowserListing(blocks);
  const listing = blocks
    ? blocksListing
    : media
      ? mediaListing
      : shared
        ? sharedListing
        : libraryListing;
  const { catalogFolder, loading, failed, catalogRow } = listing;
  // DG-202: a vendor's entries as icons, in the grid only (the list and columns are unchanged).
  const icons =
    layout === "grid" && !apart ? (libraryListing.catalogIcons ?? null) : null;
  // The search belongs to the catalog folder it was typed in.
  const [iconSearch, setIconSearch] = useState({ path: "", query: "" });
  const iconQuery =
    icons && catalogFolder && iconSearch.path === catalogFolder.id
      ? iconSearch.query
      : "";
  const searched = useMemo(
    () => (icons && iconQuery.trim() ? icons.search(iconQuery) : null),
    [icons, iconQuery],
  );
  // DG-319: the Tag filter chosen here shows only the items with that tag (grid and list).
  const place = useExplorer((s) => explorerPlace(s, folder.id));
  const activeTag = useExplorer((s) =>
    s.tagFilter && s.tagFilter.for === place ? s.tagFilter.tag : null,
  );
  const listed = searched ?? listing.items;
  const items = useMemo(
    () =>
      activeTag
        ? listed.filter((item) => hasTag(itemTags(item) ?? [], activeTag))
        : listed,
    [listed, activeTag],
  );
  // DG-154: the person's grouping, as the listing drew it; a search or a tag keeps only what it
  // matched. The icon grid of a vendor is never grouped.
  const sections = useMemo(() => {
    const groups = listing.groups;
    if (!groups || searched || icons) return null;
    const kept = new Set(items.map((item) => item.id));
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => kept.has(item.id)),
      }))
      .filter((group) => group.items.length > 0);
  }, [listing.groups, searched, icons, items]);
  // DG-154: the items in the order drawn (by section when grouped): the keys move through them
  // in that order, and Shift-click and Mod+A select in it.
  const drawn = useMemo(
    () => (sections ? sections.flatMap((section) => section.items) : items),
    [sections, items],
  );
  const drawnOrder = useMemo(() => drawn.map((item) => item.id), [drawn]);
  const isChosen = (id: string) =>
    multi ? multi.includes(id) : selection === id;
  const mediaDocument = useMediaDocument(
    media?.documentId ?? blocks?.documentId ?? null,
  );
  const menuOf = useItemMenuResolver();
  const containerRef = useRef<HTMLDivElement>(null);
  const hasDocuments = items.some((item) => item.kind === "document");
  // m5: the item focused last keeps the tab stop when nothing is selected.
  const [lastFocused, setLastFocused] = useState<string | null>(null);
  const tabbable = rovingTabStop(items, selection, lastFocused);
  // DG-261 (owner 2026-10-27): the grid draws a project folder as its project card, from one
  // read for the whole view; until it returns (or without a card) the folder's own tile.
  const projectCards = useGridProjectCards(
    folder.id,
    items,
    layout === "grid" && !apart,
  );

  // A re-sort (or a refreshed listing) moves the items: the one that had focus keeps it where it
  // moved, as moving a focused element in the page drops its focus. Read before the move.
  const order = items.map((item) => item.id).join("\n");
  const focusedItem =
    typeof document === "undefined"
      ? null
      : (document.activeElement
          ?.closest(`${BROWSER} [${ITEM_ATTR}]`)
          ?.getAttribute(ITEM_ATTR) ?? null);
  // DG-154: each place opens scrolled where it was left. Restored once its rows are drawn (a
  // listing still loading has no height to scroll); until then a scroll event is not recorded,
  // so the empty listing's 0 never overwrites the remembered position.
  const scrolledFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    const area = containerRef.current;
    if (!area || scrolledFor.current === place) return;
    if (items.length === 0 && loading) return;
    area.scrollTop = rememberedScroll(place);
    scrolledFor.current = place;
  });
  const recordScroll = () => {
    const area = containerRef.current;
    if (area && scrolledFor.current === place)
      rememberScroll(place, area.scrollTop);
  };

  useLayoutEffect(() => {
    if (!focusedItem) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    containerRef.current
      ?.querySelector<HTMLElement>(
        `[${ITEM_ATTR}="${CSS.escape(focusedItem)}"]`,
      )
      ?.focus();
  }, [order, focusedItem]);

  const open = (item: ExplorerItem) => {
    // DG-260, DG-256: a project or product folder opens its page. A product's column and
    // sidebar chevron show only its sub-products; a project is one item (DG-315).
    const page = item.kind === "folder" ? profilePageOf(item.folder) : null;
    if (page) onOpenDocument(page);
    else if (item.kind === "folder") onEnterFolder(item.folder);
    else if (item.kind === "shared-folder") {
      explorerActions.openShared(item.id);
      focusBrowser();
    } else if (item.kind === "media-folder") {
      explorerActions.setMediaFolder(item.id);
      focusBrowser();
    } else if (item.kind === "block-item") {
      // DG-165: a block opens its standalone page.
      openBlockPage(item);
    } else if (item.kind === "media-item") {
      // A picture has nothing to open: its card previews it.
    } else if (item.kind === "document") onOpenDocument(item.id);
    else if (item.kind === "catalog-folder") {
      explorerActions.enterCatalog(item.id);
      focusBrowser();
    } else onOpenCatalog(catalogItemHref(item));
  };

  /** F2 and Delete: the item's own Rename or Delete entry, its dialog handing focus back. */
  const runEntry = (
    item: ExplorerItem,
    id: "rename" | "delete",
    trigger: HTMLElement | null,
  ): boolean => {
    const entry = menuOf(item).entries.find((e) => e.id === id);
    if (!entry) return false;
    entry.run(trigger);
    return true;
  };

  const element = (id: string): HTMLElement | null =>
    containerRef.current?.querySelector<HTMLElement>(
      `[${ITEM_ATTR}="${CSS.escape(id)}"]`,
    ) ?? null;

  /** Tiles per row in the grid, from where they are drawn. */
  const columns = (): number => {
    const cells = containerRef.current?.querySelectorAll<HTMLElement>(
      `[${ITEM_ATTR}]`,
    );
    const first = cells?.[0];
    if (!cells || !first) return 1;
    const top = first.offsetTop;
    let count = 0;
    for (const cell of cells) {
      if (cell.offsetTop !== top) break;
      count += 1;
    }
    return Math.max(1, count);
  };

  /**
   * Up and Down in the grid, by where the cards are drawn: the Folders and Files groups each
   * start a row of their own, so counting columns would land beside the card above or below.
   */
  const verticalMove = (index: number, key: string): number | null => {
    const boxes = drawn.map((item) => {
      const box = element(item.id)?.getBoundingClientRect();
      return box
        ? { top: box.top, left: box.left, width: box.width }
        : { top: 0, left: 0, width: 0 };
    });
    return gridNeighbour(boxes, index, key === "ArrowUp" ? "up" : "down");
  };

  const moveTo = (index: number) => {
    const item = drawn[Math.max(0, Math.min(drawn.length - 1, index))];
    if (!item) return;
    explorerActions.select(item.id);
    element(item.id)?.focus();
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // An item's right-click menu is a portal: its keys reach here through React, not the page.
    if (!fromInside(event)) return;
    // An Escape that just closed the Details panel is spent (DG-190): it clears nothing.
    if (event.key === "Escape" && isPanelEscape(event.nativeEvent)) return;
    // The icon search keeps its own keys.
    if ((event.target as HTMLElement).closest("input")) return;
    // The column view keeps its own keys; Backspace and Escape stay the browser's.
    if (
      layout === "columns" &&
      !apart &&
      event.key !== "Backspace" &&
      event.key !== "Escape"
    )
      return;
    const target = event.target as HTMLElement;
    const id = target.closest(`[${ITEM_ATTR}]`)?.getAttribute(ITEM_ATTR);
    const index = id ? drawn.findIndex((item) => item.id === id) : -1;
    if (
      layout === "grid" &&
      index >= 0 &&
      (event.key === "ArrowUp" || event.key === "ArrowDown") &&
      !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)
    ) {
      event.preventDefault();
      const to = verticalMove(index, event.key);
      if (to !== null) moveTo(to);
      return;
    }
    // DG-154: Mod+A selects every item shown; Delete on a multi-selection asks once for all.
    if (isSelectAllKey(event) && items.length > 0) {
      event.preventDefault();
      explorerActions.selectAll(drawnOrder);
      return;
    }
    if (multi && event.key === "Delete") {
      const trash = batchOffer(itemsOf(items, multi), (item, entry) =>
        menuOf(item).entries.some((e) => e.id === entry),
      ).trash;
      if (trash) {
        event.preventDefault();
        openAction({ kind: "trash-batch", targets: trash });
      }
      return;
    }
    const action = browserKeyAction(event, {
      items: drawn,
      index,
      fromControl: index < 0 && target.closest("button, a") !== null,
      layout: layout === "grid" ? "grid" : "list",
      columns,
      folder,
      known,
      catalog: catalogFolder
        ? { path: catalogFolder.id, parent: catalogParent(catalogFolder.id) }
        : null,
      media: media ? mediaListing.mediaLevel : undefined,
      blocks: blocks !== null,
      shared: sharedListing.level ?? undefined,
    });
    if (!action) return;
    if (action.kind === "rename" || action.kind === "trash") {
      const trigger = id ? element(id) : null;
      if (
        runEntry(
          action.item,
          action.kind === "rename" ? "rename" : "delete",
          trigger,
        )
      )
        event.preventDefault();
      return;
    }
    event.preventDefault();
    if (action.kind === "move") moveTo(action.index);
    else if (action.kind === "open") open(action.item);
    else if (action.kind === "parent") {
      onEnterFolder(action.parent);
      explorerActions.select(folder.id);
    } else if (action.kind === "media-parent") {
      explorerActions.setMediaFolder(action.parentId, action.from);
      focusBrowser();
    } else if (action.kind === "shared-parent") {
      explorerActions.openShared(action.parentId, action.from);
      focusBrowser();
    } else if (
      action.kind === "leave-media" ||
      action.kind === "leave-blocks"
    ) {
      const target = mediaLeaveTarget(mediaDocument, folder.id);
      explorerActions.setFolder(target.folderId);
      explorerActions.select(target.select);
      focusBrowser();
    } else if (action.kind === "catalog-parent") {
      explorerActions.enterCatalog(action.parent);
      explorerActions.select(action.from);
      focusBrowser();
    } else explorerActions.select(null);
  };

  const itemProps = (item: ExplorerItem) => ({
    [ITEM_ATTR]: item.id,
    "data-explorer-kind": item.kind,
    "aria-selected": isChosen(item.id),
    tabIndex: item.id === tabbable ? 0 : -1,
    onClick: (event: MouseEvent<HTMLElement>) => {
      const how = selectionClick(event);
      if (how === "toggle") explorerActions.toggleSelect(item.id);
      else if (how === "range")
        explorerActions.rangeSelect(item.id, drawnOrder);
      else explorerActions.select(item.id);
    },
    onDoubleClick: () => open(item),
    onFocus: () => setLastFocused(item.id),
  });

  const clearOnBackground = (event: MouseEvent<HTMLDivElement>) => {
    if (
      fromInside(event) &&
      event.target instanceof Element &&
      !event.target.closest(`[${ITEM_ATTR}]`) &&
      !event.target.closest("button, a, input")
    )
      explorerActions.select(null);
  };

  const name = blocks
    ? blocksListing.name
    : media
      ? (mediaListing.name ?? MEDIA_LABELS.media)
      : shared
        ? (sharedListing.level?.name ?? folder.name)
        : (catalogFolder?.name ?? folder.name);
  const label = EXPLORER_LABELS.folderItems(name);
  const retryListing = () => {
    if (blocks) void blocksActions.load(blocks.documentId, { force: true });
    else if (media) void mediaActions.load(media.documentId, { force: true });
    else if (shared) void managedNavActions.loadShared();
    else managedNavActions.retryDocuments(folder.id);
  };
  const retry = listing.retry ? (
    <Button variant="outline" onClick={retryListing}>
      {EXPLORER_LABELS.retry}
    </Button>
  ) : undefined;
  // S1: what the live region says; it changes with the folder, its count and its load state.
  const announcement =
    items.length > 0
      ? EXPLORER_LABELS.folderCount(name, items.length)
      : loading
        ? EXPLORER_LABELS.loading
        : failed
          ? (listing.error ?? EXPLORER_LABELS.loadFailed)
          : EXPLORER_LABELS.empty;
  // The column view draws each column's own loading, empty and failed states. It shows library
  // folders only: a document's Media (DG-157) is drawn as the list.
  const columnsShown = layout === "columns" && !apart;
  let body: ReactNode;
  if (columnsShown) {
    body = (
      <ExplorerColumns
        folder={folder}
        known={known}
        catalogTrail={listing.catalogTrail}
        onOpenDocument={onOpenDocument}
        onOpenCatalog={onOpenCatalog}
      />
    );
  } else if (searched && items.length === 0) {
    body = <StatePanel kind="empty" title={EXPLORER_LABELS.iconNoMatch} />;
  } else if (activeTag && items.length === 0 && listed.length > 0) {
    body = (
      <StatePanel
        kind="empty"
        title={TAG_LABELS.noMatch(activeTag)}
        actions={
          <Button
            variant="outline"
            onClick={() => explorerActions.setTagFilter(place, null)}
          >
            {TAG_LABELS.showAll}
          </Button>
        }
      />
    );
  } else if (items.length === 0 && loading) {
    body = <BrowserSkeleton layout={layout} />;
  } else if (items.length === 0 && failed) {
    body = (
      <StatePanel
        kind="error"
        title={listing.error ?? undefined}
        actions={retry}
      />
    );
  } else if (items.length === 0) {
    body = (
      <StatePanel
        kind="empty"
        title={blocks ? BLOCKS_EXPLORER_LABELS.empty : EXPLORER_LABELS.empty}
        description={
          newItems.length === 0 && !catalogFolder && !blocks
            ? EXPLORER_LABELS.readOnly
            : undefined
        }
        actions={
          newItems.length > 0 ? (
            <div className="flex flex-wrap justify-center gap-2">
              {newItems.map((item) => (
                <Button
                  key={item.id}
                  variant="outline"
                  onClick={(event) => item.run(event.currentTarget)}
                >
                  {item.icon}
                  {item.label}
                </Button>
              ))}
            </div>
          ) : undefined
        }
      />
    );
  } else if (layout === "grid") {
    body = (
      // Home's cover cards in their compact size (owner 2026-10-17). Never narrower than one 12.5rem
      // card, so a card's 8rem cover stays at least 3:2 however narrow the browser is: it scrolls
      // sideways instead.
      <div
        role="grid"
        aria-label={label}
        aria-readonly="true"
        aria-multiselectable={multi ? true : undefined}
        className="min-w-50"
      >
        {(sections
          ? sections.map((section) => ({
              key: `by:${section.key}`,
              label: section.label as string | null,
              items: section.items,
            }))
          : gridGroups(items)
        ).map((group) => (
          <div
            key={group.key}
            role="row"
            data-explorer-group={group.key}
            className={cn(
              icons && group.key === "files"
                ? ICON_GRID_CLASS
                : COVER_GRID_COMPACT_CLASS,
              "not-first:mt-6",
            )}
          >
            {group.label ? (
              // A folder holding folders and files names the two (owner 2026-10-22).
              <div
                role="rowheader"
                className="col-span-full text-meta font-medium text-muted-foreground"
              >
                {group.label}
              </div>
            ) : null}
            {group.items.map((item) => (
              <ItemContextMenu key={item.id} item={item}>
                {icons && item.kind === "catalog-entry" ? (
                  <IconTile
                    role="gridcell"
                    entry={item.entry}
                    selected={isChosen(item.id)}
                    {...itemProps(item)}
                  />
                ) : (
                  <ItemCard
                    item={item}
                    projectCard={cardForItem(item, projectCards)}
                    {...itemProps(item)}
                  />
                )}
              </ItemContextMenu>
            ))}
          </div>
        ))}
      </div>
    );
  } else {
    // Name, the middle columns (none on a phone; the catalog's three, else four), Status, actions.
    const columnCount =
      1 + (phone ? 0 : catalogRow ? 3 : 4) + (catalogRow ? 0 : 1) + 1;
    body = (
      // Below 48rem of width the Kind and Created columns give way; the name never does. The
      // table always fits: the Name column takes what the others leave and truncates (NAME_CELL),
      // its header with it, so neither the header's label nor an owner's name sets a width the
      // container lacks (DG-436: at 1024 px the list scrolled 1 px sideways).
      <div className="@container">
        <Table
          role="grid"
          aria-label={label}
          aria-readonly="true"
          aria-multiselectable={multi ? true : undefined}
        >
          <TableHeader>
            <TableRow>
              <SortHead sortKey="name" className={NAME_CELL} />
              {phone ? null : catalogRow ? (
                // DG-200: the catalog lists what it has — entries and vendor — in place of the
                // Owner, Created and Updated columns it has nothing to put in.
                <>
                  <TableHead>{EXPLORER_LABELS.entriesColumn}</TableHead>
                  <TableHead className={NARROW_HIDDEN}>
                    {EXPLORER_LABELS.vendor}
                  </TableHead>
                  <SortHead sortKey="kind" />
                </>
              ) : (
                <>
                  <SortHead sortKey="kind" className={NARROW_HIDDEN} />
                  <SortHead sortKey="owner" />
                  <SortHead sortKey="created" className={NARROW_HIDDEN} />
                  <SortHead sortKey="modified" />
                </>
              )}
              {catalogRow ? null : (
                <SortHead
                  sortKey="status"
                  label={
                    blocks ? BLOCKS_EXPLORER_LABELS.versionColumn : undefined
                  }
                />
              )}
              <TableHead className="w-0">
                <span className="sr-only">{EXPLORER_LABELS.actionsColumn}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(sections ?? [{ key: null, label: null, items }]).map(
              (section) => (
                <Fragment key={section.key ?? ""}>
                  {section.label === null ? null : (
                    // DG-154: a section's heading, a row of its own across the columns.
                    <TableRow
                      data-explorer-group={`by:${section.key}`}
                      className="hover:bg-transparent"
                    >
                      <TableCell
                        role="rowheader"
                        colSpan={columnCount}
                        className="pt-4 text-meta font-medium text-muted-foreground"
                      >
                        {section.label}
                      </TableCell>
                    </TableRow>
                  )}
                  {section.items.map((item) => (
                    <ItemContextMenu key={item.id} item={item}>
                      <ItemRow
                        item={item}
                        phone={phone}
                        catalogRow={catalogRow}
                        {...itemProps(item)}
                      />
                    </ItemContextMenu>
                  ))}
                </Fragment>
              ),
            )}
          </TableBody>
        </Table>
      </div>
    );
  }

  // DG-154: a drag that starts on a selected item carries the whole selection, when all may move.
  const selectionDrag = (id: string) =>
    multi?.includes(id)
      ? batchOffer(itemsOf(items, multi), (item, entry) =>
          menuOf(item).entries.some((e) => e.id === entry),
        ).move
      : null;
  return (
    <SelectionDragProvider value={selectionDrag}>
      <ContextMenu>
        {/* A phone's background menu holds New only: with nothing to add it has no menu. */}
        <ContextMenuTrigger
          asChild
          disabled={phone && newItems.length === 0}
          {...backgroundMenuHandlers}
        >
          <div
            ref={containerRef}
            data-slot="explorer-browser"
            tabIndex={-1}
            // With no items there is no grid to name the folder: the browser names it itself.
            role={items.length === 0 && !columnsShown ? "group" : undefined}
            aria-label={items.length === 0 && !columnsShown ? label : undefined}
            className={cn(
              "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto focus-ring-inset",
              // The column view runs edge to edge (owner 2026-10-18): no frame, no padding.
              columnsShown ? "p-0" : "p-4",
            )}
            onClick={clearOnBackground}
            onKeyDown={keyDown}
            onScroll={recordScroll}
          >
            <p role="status" aria-live="polite" className="sr-only">
              {announcement}
            </p>
            {newItems.length === 0 &&
            (items.length > 0 || columnsShown) &&
            !catalogFolder ? (
              <Text
                variant="meta"
                tone="muted"
                className={columnsShown ? "px-4 pt-3" : undefined}
              >
                {EXPLORER_LABELS.readOnly}
              </Text>
            ) : null}
            {icons && catalogFolder ? (
              <div className="flex gap-2" data-slot="catalog-icon-tools">
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    type="search"
                    aria-label={EXPLORER_LABELS.iconSearch}
                    placeholder={EXPLORER_LABELS.iconSearch}
                    value={iconQuery}
                    onChange={(event) =>
                      setIconSearch({
                        path: catalogFolder.id,
                        query: event.target.value,
                      })
                    }
                    className="ps-8"
                    data-slot="catalog-icon-search"
                  />
                </div>
                <IconVendorSelect
                  value={icons.vendor}
                  onChange={(vendor) => {
                    explorerActions.enterCatalog(vendor);
                    focusBrowser();
                  }}
                  vendors={icons.vendors}
                  labels={icons.labels}
                  all={false}
                />
              </div>
            ) : null}
            {!apart && !catalogFolder && !columnsShown ? (
              <FolderDesignBanner
                folder={folder}
                folderName={(id) =>
                  known.find((entry) => entry.id === id)?.name ?? null
                }
              />
            ) : null}
            {body}
            {!columnsShown && items.length > 0 && failed && listing.retry ? (
              <StatePanel
                kind="error"
                size="sm"
                title={listing.error ?? undefined}
                actions={
                  <Button variant="outline" size="sm" onClick={retryListing}>
                    {EXPLORER_LABELS.retry}
                  </Button>
                }
              />
            ) : null}
            {!columnsShown &&
            items.length > 0 &&
            loading &&
            !hasDocuments &&
            !catalogFolder &&
            !apart ? (
              <BrowserSkeleton layout={layout} rows={2} />
            ) : null}
            {!columnsShown && listing.capped && !failed ? (
              // DG-154: the folder loads itself page by page; past its cap the person asks for
              // more, told that sorting and grouping cover what is shown.
              <div
                data-slot="explorer-capped"
                className="flex flex-col items-center gap-2"
              >
                <p className="text-meta text-muted-foreground">
                  {EXPLORER_LABELS.capped(listing.loadedDocuments ?? 0)}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={loading}
                  onClick={() =>
                    void managedNavActions.loadDocuments(folder.id, true)
                  }
                >
                  {loading
                    ? EXPLORER_LABELS.loading
                    : EXPLORER_LABELS.moreDocuments}
                </Button>
              </div>
            ) : null}
          </div>
        </ContextMenuTrigger>
        <BackgroundMenu
          newItems={newItems}
          layout={phone ? null : layout}
          container={() => containerRef.current}
        />
      </ContextMenu>
    </SelectionDragProvider>
  );
}

/**
 * The browser background's right-click menu: the folder's New items (as the toolbar's New
 * menu) and the View choice. After a dialog, focus goes back to the browser.
 */
function BackgroundMenu({
  newItems,
  layout,
  container,
}: {
  newItems: readonly NewItem[];
  /** The stored choice; `null` on a phone, which has no choice to make. */
  layout: ExplorerLayout | null;
  container: () => HTMLElement | null;
}) {
  const handed = useRef(false);
  return (
    <ContextMenuContent
      data-browser-menu=""
      onCloseAutoFocus={(event) => {
        if (!handed.current) return;
        handed.current = false;
        event.preventDefault();
      }}
    >
      {newItems.length > 0 ? (
        <>
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Plus aria-hidden="true" />
              {EXPLORER_LABELS.newMenu}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <MenuEntryItems
                as="context"
                entries={newItems}
                trigger={container}
                onDialog={() => {
                  handed.current = true;
                }}
              />
            </ContextMenuSubContent>
          </ContextMenuSub>
          {layout ? <ContextMenuSeparator /> : null}
        </>
      ) : null}
      {layout ? (
        <>
          <ContextMenuLabel>{EXPLORER_LABELS.layout}</ContextMenuLabel>
          <ContextMenuRadioGroup
            value={layout}
            onValueChange={(value) => {
              if (isExplorerLayout(value)) explorerActions.setLayout(value);
            }}
          >
            <ContextMenuRadioItem value="grid">
              {EXPLORER_LABELS.grid}
            </ContextMenuRadioItem>
            <ContextMenuRadioItem value="list">
              {EXPLORER_LABELS.list}
            </ContextMenuRadioItem>
            <ContextMenuRadioItem value="columns">
              {EXPLORER_LABELS.columns}
            </ContextMenuRadioItem>
          </ContextMenuRadioGroup>
        </>
      ) : null}
    </ContextMenuContent>
  );
}

/** The list's columns that give way when it is narrow (below 48rem). */
const NARROW_HIDDEN = "@max-3xl:hidden";

/**
 * The Name cell, its header's and each row's: the column takes the width the others leave
 * (`w-full`, their content kept on one line), and `max-w-0` lets it be narrower than the name,
 * which truncates with an ellipsis (its `title` the whole name) while the lock after it stays in
 * view. No horizontal scroll. The header takes it too (DG-436): without it the header's label and
 * sort arrow set the column's least width, and with the others' one-line content the table could
 * be wider than a narrow container.
 */
const NAME_CELL = "w-full max-w-0";

/**
 * The Owner cell's name: one line, at most 10rem, the rest cut with an ellipsis (its `title`
 * the whole name). A person's name is theirs to choose; uncut, a long one set the column wider
 * than a narrow list has room for (DG-436).
 */
const OWNER_NAME = "max-w-40 truncate";

/**
 * A list column's header: a button that sorts by its column (ascending, then descending), the
 * header cell's `aria-sort` saying how, and an arrow on the sorted column (not colour alone).
 */
function SortHead({
  sortKey,
  className,
  label,
}: {
  sortKey: ExplorerSortKey;
  className?: string;
  /** A location's own header for the column (Blocks: the Status cell holds the version). */
  label?: string;
}) {
  const sort = useExplorer((s) => s.sort);
  const sorted = sort.key === sortKey;
  const Arrow = sort.direction === "ascending" ? ArrowUp : ArrowDown;
  return (
    <TableHead aria-sort={ariaSort(sort, sortKey)} className={className}>
      <button
        type="button"
        data-explorer-sort={sortKey}
        // `max-w-full` and the truncating label: in the Name header (NAME_CELL) the label gives
        // way with the column instead of spilling over the next header; the arrow stays.
        className="inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-sm font-medium hover:text-foreground focus-ring"
        onClick={() => explorerActions.sortBy(sortKey)}
      >
        <span className="truncate">{label ?? SORT_KEY_LABELS[sortKey]}</span>
        {sorted ? (
          <Arrow aria-hidden="true" className="size-3.5 shrink-0" />
        ) : null}
      </button>
    </TableHead>
  );
}

/**
 * A selected row's marker (M3): an inset bar in the foreground colour on its first cell, so
 * selection does not rest on the fill alone.
 */
const ROW_SELECTED =
  "[&[aria-selected=true]>td:first-child]:shadow-[inset_2px_0_0_var(--foreground)]";

function ItemRow({
  item,
  phone = false,
  catalogRow,
  ref,
  ...props
}: ItemProps & {
  item: ExplorerItem;
  phone?: boolean;
  catalogRow?: BrowserListing["catalogRow"];
}) {
  const facts = useItemFacts(item);
  const count = useFolderCount(item);
  const countRef = useCountWhenVisible<HTMLTableRowElement>(item, ref);
  const { dragProps, dropping, dropProps } = useItemDrag(item);
  const entries = useItemEntries(item);
  const sharing = useItemSharing(item);
  const designChip = useDesignChip(item);
  // A folder's kind says how many items it holds once that is known, as its card does.
  const kind =
    item.kind === "folder" ? EXPLORER_LABELS.folderSummary(count) : facts.kind;
  const catalog = catalogRow?.(item) ?? null;
  return (
    <TableRow
      ref={countRef}
      className={cn(
        "cursor-default select-none outline-none focus-ring-inset",
        ROW_SELECTED,
        dropping && DROP_HIGHLIGHT,
      )}
      {...props}
      {...dragProps}
      {...dropProps}
      // After the props: a right-click menu's own open state must not hide the selection.
      data-state={props["aria-selected"] ? "selected" : undefined}
    >
      <TableCell className={NAME_CELL}>
        <span className="flex min-w-0 items-center gap-2">
          <ItemIcon item={item} />
          <span className="truncate font-medium" title={facts.name}>
            {facts.name}
          </span>
          {/* DG-508: in Personal the restricted lock gives way to the shared mark. */}
          {facts.restricted && !sharing.personal ? (
            <Lock
              aria-label={EXPLORER_LABELS.restricted}
              className="size-3.5 shrink-0"
            />
          ) : null}
          {facts.privateDraft ? (
            <Lock
              aria-label={EXPLORER_LABELS.privateDraft}
              className="size-3.5 shrink-0"
            />
          ) : null}
          <ItemSharedMark item={item} mark={sharing.mark} />
          {designChip ? (
            <Badge variant="secondary" data-design-chip="">
              {designChip}
            </Badge>
          ) : null}
          {/* DG-319: its first tags beside the name, on one line; the name truncates first. */}
          <TagList
            tags={itemTags(item)}
            max={phone ? 1 : 2}
            className="max-w-1/2 shrink flex-nowrap overflow-hidden"
          />
        </span>
        {phone ? (
          <Text
            as="span"
            variant="meta"
            tone="muted"
            className="block truncate"
          >
            {kind}
            {/* The owner beside their picture, as the Owner column draws them (owner rule
                2026-10-27: every person shown has the shared avatar). */}
            {facts.owner === null ? null : (
              <>
                {" · "}
                <span className="inline-flex items-center gap-2 align-middle">
                  <PersonAvatar
                    subjectId={facts.ownerId}
                    name={facts.owner}
                    className="size-5"
                  />
                  {facts.owner}
                </span>
              </>
            )}
            {catalog?.entries == null
              ? null
              : ` · ${EXPLORER_LABELS.entriesCount(catalog.entries)}`}
            <ViewCount documentId={documentIdOf(item)} separator />
          </Text>
        ) : null}
      </TableCell>
      {phone ? null : catalogRow ? (
        <>
          <TableCell className="whitespace-nowrap" data-slot="catalog-entries">
            {catalog?.entries ?? null}
          </TableCell>
          <TableCell
            className={cn("whitespace-nowrap", NARROW_HIDDEN)}
            data-slot="catalog-vendor"
          >
            {catalog?.vendor ?? null}
          </TableCell>
          <TableCell className="whitespace-nowrap">{kind}</TableCell>
        </>
      ) : (
        <>
          <TableCell className={cn("whitespace-nowrap", NARROW_HIDDEN)}>
            {kind}
            <ViewCount documentId={documentIdOf(item)} separator />
          </TableCell>
          <TableCell className="whitespace-nowrap">
            {facts.owner === null ? (
              <CellValue value={null} />
            ) : (
              <span className="flex items-center gap-2">
                <PersonAvatar
                  subjectId={facts.ownerId}
                  name={facts.owner}
                  className="size-5"
                />
                <span className={OWNER_NAME} title={facts.owner}>
                  {facts.owner}
                </span>
              </span>
            )}
          </TableCell>
          <TableCell className={cn("whitespace-nowrap", NARROW_HIDDEN)}>
            <CellValue value={itemTime(facts.createdAt)} />
          </TableCell>
          <TableCell className="whitespace-nowrap">
            <CellValue value={itemTime(facts.updatedAt)} />
          </TableCell>
        </>
      )}
      {catalogRow ? null : (
        <TableCell className="whitespace-nowrap">
          {facts.status ? (
            <Badge variant="outline">{facts.status}</Badge>
          ) : null}
        </TableCell>
      )}
      <TableCell className="w-0 py-0 pe-2">
        <ItemActionsMenu
          name={facts.name}
          entries={entries}
          inItem
          onOpen={() => {
            explorerActions.select(item.id);
            return readItemWatch(item);
          }}
        />
      </TableCell>
    </TableRow>
  );
}

function BrowserSkeleton({
  layout,
  rows = 6,
}: {
  layout: ExplorerLayout;
  rows?: number;
}) {
  const grid = layout === "grid";
  // Hidden from screen readers: the browser's live region says it is loading (S1).
  return (
    <div
      aria-hidden="true"
      data-slot="explorer-skeleton"
      className={
        grid ? cn("min-w-50", COVER_GRID_COMPACT_CLASS) : "flex flex-col gap-2"
      }
    >
      {Array.from({ length: rows }, (_, index) =>
        grid ? (
          // An item card's shape: its cover, its name, then its owner's picture and two lines.
          <Card
            key={index}
            className="flex min-w-0 flex-col overflow-hidden p-0"
          >
            <Skeleton className="h-32 w-full rounded-none" />
            <div className="flex flex-col gap-2 p-3">
              <Skeleton className="h-5 w-3/4" />
              <div className="flex items-center gap-2 pt-1">
                <Skeleton className="size-6 shrink-0 rounded-full" />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Skeleton className="h-3.5 w-1/2" />
                  <Skeleton className="h-3.5 w-3/4" />
                </div>
              </div>
            </div>
          </Card>
        ) : (
          <Skeleton key={index} className="h-9 w-full" />
        ),
      )}
    </div>
  );
}
