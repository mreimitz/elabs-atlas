/**
 * DG-153 — the file explorer (concept RS-11 §6.1–§6.4; owner correction 2026-10-17 night: "the
 * same style like the other modals"): the design system's `Dialog` at its `full` size, centred
 * over the app with the Dialog's own overlay, surface, shadow and motion. It has no header row:
 * its title names the tree column at the top left, where the sidebar shows Home, and its close
 * button ends the toolbar, after the detail panel switch. The tree is the sidebar's own `RailNav`
 * (search and the library, without Home, Reviews and Trash) in a resizable column; the toolbar
 * spans the rest, above the browser and the detail panel in a resizable split. The detail panel
 * slides in and out as the editor does beside a document (`SplitWorkspace`); its width and
 * hidden state are remembered. Items have right-click menus (`item-context-menu.tsx`) and the
 * detail card (`explorer-panel.tsx`).
 *
 * As a modal (Radix's, under the design system's `Dialog`): Escape, the close button or a click
 * outside closes it, and focus stays inside. Escape stays with a text field and, while an item is
 * selected, with the browser, which clears the selection first (`explorer-modal.ts`).
 *
 * On a phone (`useSidebar().isMobile`, concept RS-11 §6.8) it is one column, the toolbar and the
 * browser in list view; "Folders" and "Details" buttons in the toolbar open the tree and the
 * detail card in sheets, which hand focus back to the button that opened them.
 *
 * Closing hands focus on (M1): to the control the explorer was opened from (a tree row's menu
 * button, say) when the person closed it, else to the Explorer button on the icon rail, else the
 * workspace; to the tab on screen, else the workspace, when a route change closed it (a link, a
 * tab, a catalog item opened from the browser).
 */
import { X } from "lucide-react";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  cn,
  Dialog,
  DialogTitle,
  IconButton,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SidebarProvider,
  Text,
  useSidebar,
} from "@elabs-ai/components-ui";
import type { ManagedFolder } from "../managed/guards";
import { childFolders } from "../managed/areas";
import { isOneItemFolder } from "../managed/profile/profile-folder";
import { managedPath } from "../state/managed-path";
import { navigate, parseRoute, type Route } from "../routes/use-hash";
import {
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "../managed/store";
import { MOTION_CLASS, motionMs } from "../motion";
import {
  focusDocTab,
  focusSoon,
  selectedTabElement,
  workspaceElement,
} from "../shell/focus";
import { DialogShell } from "../shell/dialog-shell";
import { RailNav } from "../shell/rail-nav";
import { useSidebarWidth } from "../shell/sidebar-sash";
import { ExplorerBrowser, focusBrowser } from "./explorer-browser";
import { explorerBreadcrumb, resolveExplorerFolder } from "./explorer-items";
import { EXPLORER_LABELS } from "./explorer-labels";
import { chooseNewItems, useNewItems } from "./explorer-new-items";
import {
  EXPLORER_DETAIL_MIN,
  explorerActions,
  explorerCloseReason,
  explorerStore,
  useExplorer,
  type ExplorerCloseReason,
} from "./explorer-store";
import {
  ExplorerToolbar,
  PhoneBarButtons,
  type PhoneSheets,
} from "./explorer-toolbar";
import { ExplorerPanel } from "./explorer-panel";
import { ExplorerMenuHandlers } from "./item-context-menu";
import { MediaDialogs, useMediaNewItems } from "./media-actions";
import { BlocksDialogs, useBlocksNewItems } from "./explorer-blocks-actions";
import { SharedTreeDialogs } from "../managed/shared-with-me-tree";
import { useSharedNewItems } from "./shared-actions";
import { CatalogNewDialogs, useCatalogNewItems } from "./catalog-new-items";
import {
  explorerEscapeLayer,
  isTextField,
  markPanelEscape,
} from "./explorer-modal";
import { ITEM_ATTR } from "./explorer-item-parts";

/** The explorer's dialog: the skip link's target while it is open. */
export const EXPLORER_ID = "atlas-explorer";

const BROWSER = '[data-slot="explorer-browser"]';

/**
 * The design system's `full` Dialog as the explorer's frame: no padding or gap (its rows draw
 * their own), a flex column, and no built-in close button (the toolbar ends with the explorer's).
 */
export const EXPLORER_FRAME_CLASS =
  "flex flex-col gap-0 overflow-hidden p-0 [&>[data-slot=dialog-close]]:hidden";

/** The tree column's narrowest width, as the sidebar's (12rem). */
const TREE_MIN_PX = 192;
/** The tree column's widest share of the explorer, in percent. */
const TREE_MAX = 40;
/** The detail panel's widest share of the browser and detail split, in percent. */
const DETAIL_MAX = 70;

type PanelHandle = ComponentRef<typeof ResizablePanel>;

/** The Explorer button that is on screen now (the collapsed sidebar's icon rail). */
function visibleExplorerButton(): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>("[data-explorer-button]")].find(
      (button) => button.getClientRects().length > 0,
    ) ?? null
  );
}

/**
 * The control the explorer is opened from, read as it opens: the focused element, or the button
 * of the menu it was chosen from (the menu item itself goes with the menu). `null` when focus was
 * nowhere in particular (the page body).
 */
export function explorerOpener(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  const menu = active.closest<HTMLElement>('[role="menu"]');
  if (!menu) return active;
  return menu.id
    ? document.querySelector<HTMLElement>(
        `[aria-controls="${CSS.escape(menu.id)}"]`,
      )
    : null;
}

/**
 * Calls `remember` with `explorerOpener()` each time the explorer is asked to open, at that
 * moment: a menu item's choice closes its menu in the same render that shows the explorer, so by
 * the time that render has drawn, focus has already left for the page body.
 */
export function watchExplorerOpener(
  remember: (opener: HTMLElement | null) => void,
): () => void {
  let open = explorerStore.get().open;
  return explorerStore.subscribe(() => {
    const next = explorerStore.get().open;
    if (next && !open) remember(explorerOpener());
    open = next;
  });
}

/** Whether `element` is in the page, on screen and takes focus. */
function usable(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    !element.closest("[inert]") &&
    element.getClientRects().length > 0
  );
}

/**
 * The control the explorer was opened from as it is now: that element, or, when it has been
 * drawn again (the sidebar's tree leaves the page while the explorer covers it), the control of
 * the same kind and name, or the row of the same folder (a folder's row is named by its text).
 */
function currentOpener(opener: HTMLElement): HTMLElement | null {
  if (opener.isConnected) return opener;
  const folder = opener.getAttribute("data-managed-folder");
  const label = opener.getAttribute("aria-label");
  const selector = folder
    ? `${opener.localName}[data-managed-folder="${CSS.escape(folder)}"]`
    : label
      ? `${opener.localName}[aria-label="${CSS.escape(label)}"]`
      : null;
  if (!selector) return null;
  return (
    [...document.querySelectorAll<HTMLElement>(selector)].find(usable) ?? null
  );
}

/**
 * Where focus goes when the explorer has closed (M1): the tab on screen (else the workspace)
 * after a route change; otherwise the control it was opened from while that is still on screen
 * and usable, else the Explorer button on screen.
 */
export function explorerCloseFocus(
  reason: ExplorerCloseReason,
  opener: HTMLElement | null = null,
): HTMLElement | null {
  if (reason === "route") return selectedTabElement() ?? workspaceElement();
  const from = opener ? currentOpener(opener) : null;
  if (from && usable(from)) return from;
  return visibleExplorerButton();
}

/**
 * The hand-off as the explorer closes: focus goes where `explorerCloseFocus` says (the workspace
 * if that never shows up), unless something else already took it (a document opened from the
 * explorer hands focus to its tab).
 */
export function explorerCloseHandoff(
  handOff: boolean,
  opener: HTMLElement | null = null,
): void {
  if (!handOff) return;
  const reason = explorerCloseReason();
  focusSoon(() => explorerCloseFocus(reason, opener), workspaceElement);
}

/**
 * A catalog entry's page opens its panel, which takes focus and gives it back to the workspace
 * as it closes: the explorer hands nothing off then. Were the tab focused first, the panel would
 * take the tab for its opener and close onto it. A catalog folder's page has no panel: the tab it is.
 */
export function catalogPageTakesFocus(route: Route): boolean {
  return route.kind === "catalog" && Boolean(route.entry);
}

type PhoneSheet = "folders" | "details";

/**
 * Where focus goes once a phone sheet has closed: the browser after a folder was chosen, else the
 * button that opened the sheet, else the browser. Nowhere once the explorer itself is closing or
 * gone (a document opened from the sheet): that close hands focus to the tab by itself, and a
 * second hand-off here would cancel it.
 */
export function phoneSheetHandoff({
  explorerOpen,
  folderChosen,
  opener,
}: {
  explorerOpen: boolean;
  folderChosen: boolean;
  opener: HTMLElement | null;
}): void {
  if (!explorerOpen) return;
  if (folderChosen) focusBrowser();
  else if (opener?.isConnected) opener.focus();
  else focusBrowser();
}

/**
 * The explorer's dialog, mounted with the shell while the hosted library is there; `open` shows
 * it. Its content mounts on each opening and stays through the Dialog's closing animation.
 */
export function Explorer({ open }: { open: boolean }) {
  // Read as it is asked to open, before its menu or the dialog moves focus.
  const opener = useRef<HTMLElement | null>(null);
  useEffect(
    () =>
      watchExplorerOpener((from) => {
        opener.current = from;
      }),
    [],
  );
  // False when something else takes focus as the explorer closes (a document's tab).
  const handOff = useRef(true);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) explorerActions.close();
      }}
    >
      <DialogShell
        variant="frame"
        size="full"
        id={EXPLORER_ID}
        data-slot="explorer"
        // Owner 2026-10-22: the explorer is a dense tool; the design system's compact density
        // tightens its spacing and type together.
        data-density="compact"
        aria-describedby={undefined}
        className={EXPLORER_FRAME_CLASS}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          handOff.current = true;
          // Inside at once (the browser's first item may draw a moment later).
          if (event.currentTarget instanceof HTMLElement)
            event.currentTarget.focus({ preventScroll: true });
          focusBrowser();
        }}
        onEscapeKeyDown={(event) => {
          const target = event.target;
          const inBrowser =
            target instanceof Element && target.closest(BROWSER) !== null;
          const { selection, detailHidden } = explorerStore.get();
          const layer = explorerEscapeLayer(event, {
            inside: true,
            textField: isTextField(target),
            browserSelection: inBrowser && selection !== null,
            panelOpen:
              selection !== null &&
              !detailHidden &&
              document.querySelector('[data-slot="explorer-details"]') !== null,
          });
          if (layer === "close") return;
          // The key stays where it is: a text field's, or the browser's to clear the selection.
          event.preventDefault();
          if (layer !== "panel") return;
          // The panel is the topmost layer: this Escape closes it and nothing else, and focus
          // goes back to the selected row it was opened from.
          markPanelEscape(event);
          explorerActions.dismissDetails();
          focusSoon(() =>
            selection === null
              ? null
              : document.querySelector<HTMLElement>(
                  `[${ITEM_ATTR}="${CSS.escape(selection)}"]`,
                ),
          );
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          explorerCloseHandoff(handOff.current, opener.current);
        }}
      >
        <ExplorerBody
          onDocumentOpened={() => {
            handOff.current = false;
          }}
        />
      </DialogShell>
    </Dialog>
  );
}

/** What the explorer's dialog holds: its tree column, toolbar, browser and details. */
export function ExplorerBody({
  onDocumentOpened,
}: {
  onDocumentOpened: () => void;
}) {
  const { isMobile } = useSidebar();
  const folderId = useExplorer((s) => s.folderId);
  const known = useKnownFolders();
  const personalRootId = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area.root.id : null,
  );
  const folder = resolveExplorerFolder(folderId, known, personalRootId);
  const folderNewItems = useNewItems(folder, known);
  // Inside a catalog folder only the catalog's own items: the path names the catalog folder, not
  // the folder a new document would go to. The toolbar, the background menu and the empty state
  // all agree.
  const inCatalog = folder?.slot === "catalog-root";
  const catalogPath = useExplorer((s) => s.catalogPath);
  const catalogShown = catalogPath !== null && inCatalog;
  const catalogNewItems = useCatalogNewItems(inCatalog, catalogPath);
  const media = useExplorer((s) => s.media);
  const blocks = useExplorer((s) => s.blocks);
  // DG-165: inside a document's Blocks the New menu offers New block… only; the Media
  // entries never apply there.
  const mediaNewItems = useMediaNewItems(blocks ? null : media);
  const blocksNewItems = useBlocksNewItems(blocks);
  const shared = useExplorer((s) => s.shared);
  const sharedNewItems = useSharedNewItems(shared);
  const newItems = chooseNewItems(
    {
      media: media !== null || blocks !== null,
      catalogShown,
      shared: shared !== null,
    },
    {
      media: blocks ? blocksNewItems : mediaNewItems,
      folder: folderNewItems,
      catalog: catalogNewItems,
      shared: sharedNewItems,
    },
  );

  // DG-315: a project, or a product without sub-products, is one item, never a folder to list.
  // Shown as the current folder (Show in Explorer, a search hit, the stored folder), the
  // explorer shows its parent with it selected.
  const oneItemShown =
    folder !== null && isOneItemFolder(folder, childFolders(known, folder.id))
      ? folder
      : null;
  useEffect(() => {
    if (!oneItemShown?.parentId) return;
    explorerActions.setFolder(oneItemShown.parentId);
    explorerActions.select(oneItemShown.id);
  }, [oneItemShown]);

  // The browser's folder is open in the tree, down from its area root, and its documents load.
  const expandedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!folder || expandedFor.current === folder.id) return;
    expandedFor.current = folder.id;
    const { expanded, documents } = managedNavStore.get();
    for (const step of explorerBreadcrumb(folder, known))
      if (!expanded.has(step.id)) managedNavActions.toggle(step.id, true);
    if (!documents[folder.id]) void managedNavActions.loadDocuments(folder.id);
  }, [folder, known]);

  // The phone's sheets: one open at a time, the button that opened it takes focus back.
  const [sheet, setSheet] = useState<PhoneSheet | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const folderChosen = useRef(false);
  const openSheet = (which: PhoneSheet, from: HTMLElement | null) => {
    opener.current = from;
    folderChosen.current = false;
    setSheet(which);
  };
  const phone: PhoneSheets | undefined = isMobile
    ? {
        openFolders: (button) => openSheet("folders", button),
        openDetails: (button) => openSheet("details", button),
      }
    : undefined;
  // Back on a wide window the sheets have nothing to hold.
  useEffect(() => {
    if (!isMobile) setSheet(null);
  }, [isMobile]);
  // A folder chosen in the tree's sheet is the browser's now: the sheet closes on the browser.
  const shownFolderId = blocks
    ? `blocks:${blocks.documentId}`
    : media
      ? `media:${media.documentId}`
      : shared
        ? `shared:${shared.folderId ?? "top"}`
        : (folder?.id ?? null);
  const firstFolder = useRef(true);
  useEffect(() => {
    if (firstFolder.current) {
      firstFolder.current = false;
      return;
    }
    setSheet((open) => {
      if (open !== "folders") return open;
      folderChosen.current = true;
      return null;
    });
  }, [shownFolderId]);
  // False once the explorer is gone: a sheet unmounting with it must not take focus back.
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The tree's sheet closes on any folder chosen in it, the one already shown included.
  const folderPicked = () => {
    folderChosen.current = true;
    setSheet(null);
  };
  const sheetClosed = (event: Event) => {
    event.preventDefault();
    phoneSheetHandoff({
      explorerOpen: alive.current && explorerStore.get().open,
      folderChosen: folderChosen.current,
      opener: opener.current,
    });
    folderChosen.current = false;
  };

  const enterFolder = (next: ManagedFolder) => {
    explorerActions.setFolder(next.id);
    focusBrowser();
  };
  // A phone sheet still open would keep trapping focus while the explorer plays its closing
  // animation, and pull the tab's focus back into itself until it unmounts (focus then falls to
  // <body>). Since DG-310 the shell, and the explorer with it, stays mounted across the route
  // change, so the sheet closes with the explorer, not after it.
  const openDocument = (id: string) => {
    setSheet(null);
    onDocumentOpened();
    navigate({ kind: "managed", view: "document", id });
    explorerActions.close();
    focusDocTab(managedPath(id));
  };
  // A menu's History or Used in: the item is selected and the Details panel shows that tab.
  const showSection = (id: string, section: "history" | "used-in") => {
    explorerActions.showTab(id, section === "history" ? "versions" : "used-in");
    if (isMobile) {
      openSheet(
        "details",
        document.querySelector<HTMLElement>("[data-explorer-details-button]"),
      );
    } else explorerActions.setDetailHidden(false);
    focusSoon(() =>
      document.querySelector<HTMLElement>(
        `[data-slot="explorer-details"] [data-details-tab="${
          section === "history" ? "versions" : "used-in"
        }"]`,
      ),
    );
  };
  // A catalog folder or entry: its page in the Catalog, which a route change shows.
  const openCatalog = (href: string) => {
    const route = parseRoute(href);
    setSheet(null);
    if (catalogPageTakesFocus(route)) onDocumentOpened();
    navigate(route);
    explorerActions.close("route");
  };
  const handlers = {
    openFolder: enterFolder,
    openDocument,
    showSection,
    openCatalog,
  };

  // The close button ends the toolbar, after the detail panel switch.
  const close = (
    <IconButton
      label={EXPLORER_LABELS.close}
      icon={<X aria-hidden="true" />}
      variant="ghost"
      size="icon-sm"
      data-explorer-close=""
      className="shrink-0"
      onClick={() => explorerActions.close()}
    />
  );
  // The toolbar spans the explorer's width; the browser and the details sit below it.
  const toolbar = folder ? (
    <ExplorerToolbar
      folder={folder}
      known={known}
      personalRootId={personalRootId}
      newItems={newItems}
      onEnterFolder={enterFolder}
      phone={phone}
      end={close}
    />
  ) : (
    <div className="flex min-h-header shrink-0 items-center gap-2 border-b border-border px-4">
      {phone ? (
        <PhoneBarButtons phone={phone} end={close} />
      ) : (
        <span className="ms-auto flex">{close}</span>
      )}
    </div>
  );
  const browser = folder ? (
    <ExplorerBrowser
      folder={folder}
      known={known}
      newItems={newItems}
      onEnterFolder={enterFolder}
      onOpenDocument={openDocument}
      onOpenCatalog={openCatalog}
      phone={isMobile}
    />
  ) : (
    <div
      data-slot="explorer-browser"
      tabIndex={-1}
      role="group"
      aria-label={EXPLORER_LABELS.region}
      className="flex flex-1 items-center justify-center p-6 focus-ring-inset"
    >
      <Text variant="meta" tone="muted">
        {personalRootId === null
          ? EXPLORER_LABELS.loading
          : EXPLORER_LABELS.noFolder}
      </Text>
    </div>
  );

  return (
    <ExplorerMenuHandlers handlers={handlers}>
      {isMobile ? (
        <>
          <DialogTitle className="sr-only">{EXPLORER_LABELS.title}</DialogTitle>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
            {toolbar}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {browser}
            </div>
          </div>
          <PhoneSheetsView
            sheet={sheet}
            folder={folder}
            onOpenChange={(open) => {
              if (!open) setSheet(null);
            }}
            onClosed={sheetClosed}
            onFolderPicked={folderPicked}
          />
        </>
      ) : (
        <ResizablePanelGroup direction="horizontal">
          <TreeColumn />
          <ResizableHandle withHandle aria-label={EXPLORER_LABELS.resizeTree} />
          <ResizablePanel
            id="explorer-main-panel"
            order={2}
            className="flex min-h-0 min-w-0 flex-col bg-background"
          >
            {toolbar}
            <BrowserSplit folder={folder} browser={browser} />
          </ResizablePanel>
        </ResizablePanelGroup>
      )}
      <MediaDialogs />
      <BlocksDialogs />
      <SharedTreeDialogs />
      <CatalogNewDialogs />
    </ExplorerMenuHandlers>
  );
}

/** The explorer's width in px as the Dialog draws it (`w-full max-w-[95vw]`). */
function explorerWidth(): number {
  return (typeof window === "undefined" ? 1440 : window.innerWidth) * 0.95;
}

/**
 * The browser's room for the list: its container plus 4rem for the browser's padding and
 * scrollbar gutter. Six columns need a 48rem container; four need 24rem (DG-284).
 */
const WIDE_LIST_ROOM_PX = 768 + 64;
const NARROW_LIST_ROOM_PX = 384 + 64;

/**
 * The tree column's first width in px: as wide as the sidebar, within its bounds, narrowed so
 * the browser keeps room for the four-column list beside the detail panel at its least. DG-284:
 * the library now widens to 360 px at any window, which at 1024 px left the list 356 px wide,
 * its four columns scrolling sideways.
 */
function treeColumnPx(sidebarWidth: number, total = explorerWidth()): number {
  const room = total - 1 - EXPLORER_DETAIL_MIN - 1 - NARROW_LIST_ROOM_PX;
  return Math.min(
    (total * TREE_MAX) / 100,
    Math.max(TREE_MIN_PX, Math.min(sidebarWidth, room)),
  );
}

/**
 * The browser and detail split's width before it is drawn: the explorer less the tree column
 * and the 1 px handle between them. DG-284: the detail panel's first share was taken of the
 * whole explorer, so it opened narrower than its stored width (254 px for 320 beside the 280 px
 * library), below its own 256 px least, and came back wider after the details switch.
 */
export function browserSplitEstimate(
  windowWidth: number,
  sidebarWidth: number,
): number {
  const total = windowWidth * 0.95;
  return total - treeColumnPx(sidebarWidth, total) - 1;
}

/**
 * The detail panel's width when it opens: its stored width, narrowed so the browser keeps room
 * for the list's six columns, never below its least. DG-284: beside the 280 px library the
 * stored 320 px left the list at 716 px, four columns, at a 1440 px window.
 */
export function detailOpenPx(stored: number, splitWidth: number): number {
  return Math.max(
    EXPLORER_DETAIL_MIN,
    Math.min(stored, splitWidth - 1 - WIDE_LIST_ROOM_PX),
  );
}

/**
 * The explorer's tree column: its title at the top, where the sidebar shows Home, then the
 * sidebar's own `RailNav` (search and the library) in a nested sidebar context. It starts as
 * wide as the sidebar where the list keeps its room (`treeColumnPx`).
 */
function TreeColumn() {
  const sidebarWidth = useSidebarWidth();
  const [size] = useState(() => {
    const total = explorerWidth();
    const percent = (px: number) => Math.min(TREE_MAX, (px / total) * 100);
    return {
      initial: percent(treeColumnPx(sidebarWidth, total)),
      min: percent(TREE_MIN_PX),
    };
  });
  return (
    <ResizablePanel
      id="explorer-tree-panel"
      order={1}
      defaultSize={size.initial}
      minSize={size.min}
      maxSize={TREE_MAX}
    >
      <div
        data-slot="explorer-tree"
        className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground"
      >
        <div className="flex h-header shrink-0 items-center border-b border-sidebar-border px-4">
          <DialogTitle>{EXPLORER_LABELS.title}</DialogTitle>
        </div>
        <SidebarProvider frame="nested" open>
          <div className="flex min-h-0 flex-1 flex-col p-2">
            <RailNav variant="explorer" />
          </div>
        </SidebarProvider>
      </div>
    </ResizablePanel>
  );
}

/**
 * The browser and the detail panel. The panel collapses to nothing rather than unmounting at
 * once, so it slides in and out with the panels' own flex transition (token duration, off under
 * reduced motion), as the editor does beside a document (`SplitWorkspace`); its card unmounts
 * when the slide has ended. Collapsed, it is `inert`. Dragging its edge shut hides it too.
 */
function BrowserSplit({
  folder,
  browser,
}: {
  folder: ManagedFolder | null;
  browser: React.ReactNode;
}) {
  const hidden = useExplorer((s) => s.detailHidden);
  const sidebarWidth = useSidebarWidth();
  const splitRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<PanelHandle>(null);
  const splitWidth = () =>
    splitRef.current?.getBoundingClientRect().width ??
    browserSplitEstimate(
      typeof window === "undefined" ? 1440 : window.innerWidth,
      sidebarWidth,
    );
  const percent = (px: number) =>
    Math.min(
      DETAIL_MAX,
      (px / Math.max(EXPLORER_DETAIL_MIN * 2, splitWidth())) * 100,
    );
  const openPercent = () =>
    percent(detailOpenPx(explorerStore.get().detailWidth, splitWidth()));
  const [initial] = useState(() => ({
    size: hidden ? 0 : openPercent(),
    min: percent(EXPLORER_DETAIL_MIN),
  }));
  // The card stays mounted through the slide-out; it mounts as soon as the panel is wanted.
  const [mounted, setMounted] = useState(!hidden);
  if (!hidden && !mounted) setMounted(true);
  const [dragging, setDragging] = useState(false);
  // Set once the panel has opened: a collapse before that is its first layout (it starts at 0
  // when hidden), not the person dragging it shut.
  const opened = useRef(!hidden);
  // The width when a drag began: a drag shut hides the panel, which comes back at this width.
  const dragStartWidth = useRef<number | null>(null);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (!hidden) {
      if (!panel.isCollapsed()) return;
      const frame = requestAnimationFrame(() => panel.resize(openPercent()));
      return () => cancelAnimationFrame(frame);
    }
    // It comes back at the width it has now: the group keeps shares, so dragging the tree
    // column changed its width without a resize to store.
    const size = panel.getSize();
    if (size > 0) explorerActions.setDetailWidth((size / 100) * splitWidth());
    opened.current = false;
    panel.collapse();
    const timer = setTimeout(() => setMounted(false), motionMs("base"));
    return () => clearTimeout(timer);
    // `openPercent` reads the split's width when the panel opens; it is not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden]);

  // The flex transition animates the slide; while the handle is dragged it would lag.
  const slide = dragging
    ? undefined
    : cn("transition-[flex-grow]", MOTION_CLASS.base);
  return (
    <div ref={splitRef} className="flex min-h-0 min-w-0 flex-1">
      <ResizablePanelGroup direction="horizontal">
        <ResizablePanel
          id="explorer-browser-panel"
          order={1}
          minSize={30}
          className={cn("flex min-h-0 min-w-0 flex-col", slide)}
        >
          {browser}
        </ResizablePanel>
        {/* Always mounted (the group keeps its handle); hidden with the panel. */}
        <ResizableHandle
          withHandle={!hidden}
          disabled={hidden}
          tabIndex={hidden ? -1 : undefined}
          aria-hidden={hidden || undefined}
          aria-label={EXPLORER_LABELS.resizeDetail}
          className={hidden ? "invisible w-0" : undefined}
          onDragging={(isDragging) => {
            dragStartWidth.current = isDragging
              ? explorerStore.get().detailWidth
              : null;
            setDragging(isDragging);
          }}
          // P4: library gap — the handle's Enter key collapses and expands the panel through a
          // bare state setter that skips `onCollapse` / `onExpand` (see `SplitWorkspace`); take
          // it first and route it through the stored state, which slides the panel.
          onKeyDownCapture={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            explorerActions.setDetailHidden(!explorerStore.get().detailHidden);
          }}
        />
        <ResizablePanel
          ref={panelRef}
          id="explorer-detail-panel"
          order={2}
          defaultSize={initial.size}
          minSize={initial.min}
          maxSize={DETAIL_MAX}
          collapsible
          collapsedSize={0}
          inert={hidden || undefined}
          className={slide}
          onExpand={() => {
            opened.current = true;
          }}
          onCollapse={() => {
            if (!opened.current) return;
            opened.current = false;
            if (dragStartWidth.current !== null)
              explorerActions.setDetailWidth(dragStartWidth.current);
            explorerActions.setDetailHidden(true);
          }}
          onResize={(size) => {
            const total = splitWidth();
            if (!opened.current || size <= 0 || total <= 0) return;
            explorerActions.setDetailWidth((size / 100) * total);
          }}
        >
          {mounted ? (
            <aside
              aria-label={EXPLORER_LABELS.details}
              data-slot="explorer-details"
              className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto border-s border-border bg-surface p-4"
            >
              <ExplorerPanel folder={folder} />
            </aside>
          ) : null}
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

/**
 * The phone's two sheets: the library tree (the sidebar's own `RailNav` in a nested sidebar
 * context, mounted only while open, so the tree is never drawn twice) and the detail card.
 */
function PhoneSheetsView({
  sheet,
  folder,
  onOpenChange,
  onClosed,
  onFolderPicked,
}: {
  sheet: PhoneSheet | null;
  folder: ManagedFolder | null;
  onOpenChange: (open: boolean) => void;
  onClosed: (event: Event) => void;
  onFolderPicked: () => void;
}) {
  return (
    <>
      <Sheet open={sheet === "folders"} onOpenChange={onOpenChange}>
        <SheetContent
          side="left"
          data-slot="explorer-folders-sheet"
          data-density="compact"
          className="flex w-5/6 max-w-sm flex-col gap-0 bg-sidebar p-0 text-sidebar-foreground"
          onCloseAutoFocus={onClosed}
        >
          <SheetHeader className="h-header shrink-0 justify-center border-b border-sidebar-border px-4">
            <SheetTitle>{EXPLORER_LABELS.folders}</SheetTitle>
            <SheetDescription className="sr-only">
              {EXPLORER_LABELS.foldersDescription}
            </SheetDescription>
          </SheetHeader>
          <SidebarProvider frame="nested" open>
            <div
              className="flex min-h-0 flex-1 flex-col p-2"
              onClick={(event) => {
                // A folder's name (not its chevron), or a catalog folder: the browser shows it, so
                // the sheet closes.
                if (
                  event.target instanceof Element &&
                  event.target.closest(
                    "[data-managed-folder], [data-catalog-folder]",
                  )
                )
                  onFolderPicked();
              }}
            >
              <RailNav variant="explorer" />
            </div>
          </SidebarProvider>
        </SheetContent>
      </Sheet>
      <Sheet open={sheet === "details"} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          data-slot="explorer-details-sheet"
          data-density="compact"
          className="w-full max-w-sm bg-surface p-4"
          onCloseAutoFocus={onClosed}
        >
          <SheetHeader>
            <SheetTitle>{EXPLORER_LABELS.details}</SheetTitle>
            <SheetDescription className="sr-only">
              {EXPLORER_LABELS.detailsDescription}
            </SheetDescription>
          </SheetHeader>
          <div
            data-slot="explorer-details"
            className="mt-4 flex min-h-0 flex-col gap-2"
          >
            <ExplorerPanel folder={folder} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
