/**
 * DG-153 — what every explorer view draws of one item: its facts (name, kind, owner, status,
 * created and last-edited times), its list icon, and its grid card. The grid card is Home's own
 * cover card (`CoverCard`, owner 2026-10-17: the same corners, shadow and lift on hover for
 * folders and documents alike) in its compact size (owner 2026-10-17: Home's size is too large
 * for a folder's contents), drawn as a grid cell that takes focus and selection itself
 * (`src/index.css` keeps both visible over the card family's own shadow). Covers show what the
 * item holds (`explorer-card-preview.tsx`): a drawing, a picture, or a page's first lines.
 */
import {
  useCallback,
  useEffect,
  useRef,
  type Ref,
  type RefCallback,
} from "react";
import { Folder, ImageIcon, Library, Lock } from "lucide-react";
import { Badge, Text, cn } from "@elabs-ai/components-ui";
import { DiagramCardPreview } from "../home/diagram-card-preview";
import { CoverCard, CoverFrame, CoverPlaceholder } from "../home/landing-parts";
import { usePreviewVisible } from "../home/use-preview-visible";
import { kindListIcon } from "../managed/asset-kinds";
import { DROP_HIGHLIGHT } from "../managed/folder-drop";
import { ProfileGlyph } from "../managed/profile/profile-picture";
import {
  productTileSummary,
  profileTileLine,
} from "../managed/profile/profile-facts";
import { DESIGN_VENDOR } from "../catalog/design-shelf";
import { ArchMark } from "../nodes/arch-mark";
import { formatWhen, useManagedSession } from "../managed/session";
import { useKnownFolders, useManagedNav } from "../managed/store";
import { pictureKey, useManagedCover } from "../managed/use-managed-compiled";
import { DocumentPreviewCover, MediaItemCover } from "./explorer-card-preview";
import { watchFolderCount } from "./explorer-count-loads";
import {
  catalogFolderKind,
  folderItemCount,
  itemFacts,
  itemTags,
  type ExplorerItem,
  type FolderCount,
  type ItemFacts,
} from "./explorer-items";
import { EXPLORER_LABELS } from "./explorer-labels";
import { explorerActions } from "./explorer-store";
import { ItemActionsMenu } from "./item-actions-menu";
import {
  readItemWatch,
  useItemDrag,
  useItemEntries,
} from "./item-context-menu";
import { PersonAvatar } from "../managed/person-avatar";
import { TagList } from "../managed/item-tags";
import { documentIdOf, ViewCount } from "../stats/view-count";
import { ProjectCardView } from "../managed/project/project-card";
import { CardFollow } from "../managed/project/project-follow";
import type { ProjectCard } from "../managed/project/project-guards";

/** The attribute every view's item carries: the item's id (focus and the menus find it by it). */
export const ITEM_ATTR = "data-explorer-item";

/** What a view gives each item it draws (selection, the roving tab stop, its gestures). */
export type ItemProps = {
  "aria-selected": boolean;
  tabIndex: number;
  onClick: () => void;
  onDoubleClick: () => void;
  onFocus: () => void;
  /**
   * The right-click menu's trigger (`ContextMenuTrigger asChild`) passes its own ref down to the
   * row or card it wraps; the row or card hands it on with its own (`useCountWhenVisible`).
   */
  ref?: Ref<HTMLElement>;
};

/** What a row or card says about its item: its name, kind, owner, status and times. */
export function useItemFacts(item: ExplorerItem): ItemFacts {
  const session = useManagedSession();
  return itemFacts(item, session?.subject.id ?? null);
}

/** A contract `date-time` as the explorer shows it (date and time), `null` when unknown. */
export function itemTime(value: string | null): string | null {
  if (value === null || Number.isNaN(Date.parse(value))) return null;
  return formatWhen(value);
}

/** A list cell's value, or an em dash read as "Unknown" (an older server, a catalog item). */
export function CellValue({ value }: { value: string | null }) {
  if (value !== null) return <>{value}</>;
  return (
    <>
      <span aria-hidden="true">{EXPLORER_LABELS.noOwner}</span>
      <span className="sr-only">{EXPLORER_LABELS.unknown}</span>
    </>
  );
}

/**
 * The glyph an item shows in a row: a document's kind, a folder or vendor, a catalog entry, a
 * Media picture (DG-157).
 */
export function itemGlyph(item: ExplorerItem) {
  if (item.kind === "document") return kindListIcon(item.listing.kind);
  if (item.kind === "media-item") return ImageIcon;
  // DG-260: a project folder shows the project's glyph (its logo where one is drawn); DG-256 a
  // product folder the product's.
  if (item.kind === "folder" && item.folder.profile)
    return kindListIcon(item.folder.profile.kind);
  return item.kind === "catalog-entry" ? Library : Folder;
}

export function ItemIcon({ item }: { item: ExplorerItem }) {
  // A catalog entry shows its own mark, as Home's catalog list does (owner 2026-10-18).
  if (item.kind === "catalog-entry" && item.entry.vendor === DESIGN_VENDOR)
    return (
      <img
        aria-hidden="true"
        src={item.entry.iconPath}
        alt=""
        className="size-4 shrink-0 object-contain"
      />
    );
  if (item.kind === "catalog-entry")
    return <ArchMark aria-hidden="true" icon={item.entry.icon} size={16} />;
  if (item.kind === "folder" && item.folder.profile)
    return (
      <ProfileGlyph
        profile={{
          ...item.folder.profile,
          catalog: item.folder.product?.catalog ?? null,
        }}
        className="size-4 text-muted-foreground"
      />
    );
  const Icon = itemGlyph(item);
  return (
    <Icon
      aria-hidden="true"
      className="size-4 shrink-0 text-muted-foreground"
    />
  );
}

/** How many items a folder card's (or row's) folder holds, when the whole listing is known. */
export function useFolderCount(item: ExplorerItem): FolderCount | null {
  const folder = item.kind === "folder" ? item.folder : null;
  const known = useKnownFolders();
  const docs = useManagedNav((s) =>
    folder ? s.documents[folder.id] : undefined,
  );
  const indexed = useManagedNav((s) => s.index.status === "ready");
  return folder ? folderItemCount(folder, known, docs, indexed) : null;
}

/**
 * A folder item's element asks for its folder's contents while on screen, so its count becomes
 * known (`explorer-count-loads.ts`); off screen or unmounted before the load starts, it drops
 * out of the line. Anything else, or a folder already listed, asks for nothing.
 * The element's ref; `outer` (the right-click menu trigger's) gets the element too.
 */
export function useCountWhenVisible<T extends HTMLElement>(
  item: ExplorerItem,
  outer?: Ref<HTMLElement>,
): RefCallback<T> {
  const ref = useRef<T | null>(null);
  const folderId = item.kind === "folder" ? item.id : null;
  const listed = useManagedNav((s) =>
    folderId ? s.documents[folderId] !== undefined : true,
  );
  useEffect(() => {
    const element = ref.current;
    if (!folderId || listed || !element) return;
    return watchFolderCount(element, folderId);
  }, [folderId, listed]);
  return useCallback(
    (element: T | null) => {
      ref.current = element;
      if (typeof outer === "function") outer(element);
      else if (outer) outer.current = element;
    },
    [outer],
  );
}

/**
 * A grid card: Home's `CoverCard` in its compact size, its cover the document's drawing, picture
 * or first lines, a Media picture, or, for a folder, a large folder glyph with the count. Under
 * the cover's top corner, the status chips where there are any; under the cover, the name and a
 * footer (owner 2026-10-22: who owns it comes first) with the owner's picture and name, the kind and when it was last
 * edited, and the item's "…" menu.
 */
export function ItemCard({
  item,
  projectCard = null,
  ref,
  ...props
}: ItemProps & {
  item: ExplorerItem;
  /**
   * A project folder's card (DG-261, owner 2026-10-27, `explorer-project-cards.ts`): drawn in
   * place of the folder's tile, inside the same grid cell. `null`: the item's own tile.
   */
  projectCard?: ProjectCard | null;
}) {
  const facts = useItemFacts(item);
  const count = useFolderCount(item);
  const countRef = useCountWhenVisible<HTMLDivElement>(item, ref);
  const { dragProps, dropping, dropProps } = useItemDrag(item);
  const entries = useItemEntries(item);
  const summary =
    item.kind === "catalog-entry" ? catalogEntrySummary(item.entry) : "";
  // A product folder's one-line summary goes under its name (owner decision 2026-10-31).
  const productSummary =
    item.kind === "folder" ? productTileSummary(item.folder) : null;
  const kind =
    item.kind === "folder" ? EXPLORER_LABELS.folderSummary(count) : facts.kind;
  const edited = itemTime(facts.updatedAt);
  const chips = [
    facts.status ? (
      // Over the cover: filled, so a drawing behind it never shows through.
      <Badge key="status" variant="outline" className="bg-background">
        {facts.status}
      </Badge>
    ) : null,
    facts.privateDraft ? (
      <Badge key="private" variant="secondary">
        <Lock aria-hidden="true" className="size-3" />
        {EXPLORER_LABELS.privateDraft}
      </Badge>
    ) : null,
    facts.restricted ? (
      <Badge key="restricted" variant="secondary">
        <Lock aria-hidden="true" className="size-3" />
        {EXPLORER_LABELS.restricted}
      </Badge>
    ) : null,
  ].filter(Boolean);
  const actions = (
    <ItemActionsMenu
      name={facts.name}
      entries={entries}
      inItem
      onOpen={() => {
        explorerActions.select(item.id);
        return readItemWatch(item);
      }}
    />
  );
  if (projectCard)
    return (
      // The cell is the tile's own: it takes focus, selection, the click and double-click, the
      // drag and the drop, and carries the card family's shadow, selection and focus rules. The
      // card inside has no link (`linked={false}`), so the cell's gestures stay the only ones.
      <div
        ref={countRef}
        role="gridcell"
        data-slot="browser-result"
        data-density="project"
        data-resource-id={item.id}
        className="relative h-full min-w-0 select-none rounded-xl"
        {...props}
        {...dragProps}
        {...dropProps}
      >
        {/* M2: the kind is heard before the name, as on every tile. */}
        <span className="sr-only">{`${facts.kind}, `}</span>
        <ProjectCardView
          card={projectCard}
          embed
          linked={false}
          level={3}
          actions={actions}
          follow={<CardFollow card={projectCard} />}
          className={cn("h-full", dropping && DROP_HIGHLIGHT)}
        />
      </div>
    );
  return (
    <CoverCard
      ref={countRef}
      resourceId={item.id}
      compact
      role="gridcell"
      className={cn("select-none", dropping && DROP_HIGHLIGHT)}
      {...props}
      {...dragProps}
      {...dropProps}
      cover={<ItemCover item={item} count={count} compact />}
      // A catalog entry has no status chip (owner 2026-10-18): every card here is one.
      badges={chips.length > 0 ? chips : null}
      badgesOnCover
      title={
        <span className="line-clamp-2 break-words" title={facts.name}>
          {/* M2: the kind is heard before the name, as the list's Kind column shows it. */}
          <span className="sr-only">{`${facts.kind}, `}</span>
          {facts.name}
        </span>
      }
      summary={
        summary ? (
          // Two lines at most; the whole text on hover (owner 2026-10-18).
          <span
            data-slot="catalog-summary"
            className="line-clamp-2 text-meta"
            title={summary}
          >
            {summary}
          </span>
        ) : productSummary ? (
          <span
            data-slot="product-summary"
            className="line-clamp-2 text-meta"
            title={productSummary}
          >
            {productSummary}
          </span>
        ) : undefined
      }
      // DG-319: the item's first tags and "+N".
      extra={<TagList tags={itemTags(item)} />}
      avatar={
        facts.owner === null ? (
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <ItemIcon item={item} />
          </span>
        ) : (
          <PersonAvatar subjectId={facts.ownerId} name={facts.owner} />
        )
      }
      location={facts.owner ?? kind}
      meta={
        <Text
          variant="meta"
          tone="muted"
          className="truncate"
          data-slot="item-meta"
        >
          {[facts.owner === null ? null : kind, edited]
            .filter(Boolean)
            .join(" · ")}
          <ViewCount documentId={documentIdOf(item)} separator />
        </Text>
      }
      action={actions}
    />
  );
}

/**
 * A card's cover: a document's drawing or picture, a Media picture, a catalog entry's mark (Home's
 * catalog cover), else the item's glyph.
 */
function ItemCover({
  item,
  count,
  compact = false,
}: {
  item: ExplorerItem;
  count: FolderCount | null;
  compact?: boolean;
}) {
  if (item.kind === "document")
    return <TileCover item={item} compact={compact} />;
  if (item.kind === "media-item")
    return (
      <MediaItemCover
        documentId={item.documentId}
        item={item.item}
        icon={itemGlyph(item)}
        label={itemFacts(item, null).kind}
        compact={compact}
      />
    );
  if (item.kind === "catalog-entry")
    return <CatalogEntryCover item={item} compact={compact} />;
  if (item.kind === "folder" && item.folder.profile) {
    const tileLine = profileTileLine(item.folder);
    return (
      <div data-cover="profile" className="h-full">
        <CoverFrame compact={compact}>
          <div
            className={cn(
              "flex size-full flex-col items-center justify-center",
              compact ? "gap-2 px-3 py-3" : "gap-3 px-5 py-6",
            )}
          >
            <ProfileGlyph
              profile={{
                ...item.folder.profile,
                catalog: item.folder.product?.catalog ?? null,
              }}
              className={cn(
                "text-muted-foreground stroke-[1.25]",
                compact ? "size-16" : "size-24",
              )}
            />
            {tileLine ? (
              <Text
                variant="meta"
                tone="muted"
                data-profile-facts
                className="line-clamp-2 text-center"
              >
                {tileLine}
              </Text>
            ) : null}
          </div>
        </CoverFrame>
      </div>
    );
  }
  const label =
    item.kind === "folder"
      ? count === null
        ? EXPLORER_LABELS.folder
        : EXPLORER_LABELS.itemCount(count)
      : item.kind === "catalog-folder"
        ? catalogFolderKind(item.catalog)
        : itemFacts(item, null).kind;
  return (
    <div data-cover="glyph" className="h-full">
      <CoverFrame compact={compact}>
        <CoverPlaceholder
          icon={itemGlyph(item)}
          label={label}
          large
          compact={compact}
        />
      </CoverFrame>
    </div>
  );
}

/**
 * A catalog entry's cover: its own mark on the cover, as a folder's glyph is (owner 2026-10-18:
 * no plate around it, and its words go under the title, `catalogEntrySummary`).
 */
function CatalogEntryCover({
  item,
  compact,
}: {
  item: Extract<ExplorerItem, { kind: "catalog-entry" }>;
  compact: boolean;
}) {
  return (
    <div data-cover="catalog" className="h-full">
      <CoverFrame compact={compact}>
        <div className="flex size-full items-center justify-center">
          {item.entry.vendor === DESIGN_VENDOR ? (
            // DG-178: a design piece's picture is its own file, not a catalog icon.
            <img
              src={item.entry.iconPath}
              alt=""
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <ArchMark icon={item.entry.icon} size={compact ? 64 : 96} />
          )}
        </div>
      </CoverFrame>
    </div>
  );
}

/** What a catalog entry's card says under its title: its description, else what it is. */
export function catalogEntrySummary(
  entry: Extract<ExplorerItem, { kind: "catalog-entry" }>["entry"],
): string {
  return (
    entry.description?.trim() ||
    entry.capability?.trim() ||
    entry.kind?.trim() ||
    ""
  );
}

/**
 * A document card's cover, loaded once the card nears the viewport: a drawing's picture; a
 * Markdown document's first picture or first lines; an Image asset's picture
 * (`explorer-card-preview.tsx`). The details card draws it too, in Home's size.
 */
export function TileCover({
  item,
  compact = false,
}: {
  item: Extract<ExplorerItem, { kind: "document" }>;
  compact?: boolean;
}) {
  const kind = item.listing.kind;
  if (kind === "doc" || kind === "image")
    return <DocumentPreviewCover listing={item.listing} compact={compact} />;
  return <DrawingCover item={item} compact={compact} />;
}

/** A diagram's (component's, catalog entry's) cover: its compiled drawing. */
function DrawingCover({
  item,
  compact,
}: {
  item: Extract<ExplorerItem, { kind: "document" }>;
  compact: boolean;
}) {
  const { ref, visible } = usePreviewVisible();
  const cover = useManagedCover(item.id, visible);
  return (
    <div ref={ref} data-cover="drawing">
      <DiagramCardPreview
        compact={compact}
        compiled={cover.status === "ready" ? cover.compiled : null}
        title={item.listing.title}
        identity={
          cover.document ? pictureKey(cover.document) : `${item.id}:loading`
        }
        loading={cover.status === "loading"}
      />
    </div>
  );
}
