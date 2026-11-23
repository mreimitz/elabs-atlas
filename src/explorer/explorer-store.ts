/**
 * DG-153 — the file explorer's view state (concept RS-11 §6.2, §9). State only: the explorer's
 * UI comes with its own task. Whether the explorer is open is never stored (a reload always
 * lands on the workspace), and the layout and panel sizes are a per-browser preference. The
 * current folder and the sort are kept per signed-in account (`managed/account-storage.ts`):
 * folder IDs belong to one tenant and person, so another account never reads them.
 */
import { forgetScrolls } from "./explorer-scroll";
import { useEffect, useSyncExternalStore } from "react";
import {
  onStorageAccount,
  readAccountValue,
  writeAccountValue,
} from "../managed/account-storage";
import { createStore } from "../state/create-store";
import type { DetailsTab } from "../managed/details-store";
import { mediaActions } from "../managed/media-store";
import type { MediaLocation } from "./explorer-media";
import type { BlocksLocation } from "./explorer-blocks";
import { blocksActions } from "../managed/blocks-store";
import {
  DEFAULT_EXPLORER_GROUP,
  DEFAULT_EXPLORER_SORT,
  headerSort,
  isExplorerGroup,
  isExplorerSort,
  type ExplorerGroup,
  type ExplorerSort,
  type ExplorerSortKey,
} from "./explorer-sort";

/** Tiles, rows, or Finder's columns (one per folder level). Stored values stay valid. */
export type ExplorerLayout = "grid" | "list" | "columns";

/** The detail panel: 20rem wide, at least 16rem. */
export const EXPLORER_DETAIL_DEFAULT = 320;
export const EXPLORER_DETAIL_MIN = 256;

export interface ExplorerState {
  /** The explorer covers the workspace. Never persisted. */
  open: boolean;
  /** The folder the browser shows (`null`: Personal's root). Kept per account. */
  folderId: string | null;
  layout: ExplorerLayout;
  /** The detail panel is hidden by the person. */
  detailHidden: boolean;
  detailWidth: number;
  /** The selected folder or document in the browser. Never persisted. */
  selection: string | null;
  /**
   * DG-154: a multi-selection (Mod-click, Shift-click, Mod+A) in the place `for` (an
   * `explorerPlace`), `selection` being its anchor. Read it through `selectedIds`: it applies
   * only in that place and while the anchor is one of its items. Never persisted.
   */
  multi: { for: string; ids: readonly string[] } | null;
  /**
   * DG-190: the Details panel's tab for the item `for` (History opens Versions, Used in opens
   * Used in). It applies only while that item stays selected; another selection shows Details.
   * Never persisted.
   */
  detailTab: { for: string; tab: DetailsTab } | null;
  /**
   * The catalog folder the browser shows inside the Public Catalog folder: a vendor ("generic"),
   * one of its folders ("generic/analytics") or a group root; `null` for the folder itself.
   * Never persisted; choosing any folder leaves it.
   */
  catalogPath: string | null;
  /**
   * DG-157: a document's Media shown in the browser (`null`: the library). `folderId` is the
   * Media folder (`null`: the Media top level). Never persisted; choosing a library folder
   * leaves it.
   */
  media: MediaLocation | null;
  /**
   * DG-165: a document's Blocks shown in the browser (`null`: not shown). Never persisted;
   * choosing a library folder leaves it, as it does Media.
   */
  blocks: BlocksLocation | null;
  /**
   * DG-300: the person's Shared with me shown in the browser (`null`: the library). `folderId` is
   * the level: `null` the top, `"everyone"` the group, else one of their own Shared folders.
   * Never persisted; choosing a library folder leaves it.
   */
  shared: { folderId: string | null } | null;
  /** The order of every layout (the list's headers and the Sort menu). Kept per account. */
  sort: ExplorerSort;
  /** DG-154: the headed sections of every layout (`none`: one run of items). Kept per account. */
  group: ExplorerGroup;
  /**
   * DG-319: the tag the browser shows items with, in the place it was chosen (`for`, an
   * `explorerPlace`): anywhere else no filter applies. Never persisted.
   */
  tagFilter: { for: string; tag: string } | null;
}

/**
 * DG-319: where the browser is, as one key: the library folder, the catalog folder in it, a
 * document's Media folder or a Shared with me level. A tag filter belongs to one place.
 */
export function explorerPlace(
  state: Pick<ExplorerState, "catalogPath" | "media" | "shared"> &
    Partial<Pick<ExplorerState, "blocks">>,
  folderId: string,
): string {
  if (state.blocks) return `blocks:${state.blocks.documentId}`;
  if (state.media)
    return `media:${state.media.documentId}:${state.media.folderId ?? ""}`;
  if (state.shared) return `shared:${state.shared.folderId ?? ""}`;
  return `folder:${folderId}:${state.catalogPath ?? ""}`;
}

/** The place a multi-selection belongs to: where the browser is now. */
function currentPlace(state: ExplorerState): string {
  return explorerPlace(state, state.folderId ?? "");
}

/**
 * DG-154: the items of the multi-selection, when there is one (two or more items, in the place
 * the browser shows, the anchor among them); `null` otherwise, when `selection` alone counts.
 */
export function selectedIds(state: ExplorerState): readonly string[] | null {
  const { multi, selection } = state;
  if (!multi || multi.ids.length < 2 || selection === null) return null;
  if (multi.for !== currentPlace(state) || !multi.ids.includes(selection))
    return null;
  return multi.ids;
}

/** Whether `id` is selected: one of the multi-selection, else the one selected item. */
export function isSelected(state: ExplorerState, id: string): boolean {
  const ids = selectedIds(state);
  return ids ? ids.includes(id) : state.selection === id;
}

/** Why the explorer last closed: a route change (a link, a tab, Back) or the person (Close, the shortcut, the sidebar's sash). */
export type ExplorerCloseReason = "route" | "person";

let closeReason: ExplorerCloseReason = "person";

/** Why the explorer last closed; read as it unmounts, to decide where focus goes. */
export function explorerCloseReason(): ExplorerCloseReason {
  return closeReason;
}

const LAYOUT_KEY = "atlas.explorer.layout.v1";
const PANELS_KEY = "atlas.explorer.panels.v1";
/** The account storage name (`atlas.managed.explorer.folder.v1:<tenant>:<subject>`). */
export const EXPLORER_FOLDER_STORAGE_NAME = "explorer.folder";
/** The account storage name of the sort (`atlas.managed.explorer.sort.v1:<tenant>:<subject>`). */
export const EXPLORER_SORT_STORAGE_NAME = "explorer.sort";
/** DG-154: the grouping's (`atlas.managed.explorer.group.v1:<tenant>:<subject>`). */
export const EXPLORER_GROUP_STORAGE_NAME = "explorer.group";

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the layout is a convenience.
  }
}

export const isExplorerLayout = (value: unknown): value is ExplorerLayout =>
  value === "grid" || value === "list" || value === "columns";
const isFolderId = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && value.length > 0);

const panelWidth = (value: unknown, least: number, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(least, Math.round(value))
    : fallback;

interface Panels {
  detailWidth: number;
  detailHidden: boolean;
}

function readPanels(): Panels {
  const stored = readJson(PANELS_KEY);
  const record =
    stored !== null && typeof stored === "object" && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  return {
    detailWidth: panelWidth(
      record.detailWidth,
      EXPLORER_DETAIL_MIN,
      EXPLORER_DETAIL_DEFAULT,
    ),
    detailHidden: record.detailHidden === true,
  };
}

function readLayout(): ExplorerLayout {
  const stored = readJson(LAYOUT_KEY);
  return isExplorerLayout(stored) ? stored : "grid";
}

const readFolder = (): string | null =>
  readAccountValue(EXPLORER_FOLDER_STORAGE_NAME, isFolderId, null);
const readSort = (): ExplorerSort =>
  readAccountValue(
    EXPLORER_SORT_STORAGE_NAME,
    isExplorerSort,
    DEFAULT_EXPLORER_SORT,
  );
const readGroup = (): ExplorerGroup =>
  readAccountValue(
    EXPLORER_GROUP_STORAGE_NAME,
    isExplorerGroup,
    DEFAULT_EXPLORER_GROUP,
  );

export const explorerStore = createStore<ExplorerState>({
  open: false,
  folderId: readFolder(),
  layout: readLayout(),
  selection: null,
  multi: null,
  detailTab: null,
  catalogPath: null,
  media: null,
  blocks: null,
  shared: null,
  sort: readSort(),
  group: readGroup(),
  tagFilter: null,
  ...readPanels(),
});

// Another account signed in (or none): its own folder, sort and grouping, never the previous one's.
onStorageAccount(() => {
  forgetScrolls();
  explorerStore.set({
    folderId: readFolder(),
    selection: null,
    multi: null,
    catalogPath: null,
    media: null,
    blocks: null,
    shared: null,
    sort: readSort(),
    group: readGroup(),
  });
});

/** The page (`location.hash`) the explorer last opened on, read as it opens. */
let openedOn: string | null = null;
let wasOpen = false;
explorerStore.subscribe(() => {
  const { open } = explorerStore.get();
  if (open && !wasOpen)
    openedOn =
      typeof window === "undefined" ? null : (window.location?.hash ?? null);
  wasOpen = open;
});

/**
 * An Escape closed the Details panel for now (DG-190): the panel comes back with the next item
 * selected or the next time the explorer opens, as the person's stored choice has it open.
 */
let detailDismissed = false;
const undismissDetails = (): Partial<ExplorerState> => {
  if (!detailDismissed) return {};
  detailDismissed = false;
  return { detailHidden: false };
};

function persistPanels(): void {
  const { detailWidth, detailHidden } = explorerStore.get();
  // An Escape's closing is for now only: the stored choice is what it was before.
  writeJson(PANELS_KEY, {
    detailWidth,
    detailHidden: detailHidden && !detailDismissed,
  });
}

export const explorerActions = {
  /** Open the explorer, on `folderId` when given, else on the folder it was last on. */
  open(folderId?: string) {
    if (folderId !== undefined) {
      writeAccountValue(EXPLORER_FOLDER_STORAGE_NAME, folderId);
      explorerStore.set({
        open: true,
        folderId,
        selection: null,
        catalogPath: null,
        media: null,
        blocks: null,
        shared: null,
        ...undismissDetails(),
      });
      return;
    }
    if (!explorerStore.get().open)
      explorerStore.set({ open: true, ...undismissDetails() });
  },
  /** Close it; `"route"` when the page changed under it (focus then goes to that page). */
  close(reason: ExplorerCloseReason = "person") {
    if (!explorerStore.get().open) return;
    closeReason = reason;
    explorerStore.set({ open: false });
  },
  /**
   * The page changed to `hash` (a tab, a link, Back): close, unless the explorer opened on that
   * page already. The change was then only heard after it opened (a tab chosen a moment before
   * ⌘⇧E), and is no move away from it.
   */
  routeChanged(hash: string) {
    if (hash === openedOn) return;
    explorerActions.close("route");
  },
  toggle() {
    if (explorerStore.get().open) explorerActions.close();
    else explorerActions.open();
  },
  /** Enter a folder (leaving a catalog folder shown in it); the choice is kept for this account. */
  setFolder(folderId: string) {
    const state = explorerStore.get();
    if (
      state.folderId === folderId &&
      state.catalogPath === null &&
      state.media === null &&
      state.blocks === null &&
      state.shared === null
    )
      return;
    if (state.folderId !== folderId)
      writeAccountValue(EXPLORER_FOLDER_STORAGE_NAME, folderId);
    explorerStore.set({
      folderId,
      selection: null,
      catalogPath: null,
      media: null,
      blocks: null,
      shared: null,
    });
  },
  /**
   * DG-300: show the person's Shared with me at `folderId` (`null`: its top; `"everyone"`: the
   * group; else one of their own Shared folders). Opens the explorer when it is closed.
   */
  openShared(folderId: string | null = null, selectItemId?: string) {
    explorerStore.set({
      open: true,
      shared: { folderId },
      selection: selectItemId ?? null,
      catalogPath: null,
      media: null,
      blocks: null,
      ...undismissDetails(),
    });
  },
  /**
   * DG-157: show a document's Media. Opens the explorer when it is closed, moves to the Media
   * folder `folderId` (`null`: the Media top level) and selects `selectItemId` (a picture or
   * Media folder id) when given. Nothing of it is remembered across reloads.
   */
  openMedia(
    documentId: string,
    folderId: string | null = null,
    selectItemId?: string,
  ) {
    explorerStore.set({
      open: true,
      media: { documentId, folderId },
      blocks: null,
      selection: selectItemId ?? null,
      catalogPath: null,
      shared: null,
    });
    // A listing held from earlier may be out of date (the text was saved since: "used in the
    // document"): entering Media always reads it again.
    void mediaActions.load(documentId, { force: true });
  },
  /**
   * DG-165: show a document's Blocks. Opens the explorer when it is closed and selects
   * `selectItemId` (a block id) when given. Nothing of it is remembered across reloads.
   */
  openBlocks(documentId: string, selectItemId?: string) {
    explorerStore.set({
      open: true,
      blocks: { documentId },
      media: null,
      selection: selectItemId ?? null,
      catalogPath: null,
      shared: null,
    });
    // Blocks were written elsewhere (the block page, the editor): entering reads them again.
    void blocksActions.load(documentId, { force: true });
  },
  /** Move to another folder of the Media already shown (`null`: its top level). */
  setMediaFolder(folderId: string | null, selectItemId?: string) {
    const { media } = explorerStore.get();
    if (!media) return;
    explorerStore.set({
      media: { documentId: media.documentId, folderId },
      selection: selectItemId ?? null,
    });
  },
  /** Show a catalog folder's contents in the Public Catalog folder (`null`: the folder again). */
  enterCatalog(catalogPath: string | null) {
    if (explorerStore.get().catalogPath === catalogPath) return;
    explorerStore.set({
      catalogPath,
      selection: null,
      media: null,
      blocks: null,
      shared: null,
    });
  },
  setLayout(layout: ExplorerLayout) {
    if (explorerStore.get().layout === layout) return;
    writeJson(LAYOUT_KEY, layout);
    explorerStore.set({ layout });
  },
  setDetailHidden(detailHidden: boolean) {
    // No change is no choice: the split's collapse reports an Escape's closing back here.
    if (explorerStore.get().detailHidden === detailHidden) return;
    detailDismissed = false;
    explorerStore.set({ detailHidden });
    persistPanels();
  },
  /** Escape closes the Details panel for now; the stored preference is left as it was. */
  dismissDetails() {
    if (explorerStore.get().detailHidden) return;
    detailDismissed = true;
    explorerStore.set({ detailHidden: true });
  },
  setDetailWidth(px: number) {
    const detailWidth = panelWidth(
      px,
      EXPLORER_DETAIL_MIN,
      EXPLORER_DETAIL_DEFAULT,
    );
    if (explorerStore.get().detailWidth === detailWidth) return;
    explorerStore.set({ detailWidth });
    persistPanels();
  },
  /** The Sort menu's choice (a key or a direction); kept for this account. */
  setSort(sort: ExplorerSort) {
    const current = explorerStore.get().sort;
    if (!isExplorerSort(sort)) return;
    if (current.key === sort.key && current.direction === sort.direction)
      return;
    const next = { key: sort.key, direction: sort.direction };
    writeAccountValue(EXPLORER_SORT_STORAGE_NAME, next);
    explorerStore.set({ sort: next });
  },
  /** DG-154: the Sort menu's grouping; kept for this account. */
  setGroup(group: ExplorerGroup) {
    if (!isExplorerGroup(group) || explorerStore.get().group === group) return;
    writeAccountValue(EXPLORER_GROUP_STORAGE_NAME, group);
    explorerStore.set({ group });
  },
  /** DG-319: show only the items tagged `tag` in `place` (`null`: every item). */
  setTagFilter(place: string, tag: string | null) {
    explorerStore.set({ tagFilter: tag === null ? null : { for: place, tag } });
  },
  /** A list header's click: its column ascending, or the sorted column's other direction. */
  sortBy(key: ExplorerSortKey) {
    explorerActions.setSort(headerSort(explorerStore.get().sort, key));
  },
  /** Selects `id` and shows `tab` of its Details panel (a menu's History or Used in). */
  showTab(id: string, tab: DetailsTab) {
    explorerStore.set({
      selection: id,
      multi: null,
      detailTab: { for: id, tab },
    });
  },
  /** The person chose another tab of the selected item's panel. */
  setDetailTab(tab: DetailsTab) {
    const { selection } = explorerStore.get();
    if (selection !== null)
      explorerStore.set({ detailTab: { for: selection, tab } });
  },
  select(selection: string | null) {
    const state = explorerStore.get();
    if (state.selection === selection && !state.multi) return;
    explorerStore.set(
      selection === null
        ? { selection, multi: null }
        : { selection, multi: null, ...undismissDetails() },
    );
  },
  /**
   * DG-154: Mod-click: `id` joins the selection, or leaves it when it was in it. The item
   * clicked becomes the anchor; one item left is a single selection again.
   */
  toggleSelect(id: string) {
    const state = explorerStore.get();
    const current =
      selectedIds(state) ?? (state.selection === null ? [] : [state.selection]);
    const ids = current.includes(id)
      ? current.filter((entry) => entry !== id)
      : [...current, id];
    if (ids.length < 2) return explorerActions.select(ids[0] ?? null);
    const anchor = ids.includes(id) ? id : ids[ids.length - 1]!;
    explorerStore.set({
      selection: anchor,
      multi: { for: currentPlace(state), ids },
      ...undismissDetails(),
    });
  },
  /**
   * DG-154: Shift-click: every item from the anchor to `id`, in the order `ordered` shows them;
   * without an anchor in `ordered`, `id` alone. The anchor stays.
   */
  rangeSelect(id: string, ordered: readonly string[]) {
    const state = explorerStore.get();
    const from =
      state.selection === null ? -1 : ordered.indexOf(state.selection);
    const to = ordered.indexOf(id);
    if (from < 0 || to < 0 || from === to) return explorerActions.select(id);
    const ids = ordered.slice(Math.min(from, to), Math.max(from, to) + 1);
    explorerStore.set({
      multi: { for: currentPlace(state), ids },
      ...undismissDetails(),
    });
  },
  /** DG-154: Mod+A: every item the browser shows; the anchor stays when it is one of them. */
  selectAll(ordered: readonly string[]) {
    if (ordered.length < 2) return explorerActions.select(ordered[0] ?? null);
    const state = explorerStore.get();
    const anchor =
      state.selection !== null && ordered.includes(state.selection)
        ? state.selection
        : ordered[0]!;
    explorerStore.set({
      selection: anchor,
      multi: { for: currentPlace(state), ids: [...ordered] },
      ...undismissDetails(),
    });
  },
};

/** Read one slice (a field or a primitive, never a new object: see `useDiagram`). */
export function useExplorer<T>(select: (state: ExplorerState) => T): T {
  const read = () => select(explorerStore.get());
  return useSyncExternalStore(explorerStore.subscribe, read, read);
}

/** How many shells are mounted (a document's page brings its own). */
let shells = 0;

/**
 * The explorer belongs to the shell that draws it: when the last shell goes (signing out, a
 * session that ends), the explorer closes, so the next shell starts on its page and not
 * under a stale explorer. One shell taking another's place (another tab's document, its page
 * remounting) is no such end: that swap lands in one commit, so the count is read after it.
 */
export function useCloseExplorerOnUnmount(): void {
  useEffect(() => {
    shells += 1;
    return () => {
      shells -= 1;
      queueMicrotask(() => {
        if (shells === 0) explorerActions.close();
      });
    };
  }, []);
}
