import { StyleConfigBridge } from "./style/react-style";
import { lazy, Suspense, useEffect, useRef, useSyncExternalStore } from "react";
import {
  Button,
  FirstRunIllustration,
  StatePanel,
  toast,
  Toaster,
} from "@elabs-ai/components-ui";
import { DiagramShell, ShellServices } from "./shell/diagram-shell";
import { DocumentWorkspace } from "./shell/document-workspace";
import { LiveView } from "./panes/live-view";
import { navigate, parseRoute, useRoute, type Route } from "./routes/use-hash";
import { browserActions } from "./home/browser-state";
import { recordOpened } from "./home/browser-history";
import { useCatalogEntry } from "./catalog/catalog-service";
import { createStore } from "./state/create-store";
import { focusSelectedTab, focusSoon } from "./shell/focus";
import { diagramStore, useDiagram } from "./state/diagram-store";
import {
  UnsavedEditsError,
  useWorkspace,
  workspaceActions,
} from "./workspace/workspace-store";
import {
  HOME_TAB,
  currentMode,
  docTitle,
  fileTitle,
  modeActions,
  modeStore,
} from "./shell/mode-store";
import { lensActions } from "./shell/lens-store";
// Dev routes — one gallery per work package, each in its own file so parallel items
// merge without touching each other's code. DG-22 moved them under `#dev/<name>`.
import { IconSheet, iconSheetVendor } from "./icons/icon-sheet"; // DG-04
import { NodeGalleryView } from "./galleries/node-gallery-view"; // DG-05
import { ZoneGalleryView } from "./galleries/zone-gallery-view"; // DG-06
import { EdgeGalleryView } from "./galleries/edge-gallery-view"; // DG-07
import { LegendGalleryView } from "./galleries/legend-gallery-view"; // DG-08
import { SequenceGalleryView } from "./galleries/sequence-gallery-view"; // DG-92
import { SpecCheckView } from "./dev/spec-check-view"; // DG-09
import { LensCheckView } from "./dev/lens-check-view"; // maintainer 2026-09-27 (lens switch)
import { HomeView } from "./home/home-view"; // DG-23
import { ManagedRoute } from "./managed/managed-route"; // DG-56
import { ManagedHome } from "./managed/managed-home"; // DG-56
import { ManagedDocumentPage } from "./managed/document-view"; // 2026-10-06
import { drawHostedSlideEmbeds } from "./managed/hosted-slide-embeds";
import { StoryRoute } from "./story-player/page/story-route"; // DG-289
import { StoryPrintRoute } from "./story-player/print/print-route"; // DG-226
import {
  HOSTED_STORY_MODES,
  isRehearseHash,
} from "./story-player/page/story-modes"; // DG-291, DG-292
import { isAutoplayHash } from "./story-player/autoplay/timing"; // DG-371
import {
  isManagedPath,
  managedDocumentId,
  managedPath,
} from "./state/managed-path";
import { startManagedTabs } from "./managed/tabs-persistence";
import { resumeShareEmail } from "./managed/share-email";
import { useGateSession } from "./shell/sign-in-screen";

/**
 * `#dev/settings-preview` (review round 2 of 2026-10-04): the Settings sections that need a
 * hosted Atlas (API keys, Administration), with sample data. Development builds (`pnpm dev`)
 * only: a production build drops the page and its sample server altogether.
 */
const SettingsPreviewPage = import.meta.env.DEV
  ? lazy(() =>
      import("./settings/preview/settings-preview").then((module) => ({
        default: module.SettingsPreviewPage,
      })),
    )
  : null;

/** DG-322: the Design area prototype (`#dev/design-prototype`), fixture data, development builds only. */
const DesignPrototypePage = import.meta.env.DEV
  ? lazy(() =>
      import("./design/design-area").then((module) => ({
        default: module.DesignPrototypePage,
      })),
    )
  : null;

/** DG-95: the ERD renderer gallery (`#dev/erd`), development builds only, loaded on demand. */
const ErdGalleryPage = import.meta.env.DEV
  ? lazy(() =>
      import("./galleries/erd-gallery-view").then((module) => ({
        default: module.ErdGalleryView,
      })),
    )
  : null;

/** DG-96: the tree renderer gallery (`#dev/tree`), development builds only, loaded on demand. */
const TreeGalleryPage = import.meta.env.DEV
  ? lazy(() =>
      import("./galleries/tree-gallery-view").then((module) => ({
        default: module.TreeGalleryView,
      })),
    )
  : null;

/**
 * DG-94: the process renderer gallery (`#dev/process`), development builds only and loaded on
 * demand: its fixtures are built when the module loads, and a production build must neither
 * ship nor run them.
 */
const ProcessGalleryPage = import.meta.env.DEV
  ? lazy(() =>
      import("./galleries/process-gallery-view").then((module) => ({
        default: module.ProcessGalleryView,
      })),
    )
  : null;

/** DG-131: the reference review of a hosted YAML import, loaded with the first managed page. */
const ImportReviewHost = lazy(() =>
  import("./managed/import-review").then((module) => ({
    default: module.ImportReviewHost,
  })),
);

/** The app's strings, in one place (`conventions/i18n-strings`). */
const APP_LABELS = {
  appName: "Atlas",
  loading: (name: string) => `Opening ${name}…`,
  retry: "Retry",
  resize: "Resize editor and canvas",
  views: "View",
  editor: "Editor",
  canvas: "Canvas",
  home: "Home",
  catalog: "Catalog",
  settings: "Settings",
  diagram: "Diagram",
  trash: "Trash",
  reviews: "Reviews", // DG-76
  projects: "Projects", // DG-261
  design: "Design", // DG-325
  review: "Review",
  "folder-review": "Review", // DG-181
  publication: "Published version", // DG-58
  block: "Block", // DG-165
  story: "Story", // DG-289
  openFailed: (path: string) => `Could not open ${path}`,
  notOpened: (current: string, other: string) =>
    `The edits in “${current}” are not saved yet, so “${other}” was not opened.`,
  notOpenedDetail: "Your edits are still here.",
  previewOnlyInDev: "Not part of this build",
  previewOnlyInDevDetail:
    "The Settings preview with sample data comes with development builds (pnpm dev) only.",
} as const;

/** Page names for the document title and the top bar's breadcrumb. */
export function routeLabel(route: Route): string {
  switch (route.kind) {
    case "empty":
      return APP_LABELS.appName;
    case "home":
      return APP_LABELS.home;
    case "catalog":
      return APP_LABELS.catalog;
    case "settings":
      return APP_LABELS.settings;
    case "dev":
      return route.name;
    case "story":
      return APP_LABELS.story;
    case "view":
    case "doc":
      return route.path ? fileTitle(route.path) : APP_LABELS.appName;
    case "managed":
      return route.view === "document"
        ? APP_LABELS.diagram
        : APP_LABELS[route.view];
  }
}

// ── The document route ────────────────────────────────────────────────────────────────

/** Identity of the latest route request. Obsolete reads never install their document. */
let opening: { path: string } | null = null;
let documentRoute: string | null | undefined;
const navigationStatus = createStore<{
  error: { path: string; message: string } | null;
}>({
  error: null,
});
let retryFocus: string | null = null;

/**
 * Make the diagram store show the route's document: its tab exists, and the file is read when
 * the store holds another one. Repeated effects reuse the same request; a new path supersedes
 * it immediately, and every asynchronous boundary rechecks the live route before committing.
 */
function syncDocRoute(): void {
  const route = parseCurrentRoute();
  const nextPath = route.kind === "doc" ? route.path : null;
  if (nextPath !== documentRoute) {
    documentRoute = nextPath;
    navigationStatus.set({ error: null });
    retryFocus = null;
    lensActions.settleForDocument();
  }
  if (route.kind !== "doc") {
    opening = null;
    return;
  }
  if (route.path === null) {
    opening = null;
    // DG-18's Present button keeps only `key=value` parts, so presenting a workspace file
    // writes a bare `#present`: put the path back (no Back step).
    const { path } = diagramStore.get();
    if (route.present && route.share === undefined && path !== null) {
      navigate({ ...route, path }, { replace: true });
    }
    return;
  }
  const { path } = route;
  // 2026-10-06: a managed document opens in a tab like a file, and its page loads it from the
  // server (`managed/document-view.tsx`); no workspace file API ever sees its path.
  if (isManagedPath(path)) {
    opening = null;
    modeActions.addTab(path);
    return;
  }
  // DG-22 review 2: remembered before `addTab` so the `UnsavedEditsError` branch below can
  // tell a tab it just added speculatively for this attempt (close it — it never loaded) from
  // one that was already open before this call (a neighbour reached mid-close; leave it).
  const wasOpen = modeStore.get().openPaths.includes(path);
  modeActions.addTab(path);
  if (path === diagramStore.get().path) {
    opening = null;
    return;
  }
  if (opening?.path === path || navigationStatus.get().error?.path === path)
    return;
  const request = { path };
  opening = request;
  const isCurrent = () => {
    const now = parseCurrentRoute();
    return opening === request && now.kind === "doc" && now.path === path;
  };
  workspaceActions.open(path, { isCurrent }).then(
    () => {
      if (opening !== request) return;
      opening = null;
      // The inspector is one flag for all documents: close it for view mode, or an
      // edit-mode document's inspector stays open over the next one's view mode.
      modeActions.setMode(currentMode());
      if (retryFocus === path && diagramStore.get().path === path) {
        retryFocus = null;
        focusSelectedTab();
      }
      syncDocRoute();
    },
    (error: unknown) => {
      if (opening !== request) return;
      opening = null;
      const now = parseCurrentRoute();
      const stillAsked = now.kind === "doc" && now.path === path;
      if (!stillAsked) {
        syncDocRoute();
        return;
      }
      if (error instanceof UnsavedEditsError) {
        // The document on screen kept edits that did not reach disk: stay on it, and leave
        // every tab as it was — a failed save on an ordinary tab switch must still refuse to
        // drop edits, not close the tab the person was trying to reach.
        // DG-22 review 2 (SF1): no unconditional `closeTab` here any more — the old call
        // closed the REQUESTED tab (the neighbour), not the one with the failed edits.
        // DG-22 review 2: but a tab this call itself just added for `path` (it was never open
        // before) never loaded and would otherwise sit in the strip for good. `dropTab` (not
        // `closeTab`) removes only that speculative tab — no save, no navigate, since it was
        // never shown — and only when it did not already exist (never a pre-existing neighbour).
        if (!wasOpen) modeActions.dropTab(path);
        toast.error(
          APP_LABELS.notOpened(docTitle(error.path), docTitle(path)),
          {
            description: APP_LABELS.notOpenedDetail,
          },
        );
        if (stillAsked)
          navigate({ kind: "doc", path: error.path }, { replace: true });
      } else {
        navigationStatus.set({
          error: {
            path,
            message: error instanceof Error ? error.message : String(error),
          },
        });
        if (retryFocus === path)
          focusSoon(() =>
            document.querySelector<HTMLElement>(
              '[data-slot="document-load-retry"]',
            ),
          );
        return;
      }
      // DG-22 review 2 (SF1): close the inspector if the document actually shown is in view mode — the
      // previous code skipped this on the error path, so a view-mode document could keep
      // showing the inspector left open by whatever failed to load.
      modeActions.setMode(currentMode());
      syncDocRoute();
    },
  );
}

/** The route as it is now (it may have moved on during a load). */
function parseCurrentRoute(): Route {
  return parseRoute(window.location.hash);
}

function useDocRoute(route: Route): void {
  useEffect(() => {
    syncDocRoute();
  }, [route]);
}

/** Hash Back/Forward is the source of truth for browser filters and collection. */
function useBrowserRoute(route: Route): void {
  useEffect(() => {
    if (route.kind === "home" || route.kind === "catalog") {
      modeActions.rememberHomeRoute(route);
      browserActions.restore(window.location.hash);
    } else if (route.kind === "doc" || route.kind === "story") {
      if (route.kind === "story") modeActions.addTab(managedPath(route.id));
      // DG-310: the tab keeps its lens and place for the next time it is selected.
      modeActions.rememberTabPlace(route);
    } else if (route.kind === "settings") {
      modeActions.addTab(HOME_TAB);
    }
  }, [route]);
}

/** A route counts as opened only after the workspace has attached/read that exact file. */
function useDocumentOpenHistory(route: Route): void {
  const loadedPath = useWorkspace((state) => state.current?.path ?? null);
  const shownPath = useDiagram((state) => state.path);
  const lastOpened = useRef<string | null>(null);
  useEffect(() => {
    if (route.kind !== "doc" || route.path === null) {
      lastOpened.current = null;
    } else if (
      route.path === loadedPath &&
      route.path === shownPath &&
      lastOpened.current !== route.path
    ) {
      recordOpened(`workspace:${route.path}`);
      lastOpened.current = route.path;
    } else if (lastOpened.current !== route.path) {
      lastOpened.current = null;
    }
  }, [route, loadedPath, shownPath]);
}

/** A catalog entry joins Recent only when its valid detail route is actually opened. */
function CatalogOpenHistory({ name }: { name: string }) {
  const entry = useCatalogEntry(name);
  const recorded = useRef(false);
  useEffect(() => {
    if (entry && !recorded.current) {
      recorded.current = true;
      recordOpened(`catalog:${name}`);
    }
  }, [name, entry]);
  return null;
}

/** `Atlas · <diagram title>` on a document, `Atlas · <page>` elsewhere. */
function useDocumentTitle(route: Route): void {
  const title = useDiagram((s) => s.drawn.ast?.title?.trim());
  const shown = useDiagram((s) => s.path);
  const onDoc =
    route.kind === "doc" && (route.path === null || route.path === shown);
  const name = onDoc && title ? title : routeLabel(route);
  useEffect(() => {
    document.title = `${APP_LABELS.appName} · ${name}`;
  }, [name]);
}

// ── The workspace ─────────────────────────────────────────────────────────────────────

function DocumentBoundary({
  path,
  presentation = false,
}: {
  path: string | null;
  presentation?: boolean;
}) {
  const route = useRoute();
  const into = route.kind === "doc" ? route.into : undefined;
  const shown = useDiagram((state) => state.path);
  const status = useSyncExternalStore(
    navigationStatus.subscribe,
    navigationStatus.get,
  );
  const loading = path !== null && path !== shown;
  const error = status.error?.path === path ? status.error : null;
  return (
    <DocumentWorkspace
      presentation={presentation}
      canvasOnly={route.kind === "doc" && route.canvasOnly}
      loading={loading}
      busy={loading && !error}
      into={into}
      overlay={
        loading ? (
          <div
            data-slot={error ? "document-load-error" : "document-loading"}
            role={error ? "alert" : "status"}
            className="absolute inset-0 grid place-content-center gap-3 bg-background p-6 text-muted-foreground"
          >
            {error ? (
              <>
                <p className="font-medium text-foreground">
                  {APP_LABELS.openFailed(fileTitle(path))}
                </p>
                <p>{error.message}</p>
                <Button
                  data-slot="document-load-retry"
                  variant="outline"
                  onClick={() => {
                    retryFocus = path;
                    navigationStatus.set({ error: null });
                    syncDocRoute();
                  }}
                >
                  {APP_LABELS.retry}
                </Button>
              </>
            ) : (
              APP_LABELS.loading(fileTitle(path))
            )}
          </div>
        ) : null
      }
    />
  );
}

/** What a development-only page shows in a production build. */
function DevOnlyPanel() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-8 text-foreground">
      <StatePanel
        kind="empty"
        titleAs="h1"
        title={APP_LABELS.previewOnlyInDev}
        description={APP_LABELS.previewOnlyInDevDetail}
        actions={
          <Button onClick={() => navigate({ kind: "home" })}>
            {APP_LABELS.home}
          </Button>
        }
      />
    </main>
  );
}

/** v1's galleries (DG-04…DG-09), now under `#dev/<name>`; each reads its own grammar. */
function DevRoute({ name }: { name: string }) {
  const gallery = name.split("/")[0];
  // DG-04: the pack filter lives in the route (`#dev/icons/<vendor>`); no `key`, so switching
  // pack keeps the sheet's Brand/Mono choice (wave-1 review M4).
  if (gallery === "icons") {
    return (
      <DiagramShell>
        <IconSheet vendor={iconSheetVendor(`#${name}`)} />
      </DiagramShell>
    );
  }
  if (gallery === "nodes") {
    return (
      <DiagramShell>
        <NodeGalleryView />
      </DiagramShell>
    );
  }
  if (gallery === "zones") {
    return (
      <DiagramShell>
        <ZoneGalleryView />
      </DiagramShell>
    );
  }
  if (gallery === "settings-preview")
    return SettingsPreviewPage ? (
      <Suspense fallback={null}>
        <SettingsPreviewPage />
      </Suspense>
    ) : (
      <DevOnlyPanel />
    );
  if (gallery === "design-prototype")
    return DesignPrototypePage ? (
      <Suspense fallback={null}>
        <DesignPrototypePage />
      </Suspense>
    ) : (
      <DevOnlyPanel />
    );
  if (gallery === "edges") return <EdgeGalleryView />;
  if (gallery === "legend") return <LegendGalleryView />;
  if (gallery === "sequence") return <SequenceGalleryView />; // DG-92
  if (gallery === "process")
    return ProcessGalleryPage ? (
      <Suspense fallback={null}>
        <ProcessGalleryPage />
      </Suspense>
    ) : (
      <DevOnlyPanel />
    ); // DG-94
  if (gallery === "erd")
    return ErdGalleryPage ? (
      <Suspense fallback={null}>
        <ErdGalleryPage />
      </Suspense>
    ) : (
      <DevOnlyPanel />
    ); // DG-95
  if (gallery === "tree")
    return TreeGalleryPage ? (
      <Suspense fallback={null}>
        <TreeGalleryPage />
      </Suspense>
    ) : (
      <DevOnlyPanel />
    ); // DG-96
  if (gallery === "lens-check") return <LensCheckView />;
  return <SpecCheckView />;
}

function RouteView({ route }: { route: Route }) {
  // DG-56: a managed (version 2) session's Home reads the managed API only, never the local
  // workspace services; local mode keeps its Home unchanged.
  const managed = useGateSession()?.version === 2;
  switch (route.kind) {
    case "empty":
      return (
        <DiagramShell>
          {/* DG-88: the empty route is a first-run state, not a bare heading. */}
          <div
            data-slot="empty-workspace"
            className="flex h-full w-full items-center justify-center bg-dot-grid p-8 [--paper-fade:var(--deco-fade-center)]"
          >
            <div className="hairline-frame w-full max-w-lg [--hairline-overshoot:2.5rem]">
              <StatePanel
                kind="empty"
                titleAs="h1"
                illustration={<FirstRunIllustration />}
                title="Your workspace is ready"
                description="Open a diagram from the sidebar, or return Home to explore your workspace."
                className="w-full max-w-lg border-0 bg-transparent"
                actions={
                  <Button onClick={() => navigate({ kind: "home" })}>
                    Open Home
                  </Button>
                }
              />
            </div>
          </div>
        </DiagramShell>
      );
    case "view":
      return (
        <LiveView key={route.path} path={route.path} theme={route.theme} />
      );
    case "dev":
      return <DevRoute name={route.name} />;
    case "doc": {
      // 2026-10-06: a managed document has the same workspace and bar. DG-310: the shell is
      // the route's, so switching tabs keeps it (sidebar, tab strip, bar) mounted; presenting
      // is the canvas alone, and the page hands its document over to the next one
      // (`remembered-documents.ts`), so neither switch reads it again.
      const managedId = managedDocumentId(route.path);
      if (managedId !== null)
        return route.present || route.canvasOnly ? (
          <ManagedDocumentPage
            key={managedId}
            id={managedId}
            presentation={Boolean(route.present)}
            canvasOnly={route.canvasOnly}
          />
        ) : (
          <DiagramShell>
            <ManagedDocumentPage key={managedId} id={managedId} />
          </DiagramShell>
        );
      // DG-18: presenting is the canvas alone, full viewport, outside the shell.
      if (route.canvasOnly) return <DocumentBoundary path={route.path} />;
      if (route.present)
        return <DocumentBoundary path={route.path} presentation />;
      return (
        <DiagramShell>
          <DocumentBoundary path={route.path} />
        </DiagramShell>
      );
    }
    case "catalog":
      // Legacy catalog links use the same browser collection as Home, in hosted mode too
      // (owner rule 2026-10-07: one catalog view; hosted reads the bundled catalog read-only).
      return (
        <DiagramShell>
          <HomeView route={route} />
        </DiagramShell>
      );
    case "story":
      // DG-289: the story player. Present (DG-291) is the stage alone, full viewport, as a
      // document's presenting is; Explore (DG-292) is a page inside the shell. Hosted only: in
      // local mode `parseRoute` never gives this route. DG-226: `&print-pdf` is the print page.
      // Rehearse (`&rehearse`) is Present without an audience window, so it is full viewport too,
      // as is the story playing by itself (`&autoplay`, DG-371).
      if (route.print) return <StoryPrintRoute key={route.id} route={route} />;
      return route.present ||
        isRehearseHash(window.location.hash) ||
        isAutoplayHash(window.location.hash) ? (
        <StoryRoute
          key={route.id}
          route={route}
          modes={HOSTED_STORY_MODES}
          drawEmbeds={drawHostedSlideEmbeds}
        />
      ) : (
        <DiagramShell>
          <ManagedDocumentPage
            key={route.id}
            id={route.id}
            storyRoute={route}
          />
        </DiagramShell>
      );
    case "settings":
      return (
        <DiagramShell>
          {managed ? <ManagedHome /> : <HomeView route={{ kind: "home" }} />}
        </DiagramShell>
      );
    case "home":
      // Hosted Home is the landing; every collection page (Diagrams, Components, Templates,
      // Catalog) is local mode's over hosted data (DG-111 step 2, owner rule "One UI").
      return (
        <DiagramShell>
          {managed && (route.browser?.collection ?? "recent") === "recent" ? (
            <ManagedHome />
          ) : (
            <HomeView route={route} />
          )}
        </DiagramShell>
      );
    case "managed":
      // `{ view: "document" }` is only a `navigate` shorthand (`parseRoute` gives a doc route).
      if (route.view === "document")
        return (
          <DiagramShell>
            <ManagedDocumentPage key={route.id} id={route.id} />
          </DiagramShell>
        );
      // DG-56: managed pages; in local mode the hash shows Home, as it did before.
      return (
        <DiagramShell>
          <ManagedRoute
            route={route}
            fallback={<HomeView route={{ kind: "home" }} />}
          />
        </DiagramShell>
      );
  }
}

/**
 * Atlas (plan §3, V7): the routes over `location.hash` (`routes/use-hash.ts`), the dashboard
 * shell around each page, and the workspace services. The text, its compile and the selection
 * live in the diagram store; the file, autosave and tree in the workspace store; tabs and each
 * document's view/edit mode in the mode store. `ShellServices` (autosave, live reload) renders
 * here, once, above the routes, so it keeps running while presenting and on the dev galleries.
 */
export function App() {
  const route = useRoute();
  // DG-56: the local workspace services (autosave, live reload, component and catalog sync,
  // the workspace style file) talk to `/api/workspace/*`, which a managed server does not have.
  const gate = useGateSession();
  const managed = gate?.version === 2;
  // 2026-10-06: managed documents' tabs are kept per account.
  useEffect(() => (managed ? startManagedTabs() : undefined), [managed]);
  // DG-133: a sharing email that waited for Microsoft's consent sign-in is sent once.
  const managedSubject = gate?.version === 2 ? gate.subject.id : null;
  useEffect(() => {
    if (managedSubject) void resumeShareEmail(managedSubject);
  }, [managedSubject]);
  useDocRoute(route);
  useBrowserRoute(route);
  useDocumentOpenHistory(route);
  useDocumentTitle(route);
  return (
    <>
      {route.kind === "catalog" && route.vendor && route.entry && !managed ? (
        <CatalogOpenHistory
          key={`${route.vendor}/${route.entry}`}
          name={`${route.vendor}/${route.entry}`}
        />
      ) : null}
      {route.kind !== "view" ? (
        <>
          <Toaster />
          {managed ? (
            <Suspense fallback={null}>
              <ImportReviewHost />
            </Suspense>
          ) : null}
          {managed ? null : (
            <>
              <ShellServices />
              <StyleConfigBridge />
            </>
          )}
        </>
      ) : null}
      <RouteView route={route} />
    </>
  );
}
