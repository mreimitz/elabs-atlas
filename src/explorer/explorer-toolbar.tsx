/**
 * DG-153 — the explorer's toolbar (concept RS-11 §6.4): the current folder's path from its area
 * root, the New menu (Home's own New button; the tree menu's own "New…" items for this folder),
 * the Sort menu (the list's headers sort the same state; `explorer-sort.ts`), the
 * grid/list/columns switch, the detail panel switch, and the explorer's close button (`end`), as
 * the explorer has no header row of its own. Inside a catalog folder of the Public Catalog folder
 * the path goes on through the catalog (Public / Catalog / Generic / Analytics); each earlier
 * segment goes back to its own listing.
 */
import { useMemo, useRef, type ReactNode } from "react";
import {
  ArrowUpDown,
  ChevronDown,
  Columns3,
  FilePlus,
  LayoutGrid,
  List,
  PanelLeft,
  PanelRight,
  Tag,
} from "lucide-react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import { AREA_LABELS, sharedFolderLabel } from "../managed/areas";
import { actionsForFolder, useFolderActions } from "../managed/folder-actions";
import { DROP_HIGHLIGHT, useFolderDrop } from "../managed/folder-drop";
import { isProfileFolder } from "../managed/profile/profile-folder";
import { explorerFocusReturn } from "./item-context-menu";
import type { ManagedFolder, SharedArrangementFolder } from "../managed/guards";
import { SHARED_TREE_LABELS } from "../managed/shared-tree";
import { useManagedNav } from "../managed/store";
import { MenuEntryItems } from "../managed/menu-entries";
import { NAV_LABELS } from "../managed/nav-labels";
import { WithTooltip } from "../shell/with-tooltip";
import { useBrowserListing } from "./explorer-catalog";
import {
  SHARED_EVERYONE_ID,
  explorerBreadcrumb,
  inPersonalArea,
  itemTags,
} from "./explorer-items";
import { sharedHeaderText } from "../managed/shared-mark";
import { distinctTags, TAG_LABELS, tagKey } from "../managed/item-tags";
import { useSharedBrowserListing } from "./shared-actions";
import {
  mediaCrumbs,
  mediaFolderPath,
  resolveMediaFolderId,
} from "./explorer-media";
import { useMediaDocument } from "./media-actions";
import { blocksCrumbs } from "./explorer-blocks";
import { useDocumentMedia } from "../managed/media-store";
import {
  EXPLORER_LABELS,
  GROUP_LABELS,
  SORT_KEY_LABELS,
} from "./explorer-labels";
import type { NewItem } from "./explorer-new-items";
import {
  EXPLORER_GROUPS,
  EXPLORER_SORT_KEYS,
  isExplorerGroup,
  isExplorerSortDirection,
  isExplorerSortKey,
} from "./explorer-sort";
import {
  explorerActions,
  explorerPlace,
  isExplorerLayout,
  useExplorer,
} from "./explorer-store";

/** How a folder reads in the path (and the column view): an area root by its area's name. */
export function crumbName(
  folder: ManagedFolder,
  index: number,
  personalRootId: string | null,
): string {
  if (folder.id === personalRootId) return NAV_LABELS.personal;
  if (folder.slot === "public-root") return NAV_LABELS.public;
  if (folder.slot === "catalog-root") return NAV_LABELS.catalog;
  return index === 0 ? sharedFolderLabel(folder).name : folder.name;
}

export interface ExplorerToolbarProps {
  folder: ManagedFolder;
  known: readonly ManagedFolder[];
  personalRootId: string | null;
  newItems: readonly NewItem[];
  /** A path segment was chosen: enter that folder. */
  onEnterFolder: (folder: ManagedFolder) => void;
  /**
   * The phone's toolbar (concept RS-11 §6.8): the path on its own row, and Folders and Details
   * buttons that open the two sheets (given the button, which takes focus back) in place of the
   * grid/list and detail switches.
   */
  phone?: PhoneSheets;
  /** What ends the toolbar: the explorer's close button. */
  end?: ReactNode;
}

/** What the phone's toolbar opens: the tree's sheet and the detail card's sheet. */
export interface PhoneSheets {
  openFolders: (opener: HTMLElement) => void;
  openDetails: (opener: HTMLElement) => void;
}

/** The phone's Folders and Details buttons, also drawn while there is no folder to show. */
export function PhoneBarButtons({
  phone,
  details = false,
  children,
  end,
}: {
  phone: PhoneSheets;
  details?: boolean;
  children?: ReactNode;
  /** After the Details button: the explorer's close button. */
  end?: ReactNode;
}) {
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-haspopup="dialog"
        data-explorer-folders=""
        onClick={(event) => phone.openFolders(event.currentTarget)}
      >
        <PanelLeft aria-hidden="true" />
        {EXPLORER_LABELS.folders}
      </Button>
      <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        {children}
        {details ? (
          <Button
            variant="outline"
            size="sm"
            aria-haspopup="dialog"
            data-explorer-details-button=""
            onClick={(event) => phone.openDetails(event.currentTarget)}
          >
            <PanelRight aria-hidden="true" />
            {EXPLORER_LABELS.details}
          </Button>
        ) : null}
        {end}
      </div>
    </>
  );
}

/**
 * The Sort menu: which key (the list's columns) and which direction, for every layout. The list's
 * headers set the same state, so the menu always shows what the headers show. DG-154: below them
 * the grouping (none, kind, owner, status), kept per account like the sort.
 */
export function SortMenu() {
  const sort = useExplorer((s) => s.sort);
  const group = useExplorer((s) => s.group);
  return (
    <DropdownMenu>
      <WithTooltip label={EXPLORER_LABELS.sort}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            data-explorer-sort-menu=""
          >
            <ArrowUpDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </WithTooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{EXPLORER_LABELS.sortBy}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          aria-label={EXPLORER_LABELS.sortBy}
          value={sort.key}
          onValueChange={(key) => {
            if (isExplorerSortKey(key))
              explorerActions.setSort({ key, direction: sort.direction });
          }}
        >
          {EXPLORER_SORT_KEYS.map((key) => (
            <DropdownMenuRadioItem key={key} value={key}>
              {SORT_KEY_LABELS[key]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{EXPLORER_LABELS.sortOrder}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          aria-label={EXPLORER_LABELS.sortOrder}
          value={sort.direction}
          onValueChange={(direction) => {
            if (isExplorerSortDirection(direction))
              explorerActions.setSort({ key: sort.key, direction });
          }}
        >
          <DropdownMenuRadioItem value="ascending">
            {EXPLORER_LABELS.ascending}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="descending">
            {EXPLORER_LABELS.descending}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {/* DG-154: the grouping lives with the sort, so the toolbar gains no control. */}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{EXPLORER_LABELS.groupBy}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          aria-label={EXPLORER_LABELS.groupBy}
          value={group}
          onValueChange={(value) => {
            if (isExplorerGroup(value)) explorerActions.setGroup(value);
          }}
        >
          {EXPLORER_GROUPS.map((value) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              data-explorer-group-choice={value}
            >
              {GROUP_LABELS[value]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A radio value no tag has: tags are trimmed, so none starts with a space. */
const ALL_TAGS = " all";

/**
 * DG-319: the Tag filter: the tags of what the browser lists here, or every item. It shows
 * while there is a tag to choose (or one is chosen); its button names the chosen tag.
 */
export function TagFilterMenu({
  place,
  tags,
}: {
  place: string;
  tags: readonly string[];
}) {
  const chosen = useExplorer((s) =>
    s.tagFilter && s.tagFilter.for === place ? s.tagFilter.tag : null,
  );
  const options = useMemo(
    () => distinctTags([tags, chosen ? [chosen] : []]),
    [tags, chosen],
  );
  if (options.length === 0) return null;
  const label = chosen ? TAG_LABELS.filterOn(chosen) : TAG_LABELS.filter;
  return (
    <DropdownMenu>
      <WithTooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button
            variant={chosen ? "secondary" : "ghost"}
            size={chosen ? "sm" : "icon-sm"}
            className="min-w-0 max-w-40 shrink-0"
            aria-label={label}
            data-explorer-tag-menu=""
          >
            <Tag aria-hidden="true" />
            {chosen ? <span className="truncate">{chosen}</span> : null}
          </Button>
        </DropdownMenuTrigger>
      </WithTooltip>
      <DropdownMenuContent
        align="end"
        className="max-h-80 max-w-64 overflow-y-auto"
      >
        <DropdownMenuLabel>{TAG_LABELS.filterLabel}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          aria-label={TAG_LABELS.filterLabel}
          value={chosen ? tagKey(chosen) : ALL_TAGS}
          onValueChange={(key) =>
            explorerActions.setTagFilter(
              place,
              key === ALL_TAGS
                ? null
                : (options.find((tag) => tagKey(tag) === key) ?? null),
            )
          }
        >
          <DropdownMenuRadioItem value={ALL_TAGS}>
            {TAG_LABELS.allTags}
          </DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {options.map((tag) => (
            <DropdownMenuRadioItem
              key={tagKey(tag)}
              value={tagKey(tag)}
              title={tag}
              data-tag-option={tag}
            >
              <span className="truncate">{tag}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** DG-300: the crumbs of the Shared with me view at `folderId`. */
function sharedCrumbs(
  arrangement: readonly SharedArrangementFolder[],
  folderId: string | null,
): { kind: "shared"; name: string; folderId: string | null }[] {
  const crumbs: { kind: "shared"; name: string; folderId: string | null }[] = [
    { kind: "shared", name: AREA_LABELS.shared, folderId: null },
  ];
  if (folderId === SHARED_EVERYONE_ID)
    return [
      ...crumbs,
      {
        kind: "shared",
        name: SHARED_TREE_LABELS.everyone,
        folderId: SHARED_EVERYONE_ID,
      },
    ];
  const trail: SharedArrangementFolder[] = [];
  let current = arrangement.find((entry) => entry.id === folderId);
  for (let depth = 0; current && depth < 64; depth += 1) {
    trail.unshift(current);
    const parentId: string | null = current.parentId;
    current = parentId
      ? arrangement.find((entry) => entry.id === parentId)
      : undefined;
  }
  return [
    ...crumbs,
    ...trail.map((entry) => ({
      kind: "shared" as const,
      name: entry.name,
      folderId: entry.id,
    })),
  ];
}

/**
 * A breadcrumb segment above the current folder. A library folder's segment takes a dragged row
 * or selection as its folder row does (DG-154): the same highlight and the same move.
 */
function CrumbButton({
  crumb,
  name,
  folder,
  known,
  onClick,
}: {
  crumb: string;
  name: string;
  /** The library folder it names; `null` (Shared, Media, Blocks) takes no drop. */
  folder: ManagedFolder | null;
  known: readonly ManagedFolder[];
  onClick: () => void;
}) {
  const sets = useFolderActions(explorerFocusReturn);
  const target = folder && !isProfileFolder(folder) ? folder : null;
  const { dropping, dropProps } = useFolderDrop(
    target,
    target ? actionsForFolder(target, known, sets) : {},
  );
  return (
    <BreadcrumbLink asChild>
      <button
        type="button"
        data-explorer-crumb={crumb}
        className={cn(
          "truncate rounded-sm focus-ring",
          dropping && DROP_HIGHLIGHT,
        )}
        title={name}
        onClick={onClick}
        {...(target ? dropProps : {})}
      >
        {name}
      </button>
    </BreadcrumbLink>
  );
}

export function ExplorerToolbar({
  folder,
  known,
  personalRootId,
  newItems,
  onEnterFolder,
  phone,
  end,
}: ExplorerToolbarProps) {
  const layout = useExplorer((s) => s.layout);
  const detailHidden = useExplorer((s) => s.detailHidden);
  const media = useExplorer((s) => s.media);
  const blocks = useExplorer((s) => s.blocks);
  const mediaDocument = useMediaDocument(
    media?.documentId ?? blocks?.documentId ?? null,
  );
  const mediaListing = useDocumentMedia(media?.documentId ?? "").listing;
  const path = explorerBreadcrumb(folder, known);
  const sharedShown = useExplorer((s) => s.shared !== null);
  const libraryListing = useBrowserListing(
    media || blocks || sharedShown ? null : folder,
    known,
  );
  const { catalogTrail } = libraryListing;
  // DG-319: the Tag filter offers the tags of what the browser lists (the column view, which
  // draws its own columns, has none; nor has a document's Media).
  const sharedLocation = useExplorer((s) => s.shared);
  const sharedListing = useSharedBrowserListing(sharedLocation);
  const place = useExplorer((s) => explorerPlace(s, folder.id));
  const listed =
    media || blocks
      ? null
      : sharedLocation
        ? sharedListing.items
        : libraryListing.items;
  const listedTags = useMemo(
    () => distinctTags((listed ?? []).map(itemTags)),
    [listed],
  );
  const columnsShown =
    layout === "columns" && !media && !blocks && !sharedLocation;
  const tagMenu =
    listed && !(columnsShown && !phone) ? (
      <TagFilterMenu place={place} tags={listedTags} />
    ) : null;
  // DG-157: a document's Media shows its own path: library folders, the document, Media, folders.
  const documentFolder = mediaDocument
    ? known.find((f) => f.id === mediaDocument.folderId)
    : undefined;
  // DG-165: a document's Blocks: library folders, the document, Blocks.
  const blocksPath = blocks
    ? blocksCrumbs({
        libraryPath: documentFolder
          ? explorerBreadcrumb(documentFolder, known)
          : [],
        documentId: blocks.documentId,
        documentTitle: mediaDocument?.title ?? "",
      }).filter((crumb) => crumb.kind !== "document" || crumb.name !== "")
    : null;
  const mediaPath = media
    ? mediaCrumbs({
        libraryPath: documentFolder
          ? explorerBreadcrumb(documentFolder, known)
          : [],
        documentId: media.documentId,
        documentTitle: mediaDocument?.title ?? "",
        mediaPath: mediaListing
          ? mediaFolderPath(
              mediaListing,
              resolveMediaFolderId(mediaListing, media.folderId),
            )
          : [],
      }).filter((crumb) => crumb.kind !== "document" || crumb.name !== "")
    : null;
  // DG-300: Shared with me shows its own path: the area, then the person's folders down to it.
  const shared = useExplorer((s) => s.shared);
  const arrangement = useManagedNav((s) => s.shared.arrangement);
  const sharedPath = shared ? sharedCrumbs(arrangement, shared.folderId) : null;
  const newTrigger = useRef<HTMLButtonElement>(null);
  const handed = useRef(false);
  const breadcrumb = (
    <Breadcrumb
      aria-label={EXPLORER_LABELS.breadcrumb}
      className="min-w-0 flex-1"
    >
      <BreadcrumbList className="flex-nowrap">
        {(
          blocksPath ??
          mediaPath ??
          sharedPath ??
          path.map((step, index) => ({
            kind: "library" as const,
            folder: step,
            index,
          }))
        ).map((crumb, index, all) => {
          const name =
            crumb.kind === "library"
              ? crumbName(crumb.folder, crumb.index, personalRootId)
              : crumb.name;
          const key =
            crumb.kind === "library"
              ? crumb.folder.id
              : crumb.kind === "shared"
                ? `shared:${crumb.folderId ?? "top"}`
                : crumb.kind === "media-folder"
                  ? crumb.folderId
                  : crumb.kind;
          const last = index === all.length - 1 && catalogTrail.length === 0;
          const choose = () => {
            if (crumb.kind === "library") onEnterFolder(crumb.folder);
            else if (crumb.kind === "shared")
              explorerActions.openShared(crumb.folderId);
            else if (crumb.kind === "document" && mediaDocument) {
              explorerActions.setFolder(mediaDocument.folderId);
              explorerActions.select(mediaDocument.id);
            } else if (crumb.kind === "blocks") {
              // The Blocks location is already shown: the crumb is its current page.
            } else if (crumb.kind === "media")
              explorerActions.setMediaFolder(null);
            else if (crumb.kind === "media-folder")
              explorerActions.setMediaFolder(crumb.folderId);
          };
          return [
            index > 0 ? <BreadcrumbSeparator key={`${key}:separator`} /> : null,
            <BreadcrumbItem key={key} className="min-w-0">
              {last ? (
                <BreadcrumbPage className="truncate" title={name}>
                  {name}
                </BreadcrumbPage>
              ) : (
                <CrumbButton
                  crumb={key}
                  name={name}
                  folder={crumb.kind === "library" ? crumb.folder : null}
                  known={known}
                  onClick={choose}
                />
              )}
            </BreadcrumbItem>,
          ];
        })}
        {catalogTrail.map((step, index) => [
          <BreadcrumbSeparator key={`${step.id}:separator`} />,
          <BreadcrumbItem key={step.id} className="min-w-0">
            {index === catalogTrail.length - 1 ? (
              <BreadcrumbPage className="truncate" title={step.name}>
                {step.name}
              </BreadcrumbPage>
            ) : (
              <BreadcrumbLink asChild>
                <button
                  type="button"
                  data-explorer-crumb={step.id}
                  className="truncate rounded-sm focus-ring"
                  title={step.name}
                  onClick={() => explorerActions.enterCatalog(step.id)}
                >
                  {step.name}
                </button>
              </BreadcrumbLink>
            )}
          </BreadcrumbItem>,
        ])}
      </BreadcrumbList>
    </Breadcrumb>
  );
  // DG-508: a shared Personal folder says so once, beside its path ("Shared with 4"); its
  // items carry a mark only when they have people of their own.
  const sharedHeader =
    media ||
    blocks ||
    shared ||
    !inPersonalArea(folder.id, known, personalRootId)
      ? null
      : sharedHeaderText(folder.sharing);
  const sharedLine = sharedHeader ? (
    <span
      data-shared-header=""
      className="shrink-0 truncate text-xs text-muted-foreground"
    >
      {sharedHeader}
    </span>
  ) : null;
  const newMenu = (
    <>
      {newItems.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Home's New button (owner 2026-10-17): its variant, size and icon; it opens a menu. */}
            <Button ref={newTrigger}>
              <FilePlus aria-hidden="true" />
              {EXPLORER_LABELS.newMenu}
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              // An item opened a dialog: it takes focus, and the button gets it back after.
              if (!handed.current) return;
              handed.current = false;
              event.preventDefault();
            }}
          >
            <MenuEntryItems
              as="dropdown"
              entries={newItems}
              trigger={() => newTrigger.current}
              onDialog={() => {
                handed.current = true;
              }}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  );
  if (phone)
    return (
      <TooltipProvider>
        <div
          data-slot="explorer-toolbar"
          className="flex shrink-0 flex-col border-b border-border"
        >
          <div className="flex min-h-header flex-wrap items-center gap-2 px-4 py-1">
            <PhoneBarButtons phone={phone} details end={end}>
              {newMenu}
              {tagMenu}
              <SortMenu />
            </PhoneBarButtons>
          </div>
          <div className="flex h-9 min-w-0 items-center gap-2 border-t border-border px-4">
            {breadcrumb}
            {sharedLine}
          </div>
        </div>
      </TooltipProvider>
    );
  return (
    <TooltipProvider>
      <div
        data-slot="explorer-toolbar"
        className="flex h-header shrink-0 items-center gap-2 border-b border-border px-4"
      >
        {breadcrumb}
        {sharedLine}
        {newMenu}
        {tagMenu}
        <SortMenu />
        <ToggleGroup
          type="single"
          variant="segmented"
          size="sm"
          aria-label={EXPLORER_LABELS.layout}
          value={layout}
          onValueChange={(value) => {
            if (isExplorerLayout(value)) explorerActions.setLayout(value);
          }}
        >
          <WithTooltip label={EXPLORER_LABELS.grid}>
            <ToggleGroupItem value="grid">
              <LayoutGrid aria-hidden="true" />
            </ToggleGroupItem>
          </WithTooltip>
          <WithTooltip label={EXPLORER_LABELS.list}>
            <ToggleGroupItem value="list">
              <List aria-hidden="true" />
            </ToggleGroupItem>
          </WithTooltip>
          <WithTooltip label={EXPLORER_LABELS.columns}>
            <ToggleGroupItem value="columns">
              <Columns3 aria-hidden="true" />
            </ToggleGroupItem>
          </WithTooltip>
        </ToggleGroup>
        <WithTooltip label={EXPLORER_LABELS.detailToggle}>
          <Toggle
            size="sm"
            pressed={!detailHidden}
            onPressedChange={(pressed) =>
              explorerActions.setDetailHidden(!pressed)
            }
          >
            <PanelRight aria-hidden="true" />
          </Toggle>
        </WithTooltip>
        {end}
      </div>
    </TooltipProvider>
  );
}
