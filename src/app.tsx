import { lazy, Suspense, useEffect, useRef } from "react";
import {
  Button,
  FirstRunIllustration,
  StatePanel,
  Toaster,
} from "@elabs-ai/components-ui";
import { DiagramShell } from "./shell/diagram-shell";
import { DocumentWorkspace } from "./shell/document-workspace";
import {
  navigate,
  parseRoute,
  toHash,
  useRoute,
  type Route,
} from "./routes/use-hash";
import { browserActions } from "./home/browser-state";
import { recordOpened } from "./home/browser-history";
import { useCatalogEntry } from "./catalog/catalog-service";
import { diagramStore, useDiagram } from "./state/diagram-store";
import { HOME_TAB, fileTitle, modeActions } from "./shell/mode-store";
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

/** DG-552: the render service's page of one sample in a design draft; nobody's reading loads it. */
const DesignPictureRoute = lazy(() =>
  import("./reviews/design-picture-route").then((module) => ({
    default: module.DesignPictureRoute,
  })),
);

/** DG-343: the render service's page of one diagram; nobody's reading loads it. */
const DiagramPictureRoute = lazy(() =>
  import("./managed/figures/diagram-picture-route").then((module) => ({
    default: module.DiagramPictureRoute,
  })),
);
/** DG-560: the render service's page of one chart; nobody's reading loads it. */
const ChartPictureRoute = lazy(() =>
  import("./managed/charts/chart-picture-route").then((module) => ({
    default: module.ChartPictureRoute,
  })),
);

/** DG-542: the render service's page of one whiteboard export; nobody's reading loads it. */
const BoardExportRoute = lazy(() =>
  import("./whiteboard/export/board-export-route").then((module) => ({
    default: module.BoardExportRoute,
  })),
);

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
  "how-to-build": "How to build",
  reviews: "Reviews", // DG-76
  "reviews-and-trash": "Reviews & Trash",
  projects: "Projects", // DG-261
  design: "Design", // DG-325
  review: "Review",
  "folder-review": "Review", // DG-181
  publication: "Published version", // DG-58
  block: "Block", // DG-165
  story: "Story", // DG-289
  whiteboard: "Whiteboard", // DG-542
  chart: "Chart", // DG-560
  openFailed: (path: string) => `Could not open ${path}`,
  notHosted:
    "This link names a file from a local workspace. Open the document from Home instead.",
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
    case "chart-picture":
      return APP_LABELS.chart;
    case "diagram-picture":
      return APP_LABELS.diagram;
    case "design-picture":
      return APP_LABELS.design;
    case "board-export":
      return APP_LABELS.whiteboard;
    case "doc":
      return route.path ? fileTitle(route.path) : APP_LABELS.appName;
    case "managed":
      return route.view === "document"
        ? APP_LABELS.diagram
        : APP_LABELS[route.view];
  }
}

// ── The document route ────────────────────────────────────────────────────────────────

let documentRoute: string | null | undefined;

/**
 * Make the shell follow the route's document: a hosted document opens in its tab, and its page
 * loads it from the server (`managed/document-view.tsx`). DG-113: a workspace path has no reader
 * any more; `RouteView` says so.
 */
function syncDocRoute(): void {
  const route = parseCurrentRoute();
  const nextPath = route.kind === "doc" ? route.path : null;
  if (nextPath !== documentRoute) {
    documentRoute = nextPath;
    lensActions.settleForDocument();
  }
  if (route.kind !== "doc") return;
  if (route.path === null) {
    // DG-18's Present button keeps only `key=value` parts, so presenting a document writes a
    // bare `#present`: put the path back (no Back step).
    const { path } = diagramStore.get();
    if (route.present && route.share === undefined && path !== null) {
      navigate({ ...route, path }, { replace: true });
    }
    return;
  }
  if (isManagedPath(route.path)) modeActions.addTab(route.path);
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

/** A share link's document (`#doc=…`), shown from the diagram store. */
function SharedDocument({ presentation = false }: { presentation?: boolean }) {
  const route = useRoute();
  return (
    <DocumentWorkspace
      presentation={presentation}
      canvasOnly={route.kind === "doc" && route.canvasOnly}
      into={route.kind === "doc" ? route.into : undefined}
    />
  );
}

/** DG-113: a workspace path (`#d/<file>`) names a file hosted Atlas does not have. */
function MissingDocument({ path }: { path: string }) {
  return (
    <main
      data-slot="document-load-error"
      className="flex min-h-full w-full items-center justify-center bg-background p-8 text-foreground"
    >
      <StatePanel
        kind="empty"
        titleAs="h1"
        title={APP_LABELS.openFailed(fileTitle(path))}
        description={APP_LABELS.notHosted}
        actions={
          <Button onClick={() => navigate({ kind: "home" })}>
            {APP_LABELS.home}
          </Button>
        }
      />
    </main>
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
  // DG-113: Home is the hosted Home for everyone. Local mode's landing is gone; a gate that
  // could not read the session (503, network) shows the hosted Home with its own error states.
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
      if (route.path !== null)
        return (
          <DiagramShell>
            <MissingDocument path={route.path} />
          </DiagramShell>
        );
      // DG-18: presenting is the canvas alone, full viewport, outside the shell.
      if (route.canvasOnly) return <SharedDocument />;
      if (route.present) return <SharedDocument presentation />;
      return (
        <DiagramShell>
          <SharedDocument />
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
    case "chart-picture":
      // DG-560: one chart alone, the page the render service draws it from.
      return (
        <Suspense fallback={null}>
          <ChartPictureRoute
            key={`${route.id}${route.revision ?? route.publication}${route.width}${route.theme}`}
            address={route}
          />
        </Suspense>
      );
    case "diagram-picture":
      // DG-343: one diagram alone, the page the render service draws it from.
      return (
        <Suspense fallback={null}>
          <DiagramPictureRoute key={toHash(route)} address={route} />
        </Suspense>
      );
    case "board-export":
      // DG-542: one whiteboard export, the page the render service draws it from.
      return (
        <Suspense fallback={null}>
          <BoardExportRoute key={toHash(route)} address={route} />
        </Suspense>
      );
    case "design-picture":
      // DG-552: one sample as a design draft draws it, the page the render service draws from.
      return (
        <Suspense fallback={null}>
          <DesignPictureRoute
            key={`${route.draft}${route.design}${route.sample}${route.theme}`}
            address={route}
          />
        </Suspense>
      );
    case "story":
      // DG-289: the story player. Present (DG-291) is the stage alone, full viewport, as a
      // document's presenting is; Explore (DG-292) is a page inside the shell. Hosted only: `parseRoute`
      // gives this route only once the gate set the hosted routes. DG-226: `&print-pdf` is the print page.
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
          <ManagedHome />
        </DiagramShell>
      );
    case "home":
      // Hosted Home is the landing; every collection page (Diagrams, Components, Templates,
      // Catalog) is the shared browser page over hosted data (DG-111 step 2, owner rule "One UI").
      return (
        <DiagramShell>
          {(route.browser?.collection ?? "recent") === "recent" ? (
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
      // DG-56: managed pages; without a managed session the hash shows Home.
      return (
        <DiagramShell>
          <ManagedRoute route={route} fallback={<ManagedHome />} />
        </DiagramShell>
      );
  }
}

/**
 * Atlas (plan §3, V7): the routes over `location.hash` (`routes/use-hash.ts`) and the dashboard
 * shell around each page. The text, its compile and the selection live in the diagram store;
 * tabs and each document's view/edit mode in the mode store.
 */
export function App() {
  const route = useRoute();
  const gate = useGateSession();
  const managed = gate !== null;
  // 2026-10-06: managed documents' tabs are kept per account.
  useEffect(() => (managed ? startManagedTabs() : undefined), [managed]);
  // DG-133: a sharing email that waited for Microsoft's consent sign-in is sent once.
  const managedSubject = gate ? gate.subject.id : null;
  useEffect(() => {
    if (managedSubject) void resumeShareEmail(managedSubject);
  }, [managedSubject]);
  useDocRoute(route);
  useBrowserRoute(route);
  useDocumentTitle(route);
  return (
    <>
      {route.kind === "catalog" && route.vendor && route.entry && !managed ? (
        <CatalogOpenHistory
          key={`${route.vendor}/${route.entry}`}
          name={`${route.vendor}/${route.entry}`}
        />
      ) : null}
      <Toaster />
      {managed ? (
        <Suspense fallback={null}>
          <ImportReviewHost />
        </Suspense>
      ) : null}
      <RouteView route={route} />
    </>
  );
}
