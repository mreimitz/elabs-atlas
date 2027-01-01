/** DG-153 — the explorer's words, in one place (`conventions/i18n-strings`). */
import { NAV_LABELS } from "../managed/nav-labels";
import type { FolderCount } from "./explorer-items";
import type { ExplorerGroup, ExplorerSortKey } from "./explorer-sort";

export const EXPLORER_LABELS = {
  open: "Explorer",
  /** The modal's title, which names it. */
  title: "Explorer",
  close: "Close explorer",
  region: "File explorer",
  details: "Details",
  /** The phone's two sheets (concept RS-11 §6.8): the tree and the detail card. */
  folders: "Folders",
  foldersDescription: "Browse the library tree.",
  detailsDescription: "The selected item's details and actions.",
  breadcrumb: "Folder path",
  newMenu: "New",
  layout: "View",
  grid: "Grid view",
  list: "List view",
  /** Finder's column view (owner 2026-10-17). */
  columns: "Columns",
  /** The column view's group: the path it shows, from the area root down. */
  columnsPath: (names: readonly string[]) => `Columns: ${names.join(" / ")}`,
  /** One column (a listbox): the folder it lists and how deep it is. */
  column: (name: string, level: number, levels: number) =>
    `Contents of ${name}, level ${level} of ${levels}`,
  /**
   * A folder card's count: on its cover, and after "Folder" under its name; "N+ items" while
   * the folder has documents past its first page.
   */
  itemCount: ({ count, more }: FolderCount) =>
    more ? `${count}+ items` : `${count} ${count === 1 ? "item" : "items"}`,
  folderSummary: (count: FolderCount | null) =>
    count === null ? "Folder" : `Folder · ${EXPLORER_LABELS.itemCount(count)}`,
  /** A card's owner line when no owner is shown (as Home writes an unknown date). */
  noOwner: "—",
  detailToggle: "Show details",
  /** The skip link while the explorer covers the page (m1). */
  skipLink: "Skip to file explorer",
  resizeDetail: "Resize details",
  resizeTree: "Resize library tree",
  folderItems: (name: string) => `Contents of ${name}`,
  /** The browser's live region (S1): what the folder holds once it is listed. */
  folderCount: (name: string, count: number) =>
    `Contents of ${name}, ${count} ${count === 1 ? "item" : "items"}`,
  /** The design system's own error title (`StatePanel`), for a failure without its own text. */
  loadFailed: "Something went wrong",
  empty: "Nothing here yet",
  readOnly: "You can view this folder but not add to it.",
  noFolder: "Choose a folder in the tree.",
  draft: "Draft",
  /** DG-154: a draft whose shown version waits in Reviews. */
  proposed: "Proposed",
  published: "Published",
  folder: "Folder",
  name: "Name",
  kind: "Kind",
  owner: "Owner",
  status: "Status",
  created: "Created",
  modified: "Last edited",
  /** What an em dash in the list is read as: a time or owner that is not known. */
  unknown: "Unknown",
  you: "You",
  /** The toolbar's Sort menu (owner 2026-10-17) and its two groups. */
  sort: "Sort",
  sortBy: "Sort by",
  sortOrder: "Order",
  ascending: "Ascending",
  descending: "Descending",
  /** DG-154: the Sort menu's grouping, and the section of items without the value. */
  groupBy: "Group by",
  groupNone: {
    kind: "Other",
    owner: "Unknown owner",
    status: "No status",
  },
  /** DG-154: a folder listed past the full load's cap (20 pages): the cap notice. */
  capped: (count: number) =>
    `Showing the first ${count} documents. Sorting and grouping cover these.`,
  detailEmpty: "Select a folder or document to see its details.",
  /** DG-154: the detail card of a multi-selection. */
  selectedCount: (count: number) => `${count} items selected`,
  noBatchAction: "These items have no action in common.",
  // The detail card (Task 4).
  actions: "Actions",
  /** An item's "…" menu button (owner 2026-10-22: one menu instead of a row of buttons). */
  moreActions: (name: string) => `More actions for ${name}`,
  /** The grid's two groups, when a folder holds both (owner 2026-10-22). */
  groupFolders: "Folders",
  groupFiles: "Files",
  /** The detail card's sections (owner 2026-10-22: owners and contributors first). */
  people: "People",
  contributor: "Contributor",
  versions: (count: number) =>
    `${count} ${count === 1 ? "version" : "versions"}`,
  noContributors: "Nobody else has saved a version yet.",
  contributorsPartial: (count: number) =>
    `From the last ${count} saved versions.`,
  activity: "Recent activity",
  /** DG-665: the line on the card of a version's author, who did not save it if Atlas converted it. */
  versionFrom: (when: string) => `Version from ${when}`,
  facts: "Details",
  /** The list's column of "…" menus, read but not shown. */
  actionsColumn: "Actions",
  area: "Area",
  location: "Location",
  owners: "Owners",
  role: "Your role",
  roleOwner: "Owner",
  access: "Access",
  accessRestricted: "Restricted",
  accessInherited: "Inherited from the folder above",
  contents: "Contents",
  count: (folders: number, documents: number, more: boolean) =>
    `${folders} ${folders === 1 ? "folder" : "folders"}, ${documents}${more ? "+" : ""} ${documents === 1 && !more ? "document" : "documents"}`,
  visibility: "Visibility",
  publication: "Publication",
  vendor: "Vendor",
  /** DG-200: the catalog list's count column: the entries a catalog folder holds. */
  entriesColumn: "Entries",
  /** DG-202: the search over a vendor's icons, in the grid. */
  iconSearch: "Search this vendor's icons",
  iconNoMatch: "No icon matches.",
  entriesCount: (count: number) =>
    `${count} ${count === 1 ? "entry" : "entries"}`,
  /** DG-178: the Design folder, the document artwork. */
  catalogEntry: "Catalog entry",
  openCatalog: NAV_LABELS.openOnCatalog,
  loading: NAV_LABELS.loading,
  retry: NAV_LABELS.retry,
  moreDocuments: NAV_LABELS.moreDocuments,
  restricted: NAV_LABELS.restricted,
  privateDraft: NAV_LABELS.privateDraft,
} as const;

/** DG-154: each grouping's name in the Sort menu. */
export const GROUP_LABELS: Readonly<Record<ExplorerGroup, string>> = {
  none: "None",
  kind: EXPLORER_LABELS.kind,
  owner: EXPLORER_LABELS.owner,
  status: EXPLORER_LABELS.status,
};

/** Each sort key's name: the list's column header and the Sort menu's item. */
export const SORT_KEY_LABELS: Readonly<Record<ExplorerSortKey, string>> = {
  name: EXPLORER_LABELS.name,
  kind: EXPLORER_LABELS.kind,
  owner: EXPLORER_LABELS.owner,
  created: EXPLORER_LABELS.created,
  modified: EXPLORER_LABELS.modified,
  status: EXPLORER_LABELS.status,
};
