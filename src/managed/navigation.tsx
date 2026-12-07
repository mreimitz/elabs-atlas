import { DesignNavigation } from "../design/design-navigation";
/**
 * The managed sidebar (DG-56, DG-75 step 2, DG-127): three top-level areas, Personal, Shared with
 * me and Public, each a `CollectionBranch` row (so the collapsed icon rail shows
 * them) over an expandable folder tree whose documents load when a folder opens. Shown for
 * every session; DG-113 removed local mode's workspace tree.
 *
 * - Personal shows the contents of the caller's Personal root: its fixed Diagrams, Documents
 *   (DG-180), Components and Catalog folders first, then the person's own folders and diagrams;
 *   the row carries the root's own actions (new diagram, which starts in Personal/Diagrams, and
 *   new folder).
 * - Shared with me shows the top-most folders shared with the caller; a colleague's shared
 *   Personal folder reads "Alice's Personal" when the server sends the owner's name.
 * - Public (`GET /api/v1/public`, once an administrator's first read provisioned it) shows its
 *   sections Products, Assets, Projects, Templates and Examples (DG-298). Catalog (`GET
 *   /api/v1/catalog-area`, DG-299) is its own area beside Public; its root holds the release
 *   catalog's vendor tree. In Public only an
 *   administrator (or a co-owner of an ordinary folder there) creates, renames, moves or
 *   deletes there; everyone else reads.
 * - Library kinds come from the Templates section's slot, never from a folder name: "New
 *   template…" in Public/Templates. A component is a kind, not a folder (DG-298).
 * - Subfolders below the area lists load lazily (the folder index, on first expansion).
 * - Folder actions: new diagram; Import file… (wherever new diagram is; owner request
 *   2026-10-11); Import folder… (DG-201, the same condition); new folder (anywhere in Personal, in the Shared folders the
 *   caller owns, and in Public for administrators); Share… (folders the caller owns outside
 *   Public; Access… for the others); Rename, Move to… and Delete folder… (folders the caller
 *   owns, never a Personal root or a fixed folder). Document actions: Access…, Rename…, Move
 *   to…, Move to Trash….
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  ChevronRight,
  ClipboardCheck,
  Folder,
  Palette,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  MoreHorizontal,
  Trash2,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  cn,
  useSidebar,
} from "@elabs-ai/components-ui";
import { navigate, toHash, useRoute, type Route } from "../routes/use-hash";
import { CatalogFolderTree } from "../catalog/catalog-folder-tree";
import { useCatalogRoots } from "../catalog/catalog-service";
import {
  DEFAULT_BROWSER_STATE,
  browserParams,
  type BrowserState,
} from "../home/browser-state";
import { browserNavigationState } from "../home/browser-navigation";
import { managedPath } from "../state/managed-path";
import { DIALECT_VERSION } from "../spec/dialect/types";
import {
  mayBePersonalRoot,
  sharedFolderLabel,
  isColleaguePersonalRoot,
  sharedFolderOwner,
  sharedFolderText,
  type PersonalArea,
} from "./areas";
import { kindListIcon } from "./asset-kinds";
import { ProfileGlyph } from "./profile/profile-picture";
import type {
  DocumentKind,
  ManagedDocument,
  ManagedFolder,
  WatchState,
} from "./guards";
import type { ManagedSession } from "./session-api";
import type { ManagedDocumentPermissions } from "./document-store";
import { offered, ownsFolder, useManagedSession } from "./session";
import {
  hasMoreDocuments,
  isDraftListing,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
  type FolderListing,
  type ManagedNavState,
} from "./store";
import {
  followNavigation,
  type NavigationFreshness,
} from "./navigation-freshness";
import { tabChangeStream } from "./tab-change-stream";
import { CollectionBranch } from "../shell/collection-branch";
import { HighlightedText, MatchLine } from "../shell/search-evidence";
import { useFilterHits } from "./full-text-search";
import {
  isFiltering,
  searchActions,
  useSearchQuery,
} from "../shell/search-store";
import { useCatalog } from "../catalog/catalog-service";
import {
  allDocuments,
  libraryRoleOf,
  searchManaged,
  inPublicTree,
  readerSuggests,
  type SearchHit,
} from "./library-collections";
import { setDragging, startDrag } from "./drop-move";
import {
  documentRequests,
  folderRequests,
  useFolderActions,
  type FolderActions,
} from "./folder-actions";
import { SharedMark, sharedMark } from "./shared-mark";
import { DROP_HIGHLIGHT, useFolderDrop } from "./folder-drop";
import {
  MenuEntryItems,
  documentSurfaceEntries,
  folderSurfaceEntries,
  openMenuFromKeys,
  personalRootActions,
  type DrawnMenuEntry,
  type MenuEntry,
} from "./menu-entries";
import {
  SharedAreaMenu,
  SharedWithMeTree,
  endSharedDrag,
  sharedItemEntries,
  useSharedWritable,
  startSharedDrag,
  useSharedDrop,
} from "./shared-with-me-tree";
import { documentPermissions, publishesInPlace } from "./document-permissions";
import {
  documentAudienceBeforeOpen,
  useFolderAudience,
} from "./folder-audience";
import { homeMenuHandlers } from "./home-menu-handlers"; // DG-315
import { approvesOwnProposal, withProposeLabel } from "./self-approval"; // DG-315
import { NAV_LABELS } from "./nav-labels";
import { openAction } from "./action-host";
import {
  NAV_AREA_ICONS,
  NAV_AREA_LABELS,
  navChildFolders,
  navFolderDocuments,
  navFolderIcon,
  navSharedTops,
  type NavAreaId,
} from "./nav-tree";
import { mediaActions, useDocumentMedia } from "./media-store";
import {
  mediaDocKey,
  mediaOpenArgs,
  mediaPlaceholder,
  mediaRow,
  sidebarMediaActions,
  sidebarMediaStore,
  type MediaRow,
} from "./sidebar-media";
import { explorerActions, useExplorer } from "../explorer/explorer-store"; // DG-153
import { DocumentBlocksNode } from "./sidebar-blocks"; // DG-165
import { PersonCardAvatar } from "./person-card";
import {
  isProfileFolder,
  offeredOnProfileFolder,
  profilePageOf,
} from "./profile/profile-folder"; // DG-256, DG-315
import { useReviews } from "../reviews/reviews-store"; // DG-215
import {
  bothBeforeOpen,
  documentWatchBeforeOpen,
  useDocumentWatchStates,
  useHeldContextMenu,
  useHeldDropdown,
  type BeforeOpen,
} from "./document-watch";
import { featurable, useHomeFeaturedIds } from "./home-featured-menu";

export { NAV_LABELS };

/** The blank starter text of a new managed diagram (the picker's default, and a test fixture). */
export function starterYaml(title: string): string {
  return `diagram: "${DIALECT_VERSION}"\ntitle: ${JSON.stringify(title)}\n`;
}

/**
 * The managed sidebar. Its folder and document actions open their dialogs through the one
 * action host (`action-host.tsx`, DG-153); this tree renders none of its own.
 */
export function ManagedNavigation() {
  const personal = useManagedNav((s) => s.personal);
  const shared = useManagedNav((s) => s.shared);
  const { actions, personalActions, publicActions } = useFolderActions();

  useEffect(() => {
    const state = managedNavStore.get();
    if (state.personal.status === "idle") void managedNavActions.loadPersonal();
    if (state.shared.status === "idle") void managedNavActions.loadShared();
    if (state.public.status === "idle") void managedNavActions.loadPublic();
    if (state.catalog.status === "idle") void managedNavActions.loadCatalog();
  }, []);

  // The open folders are re-read in the background, so a document moved or deleted elsewhere
  // (another tab, a colleague, an MCP client) leaves its old folder without a reload. DG-338:
  // on each navigation while the tab's change stream is down, on its change events while it is
  // up (`navigation-freshness.ts`). The navigation keeps the tab's one stream open.
  const freshness = useRef<NavigationFreshness | null>(null);
  useEffect(() => {
    const release = tabChangeStream.acquire();
    const follow = followNavigation({
      feed: tabChangeStream,
      revalidate: () => managedNavActions.revalidateExpanded(),
    });
    freshness.current = follow;
    return () => {
      follow.stop();
      if (freshness.current === follow) freshness.current = null;
      release();
    };
  }, []);
  const route = useRoute();
  const page =
    route.kind === "doc"
      ? `doc:${route.path}`
      : route.kind === "managed"
        ? `managed:${route.view}:${"id" in route ? route.id : ""}`
        : route.kind;
  useEffect(() => {
    if (freshness.current) freshness.current.routeChanged();
    else managedNavActions.revalidateExpanded();
  }, [page]);

  const personalArea = personal.area?.status === "ready" ? personal.area : null;
  const rootId = personalArea?.root.id ?? null;
  // The Personal root's own diagrams show directly under the heading.
  useEffect(() => {
    if (rootId && !managedNavStore.get().documents[rootId])
      void managedNavActions.loadDocuments(rootId);
  }, [rootId]);

  return (
    <div data-slot="managed-nav" className="pb-4">
      <ManagedLibrary
        personal={personal}
        personalArea={personalArea}
        personalActions={personalActions}
        shared={shared}
        publicActions={publicActions}
        actions={actions}
      />
    </div>
  );
}

/**
 * The catalog's vendor folders, read-only: the shared catalog tree (`CatalogFolderTree`;
 * hosted has no live source, so it offers no folder actions). The bundled catalog installs when
 * the tree first reads it. A folder opens the Home catalog page; in the explorer's tree it opens
 * in the explorer instead (owner decision 2026-10-18), and the explorer marks the current one.
 */
function ManagedCatalogTree({ folderId }: { folderId: string }) {
  const roots = useCatalogRoots();
  const route = useRoute();
  const { isMobile, setOpenMobile } = useSidebar();
  const inExplorer = useExplorer((s) => s.open);
  const explored = useExplorer((s) =>
    s.open && s.folderId === folderId ? s.catalogPath : null,
  );
  const page =
    (route.kind === "catalog" || route.kind === "home") && route.browser
      ? route.browser
      : DEFAULT_BROWSER_STATE;
  const browser = inExplorer ? exploredBrowser(explored) : page;
  const browsing = inExplorer ? explored !== null : isCatalogBrowsing(route);
  // The catalog page's links (`#home&collection=catalog&vendor=…`).
  const href = (folder: string, vendor: string) =>
    catalogHref(page, folder, vendor);
  return (
    <CatalogFolderTree
      roots={roots}
      browser={browser}
      browsing={browsing}
      href={href}
      onBrowse={(event, folder, vendor) => {
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0
        )
          return;
        event.preventDefault();
        browseCatalogTree(inExplorer, folderId, folder || vendor, () =>
          href(folder, vendor),
        );
        if (isMobile) setOpenMobile(false);
      }}
    />
  );
}

/**
 * Where a catalog tree folder (`path`) opens: in the explorer's tree, in the explorer, which stays
 * open (owner decision 2026-10-18); elsewhere on the Home catalog page (`href`).
 */
export function browseCatalogTree(
  inExplorer: boolean,
  catalogFolderId: string,
  path: string,
  href: () => string,
): void {
  if (inExplorer) {
    explorerActions.setFolder(catalogFolderId);
    explorerActions.enterCatalog(path);
  } else window.location.hash = href();
}

/** The tree's view of the catalog folder the explorer browses, so that folder is marked. */
function exploredBrowser(path: string | null): BrowserState {
  if (!path) return DEFAULT_BROWSER_STATE;
  const vendor = path.split("/")[0]!;
  return {
    ...DEFAULT_BROWSER_STATE,
    collection: "catalog",
    vendor,
    folder: path === vendor ? "" : path,
  };
}

/** Whether the page shows the catalog collection (`#home&collection=catalog` or `#catalog…`). */
function isCatalogBrowsing(route: Route): boolean {
  return (
    (route.kind === "catalog" && !route.entry) ||
    (route.kind === "home" && route.browser?.collection === "catalog")
  );
}

function catalogHref(browser: BrowserState, folder = "", vendor = ""): string {
  return `#home${browserParams(
    browserNavigationState(browser, { collection: "catalog", folder, vendor }),
  )}`;
}

/** A rail link to a managed page; it stays reachable on the collapsed icon rail. */
function RailLink({
  view,
  label,
  icon,
}: {
  view: "trash" | "reviews" | "design";
  label: string;
  icon: ReactNode;
}) {
  const route = useRoute();
  const { isMobile, setOpenMobile } = useSidebar();
  // DG-215: Reviews is a modal over the page; its entry is current while the modal is open.
  const reviewsOpen = useReviews((s) => s.open);
  const active =
    (view === "reviews" && reviewsOpen) ||
    (route.kind === "managed" &&
      (route.view === view ||
        (view === "reviews" &&
          (route.view === "review" || route.view === "folder-review"))));
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={label}>
        <a
          href={toHash({ kind: "managed", view })}
          aria-current={active ? "page" : undefined}
          onClick={() => isMobile && setOpenMobile(false)}
        >
          {icon}
          <span>{label}</span>
        </a>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Trash in the fixed rail menu. */
export function ManagedTrashLink() {
  const session = useManagedSession();
  if (!offered(session, "document.deleted.read")) return null;
  return (
    <RailLink
      view="trash"
      label={NAV_LABELS.trash}
      icon={<Trash2 aria-hidden="true" />}
    />
  );
}

/** DG-76: Reviews (my proposals, and proposals to review) in the fixed rail menu. */
export function ManagedReviewsLink() {
  const session = useManagedSession();
  if (!offered(session, "proposal.read")) return null;
  return (
    <RailLink
      view="reviews"
      label={NAV_LABELS.reviews}
      icon={<ClipboardCheck aria-hidden="true" />}
    />
  );
}

function StatusRow({
  message,
  onRetry,
}: {
  message: string | null;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-start gap-1 px-2 py-1">
      <span className="text-meta text-muted-foreground">{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-sm text-meta font-medium text-sidebar-foreground underline underline-offset-2 focus-ring"
      >
        {NAV_LABELS.retry}
      </button>
    </div>
  );
}

/**
 * The end padding of a tree row's button: room for what sits over its end (the "…" button, a
 * colleague's avatar, DG-508's shared mark, wider with "+N").
 */
function markPadding(
  hasMenu: boolean,
  hasOwner: boolean,
  mark: { extra: number | null } | null,
): string | false {
  if (mark) {
    const wide = mark.extra !== null;
    if (hasMenu) return wide ? "pe-16" : "pe-14";
    return wide ? "pe-10" : "pe-8";
  }
  if (hasMenu && hasOwner) return "pe-14";
  return (hasMenu || hasOwner) && "pe-8";
}

const MENU_BUTTON =
  "absolute end-1 flex size-6 items-center justify-center rounded-sm text-sidebar-foreground opacity-100 hover:bg-sidebar-accent focus-ring-inset md:opacity-0 md:group-hover/tree-row:opacity-100 md:group-focus-within/tree-row:opacity-100 md:data-[state=open]:opacity-100";

/**
 * DG-153: where a menu is shown. The tree's "…" menus keep their items; the explorer adds Open,
 * and for a document the File menu's Make a copy, Suggest changes, Publish to Public, History
 * and Used in, under the same gating as that menu.
 */
export type MenuSurface = "tree" | "explorer";

export type FolderMenuItem =
  | "open"
  | "new-diagram"
  | "import-file"
  | "import-folder"
  | "new-folder"
  | "new-project"
  | "new-product"
  | "new-product-from-catalog"
  | "share"
  | "access"
  | "rename"
  | "move"
  | "publish-folder"
  | "delete";

/**
 * What a folder's "…" menu offers: Share… to its owners, Access… to everyone else; New
 * folder… anywhere in Personal and on the owned folders elsewhere; Move to… and Delete
 * folder… on owned folders; Publish folder to Public… on the folders of the caller's own
 * Personal tree (DG-181). `root`: the folder may be a Personal root, never deleted. `fixed`:
 * a fixed folder (a slot, DG-126) is never shared, renamed, moved or deleted; its Access… is
 * read-only. `surface`: the explorer's menus start with Open. `folder`: a project or product
 * offers only what its row shows (`offeredOnProfileFolder`, DG-315).
 */
export function folderMenuItems(
  actions: FolderActions,
  owned: boolean,
  root = false,
  fixed = false,
  surface: MenuSurface = "tree",
  folder?: Pick<ManagedFolder, "profile">,
): FolderMenuItem[] {
  const items = folderMenuOffers(actions, owned, root, fixed, surface);
  return folder
    ? items.filter((item) => offeredOnProfileFolder(folder, item))
    : items;
}

function folderMenuOffers(
  actions: FolderActions,
  owned: boolean,
  root: boolean,
  fixed: boolean,
  surface: MenuSurface,
): FolderMenuItem[] {
  const items: FolderMenuItem[] = [];
  if (surface === "explorer") items.push("open");
  if (actions.newDiagram) items.push("new-diagram");
  if (actions.importFile) items.push("import-file");
  if (actions.importFolder) items.push("import-folder");
  if (actions.newFolder && (owned || actions.personal))
    items.push("new-folder");
  // DG-260: the action set offers it only where the server accepts a project (`within`).
  if (actions.newProject) items.push("new-project");
  // DG-256: likewise only where the server accepts a product.
  if (actions.newProduct) items.push("new-product");
  // DG-259: From catalog entry…, offered with New product….
  if (actions.newProductFromCatalog) items.push("new-product-from-catalog");
  if (owned && actions.share && !fixed) items.push("share");
  else if (actions.access) items.push("access");
  if (fixed) return items;
  if (owned && actions.renameFolder && !root) items.push("rename");
  if (owned && actions.move) items.push("move");
  if (owned && actions.publishFolder && actions.personal && !root)
    items.push("publish-folder");
  if (owned && actions.deleteFolder && !root) items.push("delete");
  return items;
}

export type DocumentMenuItem =
  | "open"
  | "copy-link"
  | "access"
  | "rename"
  | "move"
  | "copy"
  | "submit"
  | "publish"
  | "history"
  | "used-in"
  | "watch"
  | "mute"
  | "delete";

/**
 * The document a menu is for, as the explorer knows it: its kind, whether the listing is the
 * person's authoring entry (a draft) or a library entry they only read, and what the File menu
 * would offer for it (`documentPermissions`).
 */
export interface DocumentMenuSubject {
  kind: DocumentKind;
  draft: boolean;
  permissions: Pick<
    ManagedDocumentPermissions,
    "copy" | "submit" | "publish" | "history"
  >;
  /** DG-210: the person's Watch state for it; absent or `null` while unknown (no entries). */
  watch?: WatchState | null;
  /**
   * DG-315: a library entry in Public the person may copy: Suggest changes… makes their copy in
   * Personal and opens it to edit (`readerSuggests`).
   */
  suggest?: boolean;
}

/** Kinds indexed for uses (the File menu's "Used in"); a catalog entry is not. */
const USED_IN_KINDS: readonly DocumentKind[] = ["diagram", "component", "doc"];

/**
 * What a diagram's "…" menu offers. The tree, the explorer and the Home cards offer the same
 * items for the same `document` under the same conditions (DG-315); `surface` "explorer" only
 * adds Open first. A library entry (`draft: false`) offers no authoring item anywhere: Copy
 * link, Copy to Personal, a reader's Suggest changes… in Public, Used in, Watch and Mute.
 */
export function documentMenuItems(
  actions: FolderActions,
  surface: MenuSurface = "tree",
  document?: DocumentMenuSubject,
): DocumentMenuItem[] {
  const items: DocumentMenuItem[] = surface === "explorer" ? ["open"] : [];
  const usedIn =
    document !== undefined && USED_IN_KINDS.includes(document.kind);
  if (document && !document.draft) {
    items.push("copy-link");
    if (document.permissions.copy) items.push("copy");
    if (document.suggest) items.push("submit");
    if (usedIn) items.push("used-in");
    if (document.watch) items.push("watch", "mute");
    return items;
  }
  items.push("copy-link");
  if (actions.documentAccess) items.push("access");
  if (actions.renameDocument) items.push("rename");
  if (actions.moveDocument) items.push("move");
  if (document?.permissions.copy) items.push("copy");
  if (document) {
    if (document.permissions.submit) items.push("submit");
    if (document.permissions.publish) items.push("publish");
    if (document.permissions.history) items.push("history");
    if (usedIn) items.push("used-in");
  }
  if (document?.watch) items.push("watch", "mute");
  if (actions.deleteDocument) items.push("delete");
  return items;
}

/**
 * DG-315: one listed document's menu items, wherever it is listed (the tree's row, the
 * explorer's row, tile and detail card, the Home cards): gated as the File menu gates them
 * (`documentPermissions`) for a draft, as the published page is for a library entry. Publish…
 * (Suggest changes…) only where it means something (`publishesInPlace`): never in Public, and in
 * the person's own Personal area only where `audience` says someone else reads the folder or
 * the item itself (shared on its own, DG-301).
 */
export function listedDocumentItems(
  session: ManagedSession | null,
  listing: Pick<FolderListing, "kind" | "publicationId" | "folderId">,
  draft: ManagedDocument | null,
  actions: FolderActions,
  known: readonly ManagedFolder[],
  surface: MenuSurface = "tree",
  watch: WatchState | null = null,
  audience: (folderId: string, documentId?: string) => boolean = () => false,
): DocumentMenuItem[] {
  const inPersonal = actions.personal === true;
  const permissions = documentPermissions(
    session,
    draft ?? {
      kind: listing.kind,
      publicationId: listing.publicationId,
      lineage: null,
      publishedAs: null,
    },
    draft ? "head" : "published",
    inPersonal,
    publishesInPlace({
      approves: draft !== null && approvesOwnProposal(session, draft, known),
      inPublic: inPublicTree(listing.folderId, known),
      inPersonal,
      readByOthers:
        inPersonal &&
        audience(listing.folderId, draft === null ? undefined : draft.id),
    }),
  );
  return documentMenuItems(actions, surface, {
    kind: listing.kind,
    draft: draft !== null,
    permissions,
    watch,
    suggest: readerSuggests(listing, draft !== null, permissions.copy, known),
  });
}

function menuItemsFor(
  actions: FolderActions,
  owned: boolean,
  folder: ManagedFolder,
): FolderMenuItem[] {
  return folderMenuItems(
    actions,
    owned,
    mayBePersonalRoot(folder),
    folder.slot !== undefined,
    "tree",
    folder,
  );
}

/**
 * DG-153 (owner 2026-10-17): a sidebar tree row's menus start with Show in Explorer, which opens
 * the explorer on the row's folder (a document's: its folder, the document selected). `shown`
 * runs after (the phone closes its sidebar sheet). Inside the explorer its tree's menus have no
 * such entry: the browser beside it already shows the folder a click on its name chooses.
 */
export function showInExplorerEntry(
  folderId: string,
  documentId?: string,
  shown?: () => void,
): MenuEntry {
  return {
    id: "show-in-explorer",
    label: NAV_LABELS.showInExplorer,
    Icon: FolderOpen,
    dialog: false,
    run: () => {
      explorerActions.open(folderId);
      if (documentId) explorerActions.select(documentId);
      shown?.();
    },
  };
}

/** A sidebar tree row's Show in Explorer, or none inside the explorer (`showInExplorerEntry`). */
function useShowInExplorer(
  folderId: string | undefined,
  documentId?: string,
): MenuEntry | null {
  const inExplorer = useExplorer((s) => s.open);
  const { isMobile, setOpenMobile } = useSidebar();
  if (inExplorer || !folderId) return null;
  return showInExplorerEntry(
    folderId,
    documentId,
    isMobile ? () => setOpenMobile(false) : undefined,
  );
}

/**
 * A sidebar folder's menu entries, the "…" and the right-click menu alike: Show in Explorer
 * (`show`), then the actions offered for it in the folder-actions order (`FOLDER_ACTIONS`).
 */
export function sidebarFolderEntries(
  folder: ManagedFolder,
  actions: FolderActions,
  owned: boolean,
  show: MenuEntry | null,
  known: readonly ManagedFolder[],
): MenuEntry[] {
  return [
    ...(show ? [show] : []),
    ...folderSurfaceEntries(
      "sidebar",
      folder,
      actions,
      menuItemsFor(actions, owned, folder),
      known,
    ),
  ];
}

/** A folder's "…" menu: Show in Explorer (`show`), then the actions offered for it. */
function FolderMenu({
  folder,
  actions,
  label,
  owned,
  show = null,
  extra = [],
}: {
  folder: ManagedFolder;
  actions: FolderActions;
  label: string;
  owned: boolean;
  show?: MenuEntry | null;
  /** DG-300: a Shared item's own entries after its usual ones. */
  extra?: readonly DrawnMenuEntry[];
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  const known = useKnownFolders();
  const entries: DrawnMenuEntry[] = [
    ...sidebarFolderEntries(folder, actions, owned, show, known),
    ...extra,
  ];
  if (entries.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={label}
          data-menu-items={entries.map((entry) => entry.id).join(" ")}
          // Whose menu it is: a dialog it opened hands focus back here even after a sharing
          // change has drawn the row again elsewhere in the tree (`restoreMenuFocus`).
          data-folder-menu={folder.id}
          className={cn(MENU_BUTTON, "top-1")}
        >
          <MoreHorizontal aria-hidden="true" className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!opened.current) return;
          opened.current = false;
          event.preventDefault();
        }}
      >
        {/* Every item but Import file opens a dialog: it keeps focus, and this button gets it
            back afterwards. The file picker is not a dialog: focus goes back as usual. */}
        <MenuEntryItems
          as="dropdown"
          entries={entries}
          trigger={() => trigger.current}
          onDialog={() => {
            opened.current = true;
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * DG-153: a tree row's right-click menu (also Shift+F10 and the context-menu key on the row's
 * focused name), with the same entries as its "…" menu. Focus goes back to the row's name after
 * a dialog. Without entries the row keeps the browser's own menu.
 */
export function RowContextMenu({
  entries,
  onOpen,
  children,
}: {
  entries: readonly DrawnMenuEntry[];
  /**
   * Runs before the menu opens; a promise holds the menu until it settles (DG-210: a document
   * row's Watch state, so the first open lists Watch and Mute).
   */
  onOpen?: BeforeOpen;
  children: ReactNode;
}) {
  const row = useRef<HTMLElement | null>(null);
  const opened = useRef(false);
  const held = useHeldContextMenu();
  if (entries.length === 0) return <>{children}</>;
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        // What the right-click menu lists, as a "…" button's `data-menu-items` does.
        data-context-menu-items={entries.map((entry) => entry.id).join(" ")}
        onKeyDown={openMenuFromKeys}
        onPointerDown={(event) => {
          // A long press opens the menu without a contextmenu event: the read starts here.
          if (event.pointerType !== "mouse") void onOpen?.();
        }}
        onContextMenu={(event) => {
          // Focus returns to the row's name (its button or link), else the row.
          const target =
            event.target instanceof HTMLElement ? event.target : null;
          row.current =
            target?.closest<HTMLElement>("button, a") ??
            (event.currentTarget instanceof HTMLElement
              ? event.currentTarget
              : null);
          if (onOpen) held(event, onOpen);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(event) => {
          if (!opened.current) return;
          opened.current = false;
          event.preventDefault();
        }}
      >
        <MenuEntryItems
          as="context"
          entries={entries}
          trigger={() => row.current}
          onDialog={() => {
            opened.current = true;
          }}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A document row's "…" menu: it waits for `onOpen` before it opens (DG-210). */
export function RowActionsMenu({
  onOpen,
  children,
}: {
  onOpen: BeforeOpen;
  children: ReactNode;
}) {
  const held = useHeldDropdown(onOpen);
  return (
    <DropdownMenu open={held.open} onOpenChange={held.onOpenChange}>
      {children}
    </DropdownMenu>
  );
}

/**
 * A folder's library kind, from its nearest fixed folder (never its name): the "New…" item
 * and the empty text say what a new document there becomes. Only Public/Templates has one
 * (DG-298: components are a kind, not a folder).
 */
export function libraryText(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
): { newLabel?: string; empty: string } {
  return libraryRoleOf(folder.id, known) === "template"
    ? { newLabel: NAV_LABELS.newTemplate, empty: NAV_LABELS.noTemplates }
    : { empty: NAV_LABELS.emptyFolder };
}

/** A document row's icon: the shared page icon, or a kind's own (a Document). */
function ListIcon({ kind }: { kind: DocumentKind }) {
  const Icon = kindListIcon(kind);
  return <Icon aria-hidden="true" />;
}

/**
 * DG-153 — a click on a folder's name in the tree: it expands the folder and shows it in the
 * explorer (opening the explorer when it is closed; inside it, the browser moves to the
 * folder). Returns whether the phone's sidebar sheet should close: it covers the explorer the
 * click just opened.
 */
export function folderNameClick(
  folderId: string,
  { inExplorer, isMobile }: { inExplorer: boolean; isMobile: boolean },
): boolean {
  managedNavActions.toggle(folderId, true);
  if (inExplorer) {
    explorerActions.setFolder(folderId);
    return false;
  }
  explorerActions.open(folderId);
  return isMobile;
}

/** DG-157: the chevron of a row that expands in the sidebar's Media key space. */
function MediaChevron({ keyName, name }: { keyName: string; name: string }) {
  const open = useMediaExpanded(keyName);
  return (
    <CollapsibleTrigger asChild>
      <button
        type="button"
        aria-label={open ? NAV_LABELS.collapse(name) : NAV_LABELS.expand(name)}
        data-media-toggle={keyName}
        className="absolute start-0.5 top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-sidebar-foreground hover:bg-sidebar-accent focus-ring-inset group-data-[collapsible=icon]:hidden"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 transition-transform duration-fast ease-standard motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      </button>
    </CollapsibleTrigger>
  );
}

function useMediaExpanded(key: string): boolean {
  return useSyncExternalStore(
    sidebarMediaStore.subscribe,
    () => sidebarMediaStore.get().expanded.has(key),
    () => false,
  );
}

/**
 * DG-157: a Markdown document's row expands to its Media. The listing is read only once the row
 * is open (the content below is not mounted while it is closed).
 */
function DocumentMedia({
  documentId,
  children,
}: {
  documentId: string;
  children: ReactNode;
}) {
  const key = mediaDocKey(documentId);
  const open = useMediaExpanded(key);
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => sidebarMediaActions.toggle(key, next)}
    >
      {children}
      <CollapsibleContent>
        <DocumentMediaTree documentId={documentId} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function DocumentMediaTree({ documentId }: { documentId: string }) {
  const state = useDocumentMedia(documentId);
  const expanded = useSyncExternalStore(
    sidebarMediaStore.subscribe,
    () => sidebarMediaStore.get().expanded,
    () => sidebarMediaStore.get().expanded,
  );
  useEffect(() => {
    void mediaActions.load(documentId);
  }, [documentId]);
  const row = mediaRow(documentId, state.listing, expanded);
  return (
    <SidebarMenuSub className="me-0 pe-0">
      <MediaNode row={row} documentId={documentId} state={state} />
      {/* DG-165: the document's Blocks, beside its Media. */}
      <DocumentBlocksNode documentId={documentId} />
    </SidebarMenuSub>
  );
}

/**
 * DG-157 — a click on a Media row: like a folder's name it expands the row and shows it in the
 * explorer. Returns whether the phone's sidebar sheet should close.
 */
export function mediaRowClick(
  row: MediaRow,
  { inExplorer, isMobile }: { inExplorer: boolean; isMobile: boolean },
): boolean {
  if (row.kind !== "picture") sidebarMediaActions.toggle(row.key, true);
  explorerActions.openMedia(...mediaOpenArgs(row));
  return !inExplorer && isMobile;
}

function MediaNode({
  row,
  documentId,
  state,
}: {
  row: MediaRow;
  documentId: string;
  state: ReturnType<typeof useDocumentMedia>;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  const inExplorer = useExplorer((s) => s.open);
  const expandable = row.kind !== "picture";
  const Icon = row.kind === "picture" ? ImageIcon : Folder;
  const button = (
    <SidebarMenuSubButton
      asChild
      data-media-row={row.kind}
      className={cn("w-full text-start", expandable && "ps-7")}
      onKeyDown={
        expandable
          ? (event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
                return;
              event.preventDefault();
              sidebarMediaActions.toggle(row.key, event.key === "ArrowRight");
            }
          : undefined
      }
      onClick={() => {
        if (mediaRowClick(row, { inExplorer, isMobile })) setOpenMobile(false);
      }}
    >
      <button type="button">
        <Icon aria-hidden="true" />
        <span className="truncate" title={row.name}>
          {row.name}
        </span>
      </button>
    </SidebarMenuSubButton>
  );
  if (!expandable) return <SidebarMenuSubItem>{button}</SidebarMenuSubItem>;
  const placeholder = row.kind === "media" ? mediaPlaceholder(state) : null;
  return (
    <SidebarMenuSubItem>
      <Collapsible
        open={row.open}
        onOpenChange={(next) => sidebarMediaActions.toggle(row.key, next)}
      >
        <div className="group/tree-row relative">
          <MediaChevron keyName={row.key} name={row.name} />
          {button}
        </div>
        <CollapsibleContent>
          <SidebarMenuSub className="me-0 pe-0">
            {row.children.map((child) => (
              <MediaNode
                key={child.key}
                row={child}
                documentId={documentId}
                state={state}
              />
            ))}
            {placeholder === "loading" ? (
              <SidebarMenuSubItem>
                <span
                  role="status"
                  className="px-2 py-1 text-meta text-muted-foreground"
                >
                  {NAV_LABELS.loading}
                </span>
              </SidebarMenuSubItem>
            ) : placeholder === "error" ? (
              <SidebarMenuSubItem>
                <StatusRow
                  message={state.error}
                  onRetry={() =>
                    void mediaActions.load(documentId, { force: true })
                  }
                />
              </SidebarMenuSubItem>
            ) : placeholder === "empty" ? (
              <SidebarMenuSubItem>
                <span className="px-2 py-1 text-meta text-muted-foreground">
                  {NAV_LABELS.mediaEmpty}
                </span>
              </SidebarMenuSubItem>
            ) : null}
          </SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuSubItem>
  );
}

function FolderNode({
  folder,
  actions,
  top = false,
  shared = false,
  sharedEntries = [],
}: {
  folder: ManagedFolder;
  actions: FolderActions;
  top?: boolean;
  /** A Shared-area top folder: label it with its Personal owner when known. */
  shared?: boolean;
  /**
   * DG-300: a Shared with me item's own entries ("Move in Shared with me…"); the row then also
   * drags onto the person's own Shared folders, the group and the Shared with me row.
   */
  sharedEntries?: readonly DrawnMenuEntry[];
}) {
  const session = useManagedSession();
  const known = useKnownFolders();
  // DG-315 (owner 2026-11-05): a project or product is one item. Its row opens its page, keeps
  // its menus and takes no drop; what it holds is never listed. A product shows only its
  // sub-products beneath it, so the chevron shows only on a product that has some.
  const profiled = isProfileFolder(folder);
  const oneItem = profiled && navChildFolders(folder, known).length === 0;
  const expanded = useManagedNav((s) => s.expanded.has(folder.id));
  const open = expanded && !oneItem;
  const Item = top ? SidebarMenuItem : SidebarMenuSubItem;
  const RowButton = top ? SidebarMenuButton : SidebarMenuSubButton;
  const own = actions.within ? actions.within(folder, known) : actions;
  const owned = own.owns ? own.owns(folder) : ownsFolder(session, folder);
  const fixed = folder.slot !== undefined;
  const { newLabel, empty } = libraryText(folder, known);
  const menuActions = newLabel ? { ...own, newLabel } : own;
  const menuItems = menuItemsFor(menuActions, owned, folder);
  const hasMenu = menuItems.length > 0 || sharedEntries.length > 0;
  const arranged = sharedEntries.length > 0;
  const folderDrop = useFolderDrop(folder, own);
  const dropping = !profiled && folderDrop.dropping;
  const dropProps = profiled ? {} : folderDrop.dropProps;
  const draggable = Boolean(
    own.move && owned && !fixed && !mayBePersonalRoot(folder),
  );
  // Public/Catalog holds the release catalog's vendor tree (its entries become documents in
  // phase D); it has no empty text of its own.
  const catalog = folder.slot === "catalog-root";
  const { name, from } = shared
    ? sharedFolderLabel(folder)
    : { name: folder.name, from: null };
  // Issue #26 (owner 2026-11-06): a colleague's shared folder is one line; its owner shows as an
  // avatar at the row's end, with their card on hover or focus. Where it lives stays in the
  // row's accessible name and its tooltip.
  const owner = shared ? sharedFolderOwner(folder) : null;
  // DG-153: in the explorer's tree (only one tree is mounted at a time), the browser's current
  // folder is marked and kept in view.
  const { isMobile, setOpenMobile } = useSidebar();
  const inExplorer = useExplorer((s) => s.open);
  const inExplorerHere = useExplorer(
    (s) => s.open && s.folderId === folder.id && !s.catalogPath,
  );
  // DG-261: the Projects row is current while its board is open; DG-315: a project's or
  // product's row while its page is.
  const route = useRoute();
  const page = profilePageOf(folder);
  const current =
    inExplorerHere ||
    (!inExplorer &&
      route.kind === "managed" &&
      ((folder.slot === "public-projects" && route.view === "projects") ||
        (page !== null && route.view === "document" && route.id === page)));
  const nameRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current) nameRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [current]);
  const FolderIcon = navFolderIcon(folder);
  // DG-508: in Personal the shared folder carries the shared mark, and the lock goes ("restricted"
  // there says nothing: the Personal root itself is restricted); Shared and Public keep the lock.
  const inPersonal = own.personal === true;
  const mark = inPersonal ? sharedMark(folder.sharing) : null;
  // Show in Explorer shows a project or a product without sub-products selected in its folder
  // (one item, DG-315).
  const show = useShowInExplorer(
    oneItem ? (folder.parentId ?? folder.id) : folder.id,
    oneItem && folder.parentId ? folder.id : undefined,
  );
  return (
    <Item>
      <Collapsible
        open={open}
        onOpenChange={(next) => managedNavActions.toggle(folder.id, next)}
      >
        <RowContextMenu
          entries={[
            ...sidebarFolderEntries(folder, menuActions, owned, show, known),
            ...sharedEntries,
          ]}
        >
          <div className="group/tree-row relative" {...dropProps}>
            {/* DG-153: the chevron only expands and collapses; the name opens the folder in the
              explorer (and expands it). A project has none, a product one only for its
              sub-products (DG-315). */}
            {oneItem ? null : (
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  aria-label={
                    open
                      ? NAV_LABELS.collapse(sharedFolderText({ name, from }))
                      : NAV_LABELS.expand(sharedFolderText({ name, from }))
                  }
                  data-managed-folder-toggle={folder.id}
                  className="absolute start-0.5 top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-sidebar-foreground hover:bg-sidebar-accent focus-ring-inset group-data-[collapsible=icon]:hidden"
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      "size-4 shrink-0 transition-transform duration-fast ease-standard motion-reduce:transition-none",
                      open && "rotate-90",
                    )}
                  />
                </button>
              </CollapsibleTrigger>
            )}
            {/* `asChild` with a real button: a sub-row otherwise renders a link without an
              address, which has no button role and takes no Tab focus. */}
            <RowButton
              asChild
              isActive={current}
              data-managed-folder={folder.id}
              draggable={draggable || arranged ? true : undefined}
              // DG-300: what a drag of this row moves: the folder itself, or only its place in
              // the person's own Shared with me tree.
              data-drag-scope={
                draggable ? "folder" : arranged ? "shared-with-me" : undefined
              }
              onDragStart={(event) => {
                if (arranged)
                  startSharedDrag(event, { kind: "item", id: folder.id });
                if (!draggable) return;
                startDrag(event.dataTransfer, {
                  kind: "folder",
                  id: folder.id,
                  name: folder.name,
                  currentFolderId: folder.parentId,
                  movable: true,
                });
              }}
              onDragEnd={() => {
                setDragging(null);
                endSharedDrag();
              }}
              className={cn(
                "w-full ps-7 text-start",
                // The "…" button and the owner's avatar sit over the row's end.
                markPadding(hasMenu, Boolean(owner), mark),
                dropping && DROP_HIGHLIGHT,
              )}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
                  return;
                if (oneItem) return;
                event.preventDefault();
                managedNavActions.toggle(folder.id, event.key === "ArrowRight");
              }}
              onClick={() => {
                // DG-260, DG-256: a project or product folder's name opens its page (the
                // project page, the product page). A product's chevron shows only its
                // sub-products; a project has none (DG-315).
                if (page) {
                  if (inExplorer) explorerActions.close();
                  navigate({ kind: "managed", view: "document", id: page });
                  if (isMobile) setOpenMobile(false);
                  return;
                }
                // DG-261: the Projects section root opens the board; the chevron still shows
                // its project folders, and Show in Explorer lists them.
                if (folder.slot === "public-projects") {
                  if (inExplorer) explorerActions.close();
                  navigate({ kind: "managed", view: "projects" });
                  if (isMobile) setOpenMobile(false);
                  return;
                }
                if (folderNameClick(folder.id, { inExplorer, isMobile }))
                  setOpenMobile(false);
              }}
            >
              <button
                ref={nameRef}
                type="button"
                aria-current={current ? "true" : undefined}
                data-profile-kind={folder.profile?.kind}
              >
                {/* A profile's own mark; DG-260 Public/Projects, DG-256 Public/Products and
                  every other folder by `navFolderIcon` (shared with the reference picker). */}
                {folder.profile ? (
                  <ProfileGlyph
                    profile={{
                      ...folder.profile,
                      catalog: folder.product?.catalog ?? null,
                    }}
                  />
                ) : FolderIcon ? (
                  <FolderIcon aria-hidden="true" />
                ) : null}
                <span
                  className="truncate"
                  title={sharedFolderText({ name, from })}
                >
                  {name}
                </span>
                {from ? <span className="sr-only"> ({from})</span> : null}
                {folder.accessMode === "restricted" && !inPersonal ? (
                  <Lock
                    aria-label={NAV_LABELS.restricted}
                    className="ms-auto size-3.5 shrink-0"
                  />
                ) : null}
              </button>
            </RowButton>
            {owner ? (
              // Owner rule 2026-10-27: a person shows with their avatar. Outside the row's
              // button, so the row still opens, drags and takes its menus as before; before the
              // "…" button, which keeps its place at the end.
              <PersonCardAvatar
                person={owner}
                label={NAV_LABELS.ownerCard(owner.name)}
                detail={
                  isColleaguePersonalRoot(folder)
                    ? NAV_LABELS.ownerCardPersonal
                    : NAV_LABELS.ownerCardFolder
                }
                className={cn(
                  "absolute top-1 group-data-[collapsible=icon]:hidden",
                  hasMenu ? "end-7" : "end-1",
                )}
              />
            ) : null}
            {mark ? (
              <SharedMark
                mark={mark}
                onOpen={() => openAction(folderRequests.access(folder))}
                className={cn(
                  "absolute top-1 group-data-[collapsible=icon]:hidden",
                  hasMenu ? "end-7" : "end-1",
                )}
              />
            ) : null}
            <FolderMenu
              folder={folder}
              actions={menuActions}
              label={NAV_LABELS.folderActions(name)}
              owned={owned}
              show={show}
              extra={sharedEntries}
            />
          </div>
        </RowContextMenu>
        {oneItem ? null : (
          <CollapsibleContent>
            {catalog ? <ManagedCatalogTree folderId={folder.id} /> : null}
            <SidebarMenuSub
              className={cn("me-0 pe-0", catalog && "empty:hidden")}
            >
              <FolderContents
                folder={folder}
                actions={own}
                empty={catalog || profiled ? null : empty}
              />
            </SidebarMenuSub>
          </CollapsibleContent>
        )}
      </Collapsible>
    </Item>
  );
}

/**
 * A folder's subfolders (the fixed ones first) and diagrams. `top`: rendered directly in an
 * area's menu. `empty`: what an empty folder says (`null`: nothing).
 */
function FolderContents({
  folder,
  actions,
  top = false,
  empty = NAV_LABELS.emptyFolder,
}: {
  folder: ManagedFolder;
  actions: FolderActions;
  top?: boolean;
  empty?: string | null;
}) {
  const known = useKnownFolders();
  const docs = useManagedNav((s) => s.documents[folder.id]);
  // DG-315: a product lists only its sub-products, never its documents or pictures.
  const listed = navFolderDocuments(folder, docs?.items ?? []);
  const route = useRoute();
  const { isMobile, setOpenMobile } = useSidebar();
  const children = navChildFolders(folder, known);
  const Item = top ? SidebarMenuItem : SidebarMenuSubItem;
  const RowButton = top ? SidebarMenuButton : SidebarMenuSubButton;
  const session = useManagedSession();
  const inExplorer = useExplorer((s) => s.open);
  const watches = useDocumentWatchStates();
  const audience = useFolderAudience();
  const featuredIds = useHomeFeaturedIds(session);
  return (
    <>
      {children.map((child) => (
        <FolderNode key={child.id} folder={child} actions={actions} top={top} />
      ))}
      {listed.map((doc) => {
        const active =
          route.kind === "doc" && route.path === managedPath(doc.id);
        // A library entry is a published document the person reads but may not author: it
        // opens, and offers no authoring action (access, rename, move, delete).
        const draft = isDraftListing(doc) ? doc : null;
        // DG-537: any row can be dragged onto a whiteboard, which only places it; a folder takes
        // the rows this person may move, never a colleague's draft they only read
        // (`canEdit: false`). A phone has no such drag.
        const movable = Boolean(
          actions.moveDocument && draft && draft.canEdit !== false,
        );
        const draggable = movable || !isMobile;
        // DG-315: the row offers what the explorer, the Home cards and the File menu offer.
        const docItems = listedDocumentItems(
          session,
          doc,
          draft,
          actions,
          known,
          "tree",
          watches[doc.id] ?? null,
          audience,
        );
        const menu = docItems.length > 0;
        // DG-210: either menu waits for the Watch state, so its first open lists Watch and Mute;
        // DG-315: and for the item's own grants, so it offers Publish… where shared on its own.
        const readWatch = () =>
          bothBeforeOpen(
            documentWatchBeforeOpen(doc.id),
            documentAudienceBeforeOpen(draft),
          );
        // DG-157: only a Markdown document (kind "doc") has Media; a library entry does not.
        const media = draft !== null && doc.kind === "doc";
        // DG-508: in Personal, an item shared on its own carries the mark ("+N" inside a shared
        // folder); the private-draft lock stays.
        const mark =
          actions.personal === true && draft ? sharedMark(draft.sharing) : null;
        // DG-153: a document with a menu offers Show in Explorer first (its folder, it selected).
        const entries = menu
          ? [
              ...(inExplorer
                ? []
                : [
                    showInExplorerEntry(
                      doc.folderId,
                      doc.id,
                      isMobile ? () => setOpenMobile(false) : undefined,
                    ),
                  ]),
              // Publish… for someone who may approve their own change, else Suggest changes….
              ...withProposeLabel(
                documentSurfaceEntries(
                  "tree-row",
                  doc,
                  draft,
                  actions,
                  docItems,
                  homeMenuHandlers(),
                  watches[doc.id] ?? null,
                  featurable(session, doc, known) ? featuredIds : undefined,
                ),
                draft !== null && approvesOwnProposal(session, draft, known),
              ),
            ]
          : [];
        const row = (
          <RowContextMenu entries={entries} onOpen={readWatch}>
            <div className="group/tree-row relative">
              {media ? (
                <MediaChevron keyName={mediaDocKey(doc.id)} name={doc.title} />
              ) : null}
              <RowButton
                asChild
                isActive={active}
                className={cn(markPadding(menu, false, mark), media && "ps-7")}
              >
                <a
                  href={toHash({
                    kind: "managed",
                    view: "document",
                    id: doc.id,
                  })}
                  data-managed-document={doc.id}
                  aria-current={active ? "page" : undefined}
                  title={doc.title}
                  draggable={draggable || undefined}
                  onDragStart={(event) => {
                    if (!draggable) return;
                    startDrag(event.dataTransfer, {
                      kind: "document",
                      id: doc.id,
                      name: doc.title,
                      currentFolderId: doc.folderId,
                      documentKind: doc.kind,
                      ...(movable ? { movable } : {}),
                    });
                  }}
                  onDragEnd={() => setDragging(null)}
                  onClick={() => isMobile && setOpenMobile(false)}
                  onKeyDown={
                    media
                      ? (event) => {
                          if (
                            event.key !== "ArrowLeft" &&
                            event.key !== "ArrowRight"
                          )
                            return;
                          event.preventDefault();
                          sidebarMediaActions.toggle(
                            mediaDocKey(doc.id),
                            event.key === "ArrowRight",
                          );
                        }
                      : undefined
                  }
                >
                  <ListIcon kind={doc.kind} />
                  <span className="truncate">{doc.title}</span>
                  {draft?.visibility === "private" ? (
                    <Lock
                      aria-label={NAV_LABELS.privateDraft}
                      className="ms-auto size-3.5 shrink-0"
                    />
                  ) : null}
                </a>
              </RowButton>
              {mark && draft ? (
                <SharedMark
                  mark={mark}
                  onOpen={() => openAction(documentRequests.access(draft))}
                  className={cn(
                    "absolute group-data-[collapsible=icon]:hidden",
                    top ? "top-1" : "top-0.5",
                    menu ? "end-7" : "end-1",
                  )}
                />
              ) : null}
              {menu ? (
                <RowActionsMenu onOpen={readWatch}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={NAV_LABELS.documentActions(doc.title)}
                      data-menu-items={entries
                        .map((entry) => entry.id)
                        .join(" ")}
                      className={cn(MENU_BUTTON, top ? "top-1" : "top-0.5")}
                    >
                      <MoreHorizontal aria-hidden="true" className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {/* A row's menu takes no focus back after its dialog. */}
                    <MenuEntryItems
                      as="dropdown"
                      entries={entries}
                      trigger={() => null}
                    />
                  </DropdownMenuContent>
                </RowActionsMenu>
              ) : null}
            </div>
          </RowContextMenu>
        );
        return (
          <Item key={doc.id}>
            {media ? (
              <DocumentMedia documentId={doc.id}>{row}</DocumentMedia>
            ) : (
              row
            )}
          </Item>
        );
      })}
      {docs?.status === "loading" ? (
        <Item>
          <span
            role="status"
            className="px-2 py-1 text-meta text-muted-foreground"
          >
            {NAV_LABELS.loading}
          </span>
        </Item>
      ) : docs?.status === "error" ? (
        <Item>
          <StatusRow
            message={docs.error}
            onRetry={() => managedNavActions.retryDocuments(folder.id)}
          />
        </Item>
      ) : empty !== null &&
        docs?.status === "ready" &&
        listed.length === 0 &&
        children.length === 0 &&
        !hasMoreDocuments(docs) ? (
        <Item>
          <span className="px-2 py-1 text-meta text-muted-foreground">
            {empty}
          </span>
        </Item>
      ) : null}
      {docs?.status === "ready" && hasMoreDocuments(docs) ? (
        <Item>
          <RowButton asChild className="text-muted-foreground">
            <button
              type="button"
              onClick={() =>
                void managedNavActions.loadDocuments(folder.id, true)
              }
            >
              <span>{NAV_LABELS.moreDocuments}</span>
            </button>
          </RowButton>
        </Item>
      ) : null}
    </>
  );
}

function EmptyRow({ text }: { text: string }) {
  return (
    <SidebarMenuSubItem>
      <span className="px-2 py-1 text-meta text-muted-foreground">{text}</span>
    </SidebarMenuSubItem>
  );
}

function LoadingRow() {
  return (
    <SidebarMenuSubItem>
      <p role="status" className="px-2 py-1 text-meta text-muted-foreground">
        {NAV_LABELS.loading}
      </p>
    </SidebarMenuSubItem>
  );
}

/** Loads the next page of an area's top folders. */
function MoreFoldersRow({ onLoad }: { onLoad: () => void }) {
  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton asChild>
        <button
          type="button"
          className="text-muted-foreground"
          onClick={onLoad}
        >
          <span>{NAV_LABELS.moreFolders}</span>
        </button>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  );
}

/** DG-325: the Design area is the Explorer's last root; its sections are fixed links. */
type AreaId = NavAreaId | "design";

/** An area row's icon (`NAV_AREA_ICONS`, shared with the reference picker). */
function areaIcon(id: AreaId) {
  if (id === "design") return <Palette aria-hidden="true" />;
  const Icon = NAV_AREA_ICONS[id];
  return <Icon aria-hidden="true" />;
}

/**
 * DG-325: the Design root of the library tree. Its label opens the Overview; its rows open a
 * section. Everyone signed in reads the area, so every row is shown to everyone.
 */
function DesignBranch({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const route = useRoute();
  const { isMobile, setOpenMobile } = useSidebar();
  const here =
    route.kind === "managed" && route.view === "design" ? route : null;
  return (
    <CollectionBranch
      label={NAV_LABELS.design}
      icon={areaIcon("design")}
      labelId="managed-area-design"
      href={toHash({ kind: "managed", view: "design" })}
      active={here !== null && here.section === undefined}
      open={open}
      onToggle={onToggle}
      onNavigate={() => isMobile && setOpenMobile(false)}
    >
      <DesignNavigation open={open} />
    </CollectionBranch>
  );
}

/**
 * The three areas (DG-127): Personal, Shared with me and Public, each a
 * `CollectionBranch` row (so the collapsed icon rail shows them) whose label opens and closes it.
 * While the explorer's search has a query, the rows give way to its hits (hosted search is
 * client-side over what the sidebar has loaded; DG-192: the sidebar's own field opens the
 * palette instead).
 */
function ManagedLibrary({
  personal,
  personalArea,
  personalActions,
  shared,
  publicActions,
  actions,
}: {
  personal: ManagedNavState["personal"];
  personalArea: Extract<PersonalArea, { status: "ready" }> | null;
  personalActions: FolderActions;
  shared: ManagedNavState["shared"];
  publicActions: FolderActions;
  actions: FolderActions;
}) {
  const publicState = useManagedNav((s) => s.public);
  const catalogState = useManagedNav((s) => s.catalog);
  const documents = useManagedNav((s) => s.documents);
  const known = useKnownFolders();
  const { state: sidebarState, isMobile, setOpen } = useSidebar();
  const query = useSearchQuery();
  // DG-192: the sidebar's search opens the ⌘K palette and lists nothing here; only the
  // explorer's tree column (DG-153) still filters in place.
  const inExplorer = useExplorer((s) => s.open);
  const filtering = inExplorer && isFiltering(query);
  // DG-325: the Design root starts closed; its label still opens the Overview.
  const [collapsed, setCollapsed] = useState<ReadonlySet<AreaId>>(
    () => new Set<AreaId>(["design"]),
  );
  const route = useRoute();
  const designSection =
    route.kind === "managed" && route.view === "design"
      ? (route.section ?? "overview")
      : null;
  const designId =
    route.kind === "managed" && route.view === "design" ? route.id : undefined;
  useEffect(() => {
    if (designSection !== null)
      setCollapsed((previous) => {
        const next = new Set(previous);
        next.delete("design");
        return next;
      });
  }, [designSection, designId]);
  const personalRoot = personalArea?.root ?? null;
  const personalDrop = useFolderDrop(personalRoot, personalActions);
  const personalShow = useShowInExplorer(personalRoot?.id);
  // DG-300: the Shared with me row takes a Shared item or own folder dropped at the top.
  const sharedTopDrop = useSharedDrop("top");
  const sharedWritableNow = useSharedWritable();
  const sharedSession = useManagedSession();

  useEffect(() => {
    void managedNavActions.loadIndex();
  }, []);
  // Searching needs every folder's documents; load what is missing (bounded).
  useEffect(() => {
    if (!filtering) return;
    for (const folder of known.slice(0, 100))
      if (!managedNavStore.get().documents[folder.id])
        void managedNavActions.loadDocuments(folder.id, false, {
          background: true,
        });
  }, [filtering, known]);

  const catalog = useCatalog();
  // DG-482 (owner decision 2026-12-01): document results are the search window's answer, its
  // hits in its order; loaded titles stand in only while it is pending (or after a failure).
  const serverHits = useFilterHits(query, filtering) ?? undefined;
  const hits = useMemo(
    () =>
      filtering
        ? searchManaged(query, {
            folders: known,
            documents: allDocuments(documents),
            catalog: [...catalog.entries.values()],
            serverHits,
          })
        : [],
    [filtering, query, known, documents, catalog.entries, serverHits],
  );

  if (filtering) return <SearchResults hits={hits} query={query} />;

  const toggle = (id: AreaId, wanted: boolean) => {
    // On the collapsed icon rail an area's row opens the sidebar on that area.
    const open = (sidebarState === "collapsed" && !isMobile) || wanted;
    if (sidebarState === "collapsed" && !isMobile) setOpen(true);
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (open) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // The Personal row's own "New diagram…" and "Import file…" start at the Personal root.
  const personalRootOwn = personalRoot
    ? personalRootActions(personalActions, personalRoot, known)
    : null;
  const personalMenu =
    personalRoot && personalRootOwn ? (
      <FolderMenu
        folder={personalRoot}
        actions={personalRootOwn}
        label={NAV_LABELS.personalActions}
        owned
        show={personalShow}
      />
    ) : undefined;
  // DG-187 ([04]): right-click on the Personal row opens the very menu its "…" opens.
  const personalRowMenu =
    personalRoot && personalRootOwn
      ? (row: ReactNode) => (
          <RowContextMenu
            entries={sidebarFolderEntries(
              personalRoot,
              personalRootOwn,
              true,
              personalShow,
              known,
            )}
          >
            {row}
          </RowContextMenu>
        )
      : undefined;

  // Public folders are listed under Public, never again under Shared.
  const sharedTops = navSharedTops(shared.folders, known);
  const publicArea =
    publicState.area?.status === "ready" ? publicState.area : null;
  const catalogArea =
    catalogState.area?.status === "ready" ? catalogState.area : null;

  return (
    <SidebarMenu aria-label={NAV_LABELS.libraryNavigation}>
      <CollectionBranch
        label={NAV_AREA_LABELS.personal}
        icon={areaIcon("personal")}
        labelId="managed-area-personal"
        active={false}
        open={!collapsed.has("personal")}
        menu={personalMenu}
        rowMenu={personalRowMenu}
        drop={{
          dropping: personalDrop.dropping,
          props: personalDrop.dropProps,
        }}
        onToggle={(open) => toggle("personal", open)}
      >
        <SidebarMenuSub className="me-0 pe-0">
          {personalArea ? (
            <>
              <FolderContents
                folder={personalArea.root}
                actions={personalActions}
                empty={NAV_LABELS.personalEmpty}
              />
              {personalArea.cursor ? (
                <MoreFoldersRow
                  onLoad={() => void managedNavActions.loadMorePersonal()}
                />
              ) : null}
            </>
          ) : personal.status === "error" ? (
            <SidebarMenuSubItem>
              <StatusRow
                message={personal.error}
                onRetry={() => void managedNavActions.loadPersonal()}
              />
            </SidebarMenuSubItem>
          ) : (
            <SidebarMenuSubItem>
              <p
                data-slot="managed-personal-placeholder"
                className="px-2 py-1 text-meta text-muted-foreground"
              >
                {personal.status === "loading"
                  ? NAV_LABELS.loading
                  : NAV_LABELS.personalPlaceholder}
              </p>
            </SidebarMenuSubItem>
          )}
        </SidebarMenuSub>
      </CollectionBranch>
      <CollectionBranch
        label={NAV_AREA_LABELS.shared}
        icon={areaIcon("shared")}
        labelId="managed-area-shared"
        active={false}
        open={!collapsed.has("shared")}
        menu={<SharedAreaMenu />}
        drop={{
          dropping: sharedTopDrop.dropping,
          props: sharedTopDrop.dropProps,
        }}
        onToggle={(open) => toggle("shared", open)}
      >
        <SidebarMenuSub className="me-0 pe-0">
          {/* DG-300: the group, the person's own folders, then the loose items. */}
          <SharedWithMeTree
            tops={sharedTops}
            RowMenu={RowContextMenu}
            renderItem={(folder) => (
              <FolderNode
                key={folder.id}
                folder={folder}
                actions={actions}
                shared
                sharedEntries={sharedItemEntries(
                  folder,
                  // A server without the Personal endpoint lists the person's own Personal root
                  // here; it is not a Shared item and has no place to arrange.
                  sharedWritableNow &&
                    !(
                      ownsFolder(sharedSession, folder) &&
                      mayBePersonalRoot(folder)
                    ),
                )}
              />
            )}
          />
          {shared.status === "error" ? (
            <SidebarMenuSubItem>
              <StatusRow
                message={shared.error}
                onRetry={() =>
                  void managedNavActions.loadShared(Boolean(shared.cursor))
                }
              />
            </SidebarMenuSubItem>
          ) : shared.status === "loading" ? (
            <LoadingRow />
          ) : shared.status === "ready" &&
            sharedTops.length === 0 &&
            !shared.cursor ? (
            <EmptyRow text={NAV_LABELS.sharedEmpty} />
          ) : null}
          {shared.cursor && shared.status === "ready" ? (
            <MoreFoldersRow
              onLoad={() => void managedNavActions.loadShared(true)}
            />
          ) : null}
        </SidebarMenuSub>
      </CollectionBranch>
      <CollectionBranch
        label={NAV_AREA_LABELS.public}
        icon={areaIcon("public")}
        labelId="managed-area-public"
        active={false}
        open={!collapsed.has("public")}
        onToggle={(open) => toggle("public", open)}
      >
        <SidebarMenuSub className="me-0 pe-0">
          {publicArea ? (
            <>
              <FolderContents
                folder={publicArea.root}
                actions={publicActions}
                empty={null}
              />
              {publicArea.cursor ? (
                <MoreFoldersRow
                  onLoad={() => void managedNavActions.loadMorePublic()}
                />
              ) : null}
            </>
          ) : publicState.status === "error" ? (
            <SidebarMenuSubItem>
              <StatusRow
                message={publicState.error}
                onRetry={() => void managedNavActions.loadPublic()}
              />
            </SidebarMenuSubItem>
          ) : publicState.status === "ready" ? (
            <EmptyRow text={NAV_LABELS.publicEmpty} />
          ) : (
            <LoadingRow />
          )}
        </SidebarMenuSub>
      </CollectionBranch>
      <CollectionBranch
        label={NAV_AREA_LABELS.catalog}
        icon={areaIcon("catalog")}
        labelId="managed-area-catalog"
        active={false}
        open={!collapsed.has("catalog")}
        onToggle={(open) => toggle("catalog", open)}
      >
        {catalogArea ? (
          <ManagedCatalogTree folderId={catalogArea.root.id} />
        ) : null}
        <SidebarMenuSub className="me-0 pe-0 empty:hidden">
          {catalogArea ? (
            <>
              <FolderContents
                folder={catalogArea.root}
                actions={publicActions}
                empty={null}
              />
              {catalogArea.cursor ? (
                <MoreFoldersRow
                  onLoad={() => void managedNavActions.loadMoreCatalog()}
                />
              ) : null}
            </>
          ) : catalogState.status === "error" ? (
            <SidebarMenuSubItem>
              <StatusRow
                message={catalogState.error}
                onRetry={() => void managedNavActions.loadCatalog()}
              />
            </SidebarMenuSubItem>
          ) : catalogState.status === "ready" ? (
            <EmptyRow text={NAV_LABELS.catalogEmpty} />
          ) : (
            <LoadingRow />
          )}
        </SidebarMenuSub>
      </CollectionBranch>
      <DesignBranch
        open={!collapsed.has("design")}
        onToggle={(open) => toggle("design", open)}
      />
    </SidebarMenu>
  );
}

/** The sidebar search's hits: documents and catalog entries open, a folder expands in place. */
function SearchResults({ hits, query }: { hits: SearchHit[]; query: string }) {
  const { isMobile, setOpenMobile } = useSidebar();
  const inExplorer = useExplorer((s) => s.open);
  const done = () => {
    if (isMobile) setOpenMobile(false);
  };
  // DG-153: in the explorer a document hit whose folder is loaded opens that folder in the
  // browser with the document selected; any other hit opens as it does from the sidebar.
  const showInExplorer = (event: MouseEvent, hit: SearchHit): void => {
    if (!inExplorer || hit.kind !== "document" || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    const listed = allDocuments(managedNavStore.get().documents).find(
      (doc) => doc.id === hit.id,
    );
    if (!listed) return;
    event.preventDefault();
    searchActions.clear();
    explorerActions.setFolder(listed.folderId);
    explorerActions.select(listed.id);
  };
  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {hits.length === 0
          ? NAV_LABELS.noMatches(query)
          : NAV_LABELS.matchCount(hits.length)}
      </div>
      <SidebarMenu aria-label={NAV_LABELS.libraryNavigation}>
        {hits.length === 0 ? (
          <SidebarMenuItem>
            <div className="px-2 py-1.5 text-meta text-sidebar-muted-foreground">
              {NAV_LABELS.noMatches(query)}
            </div>
          </SidebarMenuItem>
        ) : null}
        {hits.map((hit) => (
          <SidebarMenuItem key={`${hit.kind}:${hit.id}`}>
            <SidebarMenuButton
              asChild
              className="h-auto py-1"
              data-search-hit={hit.kind}
            >
              {hit.kind === "folder" ? (
                <button
                  type="button"
                  onClick={() => {
                    searchActions.clear();
                    managedNavActions.toggle(hit.id, true);
                    if (inExplorer) explorerActions.setFolder(hit.id);
                  }}
                >
                  {hit.product ? (
                    <ProfileGlyph
                      profile={{ ...hit.product, kind: "product" }}
                    />
                  ) : (
                    <Folder aria-hidden="true" />
                  )}
                  <span className="truncate">{hit.label}</span>
                </button>
              ) : (
                <a
                  href={
                    hit.kind === "document"
                      ? toHash({
                          kind: "managed",
                          view: "document",
                          id: hit.id,
                        })
                      : toHash({
                          kind: "catalog",
                          vendor: hit.detail,
                          entry: hit.id,
                        })
                  }
                  onClick={(event) => {
                    showInExplorer(event, hit);
                    done();
                  }}
                >
                  {hit.product ? (
                    <ProfileGlyph
                      profile={{ ...hit.product, kind: "product" }}
                    />
                  ) : (
                    <ListIcon kind={hit.documentKind ?? "diagram"} />
                  )}
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">
                      <HighlightedText
                        text={hit.label}
                        ranges={hit.match?.titleRanges ?? []}
                      />
                    </span>
                    {(hit.match?.reasons ?? []).map((reason) => (
                      <MatchLine
                        key={`${reason.field}:${reason.text}`}
                        reason={reason}
                      />
                    ))}
                    {hit.detail ? (
                      <span className="truncate text-meta text-muted-foreground">
                        {hit.detail}
                      </span>
                    ) : null}
                  </span>
                </a>
              )}
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </>
  );
}
