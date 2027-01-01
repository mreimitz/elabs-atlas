/**
 * DG-153 / DG-190 — the Explorer's panel (concept RS-11 §6.5): the same Details panel the open
 * document has (`managed/details-panel.tsx`), docked right inside the Explorer frame. The
 * selected item is described by its tabs, with its actions as the main one in a button and the
 * rest in one "…" menu (owner 2026-10-22), the same entries as its right-click menu
 * (`item-context-menu.tsx`). With nothing selected it describes the current folder.
 *
 * - A document: its cover, title and status; the tabs Details (its owner and contributors, kind,
 *   path, visibility and publication, last few saved versions and a Markdown document's fields
 *   to fill in), Versions (History: compare and restore), Published, Used in and Access. The
 *   document is loaded by id, so the tabs are the open document's own.
 * - A folder: its name, actions, and the tabs Details (owners, area, path, your role, access
 *   mode, what it holds) and Access (who has access: the Access dialog's read-only body).
 * - A catalog entry: the Catalog page's entry content (`EntryContent`) with Create component as
 *   the primary action and the rest in its "…" menu.
 * - A catalog folder: its facts and the link "Open on the Catalog page". Inside a catalog folder
 *   with nothing selected, the panel describes that folder.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Folder,
  FolderInput,
  ImageIcon,
  Images,
  LayoutTemplate,
  Library,
  Trash2,
} from "lucide-react";
import {
  Badge,
  Button,
  Descriptions,
  DescriptionsItem,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
} from "@elabs-ai/components-ui";
import { EntryContent } from "../catalog/entry-view";
import { useCatalogEntryEditable } from "../catalog/use-catalog-editable";
import { AccessBody, useAccessLoad } from "../managed/access-dialog";
import { AREA_LABELS, childFolders, sharedFolderLabel } from "../managed/areas";
import { kindLabel, kindListIcon } from "../managed/asset-kinds";
import { DocumentFieldsPanel } from "../managed/document-fields-panel";
import { MANAGED_FILE_LABELS } from "../managed/document-permissions";
import type { DrawnMenuEntry } from "../managed/menu-entries";
import { PersonFace } from "../managed/person-face";
import { PersonButton, type PersonPlace } from "../managed/person-card";
import type {
  ManagedDocument,
  ManagedFolder,
  ManagedRevision,
} from "../managed/guards";
import { HISTORY_LABELS, revisionAuthor } from "../managed/history-panel";
import { inCatalogArea, inPublicTree } from "../managed/library-collections";
import { documentAssetUrl } from "../managed/document-assets";
import { mediaPictureUrl, type MediaItem } from "../managed/document-media";
import { PROPOSAL_LABELS } from "../managed/proposals";
import {
  formatWhen,
  managesFolder,
  offered as sessionOffers,
  ownsFolder,
  useManagedSession,
} from "../managed/session";
import { ROLE_LABELS } from "../managed/share-dialog";
import {
  hasMoreDocuments,
  managedClient,
  managedNavActions,
  useKnownFolders,
  useManagedNav,
} from "../managed/store";
import { DetailsTabs, DETAILS_LABELS } from "../managed/details-panel";
import { detailsTabsFor, type DetailsTab } from "../managed/details-store";
import { documentPermissions } from "../managed/document-permissions";
import { UsedInCardSection } from "../managed/used-in-card";
import { USED_IN_LABELS } from "../managed/used-in";
import { LoadFailure, LoadFailureLine } from "../managed/load-failure";
import { ItemTagsSection } from "../managed/item-tags";
import { BLOCK_KIND_ICONS } from "../managed/sidebar-blocks";
import {
  BLOCKS_EXPLORER_LABELS,
  blockKindLabel,
  type BlocksLocation,
} from "./explorer-blocks";
import { useBlocksBrowserListing } from "./explorer-blocks-listing";
import {
  loaderErrorMessage,
  withDeadline,
  type DeadlineOptions,
} from "../managed/timed-loader";
import { focusBrowser } from "./explorer-browser";
import { itemTime, TileCover, useItemFacts } from "./explorer-item-parts";
import { useBrowserListing } from "./explorer-catalog";
import {
  catalogFolderKind,
  explorerBreadcrumb,
  type ExplorerItem,
} from "./explorer-items";
import { EXPLORER_LABELS } from "./explorer-labels";
import { explorerActions, selectedIds, useExplorer } from "./explorer-store";
import { batchOffer, itemsOf } from "./explorer-batch";
import { openAction } from "../managed/action-host";
import { NAV_LABELS } from "../managed/nav-labels";
import { TRASH_COPY } from "../shell/copy";
import { useItemMenuResolver } from "./item-context-menu";
import { ItemActionsMenu } from "./item-actions-menu";
import { useItemEntries } from "./item-context-menu";
import {
  MEDIA_LABELS,
  formatBytes,
  pictureTypeLabel,
  resolveMediaFolderId,
} from "./explorer-media";
import { useMediaBrowserListing } from "./media-actions";
import { useSharedBrowserListing, type SharedLocation } from "./shared-actions";
import { useDocumentMedia } from "../managed/media-store";
import type { MediaLocation } from "./explorer-media";

/** A detail section a test or walk can find. */
const DETAIL_SECTION_ATTR = "data-detail-section";

/** The item the card describes: the selection in the current folder, else the folder. */
export function detailItem(
  folder: ManagedFolder | null,
  items: readonly ExplorerItem[],
  selection: string | null,
): ExplorerItem | null {
  const selected = selection
    ? items.find((item) => item.id === selection)
    : undefined;
  if (selected) return selected;
  return folder ? { kind: "folder", id: folder.id, folder } : null;
}

/** The panel's one frame: what the Details panel of an open document is, docked in the Explorer. */
export function ExplorerPanel({ folder }: { folder: ManagedFolder | null }) {
  const media = useExplorer((s) => s.media);
  const shared = useExplorer((s) => s.shared);
  const blocks = useExplorer((s) => s.blocks);
  const multi = useExplorer(selectedIds);
  return (
    <div
      data-slot="details-panel"
      data-host="explorer"
      className="flex flex-col gap-2"
    >
      {multi && (blocks || media) ? (
        // Blocks and media offer no batch action: the card says how many are selected.
        <BatchCard ids={multi} items={[]} />
      ) : blocks ? (
        <BlocksDetails blocks={blocks} />
      ) : media ? (
        <MediaDetails media={media} />
      ) : shared ? (
        <SharedDetails shared={shared} />
      ) : (
        <LibraryDetails folder={folder} />
      )}
    </div>
  );
}

/** DG-300: the selected folder shared with the person, as the library's folder card says it. */
function SharedDetails({ shared }: { shared: SharedLocation }) {
  const selection = useExplorer((s) => s.selection);
  const known = useKnownFolders();
  const { items } = useSharedBrowserListing(shared);
  const multi = useExplorer(selectedIds);
  if (multi) return <BatchCard ids={multi} items={items} />;
  const item = items.find((entry) => entry.id === selection);
  if (item?.kind === "folder")
    return <FolderCard key={item.id} item={item} known={known} />;
  return (
    <Text variant="meta" tone="muted">
      {EXPLORER_LABELS.detailEmpty}
    </Text>
  );
}

function LibraryDetails({ folder }: { folder: ManagedFolder | null }) {
  const selection = useExplorer((s) => s.selection);
  const known = useKnownFolders();
  const { items, catalogFolder } = useBrowserListing(folder, known);
  const multi = useExplorer(selectedIds);
  if (multi) return <BatchCard ids={multi} items={items} />;
  const selected = detailItem(folder, items, selection);
  const item: ExplorerItem | null =
    catalogFolder && selected?.kind === "folder" && selected.id === folder?.id
      ? { kind: "catalog-folder", id: catalogFolder.id, catalog: catalogFolder }
      : selected;
  if (!item)
    return (
      <Text variant="meta" tone="muted">
        {EXPLORER_LABELS.detailEmpty}
      </Text>
    );
  if (item.kind === "folder")
    return <FolderCard key={item.id} item={item} known={known} />;
  if (item.kind === "document")
    return <DocumentCard key={item.id} item={item} known={known} />;
  if (item.kind === "media-folder" || item.kind === "media-item") return null;
  if (item.kind === "block-item") return null;
  // DG-300: the person's own Shared folders have nothing to describe beyond their name.
  if (item.kind === "shared-folder") return null;
  if (item.kind === "catalog-entry")
    return <CatalogEntryCard key={item.id} item={item} />;
  return <CatalogCard item={item} />;
}

/**
 * DG-154: a multi-selection's card — how many items, and the batch actions every one of them
 * offers (Move…, Move to Trash…), as gray plates. Each opens one dialog for the whole batch.
 */
function BatchCard({
  ids,
  items,
}: {
  ids: readonly string[];
  items: readonly ExplorerItem[];
}) {
  const menuOf = useItemMenuResolver();
  const offer = batchOffer(itemsOf(items, ids), (item, entry) =>
    menuOf(item).entries.some((e) => e.id === entry),
  );
  return (
    <div data-slot="explorer-batch" className="flex flex-col gap-3">
      <Heading icon={null} name={EXPLORER_LABELS.selectedCount(ids.length)} />
      {offer.move || offer.trash ? (
        <div
          role="group"
          aria-label={EXPLORER_LABELS.actions}
          className="flex flex-wrap items-center gap-2"
        >
          {offer.move ? (
            <Button
              variant="secondary"
              size="sm"
              data-batch-action="move"
              onClick={() =>
                openAction({ kind: "move-batch", targets: offer.move! })
              }
            >
              <FolderInput aria-hidden="true" />
              {NAV_LABELS.move}
            </Button>
          ) : null}
          {offer.trash ? (
            <Button
              variant="secondary"
              size="sm"
              data-batch-action="trash"
              onClick={() =>
                openAction({ kind: "trash-batch", targets: offer.trash! })
              }
            >
              <Trash2 aria-hidden="true" />
              {TRASH_COPY.menu}
            </Button>
          ) : null}
        </div>
      ) : (
        <Text variant="meta" tone="muted">
          {EXPLORER_LABELS.noBatchAction}
        </Text>
      )}
    </div>
  );
}

/** The card's facts: a term and its value per line; a line without a value is left out. */
function Facts({ rows }: { rows: readonly [string, ReactNode][] }) {
  const shown = rows.filter(
    ([, value]) => value !== null && value !== undefined && value !== "",
  );
  if (shown.length === 0) return null;
  return (
    <Descriptions className="gap-y-1.5 text-meta">
      {shown.map(([term, value]) => (
        <DescriptionsItem key={term} label={term}>
          {value}
        </DescriptionsItem>
      ))}
    </Descriptions>
  );
}

/**
 * The item's actions: its main one as a button, the rest in its "…" menu. A dialog hands focus
 * back to the button or the menu's button.
 */
function Actions({
  name,
  primary,
  entries,
}: {
  name: string;
  /** The main action's id, in order of preference; none: everything is in the menu. */
  primary: readonly string[];
  entries: readonly DrawnMenuEntry[];
}) {
  if (entries.length === 0) return null;
  const main = primary
    .map((id) => entries.find((entry) => entry.id === id))
    .find((entry) => entry !== undefined);
  const more = entries.filter((entry) => entry !== main);
  return (
    <div
      role="group"
      aria-label={EXPLORER_LABELS.actions}
      className="flex items-center gap-2"
    >
      {main ? (
        <Button
          size="sm"
          className="min-w-0 flex-1"
          data-detail-action={main.id}
          onClick={(event) => main.run(event.currentTarget)}
        >
          <main.Icon aria-hidden="true" />
          <span className="truncate">{main.label}</span>
        </Button>
      ) : null}
      <ItemActionsMenu name={name} entries={more} variant="outline" />
    </div>
  );
}

function Heading({
  icon,
  name,
  sub,
}: {
  icon: ReactNode;
  name: string;
  sub?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      {icon}
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="break-words text-body font-semibold">{name}</h2>
        {sub}
      </div>
    </div>
  );
}

function Section({
  id,
  heading,
  children,
}: {
  id?: "history" | "used-in" | "access" | "people";
  heading?: string;
  children: ReactNode;
}) {
  return (
    <section
      {...(id ? { [DETAIL_SECTION_ATTR]: id } : {})}
      className="flex flex-col gap-2 border-t border-border pt-3 text-body"
    >
      {heading ? (
        <h3 className="text-meta font-medium text-muted-foreground">
          {heading}
        </h3>
      ) : null}
      {children}
    </section>
  );
}

/** A person on the card: their picture, their name and what they are to the item. */
function PersonLine({
  subjectId,
  name,
  role,
  meta,
  place,
  line,
}: {
  subjectId: string | null;
  name: string;
  role: string;
  meta?: string;
  place: PersonPlace;
  /** The card's line (DG-665). */
  line: string;
}) {
  return (
    <li data-slot="detail-person" className="flex min-w-0 items-center gap-2">
      <PersonButton person={{ subjectId, name }} place={place} line={line} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate" title={name}>
          {name}
        </span>
        {meta ? (
          <Text as="span" variant="meta" tone="muted">
            {meta}
          </Text>
        ) : null}
      </span>
      <Text as="span" variant="meta" tone="muted" className="shrink-0">
        {role}
      </Text>
    </li>
  );
}

/** People named inline (a folder's owners): each with their picture. */
function PeopleInline({
  people,
}: {
  people: readonly {
    subjectId: string | null;
    name: string;
    /** A group's grant: drawn as a team. */
    kind?: "team";
  }[];
}) {
  return (
    <span className="flex flex-col gap-1">
      {people.map((person, index) => (
        <span
          key={person.subjectId ?? `${person.name}-${index}`}
          className="flex min-w-0 items-center gap-1.5"
        >
          {person.kind === "team" ? (
            // A team is no person: its face has no card.
            <PersonFace
              subjectId={person.subjectId}
              name={person.name}
              kind={person.kind}
              size="xs"
            />
          ) : (
            <span className="-m-0.5 inline-flex shrink-0">
              <PersonButton
                person={{ subjectId: person.subjectId, name: person.name }}
                size="xs"
                place="owner"
                line={EXPLORER_LABELS.roleOwner}
              />
            </span>
          )}
          <span className="truncate">{person.name}</span>
        </span>
      ))}
    </span>
  );
}

/** The folder's path from its area root, as the breadcrumb names it. */
function pathText(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
  personalRootId: string | null,
): string {
  return explorerBreadcrumb(folder, known)
    .map((step) =>
      step.id === personalRootId
        ? AREA_LABELS.personal
        : sharedFolderLabel(step).name,
    )
    .join(" / ");
}

function usePersonalRootId(): string | null {
  return useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area.root.id : null,
  );
}

/** Which area a folder is in. */
function areaOf(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
  personalRootId: string | null,
): string {
  if (inCatalogArea(folder.id, known)) return AREA_LABELS.catalog;
  if (inPublicTree(folder.id, known)) return AREA_LABELS.public;
  const inPersonal =
    personalRootId !== null &&
    explorerBreadcrumb(folder, known).some((f) => f.id === personalRootId);
  return inPersonal ? AREA_LABELS.personal : AREA_LABELS.shared;
}

/** Folder actions: everything its menu offers but Open (it is open) and Import file. */
const FOLDER_ACTIONS = new Set([
  "new-folder",
  "new-diagram",
  "share",
  "access",
  "rename",
  "move",
  "delete",
]);

/** A folder's main action: sharing it, else (a reader) seeing who has access. */
const FOLDER_PRIMARY = ["share", "access"] as const;

function FolderCard({
  item,
  known,
}: {
  item: Extract<ExplorerItem, { kind: "folder" }>;
  known: readonly ManagedFolder[];
}) {
  const { folder } = item;
  const session = useManagedSession();
  const personalRootId = usePersonalRootId();
  const entries = useItemEntries(item);
  const facts = useItemFacts(item);
  const docs = useManagedNav((s) => s.documents[folder.id]);
  const target = useMemo(() => ({ kind: "folder" as const, folder }), [folder]);
  const { load, retry } = useAccessLoad(target);
  // What it holds: its documents load as the tree's do when it opens.
  useEffect(() => {
    if (!docs) void managedNavActions.loadDocuments(folder.id);
  }, [docs, folder.id]);

  const area = areaOf(folder, known, personalRootId);
  const inPublic = area === AREA_LABELS.public || area === AREA_LABELS.catalog;
  const manages = managesFolder(session, folder, known);
  const grants = load.kind === "ready" ? load.grants : null;
  const self = session?.subject.id ?? null;
  const ownerGrants = (grants ?? [])
    .filter((grant) => grant.role === "folder-owner")
    .map((grant) => ({
      subjectId: grant.principal.subjectId,
      name:
        self !== null && grant.principal.subjectId === self
          ? EXPLORER_LABELS.you
          : grant.principal.displayName,
      ...(grant.principal.type === "user" ? {} : { kind: "team" as const }),
    }));
  // Before the grants load: the owner the folder names (a card's "in X's Personal" is no name).
  const ownerName =
    folder.ownerDisplay ??
    (ownsFolder(session, folder)
      ? EXPLORER_LABELS.you
      : (folder.owner?.displayName ?? null));
  const owners =
    ownerGrants.length > 0 ? (
      <PeopleInline people={ownerGrants} />
    ) : ownerName ? (
      <PeopleInline people={[{ subjectId: facts.ownerId, name: ownerName }]} />
    ) : null;
  const ownGrant = grants?.find(
    (grant) => self !== null && grant.principal.subjectId === self,
  );
  // Your role: managing it, else reading Public, else your own grant when it was readable.
  const role = manages
    ? area === AREA_LABELS.personal
      ? EXPLORER_LABELS.roleOwner
      : ROLE_LABELS["folder-owner"]
    : inPublic
      ? ROLE_LABELS.reader
      : ownGrant
        ? ROLE_LABELS[ownGrant.role]
        : null;
  const children = childFolders(known, folder.id).length;
  const contents = docs
    ? EXPLORER_LABELS.count(children, docs.items.length, hasMoreDocuments(docs))
    : null;
  const name = folder.id === personalRootId ? AREA_LABELS.personal : facts.name;

  return (
    <div data-detail-kind="folder" className="flex flex-col gap-3">
      <Heading
        icon={
          <Folder
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
        }
        name={name}
        sub={
          <Text as="span" variant="meta" tone="muted">
            {EXPLORER_LABELS.folder}
          </Text>
        }
      />
      <Actions
        name={name}
        primary={FOLDER_PRIMARY}
        entries={entries.filter((entry) => FOLDER_ACTIONS.has(entry.id))}
      />
      <FolderTabs
        details={
          <div className="flex flex-col gap-3">
            <Facts
              rows={[
                [EXPLORER_LABELS.owners, owners],
                [EXPLORER_LABELS.area, area],
                [
                  EXPLORER_LABELS.location,
                  pathText(folder, known, personalRootId),
                ],
                [EXPLORER_LABELS.created, itemTime(facts.createdAt)],
                [EXPLORER_LABELS.modified, itemTime(facts.updatedAt)],
                [EXPLORER_LABELS.role, role],
                [
                  EXPLORER_LABELS.access,
                  folder.accessMode === "restricted"
                    ? EXPLORER_LABELS.accessRestricted
                    : EXPLORER_LABELS.accessInherited,
                ],
                [EXPLORER_LABELS.contents, contents],
              ]}
            />
            {/* DG-319: a folder's tags; an area folder or a Personal root has none. */}
            {folder.slot || folder.id === personalRootId ? null : (
              <ItemTagsSection
                key={folder.id}
                target={{ kind: "folder", id: folder.id }}
                initial={folder.tags}
              />
            )}
          </div>
        }
        access={
          <AccessBody
            target={target}
            load={load}
            selfId={self}
            onRetry={retry}
          />
        }
      />
    </div>
  );
}

/** A folder's panel tabs: its facts, and who has access (the same tab strip as a document's). */
function FolderTabs({
  details,
  access,
}: {
  details: ReactNode;
  access: ReactNode;
}) {
  const [tab, setTab] = useState<"details" | "access">("details");
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as "details" | "access")}
      className="flex flex-col gap-3"
    >
      <TabsList
        aria-label={DETAILS_LABELS.tabList}
        className="h-auto flex-wrap justify-start"
      >
        <TabsTrigger value="details" data-details-tab="details">
          {DETAILS_LABELS.tabs.details}
        </TabsTrigger>
        <TabsTrigger value="access" data-details-tab="access">
          {DETAILS_LABELS.tabs.access}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="details">{details}</TabsContent>
      <TabsContent
        value="access"
        forceMount
        data-detail-section="access"
        className="data-[state=inactive]:hidden"
      >
        {access}
      </TabsContent>
    </Tabs>
  );
}

/** Document actions, in this order (History and Used in are sections below them). */
const DOCUMENT_ACTIONS = [
  "open",
  "rename",
  "move",
  "copy",
  "submit",
  "publish",
  "share",
  "access",
  "delete",
] as const;

function DocumentCard({
  item,
  known,
}: {
  item: Extract<ExplorerItem, { kind: "document" }>;
  known: readonly ManagedFolder[];
}) {
  const { listing, draft } = item;
  const personalRootId = usePersonalRootId();
  const entries = useItemEntries(item);
  const facts = useItemFacts(item);
  const parent = known.find((folder) => folder.id === listing.folderId);
  // Share… is its folder's: access is granted per folder.
  const parentEntries = useItemEntries(
    parent ? { kind: "folder", id: parent.id, folder: parent } : null,
  );
  const share = parentEntries.find((entry) => entry.id === "share");
  const byId = new Map<string, DrawnMenuEntry>(
    entries.map((entry) => [entry.id, entry]),
  );
  if (share) byId.set("share", share);
  const actions: DrawnMenuEntry[] = DOCUMENT_ACTIONS.flatMap((id) => {
    const entry = byId.get(id);
    return entry ? [entry] : [];
  });
  // DG-157: a Markdown document the person authors has a Media folder, entered from here.
  if (draft && listing.kind === "doc")
    actions.splice(1, 0, {
      id: "open-media",
      label: MEDIA_LABELS.openMedia,
      Icon: Images,
      dialog: false,
      run: () => {
        explorerActions.openMedia(listing.id);
        // The card goes; focus moves into the Media list, as Open on a folder does.
        focusBrowser();
      },
    });
  // DG-165: and a Blocks location beside it, entered the same way.
  if (draft && listing.kind === "doc")
    actions.splice(2, 0, {
      id: "open-blocks",
      label: BLOCKS_EXPLORER_LABELS.openBlocks,
      Icon: LayoutTemplate,
      dialog: false,
      run: () => {
        explorerActions.openBlocks(listing.id);
        focusBrowser();
      },
    });
  const offers = (id: string) => entries.some((entry) => entry.id === id);
  const Icon = kindListIcon(listing.kind);
  // Its saved versions, read once for its contributors and its recent activity.
  const history = useRevisions(draft && offers("history") ? draft : null);
  const detailTab = useExplorer((s) =>
    s.detailTab?.for === listing.id ? s.detailTab.tab : "details",
  );
  const manageAccess = (opener: HTMLElement) => byId.get("access")?.run(opener);

  const summary = (
    <div className="flex flex-col gap-3">
      <DocumentPeople
        owner={facts.owner}
        ownerId={facts.ownerId}
        history={history}
      />
      <Section heading={EXPLORER_LABELS.facts}>
        <Facts
          rows={[
            [EXPLORER_LABELS.kind, kindLabel(listing.kind)],
            [EXPLORER_LABELS.created, itemTime(facts.createdAt)],
            [EXPLORER_LABELS.modified, itemTime(facts.updatedAt)],
            [EXPLORER_LABELS.status, facts.status],
            [
              EXPLORER_LABELS.location,
              parent ? pathText(parent, known, personalRootId) : null,
            ],
            [
              EXPLORER_LABELS.visibility,
              draft
                ? draft.visibility === "private"
                  ? MANAGED_FILE_LABELS.private
                  : MANAGED_FILE_LABELS.shared
                : null,
            ],
            [
              EXPLORER_LABELS.publication,
              "publicationNumber" in listing
                ? PROPOSAL_LABELS.number(listing.publicationNumber)
                : null,
            ],
          ]}
        />
      </Section>
      {/* DG-319: the document's tags, edited here by whoever may edit it. */}
      <ItemTagsSection
        key={listing.id}
        target={{ kind: "document", id: listing.id }}
        initial={listing.tags}
      />
      {history ? <RecentActivity history={history} /> : null}
      {draft && draft.kind === "doc" ? (
        <DocumentFields document={draft} />
      ) : null}
    </div>
  );

  return (
    <div data-detail-kind="document" className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-md border border-border bg-card">
        <TileCover item={item} />
      </div>
      <Heading
        icon={
          <Icon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
        }
        name={listing.title}
        sub={
          <span className="flex flex-wrap items-center gap-1.5">
            <Text as="span" variant="meta" tone="muted">
              {kindLabel(listing.kind)}
            </Text>
            {facts.status ? (
              <Badge variant="outline">{facts.status}</Badge>
            ) : null}
          </span>
        }
      />
      <Actions name={listing.title} primary={["open"]} entries={actions} />
      {draft ? (
        <DocumentTabs
          draft={draft}
          tab={detailTab}
          onTab={explorerActions.setDetailTab}
          facts={summary}
          manageAccess={manageAccess}
        />
      ) : (
        // A publication the person only reads has no draft to open here: its facts, and
        // where it is used.
        <>
          {summary}
          {offers("used-in") ? (
            <Section id="used-in">
              <UsedInCardSection
                componentId={listing.id}
                empty={USED_IN_LABELS.empty}
              />
            </Section>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * The document's tabs: the same Details panel body an open document has, for a document loaded
 * here by id (its saved versions need its ETag). Loading ends after 8 seconds with "Could not
 * load" and Retry, as the panel's tabs do.
 */
function DocumentTabs({
  draft,
  tab,
  onTab,
  facts,
  manageAccess,
}: {
  draft: ManagedDocument;
  tab: DetailsTab;
  onTab: (tab: DetailsTab) => void;
  facts: ReactNode;
  manageAccess: (opener: HTMLElement) => void;
}) {
  const session = useManagedSession();
  const { state, retry } = useLoadedDocument(draft.id, draft.headRevisionId);
  // The tab strip is there at once, from the listing's document (a menu's History focuses its
  // tab before the read returns); the Versions list waits for the ETag the read brings.
  if (state.kind === "loading") {
    const early = detailsTabsFor({
      kind: draft.kind,
      history: documentPermissions(session, draft).history,
    });
    return (
      <DetailsTabs
        document={draft}
        offered={early}
        tab={early.includes(tab) ? tab : (early[0] ?? "details")}
        onTab={onTab}
        etag={null}
        canRestore={false}
        subjectId={session?.subject.id ?? null}
        onRestored={retry}
        facts={facts}
        manageAccess={manageAccess}
      />
    );
  }
  if (state.kind === "error")
    return (
      <>
        <LoadFailure message={state.message} onRetry={retry} />
        {facts}
      </>
    );
  const { document, etag } = state;
  const history = documentPermissions(session, document).history;
  const tabs = detailsTabsFor({ kind: document.kind, history });
  return (
    <DetailsTabs
      document={document}
      offered={tabs}
      tab={tabs.includes(tab) ? tab : (tabs[0] ?? "details")}
      onTab={onTab}
      etag={history ? etag : null}
      canRestore={sessionOffers(session, "history.restore")}
      subjectId={session?.subject.id ?? null}
      onRestored={retry}
      facts={facts}
      manageAccess={manageAccess}
    />
  );
}

type LoadedDocument =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; document: ManagedDocument; etag: string };

/** A document read by id, with its ETag; reads again when its head moves or on Retry. */
function useLoadedDocument(id: string, head: string) {
  const [state, setState] = useState<LoadedDocument>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setState({ kind: "loading" });
    withDeadline((signal) => managedClient().getDocument(id, signal), {
      signal: request.signal,
    })
      .then((read) => {
        if (!request.signal.aborted)
          setState({ kind: "ready", document: read.value, etag: read.etag });
      })
      .catch((error: unknown) => {
        if (!request.signal.aborted)
          setState({ kind: "error", message: loaderErrorMessage(error) });
      });
    return () => request.abort();
  }, [id, head, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, retry };
}

/** How many saved versions the card lists; the document's History has them all. */
const HISTORY_SUMMARY_LIMIT = 3;

/**
 * How many saved versions the card reads for its contributors: one page, so a long-lived
 * document names who worked on its latest versions and says so (the listing does not carry
 * every contributor; the server's page limit is 100).
 */
const CONTRIBUTOR_SCAN_LIMIT = 50;

type HistoryState =
  | { kind: "loading" }
  | { kind: "error"; message: string; retry: () => void }
  | { kind: "ready"; revisions: ManagedRevision[]; more: boolean };

/**
 * One page of a document's saved versions, newest first, under the shared 8 second deadline
 * (DG-190): no answer by then rejects with the loader's timeout, which the card shows as
 * "Could not load" with Retry.
 */
export function readRecentRevisions(
  documentId: string,
  options: DeadlineOptions = {},
) {
  return withDeadline(
    (signal) =>
      managedClient().listRevisions(documentId, {
        limit: CONTRIBUTOR_SCAN_LIMIT,
        signal,
      }),
    options,
  );
}

/** A document's latest saved versions, newest first; `null` when its history is not readable. */
function useRevisions(document: ManagedDocument | null): HistoryState | null {
  const [state, setState] = useState<HistoryState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const id = document?.id ?? null;
  const head = document?.headRevisionId ?? null;
  useEffect(() => {
    if (id === null) return;
    const request = new AbortController();
    setState({ kind: "loading" });
    // DG-190: the shared 8 second deadline, then "Could not load" with Retry.
    readRecentRevisions(id, { signal: request.signal })
      .then((page) => {
        if (!request.signal.aborted)
          setState({
            kind: "ready",
            revisions: page.items,
            more: page.nextCursor !== null,
          });
      })
      .catch((error: unknown) => {
        if (!request.signal.aborted)
          setState({
            kind: "error",
            message: loaderErrorMessage(error),
            retry: () => setAttempt((n) => n + 1),
          });
      });
    return () => request.abort();
  }, [id, head, attempt]);
  return id === null ? null : state;
}

interface Contributor {
  subjectId: string;
  name: string;
  versions: number;
}

/** Everyone but the owner who saved one of `revisions`, most versions first. */
export function contributorsOf(
  revisions: readonly Pick<ManagedRevision, "actorId" | "author">[],
  ownerId: string | null,
  selfId: string | null,
): Contributor[] {
  const byId = new Map<string, Contributor>();
  for (const revision of revisions) {
    if (revision.actorId === ownerId) continue;
    const known = byId.get(revision.actorId);
    if (known) known.versions += 1;
    else
      byId.set(revision.actorId, {
        subjectId: revision.actorId,
        name: revisionAuthor(revision, selfId),
        versions: 1,
      });
  }
  return [...byId.values()].sort((a, b) => b.versions - a.versions);
}

/** Who owns the document and who else saved its latest versions. */
function DocumentPeople({
  owner,
  ownerId,
  history,
}: {
  owner: string | null;
  ownerId: string | null;
  history: HistoryState | null;
}) {
  const session = useManagedSession();
  const self = session?.subject.id ?? null;
  const contributors =
    history?.kind === "ready"
      ? contributorsOf(history.revisions, ownerId, self)
      : [];
  if (!owner && contributors.length === 0 && history?.kind !== "loading")
    return null;
  return (
    <Section id="people" heading={EXPLORER_LABELS.people}>
      <ul className="flex flex-col gap-2">
        {owner ? (
          <PersonLine
            subjectId={ownerId}
            name={owner}
            role={EXPLORER_LABELS.roleOwner}
            place="owner"
            line={EXPLORER_LABELS.roleOwner}
          />
        ) : null}
        {contributors.map((person) => (
          <PersonLine
            key={person.subjectId}
            subjectId={person.subjectId}
            name={person.name}
            role={EXPLORER_LABELS.contributor}
            meta={EXPLORER_LABELS.versions(person.versions)}
            place="other"
            line={`${EXPLORER_LABELS.contributor} · ${EXPLORER_LABELS.versions(person.versions)}`}
          />
        ))}
      </ul>
      {history?.kind === "loading" ? (
        <Text variant="meta" tone="muted" role="status">
          {HISTORY_LABELS.loading}
        </Text>
      ) : history?.kind === "ready" ? (
        <Text variant="meta" tone="muted">
          {contributors.length === 0
            ? EXPLORER_LABELS.noContributors
            : history.more
              ? EXPLORER_LABELS.contributorsPartial(history.revisions.length)
              : null}
        </Text>
      ) : null}
    </Section>
  );
}

/** The last few saved versions, read-only (restoring and comparing stay on History). */
function RecentActivity({ history }: { history: HistoryState }) {
  const session = useManagedSession();
  const self = session?.subject.id ?? null;
  return (
    <Section id="history" heading={EXPLORER_LABELS.activity}>
      {history.kind === "loading" ? (
        <Text variant="meta" tone="muted" role="status">
          {HISTORY_LABELS.loading}
        </Text>
      ) : history.kind === "error" ? (
        <LoadFailureLine message={history.message} onRetry={history.retry} />
      ) : history.revisions.length === 0 ? (
        <Text variant="meta" tone="muted">
          {HISTORY_LABELS.empty}
        </Text>
      ) : (
        <ul className="flex flex-col gap-2">
          {history.revisions.slice(0, HISTORY_SUMMARY_LIMIT).map((revision) => {
            const author = revisionAuthor(revision, self);
            return (
              <li key={revision.id} className="flex min-w-0 gap-2">
                <span className="-mx-0.5 -mb-0.5 flex shrink-0 self-start">
                  <PersonButton
                    person={{
                      subjectId: revision.actorId,
                      // The row says "You"; a card is titled with the name.
                      name:
                        session && revision.actorId === self
                          ? session.subject.displayName
                          : author,
                    }}
                    size="xs"
                    place="history"
                    line={EXPLORER_LABELS.versionFrom(
                      formatWhen(revision.createdAt),
                    )}
                  />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="break-words">
                    {revision.summary || HISTORY_LABELS.noSummary}
                  </span>
                  <Text as="span" variant="meta" tone="muted">
                    {formatWhen(revision.createdAt)} · {author}
                  </Text>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

const noop = () => undefined;

/** A Markdown document's fields to fill in, from its current draft; read-only here. */
function DocumentFields({ document }: { document: ManagedDocument }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const request = new AbortController();
    setText(null);
    managedClient()
      .getRevision(document.id, document.headRevisionId, request.signal)
      .then((revision) => {
        if (!request.signal.aborted) setText(revision.yaml);
      })
      .catch(() => {
        /* The fields are optional here: the document page shows them. */
      });
    return () => request.abort();
  }, [document.id, document.headRevisionId]);
  return text ? (
    <div className="border-t border-border pt-3 empty:hidden">
      <DocumentFieldsPanel text={text} onChange={noop} readOnly />
    </div>
  ) : null;
}

/** A catalog folder: its facts and where it is shown in full. */
function CatalogCard({
  item,
}: {
  item: Extract<ExplorerItem, { kind: "catalog-folder" }>;
}) {
  return (
    <div data-detail-kind="catalog" className="flex flex-col gap-3">
      <Heading
        icon={
          <Library
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
        }
        name={item.catalog.name}
        sub={
          <Text as="span" variant="meta" tone="muted">
            {catalogFolderKind(item.catalog)}
          </Text>
        }
      />
      <Facts
        rows={[
          [EXPLORER_LABELS.area, AREA_LABELS.catalog],
          [EXPLORER_LABELS.vendor, item.catalog.vendor],
        ]}
      />
      <CatalogLinks item={item} />
    </div>
  );
}

/**
 * A catalog entry: the Catalog page's entry content in the panel (`EntryContent`: its mark,
 * name, kind, description, "Use in", Create component as the primary action with the rest in its
 * "…" menu, and the YAML snippets).
 */
function CatalogEntryCard({
  item,
}: {
  item: Extract<ExplorerItem, { kind: "catalog-entry" }>;
}) {
  const editable = useCatalogEntryEditable(item.entry);
  return (
    <div data-detail-kind="catalog" className="flex flex-col gap-3">
      <div data-slot="entry-view" className="flex min-w-0 flex-col gap-6">
        <EntryContent
          entry={item.entry}
          readOnly={!editable}
          onDeleted={() => explorerActions.select(null)}
        />
      </div>
      <CatalogLinks item={item} />
    </div>
  );
}

/** The item's menu entry ("Open on the Catalog page"): a link, which the route change follows. */
function CatalogLinks({
  item,
}: {
  item: Extract<ExplorerItem, { kind: "catalog-folder" | "catalog-entry" }>;
}) {
  const entries = useItemEntries(item);
  return entries.map((entry) =>
    entry.href ? (
      <Button
        key={entry.id}
        asChild
        variant="outline"
        size="sm"
        className="self-start"
      >
        <a href={entry.href} data-detail-action={entry.id}>
          <entry.Icon aria-hidden="true" />
          {entry.label}
        </a>
      </Button>
    ) : null,
  );
}

// ── DG-165: a document's Blocks ────────────────────────────────────────────────────────

/** The detail card of a document's Blocks: the selected block, else a hint. */
function BlocksDetails({ blocks }: { blocks: BlocksLocation }) {
  const selection = useExplorer((s) => s.selection);
  const { items } = useBlocksBrowserListing(blocks);
  const item = selection
    ? items.find((entry) => entry.id === selection)
    : undefined;
  if (!item || item.kind !== "block-item")
    return (
      <Text variant="meta" tone="muted">
        {BLOCKS_EXPLORER_LABELS.detailEmpty}
      </Text>
    );
  return <BlockCard key={item.id} item={item} />;
}

function BlockCard({
  item,
}: {
  item: Extract<ExplorerItem, { kind: "block-item" }>;
}) {
  const { block } = item;
  const Icon = BLOCK_KIND_ICONS[block.kind];
  const kind = blockKindLabel(block);
  const entries = useItemEntries(item);
  return (
    <div data-detail-kind={item.kind} className="flex flex-col gap-3">
      <Heading
        icon={
          <Icon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
        }
        name={block.title}
        sub={
          <Text as="span" variant="meta" tone="muted">
            {BLOCKS_EXPLORER_LABELS.block}
          </Text>
        }
      />
      <Actions name={block.title} primary={["open"]} entries={entries} />
      <Facts
        rows={[
          [BLOCKS_EXPLORER_LABELS.kind, kind],
          [
            BLOCKS_EXPLORER_LABELS.version,
            BLOCKS_EXPLORER_LABELS.versionText(block.revision.number),
          ],
          [BLOCKS_EXPLORER_LABELS.addedAt, formatWhen(block.createdAt)],
          [
            BLOCKS_EXPLORER_LABELS.changedAt,
            formatWhen(block.revision.createdAt),
          ],
          [
            BLOCKS_EXPLORER_LABELS.inDocument,
            block.pinnedInHead
              ? BLOCKS_EXPLORER_LABELS.yes
              : BLOCKS_EXPLORER_LABELS.no,
          ],
        ]}
      />
    </div>
  );
}

// ── DG-157: a document's Media ────────────────────────────────────────────────────────

/** The detail card of a document's Media: the selected picture or folder, else the folder shown. */
function MediaDetails({ media }: { media: MediaLocation }) {
  const selection = useExplorer((s) => s.selection);
  const { items } = useMediaBrowserListing(media);
  const listing = useDocumentMedia(media.documentId).listing;
  const selected = selection
    ? items.find((item) => item.id === selection)
    : undefined;
  const shownId = listing
    ? resolveMediaFolderId(listing, media.folderId)
    : null;
  const shown = shownId
    ? listing?.folders.find((f) => f.id === shownId)
    : undefined;
  const item: ExplorerItem | null =
    selected ??
    (shown && listing
      ? {
          kind: "media-folder",
          id: shown.id,
          documentId: media.documentId,
          folder: shown,
          canWrite: listing.canWrite,
        }
      : null);
  if (!item || (item.kind !== "media-folder" && item.kind !== "media-item"))
    return (
      <Text variant="meta" tone="muted">
        {MEDIA_LABELS.detailEmpty}
      </Text>
    );
  return <MediaCard key={item.id} item={item} />;
}

function MediaCard({
  item,
}: {
  item: Extract<ExplorerItem, { kind: "media-folder" | "media-item" }>;
}) {
  const entries = useItemEntries(item);
  const picture = item.kind === "media-item";
  const Icon = picture ? ImageIcon : Folder;
  const value = picture ? item.item : item.folder;
  return (
    <div data-detail-kind={item.kind} className="flex flex-col gap-3">
      {picture ? (
        <MediaPreview documentId={item.documentId} item={item.item} />
      ) : null}
      <Heading
        icon={
          <Icon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
        }
        name={value.name}
        sub={
          <Text as="span" variant="meta" tone="muted">
            {picture ? MEDIA_LABELS.picture : MEDIA_LABELS.folder}
          </Text>
        }
      />
      <Actions
        name={value.name}
        primary={[]}
        entries={entries.filter((entry) => entry.id !== "open")}
      />
      <Facts
        rows={
          picture
            ? [
                [MEDIA_LABELS.type, pictureTypeLabel(item.item.contentType)],
                [MEDIA_LABELS.size, formatBytes(item.item.byteLength)],
                [MEDIA_LABELS.addedAt, formatWhen(item.item.createdAt)],
                [
                  MEDIA_LABELS.usedInDocument,
                  item.item.linkedInHead ? MEDIA_LABELS.yes : MEDIA_LABELS.no,
                ],
              ]
            : [[MEDIA_LABELS.addedAt, formatWhen(item.folder.createdAt)]]
        }
      />
      {item.canWrite ? null : (
        <Text variant="meta" tone="muted">
          {MEDIA_LABELS.readOnly}
        </Text>
      )}
    </div>
  );
}

/**
 * The selected picture, loaded through the content route the editor's pictures use: a linked
 * picture through the listing's revision, so a reader of the published revision sees it too.
 */
function MediaPreview({
  documentId,
  item,
}: {
  documentId: string;
  item: MediaItem;
}) {
  const [failed, setFailed] = useState(false);
  // The card shows an item of this listing, so it is loaded; without one, the URL of before.
  const revisionId = useDocumentMedia(documentId).listing?.revisionId;
  const { assetId, linkedInHead } = item;
  const src = useMemo(() => {
    try {
      return revisionId === undefined
        ? documentAssetUrl(assetId)
        : mediaPictureUrl({ revisionId }, { assetId, linkedInHead });
    } catch {
      return null;
    }
  }, [assetId, linkedInHead, revisionId]);
  return (
    <div
      data-slot="media-preview"
      className="flex min-h-24 items-center justify-center overflow-hidden rounded-md border border-border bg-card"
    >
      {src && !failed ? (
        <img
          src={src}
          alt={MEDIA_LABELS.previewAlt(item.name)}
          className="max-h-64 w-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <Text variant="meta" tone="muted" className="p-3">
          {MEDIA_LABELS.previewFailed}
        </Text>
      )}
    </div>
  );
}
