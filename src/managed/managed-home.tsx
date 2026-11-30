/**
 * Home with a session (DG-56; owner decisions of 2026-10-04 and 2026-10-06).
 * It has Home's landing design, drawn from the shared parts (`home/landing-parts.tsx`): 01 the
 * welcome with the sign-in screen's blueprint drawn on the sheet, the same for everyone (owner
 * request 2026-10-17), 02 "Recently opened" cover cards (before anything was opened, the newest Public
 * diagrams), 03 the places to go next, and 04 the Personal and "Shared with me" folders.
 * It reads only the managed API: documents, texts and covers come from
 * `use-managed-compiled.ts`, the recent list from `recent-store.ts` (the server read of the signed-in person). A folder
 * tile opens the folder in the explorer (DG-153); the Personal and Shared entries of the
 * library band show their area in the sidebar. The library band also
 * links Home's collection pages (Diagrams, Components, Templates, Catalog), the shared browser
 * page over hosted data (DG-111 step 2).
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ClipboardCheck,
  FilePlus,
  Folder,
  FolderLock,
  Lock,
  Package,
  Trash2,
  Users,
} from "lucide-react";
import {
  Badge,
  Button,
  Heading,
  SectionHeader,
  Text,
  useSidebar,
} from "@elabs-ai/components-ui";
import { toHash } from "../routes/use-hash";
import { profileActions, useProfile } from "./profile/profile-store";
import { FingerprintCover, hasFingerprint } from "../home/fingerprint-cover";
import { DiagramCardPreview } from "../home/diagram-card-preview";
import { usePreviewVisible } from "../home/use-preview-visible";
import { browseCollection } from "../home/browser-navigation";
import { AssetCover, AssetPlaceholder } from "../home/asset-cover";
import {
  COLLECTION_LINKS,
  COVER_GRID_COMPACT_CLASS,
  EXPLORE_TEMPLATES,
  CoverCard,
  CoverFrame,
  HeroWelcome,
  LibraryLinks,
  RecentBand,
  RecentEmpty,
  TitleText,
  dateLabel,
  titleClassName,
  useHeroReveal,
  type LibraryLink,
} from "../home/landing-parts";
import type { DiagramShape } from "../workspace/diagram-shape";
import { focusSoon } from "../shell/focus";
import { explorerActions } from "../explorer/explorer-store"; // DG-153
import { itemFacts, type ExplorerItem } from "../explorer/explorer-items";
import { ItemActionsMenu } from "../explorer/item-actions-menu";
import {
  ExplorerMenuHandlers,
  readItemWatch,
  useItemEntries,
} from "../explorer/item-context-menu";
import { PersonAvatar } from "./person-avatar";
import { PageGrid } from "./page-grid";
import { SignInDrawing } from "../shell/sign-in-art";
import { ViewCount, ViewCountScope } from "../stats/view-count";
import {
  childFolders,
  fixedFirst,
  sharedFolderLabel,
  sharedFolderText,
  topFolders,
} from "./areas";
import type {
  DocumentKind,
  ManagedDocument,
  ManagedFolder,
  PublishedDocumentItem,
} from "./guards";
import {
  MANAGED_RECENT_FILTERS,
  folderLabel,
  listedDocument,
  managedLanding,
  managedRecents,
  publicChanges,
  type ManagedRecentFilter,
} from "./managed-landing";
import { inOpenAreaTree, type FolderListing } from "./library-collections";
import { NAV_LABELS } from "./navigation";
import { useRecentState, type RecentItem } from "./recent-store";
import { FolderTileMenu } from "./folder-tile-menu";
import { offered, useManagedSession } from "./session";
import { AddStarterContent } from "./starter-content";
import {
  LIBRARY_PAGE_LIMIT,
  hasMoreDocuments,
  isDraftListing,
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "./store";
import {
  pictureKey,
  readManagedDocument,
  useManagedCover,
} from "./use-managed-compiled";
import { assetKind, kindListIcon } from "./asset-kinds";
import { homeMenuHandlers } from "./home-menu-handlers";

/** The shared Create dialog, loaded when first opened (2026-10-06). */
const ManagedCreateDialog = lazy(() => import("./managed-create-dialog"));

export const MANAGED_HOME_LABELS = {
  eyebrow: "01 / Your Atlas",
  title: "Welcome to Atlas",
  greeting: (name: string) => `Welcome, ${name}`,
  description:
    "Your Personal area, shared folders, and the assets you opened recently.",
  newDiagram: "New asset",
  folder: "Folder",
  unknown: "—",
  recentEyebrow: "02 / Recent",
  recentTitle: "Recently opened",
  recentDescription: "Your recently opened assets, ready to return to.",
  recentFilter: "Filter recently opened",
  recentEmpty: "Assets you open will appear here.",
  recentNoOther: "No other items in this collection yet.",
  recentList: "Recently opened assets",
  publicTitle: "Recently changed in Public",
  publicDescription:
    "The diagrams published in Public most recently. Assets you open appear here instead.",
  publicList: "Recently changed Public diagrams",
  libraryEyebrow: "03 / Library",
  libraryTitle: "Make room for your next idea",
  libraryProducts: "Products",
  libraryProductsHint: "Every product with its default assets.",
  libraryPersonalHint: "Your own folders and diagrams.",
  librarySharedHint: "Folders colleagues share with you.",
  libraryReviewsHint: "Proposals to review, and your own.",
  libraryTrashHint: "Restore what was moved to Trash.",
  foldersEyebrow: "04 / Folders",
  foldersTitle: "Your folders",
  foldersDescription:
    "Each opens in the explorer, where you browse, create and share.",
  personalTitle: NAV_LABELS.personal,
  personalDescription:
    "Your own folders and diagrams. They stay private until you share a folder.",
  personalUnavailable:
    "Your Personal area is not available on this server yet.",
  personalEmpty: NAV_LABELS.personalEmpty,
  sharedTitle: NAV_LABELS.shared,
  sharedDescription:
    "Folders colleagues share with you, including their shared Personal folders.",
  sharedEmpty: NAV_LABELS.sharedEmpty,
  loading: NAV_LABELS.loading,
  retry: NAV_LABELS.retry,
  privateDraft: NAV_LABELS.privateDraft,
  restricted: NAV_LABELS.restricted,
  /** A folder tile's name: it opens the folder in the explorer (DG-153, D1). */
  openInExplorer: (name: string) => `Open ${name} in the explorer`,
  opened: (when: string) => `Opened ${when}`,
  published: (when: string) => `Published ${when}`,
  personalList: "Personal folders and diagrams",
  sharedList: "Folders shared with you",
  diagram: "Diagram",
  component: "Component",
  diagramCover: "Architecture diagram",
  componentCover: "Reusable architecture",
  cardLoading: "Loading…",
  cardUnavailable: "Not available right now",
} as const;

const TILE =
  "group/tile flex min-w-0 items-start gap-3 rounded-md border border-border bg-card p-3 text-start text-card-foreground transition-colors duration-fast hover:border-border-strong focus-ring motion-reduce:transition-none";

/** Cards per "Show more" step. */
const PAGE = 6;

type Area = "personal" | "shared";

/** Library pages (of `LIBRARY_PAGE_LIMIT`) read for the Public band: a bound, not a scan. */
const PUBLIC_CHANGES_PAGES = 5;

/**
 * Before the person opened anything: the publications they may read (bounded), from which the
 * band picks the newest Public diagrams, and the Public folders that place them.
 * Empty until the server answers; a failure keeps what arrived, else the band's own empty
 * sentence.
 */
function usePublished(wanted: boolean): PublishedDocumentItem[] {
  const [items, setItems] = useState<PublishedDocumentItem[]>([]);
  useEffect(() => {
    if (!wanted) return;
    if (managedNavStore.get().public.status === "idle")
      void managedNavActions.loadPublic();
    // Public subfolders below the fixed ones come from the folder index.
    void managedNavActions.loadIndex();
    const controller = new AbortController();
    void (async () => {
      const out: PublishedDocumentItem[] = [];
      let cursor: string | null = null;
      try {
        for (let page = 0; page < PUBLIC_CHANGES_PAGES; page += 1) {
          const answer = await managedClient().listLibrary({
            cursor,
            limit: LIBRARY_PAGE_LIMIT,
            signal: controller.signal,
          });
          out.push(...answer.items);
          cursor = answer.nextCursor;
          if (!cursor) break;
        }
      } catch {
        // An outage or a refusal: the pages that arrived still count.
      }
      if (!controller.signal.aborted) setItems(out);
    })();
    return () => controller.abort();
  }, [wanted]);
  return wanted ? items : [];
}

/** Open the sidebar and put focus on an area's first row (or its heading's row). */
function useShowInSidebar() {
  const { isMobile, setOpen, setOpenMobile } = useSidebar();
  return (find: () => HTMLElement | null) => {
    if (isMobile) setOpenMobile(true);
    else setOpen(true);
    focusSoon(find);
  };
}

/** An area's first row in the sidebar (DG-127: its folder list), else the area's own row. */
function firstRowOf(area: Area): HTMLElement | null {
  const label = document.getElementById(`managed-area-${area}`);
  return (
    label
      ?.closest("li")
      ?.querySelector<HTMLElement>(
        '[data-sidebar="menu-sub"] :is(a[href], button:not([disabled]))',
      ) ?? label
  );
}

/** DG-217: one view-count scope for the screen, so its cards' counts come in one request. */
export function ManagedHome() {
  return (
    <ViewCountScope>
      <ManagedHomeScreen />
    </ViewCountScope>
  );
}

function ManagedHomeScreen() {
  const session = useManagedSession();
  const personal = useManagedNav((s) => s.personal);
  const shared = useManagedNav((s) => s.shared);
  const known = useKnownFolders();
  const { items: recent, status: recentStatus } = useRecentState();
  // The server answered (or refused): before that the band shows neither "nothing yet" nor Public.
  const recentRead = recentStatus === "ready" || recentStatus === "error";
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<ManagedRecentFilter>("all");
  const [visible, setVisible] = useState(PAGE);
  const showInSidebar = useShowInSidebar();
  const area = personal.area?.status === "ready" ? personal.area : null;
  const rootId = area?.root.id ?? null;
  const rootDocs = useManagedNav((s) =>
    rootId ? s.documents[rootId] : undefined,
  );
  const reveal = useHeroReveal();

  useEffect(() => {
    const state = managedNavStore.get();
    if (state.personal.status === "idle") void managedNavActions.loadPersonal();
    if (state.shared.status === "idle") void managedNavActions.loadShared();
    // Public › Products, for the library band's Products tile.
    if (state.public.status === "idle") void managedNavActions.loadPublic();
    // Catalog is its own area (DG-299), loaded so its folders are known.
    if (state.catalog.status === "idle") void managedNavActions.loadCatalog();
  }, []);
  useEffect(() => {
    if (rootId && !managedNavStore.get().documents[rootId])
      void managedNavActions.loadDocuments(rootId);
  }, [rootId]);

  const personalFolders = area
    ? fixedFirst(childFolders(known, area.root.id))
    : [];
  // Public folders are not repeated under Shared (as in the sidebar).
  const sharedTops = topFolders(shared.folders).filter(
    (folder) => folder.slot === undefined && !inOpenAreaTree(folder.id, known),
  );
  const canCreate = Boolean(area) && offered(session, "document.create");
  // The name the person chose in Settings → Profile, else the session's.
  const profile = useProfile();
  useEffect(() => {
    if (session) void profileActions.load();
  }, [session]);
  const name = profile?.displayName ?? session?.subject.displayName;
  // Nothing opened yet: the newest Public diagrams fill the band (owner request 2026-10-12).
  const published = usePublished(
    recentRead &&
      managedRecents(recent).length === 0 &&
      offered(session, "publication.read"),
  );
  const { opened, matching, shown, changes } = managedLanding(
    recent,
    filter,
    visible,
    publicChanges(published, known),
  );
  const inPublic = changes.length > 0;
  const whereIs = (folderId: string) => folderLabel(folderId, rootId, known);
  const heading = name
    ? MANAGED_HOME_LABELS.greeting(name)
    : MANAGED_HOME_LABELS.title;
  const newDiagram = canCreate ? (
    <Button aria-haspopup="dialog" onClick={() => setCreating(true)}>
      <FilePlus aria-hidden="true" />
      {MANAGED_HOME_LABELS.newDiagram}
    </Button>
  ) : null;
  // Local Home's second action (DG-111 step 2): the Templates collection page.
  const exploreTemplates = (
    <Button variant="outline" onClick={() => browseCollection("templates")}>
      {EXPLORE_TEMPLATES}
      <ArrowRight aria-hidden="true" />
    </Button>
  );

  // Counts only when the whole list is known: a partial count would mislead.
  const personalCount =
    area &&
    !area.cursor &&
    rootDocs?.status === "ready" &&
    !hasMoreDocuments(rootDocs)
      ? personalFolders.length + rootDocs.items.length
      : undefined;
  const sharedCount =
    shared.status === "ready" && !shared.cursor ? sharedTops.length : undefined;
  // Local Home's four collection pages first, drawn over hosted data (DG-111 step 2; "One UI").
  // No counts: the listings load per folder, and a partial count would mislead.
  // DG-256 (RS-22 decision 15, owner decision 2026-10-31): Products beside Components,
  // Templates and Catalog, opening Public › Products in the Explorer grid.
  const products = known.find((folder) => folder.slot === "public-products");
  const library: LibraryLink[] = [
    ...COLLECTION_LINKS.map((link) => ({
      id: link.id,
      label: link.label,
      hint: link.hint,
      icon: link.icon,
      onClick: () => browseCollection(link.id),
    })),
    ...(products
      ? [
          {
            id: "products",
            label: MANAGED_HOME_LABELS.libraryProducts,
            hint: MANAGED_HOME_LABELS.libraryProductsHint,
            icon: Package,
            onClick: () => explorerActions.open(products.id),
          },
        ]
      : []),
    {
      id: "personal",
      label: MANAGED_HOME_LABELS.personalTitle,
      hint: MANAGED_HOME_LABELS.libraryPersonalHint,
      icon: FolderLock,
      count: personalCount,
      onClick: () => showInSidebar(() => firstRowOf("personal")),
    },
    {
      id: "shared",
      label: MANAGED_HOME_LABELS.sharedTitle,
      hint: MANAGED_HOME_LABELS.librarySharedHint,
      icon: Users,
      count: sharedCount,
      onClick: () => showInSidebar(() => firstRowOf("shared")),
    },
  ];
  if (offered(session, "proposal.read"))
    library.push({
      id: "reviews",
      label: NAV_LABELS.reviews,
      hint: MANAGED_HOME_LABELS.libraryReviewsHint,
      icon: ClipboardCheck,
      href: toHash({ kind: "managed", view: "reviews" }),
    });
  if (offered(session, "document.deleted.read"))
    library.push({
      id: "trash",
      label: NAV_LABELS.trash,
      hint: MANAGED_HOME_LABELS.libraryTrashHint,
      icon: Trash2,
      href: toHash({ kind: "managed", view: "trash" }),
    });

  return (
    // The padded scroll region the landing sits in: the hero sheet bleeds into it.
    <PageGrid data-slot="managed-home">
      <div
        data-slot="home-band"
        className="hairline-rails isolate px-6 py-6 [--hairline-rails-top:none] sm:py-8"
      >
        {/* Owner request 2026-10-17: the sign-in screen's illustration, not a featured
              diagram, so a first visit looks like every later one. Drawn in the page's ink
              with the zone's thread in the brand colour, larger than the sheet and behind
              its lines (the band is isolated so they, and the next band, draw over it), and
              cut out with the page's own paper. */}
        <HeroWelcome
          eyebrow={MANAGED_HOME_LABELS.eyebrow}
          title={heading}
          description={MANAGED_HOME_LABELS.description}
          actions={
            <>
              {newDiagram}
              {exploreTemplates}
              <AddStarterContent />
            </>
          }
          illustration={
            <SignInDrawing className="h-[98%] w-auto max-w-full shrink-0 text-muted-foreground [--sign-in-accent:var(--primary)] [--sign-in-cutout:var(--background)]" />
          }
          reveal={reveal}
        />
      </div>
      <RecentBand
        eyebrow={MANAGED_HOME_LABELS.recentEyebrow}
        title={
          inPublic
            ? MANAGED_HOME_LABELS.publicTitle
            : MANAGED_HOME_LABELS.recentTitle
        }
        description={
          inPublic
            ? MANAGED_HOME_LABELS.publicDescription
            : MANAGED_HOME_LABELS.recentDescription
        }
        filterLabel={MANAGED_HOME_LABELS.recentFilter}
        filters={inPublic ? undefined : MANAGED_RECENT_FILTERS}
        filter={filter}
        onFilter={(value) => {
          setFilter(value);
          setVisible(PAGE);
        }}
        shown={inPublic ? Math.min(visible, changes.length) : shown.length}
        total={inPublic ? changes.length : matching.length}
        onMore={() => setVisible((value) => value + PAGE)}
      >
        {inPublic ? (
          <ul
            aria-label={MANAGED_HOME_LABELS.publicList}
            className={COVER_GRID_COMPACT_CLASS}
          >
            {changes.slice(0, visible).map((item) => (
              <li key={item.id} className="min-w-0">
                <RecentCard
                  id={item.id}
                  kind={item.kind}
                  title={item.title}
                  folderId={item.folderId ?? undefined}
                  when={MANAGED_HOME_LABELS.published(
                    dateLabel(Date.parse(item.publishedAt)),
                  )}
                  whereIs={whereIs}
                />
              </li>
            ))}
          </ul>
        ) : shown.length ? (
          <ul
            aria-label={MANAGED_HOME_LABELS.recentList}
            className={COVER_GRID_COMPACT_CLASS}
          >
            {shown.map((item) => (
              <li key={item.id} className="min-w-0">
                <RecentCard
                  id={item.id}
                  kind={item.kind}
                  title={item.title}
                  folderId={item.folderId ?? undefined}
                  when={MANAGED_HOME_LABELS.opened(dateLabel(item.openedAt))}
                  whereIs={whereIs}
                />
              </li>
            ))}
          </ul>
        ) : recentRead ? (
          <RecentEmpty
            message={
              opened.length
                ? MANAGED_HOME_LABELS.recentNoOther
                : MANAGED_HOME_LABELS.recentEmpty
            }
          />
        ) : null}
      </RecentBand>
      <LibraryLinks
        eyebrow={MANAGED_HOME_LABELS.libraryEyebrow}
        title={MANAGED_HOME_LABELS.libraryTitle}
        items={library}
      />
      <section
        aria-label={MANAGED_HOME_LABELS.foldersTitle}
        data-slot="home-band"
        className="hairline-rails flex flex-col gap-8 px-6 py-8"
      >
        <SectionHeader
          eyebrow={MANAGED_HOME_LABELS.foldersEyebrow}
          title={MANAGED_HOME_LABELS.foldersTitle}
          description={MANAGED_HOME_LABELS.foldersDescription}
        />
        <FolderGroup
          slot="managed-home-personal"
          title={MANAGED_HOME_LABELS.personalTitle}
          description={MANAGED_HOME_LABELS.personalDescription}
        >
          {area ? (
            personalFolders.length === 0 &&
            rootDocs?.status === "ready" &&
            rootDocs.items.length === 0 ? (
              <Text tone="muted">{MANAGED_HOME_LABELS.personalEmpty}</Text>
            ) : (
              <ul
                aria-label={MANAGED_HOME_LABELS.personalList}
                className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @4xl:grid-cols-3"
              >
                {personalFolders.map((folder) => (
                  <li key={folder.id} className="flex min-w-0">
                    <FolderTile folder={folder} />
                  </li>
                ))}
                {rootDocs?.items.map((doc) => (
                  <li key={doc.id} className="flex min-w-0">
                    <DocumentTile
                      id={doc.id}
                      title={doc.title}
                      kind={doc.kind}
                      privateDraft={
                        isDraftListing(doc) && doc.visibility === "private"
                      }
                    />
                  </li>
                ))}
              </ul>
            )
          ) : personal.status === "error" ? (
            <Retry
              message={personal.error}
              onRetry={() => void managedNavActions.loadPersonal()}
            />
          ) : personal.status === "ready" ? (
            <Text tone="muted">{MANAGED_HOME_LABELS.personalUnavailable}</Text>
          ) : (
            <Text tone="muted" role="status">
              {MANAGED_HOME_LABELS.loading}
            </Text>
          )}
          {rootDocs?.status === "loading" ? (
            <Text variant="meta" tone="muted" role="status">
              {MANAGED_HOME_LABELS.loading}
            </Text>
          ) : rootDocs?.status === "error" && rootId ? (
            <Retry
              message={rootDocs.error}
              onRetry={() => managedNavActions.retryDocuments(rootId)}
            />
          ) : null}
        </FolderGroup>
        <FolderGroup
          slot="managed-home-shared"
          title={MANAGED_HOME_LABELS.sharedTitle}
          description={MANAGED_HOME_LABELS.sharedDescription}
        >
          {sharedTops.length > 0 ? (
            <ul
              aria-label={MANAGED_HOME_LABELS.sharedList}
              className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @4xl:grid-cols-3"
            >
              {sharedTops.map((folder) => (
                <li key={folder.id} className="flex min-w-0">
                  <FolderTile folder={folder} shared />
                </li>
              ))}
            </ul>
          ) : null}
          {shared.status === "error" ? (
            <Retry
              message={shared.error}
              onRetry={() =>
                void managedNavActions.loadShared(Boolean(shared.cursor))
              }
            />
          ) : shared.status === "loading" || shared.status === "idle" ? (
            <Text tone="muted" role="status">
              {MANAGED_HOME_LABELS.loading}
            </Text>
          ) : sharedTops.length === 0 && !shared.cursor ? (
            <Text tone="muted">{MANAGED_HOME_LABELS.sharedEmpty}</Text>
          ) : null}
          {shared.cursor && shared.status === "ready" ? (
            <Button
              variant="outline"
              className="self-start"
              onClick={() => void managedNavActions.loadShared(true)}
            >
              {NAV_LABELS.moreFolders}
            </Button>
          ) : null}
        </FolderGroup>
      </section>
      {/* 2026-10-06: the shared Create dialog, saving to the server (Personal by default). */}
      {creating ? (
        <Suspense fallback={null}>
          <ManagedCreateDialog
            open
            onOpenChange={setCreating}
            initial={rootId ? { folder: rootId } : undefined}
          />
        </Suspense>
      ) : null}
    </PageGrid>
  );
}

const kindLabel = (kind: DocumentKind) => assetKind(kind).label;

/** A cover from a shape, else the kind's glyph. Decorative: the title names the document. */
function ManagedCover({
  shape,
  kind,
  compact = false,
}: {
  shape: DiagramShape | undefined;
  kind: DocumentKind;
  compact?: boolean;
}) {
  if (!hasFingerprint(shape))
    return <AssetPlaceholder kind={kind} compact={compact} />;
  return (
    <CoverFrame compact={compact}>
      <FingerprintCover shape={shape} />
    </CoverFrame>
  );
}

/** The managed document page's link; the title's stretched layer opens it from anywhere. */
function DocumentLink({ id, title }: { id: string; title: string }) {
  return (
    <a
      href={toHash({ kind: "managed", view: "document", id })}
      data-managed-home-document={id}
      className={titleClassName({ card: true })}
    >
      <TitleText title={title} />
    </a>
  );
}

/**
 * 02: one recently opened document (or, before anything was opened, one recently changed Public
 * diagram) as a cover card; title and cover load when shown. `when` is the card's date line.
 * Owner 2026-10-22: the explorer's card, so both read alike: status chips over the cover, the
 * owner's picture and name, "Kind · when", and the item's "…" menu once the document is known.
 */
function RecentCard({
  id,
  kind: knownKind,
  title: knownTitle,
  visibility: knownVisibility,
  folderId,
  when,
  whereIs,
}: {
  id: string;
  kind: RecentItem["kind"];
  title?: string;
  visibility?: ManagedDocument["visibility"];
  folderId?: string;
  when: string;
  whereIs: (folderId: string) => string | null;
}) {
  const { ref, visible } = usePreviewVisible();
  // A Markdown document (DG-136) has no drawing to compile: its card shows the glyph.
  const markdown = !assetKind(knownKind).opensInDiagramEditor;
  const cover = useManagedCover(id, visible && !markdown);
  const listed = useManagedNav((s) => listedDocument(s.documents, id));
  // Owner report 2026-10-19: a Markdown document's card stayed on "Loading…": nothing read its
  // title. Its listing is read once it is shown (no drawing to compile).
  const [read, setRead] = useState<FolderListing | null>(null);
  useEffect(() => {
    if (!markdown || !visible || listed || read) return;
    const controller = new AbortController();
    readManagedDocument(id, controller.signal).then(
      (doc) => {
        if (!controller.signal.aborted) setRead(doc);
      },
      () => {},
    );
    return () => controller.abort();
  }, [id, markdown, visible, listed, read]);
  const document = cover.document ?? listed ?? read ?? null;
  const title =
    document?.title ??
    knownTitle ??
    (cover.status === "error"
      ? MANAGED_HOME_LABELS.cardUnavailable
      : MANAGED_HOME_LABELS.cardLoading);
  const kind = document?.kind ?? knownKind;
  // A library entry (a published document the person only reads) has no draft to describe.
  const draft = document && isDraftListing(document) ? document : null;
  const visibility = draft?.visibility ?? knownVisibility;
  const where = document?.folderId ?? folderId;
  const session = useManagedSession();
  const item: ExplorerItem | null = document
    ? { kind: "document", id, listing: document, draft }
    : null;
  const facts = item ? itemFacts(item, session?.subject.id ?? null) : null;
  const Icon = kindListIcon(kind);
  const chips = [
    facts?.status ? (
      // Over the cover: filled, so a drawing behind it never shows through.
      <Badge key="status" variant="outline" className="bg-background">
        {facts.status}
      </Badge>
    ) : null,
    visibility === "private" ? (
      <Badge key="private" variant="secondary">
        <Lock aria-hidden="true" className="size-3" />
        {MANAGED_HOME_LABELS.privateDraft}
      </Badge>
    ) : null,
  ].filter(Boolean);
  return (
    <CoverCard
      resourceId={id}
      compact
      cover={
        <div ref={ref}>
          {markdown && document ? (
            <AssetCover listing={document} compact />
          ) : markdown ? (
            <ManagedCover shape={undefined} kind={knownKind} compact />
          ) : (
            <DiagramCardPreview
              compiled={cover.status === "ready" ? cover.compiled : null}
              title={title}
              identity={document ? pictureKey(document) : `${id}:loading`}
              loading={cover.status === "loading"}
              compact
            />
          )}
        </div>
      }
      badges={chips.length > 0 ? chips : null}
      badgesOnCover
      title={<DocumentLink id={id} title={title} />}
      summary={cover.status === "error" ? cover.error : undefined}
      avatar={
        facts?.owner ? (
          <PersonAvatar subjectId={facts.ownerId} name={facts.owner} />
        ) : (
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Icon aria-hidden="true" className="size-4" />
          </span>
        )
      }
      location={
        facts?.owner ??
        (where ? whereIs(where) : null) ??
        MANAGED_HOME_LABELS.unknown
      }
      meta={
        <Text
          variant="meta"
          tone="muted"
          className="truncate"
          data-slot="item-meta"
        >
          {`${kindLabel(kind)} · ${when}`}
          {/* DG-217: the 30-day view count, from the Home screen's one batched read. */}
          <ViewCount documentId={id} separator />
        </Text>
      }
      action={
        item ? (
          <ExplorerMenuHandlers handlers={homeMenuHandlers()}>
            <HomeItemActions item={item} name={title} />
          </ExplorerMenuHandlers>
        ) : null
      }
    />
  );
}

/**
 * The card's "…" menu: the explorer item's own entries, in the tab order after its title. It
 * lies above the title link's layer, which covers the whole card.
 */
function HomeItemActions({ item, name }: { item: ExplorerItem; name: string }) {
  const entries = useItemEntries(item);
  return (
    <ItemActionsMenu
      name={name}
      entries={entries}
      className="relative z-10"
      onOpen={() => readItemWatch(item)}
    />
  );
}

/** 04: one area's folders (and, for Personal, its root's diagrams). */
function FolderGroup({
  slot,
  title,
  description,
  children,
}: {
  slot: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      data-slot={slot}
      className="flex flex-col gap-4"
    >
      <div className="flex flex-col gap-1">
        <Heading level={3} size="subtitle">
          {title}
        </Heading>
        <Text variant="caption" tone="muted">
          {description}
        </Text>
      </div>
      {children}
    </section>
  );
}

function Retry({
  message,
  onRetry,
}: {
  message: string | null;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3">
      <Text tone="muted">{message}</Text>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {MANAGED_HOME_LABELS.retry}
      </Button>
    </div>
  );
}

function DocumentTile({
  id,
  title,
  kind = "diagram",
  privateDraft,
}: {
  id: string;
  title: string;
  kind?: DocumentKind;
  privateDraft: boolean;
}) {
  const Icon = kindListIcon(kind);
  return (
    <a
      href={toHash({ kind: "managed", view: "document", id })}
      data-managed-home-document={id}
      className={`${TILE} w-full`}
    >
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate font-medium" title={title}>
          {title}
        </span>
      </span>
      {privateDraft ? (
        <Badge variant="secondary" className="shrink-0">
          <Lock aria-hidden="true" className="size-3" />
          {MANAGED_HOME_LABELS.privateDraft}
        </Badge>
      ) : null}
    </a>
  );
}

/**
 * A folder: opens it in the explorer (DG-153, owner decision D1), which takes focus onto its
 * first item; the sidebar's own folder name does the same.
 */
function FolderTile({
  folder,
  shared = false,
}: {
  folder: ManagedFolder;
  shared?: boolean;
}) {
  const open = () => explorerActions.open(folder.id);
  const { name, from } = shared
    ? sharedFolderLabel(folder)
    : { name: folder.name, from: null };
  return (
    <div className="relative flex w-full">
      <button
        type="button"
        data-managed-home-folder={folder.id}
        aria-label={MANAGED_HOME_LABELS.openInExplorer(
          sharedFolderText({ name, from }),
        )}
        className={`${TILE} w-full pe-12`}
        onClick={open}
      >
        <Folder
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate font-medium" title={name}>
            {name}
          </span>
          <Text as="span" variant="meta" tone="muted">
            {from ?? MANAGED_HOME_LABELS.folder}
          </Text>
        </span>
        {folder.accessMode === "restricted" ? (
          <Lock
            aria-label={MANAGED_HOME_LABELS.restricted}
            className="mt-0.5 size-3.5 shrink-0"
          />
        ) : null}
        <ArrowRight
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-base ease-standard group-hover/tile:translate-x-1 motion-reduce:transition-none"
        />
      </button>
      <FolderTileMenu folder={folder} personal={!shared} onOpen={open} />
    </div>
  );
}
