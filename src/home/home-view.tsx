import { catalogEntryNames } from "../../server/catalog-hierarchy.mjs";
/** One browse surface for workspace documents, reusable content and the product catalog. */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Heading,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StatePanel,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Clock3,
  FileBox,
  LayoutTemplate,
  Library,
} from "lucide-react";
import { useWorkspace, workspaceActions } from "../workspace/workspace-store";
import { activeElement, workspaceElement } from "../shell/focus";
import { openDoc } from "../shell/mode-store";
import { catalogService, useCatalogRoots } from "../catalog/catalog-service";
import { refreshSearchIndex } from "../workspace/search-index";
import { navigate, toHash, type Route } from "../routes/use-hash";
import {
  browseResults,
  useBrowserItems,
  type BrowseItem,
} from "./browser-model";
import {
  browserActions,
  browserParams,
  browserScroll,
  browserStateStore,
  rememberBrowserScroll,
  useBrowserState,
  type BrowserCollection,
  type BrowserState,
} from "./browser-state";
import { useBrowserHistory } from "./browser-history";
import { recentBrowseItems } from "./browser-history";
import { BrowserResultsView, kindLabel } from "./browser-results";
import { BrowserPreview } from "./browser-preview";
import { CatalogShelves } from "./catalog-shelves";
import { DESIGN_VENDOR } from "../catalog/design-catalog";
import { HomeLanding } from "./home-landing";

/** The preview and Catalog entry sheet. */
const PREVIEW_DRAWER_SURFACE = "preview-drawer";
const PREVIEW_DRAWER = `[data-atlas-surface="${PREVIEW_DRAWER_SURFACE}"]`;

const LABELS = {
  catalogOffline: "Showing the bundled catalog",
  catalogStale: "Showing the last available catalog",
  retryCatalog: "Retry catalog",
  retryContents: "Retry content search",
  searchEverything: "Search everything",
  catalogIsPartiallyAvailableSomeEntriesCould:
    "Catalog is partially available. Some entries could not be loaded.",
  someDocumentContentsCouldNotBeSearched:
    "Some document contents could not be searched. Matching names remain available.",
  browseCatalog: "Browse catalog",
  workspaceUnavailable: "Workspace unavailable",
  retryWorkspace: "Retry workspace",
  searchingContentsResultsMayStillBeArriving:
    "Searching contents… Results may still be arriving.",
  workspace: "Workspace",
  browseDiagrams: "Browse diagrams",
  exploreTemplates: "Explore templates",
  previous: "Previous",
  next: "Next",
  inspectThisItemBeforeOpeningOrReusing:
    "Inspect this item before opening or reusing it.",
  catalogEntryNotFound: "Catalog entry not found",
  thisReferenceIsNoLongerAvailableIn:
    "This reference is no longer available in the catalog.",
  folderBreadcrumbs: "Folder breadcrumbs",
  findingYourLibrary: "Finding your library…",
  previousPage: "Previous page",
  nextPage: "Next page",
  pages: "Result pages",
  pageOf: (page: number, count: number) => `Page ${page} of ${count}`,
  libraryResults: "Library results",
  showAllEntries: "Show all entries",
} as const;

const collections = [
  {
    id: "recent",
    label: "Recent",
    icon: Clock3,
    hint: "Pick up where you left off.",
  },
  {
    id: "diagrams",
    label: "Diagrams",
    icon: FileBox,
    hint: "Your architectures, all in one place.",
  },
  {
    id: "components",
    label: "Components",
    icon: Boxes,
    hint: "Reusable building blocks from your workspace.",
  },
  {
    id: "templates",
    label: "Templates",
    icon: LayoutTemplate,
    hint: "A starting point for your next diagram.",
  },
  {
    id: "catalog",
    label: "Catalog",
    icon: Library,
    hint: "Products and parts for your architecture.",
  },
] as const;

export function HomeView({ route }: { route?: Route }) {
  const state = useBrowserState();
  const {
    items,
    folders,
    documentsLoaded,
    indexReady,
    indexErrors,
    catalogLoaded,
    catalogProblems,
    catalogError,
    catalogLive,
    treeError,
  } = useBrowserItems();
  const tree = useWorkspace((s) => s.tree);
  const history = useBrowserHistory();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const previewTrigger = useRef<HTMLElement | null>(null);
  const previewTitle = useRef<HTMLHeadingElement>(null);
  const detailOrigin = useRef<string | null>(null);
  const hash = typeof window === "undefined" ? "#home" : window.location.hash;
  // A preview is an overlay on this same browse surface, not a new scroll destination.
  const scrollKey = toHash({ kind: "home", browser: state });
  const collection =
    collections.find((c) => c.id === state.collection) ?? collections[0];
  const catalogRoots = useCatalogRoots();
  const vendorGroups = useMemo(
    () =>
      Object.fromEntries(
        catalogRoots
          .filter((root) => root.group)
          .map((root) => [root.id, root.vendors]),
      ),
    [catalogRoots],
  );
  const results = useMemo(
    () => browseResults(items, state, history, folders, vendorGroups),
    [items, state, history, folders, vendorGroups],
  );
  const catalogDetail =
    route?.kind === "catalog" && route.vendor && route.entry
      ? `catalog:${route.vendor}/${route.entry}`
      : null;
  const selected = items.find(
    (item) =>
      item.id === (previewId ?? catalogDetail) ||
      (item.source === "catalog" &&
        catalogEntryNames(item.catalog).some(
          (name) => `catalog:${name}` === (previewId ?? catalogDetail),
        )),
  );
  const searching = state.query.trim() !== "";
  // The documents' source: the workspace tree locally, the hosted listings (DG-111 step 2).
  const loading =
    (!documentsLoaded && !treeError && state.collection !== "catalog") ||
    (!catalogLoaded && (state.collection === "catalog" || searching));

  useEffect(() => {
    // Wait for results before restoring: an empty loading pane clamps its offset to zero.
    if (loading) return;
    const pane = scroll.current;
    if (pane) pane.scrollTop = browserScroll(scrollKey);
    return () => {
      if (pane) rememberBrowserScroll(scrollKey, pane.scrollTop);
    };
  }, [scrollKey, loading]);

  const update = (patch: Partial<BrowserState>, replace = false) => {
    if (scroll.current)
      rememberBrowserScroll(scrollKey, scroll.current.scrollTop);
    browserActions.patch(patch);
    const nextHash = `#home${browserParams(browserStateStore.get())}`;
    if (replace) {
      const oldURL = window.location.href;
      window.history.replaceState(null, "", nextHash);
      window.dispatchEvent(
        new HashChangeEvent("hashchange", {
          oldURL,
          newURL: window.location.href,
        }),
      );
    } else window.location.hash = nextHash;
    setPreviewId(null);
  };
  const changeCollection = (value: string) => {
    update({
      collection: value as BrowserCollection,
      query: "",
      folder: "",
      vendor: "",
      sort: value === "recent" ? "recent" : "name",
    });
  };
  const showPreview = (item: BrowseItem) => {
    previewTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setPreviewId(item.id);
  };
  const openItem = (item: BrowseItem) => {
    previewTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (scroll.current)
      rememberBrowserScroll(scrollKey, scroll.current.scrollTop);
    if (item.source === "catalog") {
      detailOrigin.current = hash;
      window.location.hash = toHash({
        kind: "catalog",
        vendor: item.vendor,
        entry: item.catalog.name.slice(item.vendor.length + 1),
        browser: state,
      });
    } else if (item.kind === "template") showPreview(item);
    else openDoc(item.path, { mode: "view" });
  };
  const closePreview = () => {
    setPreviewId(null);
    if (catalogDetail) {
      if (detailOrigin.current) {
        detailOrigin.current = null;
        window.history.back();
      } else update({}, true);
    }
  };
  const workspaceResults = results.items.filter(
    (result) => result.item.source === "workspace",
  );
  const catalogResults = results.items.filter(
    (result) => result.item.source === "catalog",
  );
  const showGroups = searching && state.collection === "recent";
  const landing =
    !searching &&
    state.collection === "recent" &&
    !state.folder &&
    !state.vendor;
  // DG-84: the catalog root is shelves; any scope, facet, filter or search is the grid.
  const shelves =
    !searching &&
    state.collection === "catalog" &&
    !state.vendor &&
    !state.folder &&
    !state.catalogKind &&
    !state.tag &&
    !state.curated;
  // The Catalog's former Document artwork folder (DG-178): artwork lives only in Design now
  // (owner decision 2026-11-19), so its old address opens Design › Artwork.
  const designFolder =
    state.collection === "catalog" && state.vendor === DESIGN_VENDOR;
  useEffect(() => {
    if (designFolder)
      navigate(
        { kind: "managed", view: "design", section: "artwork" },
        { replace: true },
      );
  }, [designFolder]);
  const landingRecent = useMemo(
    () =>
      recentBrowseItems(items, history).map((hit) => ({ ...hit, match: null })),
    [items, history],
  );

  return (
    <div
      data-slot="home-browser"
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 flex-col gap-2 empty:hidden [&:not(:empty)]:border-b [&:not(:empty)]:border-border [&:not(:empty)]:p-3">
          {catalogError ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-surface-muted px-3 py-2"
            >
              <div>
                <Text variant="caption">
                  {catalogLive ? LABELS.catalogStale : LABELS.catalogOffline}
                </Text>
                <Text variant="meta" tone="muted">
                  {catalogError}
                </Text>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void catalogService.retry()}
              >
                {LABELS.retryCatalog}
              </Button>
            </div>
          ) : null}
          {catalogProblems.length > 0 ? (
            <div
              role="status"
              className="rounded-md bg-surface-muted px-3 py-2"
            >
              <Text variant="caption">
                {LABELS.catalogIsPartiallyAvailableSomeEntriesCould}
              </Text>
              <Text variant="meta" tone="muted">
                {catalogProblems.join(" · ")}
              </Text>
            </div>
          ) : null}
          {searching && indexErrors.length > 0 ? (
            <div
              role="status"
              className="rounded-md bg-surface-muted px-3 py-2"
            >
              <Text variant="caption">
                {LABELS.someDocumentContentsCouldNotBeSearched}
              </Text>
              <Text variant="meta" tone="muted">
                {indexErrors.join(" · ")}
              </Text>
              {tree ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void refreshSearchIndex(tree)}
                >
                  {LABELS.retryContents}
                </Button>
              ) : null}
            </div>
          ) : null}
          {catalogDetail && catalogLoaded && !selected ? (
            <StatePanel
              kind="empty"
              title={LABELS.catalogEntryNotFound}
              description={LABELS.thisReferenceIsNoLongerAvailableIn}
              actions={
                <Button
                  variant="outline"
                  onClick={() => update({ collection: "catalog" }, true)}
                >
                  {LABELS.browseCatalog}
                </Button>
              }
            />
          ) : null}
          {treeError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-surface-muted px-3 py-2"
            >
              <div>
                <Text>{LABELS.workspaceUnavailable}</Text>
                <Text variant="caption" tone="muted">
                  {treeError}
                </Text>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void workspaceActions.refreshTree().catch(() => undefined)
                }
              >
                {LABELS.retryWorkspace}
              </Button>
            </div>
          ) : null}
          {searching && !indexReady ? (
            <Text
              role="status"
              aria-live="polite"
              variant="caption"
              tone="muted"
            >
              {LABELS.searchingContentsResultsMayStillBeArriving}
            </Text>
          ) : null}
        </div>
        <div
          ref={scroll}
          data-slot="browser-results-scroll"
          role="region"
          aria-label={LABELS.libraryResults}
          tabIndex={0}
          className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-3 focus-ring-inset sm:p-4"
        >
          <div
            className="flex flex-col gap-5"
            aria-live="polite"
            aria-busy={loading}
          >
            {designFolder ? null : landing && !loading ? (
              <HomeLanding
                items={items}
                recent={landingRecent}
                onOpen={openItem}
                onBrowse={changeCollection}
              />
            ) : shelves && !loading && results.total > 0 ? (
              <CatalogShelves items={items} state={state} onOpen={openItem} />
            ) : results.total === 0 ? (
              loading || (searching && !indexReady) ? (
                <StatePanel kind="loading" title={LABELS.findingYourLibrary} />
              ) : (
                <StatePanel
                  kind="empty"
                  titleAs="h3"
                  icon={<collection.icon aria-hidden="true" />}
                  title={
                    searching
                      ? "No matching items"
                      : state.collection === "recent"
                        ? "Your next idea starts here"
                        : state.curated
                          ? "No curated entries here yet"
                          : "Nothing here yet"
                  }
                  description={
                    searching
                      ? "Try another name, reference or phrase, or search all collections."
                      : state.collection === "recent"
                        ? "Diagrams and components you open will appear here."
                        : state.curated
                          ? "A maintainer has not checked any entry in this part of the catalog. Show every entry instead."
                          : state.collection === "catalog"
                            ? "No catalog entries in this folder yet. Browse its parent or another catalog folder."
                            : "Browse another folder or create a diagram to get started."
                  }
                  actions={
                    state.curated ? (
                      <Button
                        variant="outline"
                        onClick={() => update({ curated: false })}
                      >
                        {LABELS.showAllEntries}
                      </Button>
                    ) : state.collection === "catalog" ? (
                      <Button
                        variant="outline"
                        onClick={() =>
                          update({
                            folder: state.folder.includes("/")
                              ? state.folder.slice(
                                  0,
                                  state.folder.lastIndexOf("/"),
                                ) === state.vendor
                                ? ""
                                : state.folder.slice(
                                    0,
                                    state.folder.lastIndexOf("/"),
                                  )
                              : "",
                            query: "",
                            page: 1,
                          })
                        }
                      >
                        Browse parent folder
                      </Button>
                    ) : (
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button
                          variant="outline"
                          onClick={() => changeCollection("diagrams")}
                        >
                          {LABELS.browseDiagrams}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => changeCollection("templates")}
                        >
                          {LABELS.exploreTemplates}
                        </Button>
                      </div>
                    )
                  }
                  className="min-h-64"
                />
              )
            ) : showGroups ? (
              <>
                {[
                  {
                    label: "Workspace",
                    count: results.workspaceCount,
                    entries: workspaceResults,
                  },
                  {
                    label: "Catalog",
                    count: results.catalogCount,
                    entries: catalogResults,
                  },
                ].map((group) =>
                  group.entries.length ? (
                    <section
                      key={group.label}
                      className="flex flex-col gap-4"
                      aria-label={`${group.label} results`}
                    >
                      <div className="flex items-center gap-2">
                        <Heading level={3} size="subtitle">
                          {group.label}
                        </Heading>
                        <Text variant="meta" tone="muted">
                          {group.count}
                        </Text>
                      </div>
                      <BrowserResultsView
                        results={group.entries}
                        layout={state.layout}
                        recent={false}
                        onOpen={openItem}
                      />
                    </section>
                  ) : null,
                )}
              </>
            ) : (
              <BrowserResultsView
                results={results.items}
                layout={state.layout}
                recent={state.collection === "recent" && !searching}
                onOpen={openItem}
              />
            )}
          </div>
          {/* Owner rule (2026-10-05): no footer bar under Home and Catalog. A list longer than
              one page ends with its page controls instead, scrolling with the results. */}
          {!landing && !shelves && results.pageCount > 1 ? (
            <nav
              aria-label={LABELS.pages}
              data-slot="browser-pagination"
              className="mt-6 flex items-center justify-center gap-3"
            >
              <Button
                variant="outline"
                size="sm"
                aria-label={LABELS.previousPage}
                disabled={results.page <= 1}
                onClick={() => update({ page: results.page - 1 })}
              >
                <ArrowLeft aria-hidden="true" />
                <span className="hidden sm:inline">{LABELS.previous}</span>
              </Button>
              <Text variant="meta" tone="muted">
                {LABELS.pageOf(results.page, results.pageCount)}
              </Text>
              <Button
                variant="outline"
                size="sm"
                aria-label={LABELS.nextPage}
                disabled={results.page >= results.pageCount}
                onClick={() => update({ page: results.page + 1 })}
              >
                <span className="hidden sm:inline">{LABELS.next}</span>
                <ArrowRight aria-hidden="true" />
              </Button>
            </nav>
          ) : null}
        </div>
      </section>
      <Sheet
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) closePreview();
        }}
      >
        <SheetContent
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            // Opened by a route (a link, the explorer): focus goes back where it was, if still there.
            previewTrigger.current ??= activeElement();
            previewTitle.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            const trigger = previewTrigger.current;
            previewTrigger.current = null;
            const active = activeElement();
            if (trigger?.isConnected) {
              event.preventDefault();
              trigger.focus({ preventScroll: true });
            } else if (!active || active.closest(PREVIEW_DRAWER)) {
              // What opened it is gone (an explorer item, a closed menu): the workspace, not
              // the page body. Focus already moved on (an opened document's tab) stays.
              event.preventDefault();
              workspaceElement()?.focus({ preventScroll: true });
            }
          }}
          className={cn("flex w-full max-w-full flex-col gap-6 sm:max-w-lg")}
          data-atlas-surface={PREVIEW_DRAWER_SURFACE}
        >
          <SheetHeader className="pe-6">
            <Text variant="meta" tone="muted">
              {selected ? `${kindLabel(selected)} preview` : "Preview"}
            </Text>
            <SheetTitle
              ref={previewTitle}
              tabIndex={-1}
              className="focus-ring rounded-sm break-words"
            >
              {selected?.title}
            </SheetTitle>
            <SheetDescription className="sr-only">
              {LABELS.inspectThisItemBeforeOpeningOrReusing}
            </SheetDescription>
          </SheetHeader>
          {selected ? (
            <BrowserPreview
              key={selected.id}
              item={selected}
              onDeleted={closePreview}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
