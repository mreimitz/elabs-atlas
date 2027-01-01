import {
  catalogLookupOf,
  type CatalogLookup,
} from "../spec/dialect/catalog-refs";
import { catalogService } from "../catalog/catalog-service";
import { putDocumentCatalog } from "../state/document-catalog";
/**
 * A managed document (DG-56 navigation slice, DG-100 editing). Owner decision of 2026-10-06:
 * it opens in the same document workspace and top bar as a workspace file — lenses, view
 * options, presenting, stories, export, Edit/Done with undo — and the server's actions
 * (Access, History, Suggest changes, Published versions, Make a copy, Move, Trash) sit in
 * the File menu on its name (`document-chrome.tsx`), not in a header row of their own.
 *
 * The head revision's text is opened in the shared text store under the document's reserved
 * path (`state/managed-path.ts`). A document the person may edit goes through the managed
 * editor, which autosaves every settled change as a new revision (`editing/`); one they may
 * not edit is held in view mode with the reason in place of Edit.
 *
 * DG-136: a Markdown document (kind `doc`) keeps all of this chrome; only its content area
 * differs (`markdown-document-workspace.tsx`: source and live preview). Its text is held in
 * the editing session's Markdown store, and no snapshot, catalog, component or compile step
 * runs for it.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Button, StatePanel, cn, useIsMobile } from "@elabs-ai/components-ui";
import { focusFileMenu } from "../io/document-controls";
import type { Route } from "../routes/use-hash";
import { StoryRoute } from "../story-player/page/story-route";
import { HOSTED_STORY_MODES } from "../story-player/page/story-modes";
import {
  registerStoryPreparation,
  hasStoryReturn,
  restoreStoryReturn,
} from "../story-player/page/story-launch";
import { storyPresentationSelection } from "../story-player/page/story-author-selection";
import { storyEditorActions } from "../story-editor/store";
import { studioActions } from "../story-studio/studio-store";
import {
  takeSceneEdit,
  takeSceneReturn,
  type SceneEdit,
} from "../story-player/page/story-scene-edit";

/**
 * DG-364: Edit from a scene in the player opens that scene: a slide in the slide editor on that
 * slide, any other scene selected on the story map. Without one the story page opens, as before.
 */
function openStoryEditor(path: string, scene: SceneEdit | null): void {
  if (!scene) {
    storyEditorActions.setView("page");
    return;
  }
  if (scene.editor === "slide") {
    storyEditorActions.setView("slides");
    storyEditorActions.present(path, { slideId: scene.sceneId, index: 0 });
    return;
  }
  storyEditorActions.setView("map");
  studioActions.select(path, scene.sceneId, "focus");
}
import { drawHostedSlideEmbeds } from "./hosted-slide-embeds";
import { DocumentWorkspace } from "../shell/document-workspace";
import {
  modeActions,
  modeStore,
  useMode,
  takeDocumentOpenIntent,
  documentOpenIntent,
} from "../shell/mode-store";
import {
  diagramActions,
  diagramStore,
  useDiagram,
} from "../state/diagram-store";
import { putComponentFiles } from "../state/component-files";
import {
  dropExternalTab,
  forgetExternalDocument,
  updateExternalDocument,
} from "../state/external-documents";
import { managedDocumentId, managedPath } from "../state/managed-path";
import { leaveManagedDocument } from "./document-leave";
import { LeaveDialog } from "./leave-dialog";
import {
  bundlePlaceOf,
  navigate,
  toHash,
  useRoute,
  withBundlePlace,
} from "../routes/use-hash";
import { allDocuments } from "./library-collections";
import { provideEditGate } from "../shell/edit-gate"; // DG-315
import { makeCopy } from "./copy-document";
import {
  editsLive,
  folderPlace,
  missingFolderAbove,
  openedInEdit,
  PUBLIC_EDIT_LABELS,
  publicEditActions,
  publicEditStart,
  type PublicEditChoice,
  type PublicEditStart,
} from "./public-edit"; // DG-315
import type { ManagedFolder } from "./guards";
import { PublicEditDialog, PublicLiveStrip } from "./public-edit-dialog";
import {
  followManagedDocument,
  onDocumentRefreshRequest,
} from "./document-refresh";
import { tabChangeStream } from "./tab-change-stream";
import { openManagedDocument, type OpenedDocument } from "./document-open";
import { rememberedDocuments, withOwnSaves } from "./remembered-documents"; // DG-310
import { forgetRememberedPages } from "./remembered-pages";
import { isAbort, isManagedApiError, managedErrorMessage } from "./client";
import type { DocumentKind, ManagedDocument } from "./guards";
import type { ManagedSession } from "./session-api";
import { offered, useManagedSession } from "./session";
import { usePackagedDraft } from "./design-draft-package";
import { documentPermissions, editable } from "./document-chrome";
import { publishesInPlace } from "./document-permissions";
import {
  asksDocumentGrants,
  loadDocumentGrants,
  useFolderAudience,
} from "./folder-audience";
import { approvesOwnProposal } from "./self-approval";
import {
  inPersonalTree,
  knownFolders,
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "./store";
import { DeleteDocumentDialog } from "./delete-document";
import { CompareRouteHost } from "../history/compare/compare-route-host";
import { HistoryLinkHost } from "../history/history-link";
import { MoveDialog } from "./move-dialog";
import { onManagedDocumentRenamed } from "./rename-effects";
import { AccessDialog } from "./access-dialog";
import type { AccessTarget } from "./access-dialog";
import { openAction } from "./action-host";
import { DetailsPanel, takeAccessReturn } from "./details-panel";
import { bindExclusivePanels } from "./exclusive-panels";
import {
  CommentMarksProvider,
  DiagramComments,
} from "../comments/diagram-comments"; // DG-207
import { PictureCommentsProvider } from "../comments/image-comments"; // DG-218
import { CommentsReader } from "../comments/comments-reader"; // DG-229
import { comments } from "../comments/store"; // DG-208
import { PreviewCommentOverlay } from "../comments/preview-comments"; // DG-208
import { provideSectionIds } from "../comments/section-ids";
import { prepareMarkdownForSave } from "../../server/managed/document-heading-ids.mjs";
import { flushAuthoring } from "../state/authoring-flush";
import { detailsPanelActions } from "./details-store";
import { forgetRecent } from "./recent-store";
import {
  OpenFailurePanel,
  openFailureOf,
  type OpenFailure,
} from "./open-failure";
import { SourceUpdateNotice } from "./source-update";
import { WhiteboardRecovery } from "../whiteboard/whiteboard-recovery";
import { WhiteboardMergeBanner } from "./whiteboard-merge/merge-banner";
import { MergeDialog } from "./whiteboard-merge/merge-dialog";
import { routeScope } from "./whiteboard-merge/merge-model";
import { pageVisit } from "./reader-marks";
import { useEmbedViews } from "./embed-views";
import { useReaderVisit, WhatChangedNotice } from "./reader-marks-view";
import type { UnsavedElsewhere } from "./editing/managed-editing";
import { EditingBanner } from "../presence/editing-banner"; // DG-204
import {
  ConflictBanner,
  SaveProblemBanner,
  statusWords,
  useHeldMarkdown,
} from "./editing/save-status";
import {
  managedEditing,
  showReadOnlyText,
  markdownBinding,
  markdownTextActions,
  markdownTextStore,
  useManagedEditing,
} from "./editing/use-managed-editing";
import {
  useDocumentReferencesState,
  type ReferencesSource,
} from "./use-document-references";
import { stalePinsActions } from "./stale-pins";
import { asksReferences } from "./image-asset-page";
import type { BundlePlace } from "./bundle-parts";
import {
  MarkdownDocumentWorkspace,
  workspaceFor,
} from "./markdown-document-workspace";
import { PROJECT_PROFILE } from "./project/project-profile";
import { PRODUCT_PROFILE } from "./product/product-profile";
import {
  DESIGN_PACKAGE_DRAFT_PROFILE,
  DESIGN_PACKAGE_FILE_PROFILE,
  DOCUMENT_DESIGN_DRAFT_PROFILE,
  DOCUMENT_DESIGN_FILE_PROFILE,
  STORY_DESIGN_DRAFT_PROFILE,
  THEME_DRAFT_PROFILE,
  THEME_FILE_PROFILE,
} from "./profile/design-file-profile";
import { isDesignDraftPage } from "./profile/design-draft-place";
import {
  DOCUMENT_LABELS,
  MARKDOWN_DOCUMENT_LABELS,
  documentLabels,
} from "./document-labels";
import { useLoadPhase } from "./load-phase"; // DG-285
import { WhiteboardView } from "../whiteboard/whiteboard-view"; // DG-533
import { ManagedWhiteboard } from "../whiteboard/editor/managed-whiteboard"; // DG-534
import { TileProvider } from "../whiteboard/tiles/tile-provider"; // DG-537
import { WHITEBOARD_LABELS } from "../whiteboard/labels";
import { ChartAssetView } from "./charts/chart-asset-view"; // DG-554
import { ConvertedChartsProvider } from "./converted-charts";
import { TableAssetView } from "./tables/table-asset-view"; // DG-585
import { tableCanEdit } from "./tables/table-client"; // DG-585
import { heldTableKind } from "./tables/table-family"; // DG-587
import { openAddTables } from "./tables/table-family-actions"; // DG-587
import { TableFamilyFrame } from "./tables/table-family-frame"; // DG-587
/** DG-207: the kinds a person comments on in the canvas; DG-218: and an Image asset, on its
 * picture; DG-208: and a Markdown document, in its visual editor; DG-541: and a whiteboard;
 * DG-229: and a story, on its slides and its map (never in its reader or presentation). */
const commentable = (kind: DocumentKind) =>
  kind === "diagram" ||
  kind === "component" ||
  kind === "image" ||
  kind === "doc" ||
  kind === "whiteboard" ||
  kind === "story";

export { DOCUMENT_LABELS, MARKDOWN_DOCUMENT_LABELS, documentLabels };

/** DG-208 (owner decision 2026-10-27, 1): a Markdown document's comments in its reading view. */
const readingComments = (text: string, paged?: boolean) => (
  <PreviewCommentOverlay text={text} paged={paged} />
);
/** DG-271: and in its presentation, read-only (as a diagram's, DG-218). */
const presentedComments = (text: string, paged?: boolean) => (
  <PreviewCommentOverlay text={text} paged={paged} readOnly />
);
import {
  managedDocumentActions,
  useManagedDocumentDialog,
} from "./document-store";
import {
  DiagramPropertiesDialog,
  DocumentPropertiesDialog,
} from "./document-properties-dialog";

/** DG-218: an Image asset's page provides its picture's comments; other documents nothing. */
function MaybePictureComments({
  on,
  children,
}: {
  on: boolean;
  children: ReactNode;
}) {
  return on ? (
    <PictureCommentsProvider>{children}</PictureCommentsProvider>
  ) : (
    children
  );
}

/** A Markdown document: nothing of the diagram pipeline (snapshot, catalog, compile) runs. */
function isMarkdown(document: Pick<ManagedDocument, "kind">): boolean {
  return workspaceFor(document.kind) === "markdown";
}

type Loaded = OpenedDocument;

/** Edited here: a draft head (never a publication shown to a reader) the session may write. */
function editableHere(session: ManagedSession | null, loaded: Loaded): boolean {
  return !loaded.published && editable(session, loaded.document);
}

type State =
  | { kind: "loading" }
  /** DG-285 (A17): missing, denied and failed are told apart (`open-failure.tsx`). */
  | { kind: "error"; message: string; failure: OpenFailure }
  /** Another document's edits could not be saved: opening this one would drop them. */
  | { kind: "blocked"; unsaved: UnsavedElsewhere }
  | { kind: "ready"; loaded: Loaded };

/** ⌘S / Ctrl+S saves now, also inside Monaco (capture phase, before the editor sees it). */
/** DG-208: save the open draft now and wait; whether nothing is left unsaved. */
async function saveBeforeComment(): Promise<boolean> {
  const editing = managedEditing();
  await editing.saveNow();
  await editing.idle();
  return !editing.dirty();
}

function useSaveShortcut(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s")
        return;
      event.preventDefault();
      void managedEditing().saveNow();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled]);
}

export function ManagedDocumentPage({
  id,
  presentation = false,
  canvasOnly = false,
  storyRoute,
}: {
  id: string;
  /** DG-18: the canvas alone, full viewport, outside the shell. */
  presentation?: boolean;
  canvasOnly?: boolean;
  /** A story reader retains the asset page's permissions, actions and save guards. */
  storyRoute?: Extract<Route, { kind: "story" }>;
}) {
  const path = managedPath(id);
  const session = useManagedSession();
  const route = useRoute();
  const storySource = storyRoute?.view?.startsWith("publication-")
    ? "published"
    : storyRoute?.view?.startsWith("revision-")
      ? "head"
      : undefined;
  const recallDocument = () => {
    const recalled = rememberedDocuments.recall(
      session?.subject.id ?? null,
      id,
    );
    if (storySource === "published" && !recalled?.published) return null;
    if (storySource === "head" && recalled?.published) return null;
    return recalled;
  };
  const [openIntent] = useState(() => documentOpenIntent(path));
  const editStoryOnOpen = useRef(
    !storyRoute &&
      ((route.kind === "doc" && route.editStory) ||
        openIntent?.mode === "edit" ||
        (openIntent?.restorePlace && modeStore.get().modes[path] === "edit")),
  );
  const storyIntentApplied = useRef(false);
  useLayoutEffect(() => {
    takeDocumentOpenIntent(path);
  }, [path]);
  const storyEditStarted = useRef(false);
  // DG-364: the reader and the document page are one mounted page (`app.tsx` keeps the same
  // page across `#story/<id>` and `#m/doc/<id>`), so the reader's "Edit this slide" (E) and its
  // studio link reach the authoring address as a route change, not a mount. An address that
  // newly asks to edit the story arms the open-in-edit intent again, unless editing already
  // started (the top bar's Edit story enters edit mode before it leaves the reader).
  const editStoryAsked =
    !storyRoute &&
    route.kind === "doc" &&
    route.path === path &&
    Boolean(route.editStory);
  const editStoryWasAsked = useRef(editStoryAsked);
  useLayoutEffect(() => {
    const newlyAsked = editStoryAsked && !editStoryWasAsked.current;
    editStoryWasAsked.current = editStoryAsked;
    if (!newlyAsked || (modeStore.get().modes[path] ?? "view") === "edit")
      return;
    editStoryOnOpen.current = true;
    storyIntentApplied.current = false;
    storyEditStarted.current = false;
  }, [editStoryAsked, path]);
  const into =
    route.kind === "doc" && route.path === path ? route.into : undefined;
  // DG-541: the spot on this whiteboard the address names; sharing it says who can open it.
  const scope =
    route.kind === "doc" && route.path === path ? route.scope : undefined;
  // DG-543: the spot an old link to a merged board named, read when the open forwards.
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  // DG-543: the merge banner reads the board's pending merge again once the merge dialog closes.
  const [mergeReads, setMergeReads] = useState(0);
  const accessTarget = (shared: ManagedDocument): AccessTarget => ({
    kind: "document",
    document: shared,
    ...(scope ? { place: true } : {}),
  });
  // DG-146: the research bundle part and chapter the address names (the page's own route only).
  const { part: placePart, section: placeSection } = bundlePlaceOf(route, path);
  const place = useMemo<BundlePlace>(
    () => ({
      ...(placePart !== undefined ? { part: placePart } : {}),
      ...(placeSection !== undefined ? { section: placeSection } : {}),
    }),
    [placePart, placeSection],
  );
  const onPlace = useCallback(
    (next: BundlePlace) => navigate(withBundlePlace(route, path, next)),
    [route, path],
  );
  const subjectId = session?.subject.id ?? null;
  // DG-310: a tab shown again starts from what its page last showed (`remembered-documents.ts`).
  const [state, setState] = useState<State>(() => {
    const remembered = recallDocument();
    return remembered
      ? { kind: "ready", loaded: remembered }
      : { kind: "loading" };
  });
  const [attempt, setAttempt] = useState(0);
  /** "Discard changes and open": skip saving the other document's edits once. */
  const discard = useRef(false);
  /**
   * The check this document's next follower owes when it starts. DG-338: a page that started
   * from memory (DG-310) heard no change events while it was away. A follower stopped before
   * its check succeeded (the page switched between reading and editing a story) passes it on.
   * Only the same document in the same session pays it. Comparing the session object is enough:
   * `SessionGate` probes once and replaces it only by the sign-in screen, which unmounts the app.
   */
  const owedCheck = useRef<{
    id: string;
    session: ManagedSession | null;
  } | null>(state.kind === "ready" ? { id, session } : null);
  const dialog = useManagedDocumentDialog();
  const live = useManagedEditing((s) =>
    s.documentId === id ? s.loaded : null,
  );
  // The saved text has an unfinished slide: a live Public story stays on its last good version.
  const liveHeld = useManagedEditing((s) =>
    s.documentId === id
      ? (s.loaded?.head.diagnostics?.find(
          (d) => d.code === "L-003" && d.severity === "warning",
        ) ?? null)
      : null,
  );
  const saveStatus = useManagedEditing((s) =>
    s.documentId === id ? s.status.kind : "saved",
  );
  const shownPath = useDiagram((s) => s.path);
  // The story page's own text (a story is held as plain text, apart from the diagram store).
  const heldTextPath = useSyncExternalStore(
    markdownTextStore.subscribe,
    () => markdownTextStore.get().path,
  );
  const mode = useMode((s) => s.modes[path] ?? "view");
  useLayoutEffect(() => {
    if (storyRoute) modeActions.dropEdit(path);
    // Only initial entry; subsequent explicit Edit is handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  const latest = useRef(state);
  latest.current = state;
  const canRefresh = state.kind === "ready";
  const markdown = state.kind === "ready" && isMarkdown(state.loaded.document);
  // A publication shown to a reader is not followed: the draft's head is not theirs to read.
  const canFollow = state.kind === "ready" && !state.loaded.published;
  const storyReading = storyRoute !== undefined;

  const installCatalog = useCallback(
    (loaded: Loaded): void => {
      const writable = editableHere(session, loaded);
      let liveEntries:
        ReturnType<typeof catalogService.state>["entries"] | undefined;
      let liveLookup: CatalogLookup | null = null;
      putDocumentCatalog(
        loaded.catalog,
        writable
          ? {
              baseTexts: [
                loaded.head.yaml,
                ...[...loaded.components.values()].flatMap((file) =>
                  file && "text" in file ? [file.text] : [],
                ),
              ],
              currentSavedText: () => {
                const editor = managedEditing().store.get();
                return editor.documentId === loaded.document.id
                  ? editor.savedText
                  : loaded.head.yaml;
              },
              currentDraft: () => {
                const current = diagramStore.get();
                return current.path === path &&
                  modeStore.get().modes[path] === "edit"
                  ? current.text
                  : null;
              },
              liveCatalog: () => {
                const catalog = catalogService.state();
                if (!catalog.loaded || !catalog.live || catalog.error)
                  return null;
                if (catalog.entries !== liveEntries) {
                  liveEntries = catalog.entries;
                  liveLookup = catalogLookupOf(catalog.entries.values());
                }
                return liveLookup;
              },
            }
          : undefined,
      );
    },
    [path, session],
  );

  // Mode changes and acknowledged saves remove draft-only metadata from the shared canvas.
  useEffect(() => {
    if (canRefresh && !markdown && diagramStore.get().path === path)
      diagramActions.recompile();
  }, [canRefresh, markdown, path, mode, live?.head.id]);

  useEffect(() => {
    if (!canFollow) return;
    // DG-338: the tab's change stream names this document when it changes.
    const releaseStream = tabChangeStream.acquire();
    const follower = followManagedDocument({
      id,
      client: managedClient(),
      feed: tabChangeStream,
      current: () => {
        const page = latest.current;
        if (page.kind !== "ready" || page.loaded.document.id !== id)
          return null;
        const editor = managedEditing().store.get();
        return editor.documentId === id && editor.loaded
          ? { ...page.loaded, ...editor.loaded }
          : page.loaded;
      },
      apply: (loaded, since) => {
        // DG-432: a story read on its story route holds its text in the Markdown store while
        // a scene on screen draws its own diagram in the diagram store (`shownHere`). It takes
        // the new head there, and leaves the scene's drawing alone.
        const sceneDraws =
          storyReading &&
          loaded.document.kind === "story" &&
          markdownTextStore.get().path === path &&
          diagramStore.get().path !== path;
        // DG-552: not showing this document yet (a tab shown again from memory installs its copy
        // after the follower's first check began): the follower reads again soon.
        if (!sceneDraws && diagramStore.get().path !== path) return false;
        const text = isMarkdown(loaded.document);
        const applyReferences = () => {
          if (text) return;
          installCatalog(loaded);
          putComponentFiles(loaded.components);
        };
        if (sceneDraws) {
          if (editable(session, loaded.document)) {
            if (!managedEditing().follow(loaded, since)) return false;
          } else markdownTextActions.setText(loaded.head.yaml);
        } else if (editable(session, loaded.document)) {
          if (!managedEditing().open(loaded, since, applyReferences))
            return false;
          if (!text) diagramActions.recompile();
        } else {
          applyReferences();
          const unsaved = showReadOnlyText(
            managedEditing(),
            path,
            loaded.head.yaml,
            loaded.document.kind,
          );
          if (unsaved) {
            setState({ kind: "blocked", unsaved });
            return;
          }
        }
        updateExternalDocument(path, {
          title: loaded.document.title,
          kind: loaded.document.kind,
          folderId: loaded.document.folderId,
        });
        rememberedDocuments.remember(subjectId, loaded);
        setState({ kind: "ready", loaded });
      },
      unavailable: (error) => {
        rememberedDocuments.forget(id);
        forgetRememberedPages(id);
        // Preserve the editor's text for recovery, but stop displaying inaccessible content.
        setState({
          kind: "error",
          message: managedErrorMessage(error),
          failure: openFailureOf(error),
        });
      },
    });
    const check = () => void follower.refresh();
    const resume = () => follower.resume();
    // DG-209: an accepted suggestion saved a new draft revision: show it.
    const releaseAccepted = comments.onAccepted(check);
    // DG-257: a move this page made rewrote documents (a product's `children`): show them now.
    const releaseRequested = onDocumentRefreshRequest(check);
    window.addEventListener("focus", resume);
    window.document.addEventListener("visibilitychange", resume);
    // The check owed from before this follower: once, now. DG-552: it stays owed until one
    // succeeds; this effect may run again at once, and stopping a follower ends its read.
    const owed = owedCheck.current;
    owedCheck.current = null;
    if (owed?.id === id && owed.session === session) check();
    return () => {
      owedCheck.current = follower.stop() ? { id, session } : null;
      releaseStream();
      releaseAccepted();
      releaseRequested();
      window.removeEventListener("focus", resume);
      window.document.removeEventListener("visibilitychange", resume);
    };
  }, [id, path, canFollow, storyReading, session, subjectId, installCatalog]);

  useEffect(() => {
    const controller = new AbortController();
    const remembered =
      attempt === 0 && !discard.current ? recallDocument() : null;
    setState((current) =>
      current.kind === "ready" &&
      current.loaded.document.id === id &&
      (storySource === undefined ||
        (storySource === "published") === Boolean(current.loaded.published))
        ? current
        : { kind: "loading" },
    );
    (async () => {
      // Another managed document's pending edits are saved first; edits that cannot be saved
      // are never dropped silently (the `UnsavedEditsError` rule). DG-310: with
      // nothing unsaved, a remembered document shows without waiting a turn for that check.
      if (!discard.current && !(remembered && !managedEditing().dirty())) {
        const unsaved = await managedEditing().settle();
        if (controller.signal.aborted) return;
        if (
          unsaved &&
          (unsaved.documentId !== id || storySource === "published")
        ) {
          setState({ kind: "blocked", unsaved });
          return;
        }
      }
      const discardEdits = discard.current;
      discard.current = false;
      // What this editor had when the read started (an own save may land meanwhile).
      const since = managedEditing().headId(id);
      // The reads start as early as each can (`document-open.ts`). DG-310: a tab shown again
      // takes what its page last showed; the follower reads a newer head in the background.
      // A retry, a move, a restore or "Discard changes" (`attempt`) always reads.
      // DG-361: the remembered copy predates this editor's own saves (Done after editing).
      const loaded: Loaded =
        (remembered && attempt === 0
          ? withOwnSaves(remembered, managedEditing().store.get())
          : null) ??
        (await openManagedDocument(managedClient(), id, controller.signal, {
          markdown: isMarkdown,
          ...(storySource ? { source: storySource } : {}),
        }));
      if (controller.signal.aborted) return;
      // DG-543: a whiteboard merged into another answers that board: the address moves there,
      // to the spot the old link named when the board it went into still has it.
      if (loaded.document.id !== id) {
        const into = await managedClient()
          .whiteboardMergedInto(id, scopeRef.current, controller.signal)
          .catch(() => null);
        if (controller.signal.aborted) return;
        const spot = routeScope(into?.scope);
        navigate(
          {
            kind: "doc",
            path: managedPath(into?.documentId ?? loaded.document.id),
            ...(spot ? { scope: spot } : {}),
          },
          { replace: true },
        );
        // The tab the old address opened goes: the board it names is the one now shown.
        dropExternalTab(path);
        return;
      }
      const { document, head, components } = loaded;
      const text = isMarkdown(document);
      const applyReferences = () => {
        // A Markdown document resolves nothing: the previous diagram's catalog goes.
        if (text) {
          putDocumentCatalog(null);
          return;
        }
        installCatalog(loaded);
        putComponentFiles(components);
      };
      updateExternalDocument(path, {
        title: document.title,
        kind: document.kind,
        folderId: document.folderId,
      });
      if (editableHere(session, loaded)) {
        if (!managedEditing().open(loaded, since, applyReferences)) return;
        if (!text) diagramActions.recompile();
        // Back on a document whose edits are not saved yet: show them.
        if (managedEditing().dirty()) modeActions.setMode("edit");
      } else {
        applyReferences();
        if (discardEdits) managedEditing().discard();
        const unsaved = showReadOnlyText(
          managedEditing(),
          path,
          head.yaml,
          document.kind,
        );
        if (unsaved) {
          setState({ kind: "blocked", unsaved });
          return;
        }
      }
      // DG-310: a diagram shown again from memory selects what was selected on it.
      const selected =
        loaded === remembered ? rememberedDocuments.recallSelection(id) : null;
      if (selected !== null && !text && diagramStore.get().path === path)
        diagramActions.select(selected);
      setState({ kind: "ready", loaded });
      rememberedDocuments.remember(subjectId, loaded);
    })().catch((error: unknown) => {
      if (controller.signal.aborted || isAbort(error)) return;
      if (isManagedApiError(error) && error.status === 404) {
        forgetRecent(id);
        rememberedDocuments.forget(id);
        forgetRememberedPages(id);
      }
      setState({
        kind: "error",
        message: managedErrorMessage(error),
        failure: openFailureOf(error),
      });
    });
    return () => controller.abort();
    // The session is read once per load; a new session remounts the gate's whole tree.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, attempt, storySource]);

  // The sidebar's Rename…: this page shows the new name (and the new ETag) without a re-read.
  useEffect(
    () =>
      onManagedDocumentRenamed((renamed, tag) => {
        if (renamed.id !== id) return;
        setState((current) =>
          current.kind === "ready" &&
          current.loaded.head.id === renamed.headRevisionId
            ? {
                ...current,
                loaded: { ...current.loaded, document: renamed, etag: tag },
              }
            : current,
        );
      }),
    [id],
  );

  useEffect(() => () => putDocumentCatalog(null), []);

  // Leaving the page saves pending edits now rather than after the autosave delay.
  useEffect(
    () => () => {
      void managedEditing().saveNow();
    },
    [id],
  );
  // DG-310: and keeps what it shows — the editor's own saves and a rename included — for the
  // next time its tab shows.
  useEffect(
    () => () => {
      const page = latest.current;
      if (page.kind !== "ready" || page.loaded.document.id !== id) return;
      rememberedDocuments.remember(
        subjectId,
        withOwnSaves(page.loaded, managedEditing().store.get()),
      );
      const shown = diagramStore.get();
      rememberedDocuments.rememberSelection(
        id,
        shown.path === path ? shown.selectedId : null,
      );
    },
    [id, path, subjectId],
  );

  const ready = state.kind === "ready" ? state.loaded : null;
  const published = ready?.published ?? null;
  // The editor's own state belongs to a draft; a publication shown to a reader never uses it.
  const own = published ? null : live;
  const document = ready ? (own?.document ?? ready.document) : null;
  const head = ready ? (own?.head ?? ready.head) : null;
  const etag = ready ? (own?.etag ?? ready.etag) : null;
  // The preview's embed placeholders: a reader of a publication gets its parts, everyone else
  // the saved head revision's (DG-137 D7b).
  const documentId = document?.id;
  const documentKind = document?.kind;
  const headId = head?.id;
  const publicationId = published?.id;
  // DG-596: `TODAY()` in a publication is the day it was published; the references carry it.
  const publishedAt = published?.createdAt;
  const references = useMemo<ReferencesSource | undefined>(() => {
    // DG-145: an Image asset pins nothing, so its page never asks the references route.
    if (documentKind === undefined || !asksReferences(documentKind))
      return undefined;
    if (publicationId)
      return { client: managedClient(), publicationId, publishedAt };
    if (documentId && headId)
      return { client: managedClient(), documentId, revisionId: headId };
    return undefined;
  }, [documentId, documentKind, headId, publicationId, publishedAt]);
  // DG-143 reader marks: a signed-in reader's visit for the source the references read uses,
  // once for each source (never on a save). Presenting and the canvas-only preview show no
  // header, so the canvas-only preview records nothing and presenting records source=presentation.
  // A page that pins no parts records nothing either (the visit reads them).
  useReaderVisit(
    pageVisit(
      session,
      documentId &&
        headId &&
        documentKind !== undefined &&
        asksReferences(documentKind) &&
        !canvasOnly
        ? {
            documentId,
            revisionId: headId,
            publicationId: publicationId ?? null,
          }
        : null,
      presentation ? "presentation" : undefined,
    ),
  );
  // Publish to Public… is offered on a document in the person's own Personal area (DG-128).
  const folderId = document?.folderId ?? null;
  const inPersonal = useManagedNav((s) =>
    folderId === null ? false : inPersonalTree(s, folderId),
  );
  // DG-327: a theme, story design or (DG-328) document design draft in Personal is edited with
  // the Design area's editor.
  const designDraft = isDesignDraftPage({
    kind: document?.kind,
    inPersonal,
    publication: published !== null,
  });
  // DG-315: a Public item asks how to edit it; a reader's Edit makes their copy. Where it sits
  // stays "unknown" until every folder above it is read (fail safe): the folders the sidebar
  // has not loaded are read here, one at a time; one the person may not read ends the walk
  // outside Public (everyone signed in reads Public).
  const [readAbove, setReadAbove] = useState<
    readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[]
  >([]);
  const [placeAttempt, setPlaceAttempt] = useState(0);
  const folderAt = useManagedNav((s) =>
    folderId === null
      ? "unknown"
      : folderPlace(folderId, [...knownFolders(s), ...readAbove]),
  );
  const inPublic = folderAt === "public";
  const unread = useManagedNav((s) =>
    folderId === null || folderAt !== "unknown"
      ? null
      : missingFolderAbove(folderId, [...knownFolders(s), ...readAbove]),
  );
  useEffect(() => {
    if (unread === null) return;
    const controller = new AbortController();
    // Public is still loading: the sidebar's read answers first, then this one.
    const wait = setTimeout(() => {
      managedClient()
        .getFolder(unread, controller.signal)
        .then(
          (read) => setReadAbove((folders) => [...folders, read.value]),
          (error: unknown) => {
            if (isAbort(error)) return;
            if (
              isManagedApiError(error) &&
              (error.status === 403 || error.status === 404)
            )
              setReadAbove((folders) => [
                ...folders,
                { id: unread, parentId: null },
              ]);
          },
        );
    }, 400);
    return () => {
      clearTimeout(wait);
      controller.abort();
    };
  }, [unread, placeAttempt]);
  useEffect(() => {
    if (folderId === null) return;
    const state = managedNavStore.get();
    if (state.personal.status === "idle") void managedNavActions.loadPersonal();
    if (state.public.status === "idle") void managedNavActions.loadPublic();
  }, [folderId]);
  // DG-311: a product or project folder's row draws its file's name and icon; after a save of
  // that file (a new head) the row re-reads its folder.
  const profileKind =
    document?.kind === "product" || document?.kind === "project";
  const ownHead = own?.head.id ?? null;
  const seenHead = useRef<string | null>(null);
  useEffect(() => {
    const previous = seenHead.current;
    seenHead.current = ownHead;
    if (!profileKind || folderId === null || ownHead === null) return;
    if (previous !== null && previous !== ownHead)
      void managedNavActions.reloadFolder(folderId);
  }, [profileKind, folderId, ownHead]);
  // DG-315: Publish… only where publishing changes what someone else reads (not in Public, in
  // Personal only in a folder someone else reads); hidden while the place is not known.
  const audience = useFolderAudience();
  const folders = useKnownFolders();
  const readByOthers =
    inPersonal && folderId !== null && document !== null
      ? audience(folderId, document.id)
      : false;
  // DG-301: the item's own grants, read once when its page shows in Personal (the File menu).
  const asksOwnGrants = inPersonal && asksDocumentGrants(document);
  const shownId = document?.id ?? null;
  useEffect(() => {
    if (asksOwnGrants && shownId !== null) void loadDocumentGrants(shownId);
  }, [asksOwnGrants, shownId]);
  const inPlace = publishesInPlace({
    approves:
      document !== null && approvesOwnProposal(session, document, folders),
    inPublic: folderAt !== "elsewhere",
    inPersonal,
    readByOthers,
  });
  const permissions = useMemo(
    () =>
      document
        ? documentPermissions(
            session,
            document,
            published ? "published" : "head",
            inPersonal,
            inPlace,
          )
        : null,
    [session, document, published, inPersonal, inPlace],
  );
  const settled = saveStatus === "saved";
  // DG-547: a packaged design's draft is submitted from its theme package's draft.
  const packaged = usePackagedDraft(document, Boolean(permissions?.edit));
  // The kind is known from the library listing before the document has loaded.
  // A table inside a workbook or document is in no listing: the strip it was opened from knows it.
  const listedKind =
    useManagedNav(
      (s) => allDocuments(s.documents).find((d) => d.id === id)?.kind,
    ) ?? heldTableKind(id);
  const labels = documentLabels(document?.kind ?? listedKind);
  const heldMarkdown = useHeldMarkdown();
  const readOnlyReason = permissions?.readOnlyReason ?? null;
  // DG-315: a Public reader who may copy keeps Edit; it makes their copy in Personal.
  const readerCopies =
    readOnlyReason !== null && inPublic && Boolean(permissions?.copy);

  // DG-315: what starting to edit this document does (asked through the mode store's gate).
  // Not known (`null`) until the document is loaded and its place is known: edit mode waits.
  const subjectLoaded = document !== null && permissions !== null;
  const gateInPublic =
    !subjectLoaded || folderAt === "unknown" ? null : folderAt === "public";
  const gateSubject = useRef({
    document,
    inPublic: gateInPublic,
    published: published !== null,
    canEdit: false,
    canCopy: false,
  });
  gateSubject.current = {
    document,
    inPublic: gateInPublic,
    published: published !== null,
    canEdit: Boolean(permissions?.edit),
    canCopy: Boolean(permissions?.copy),
  };
  const copying = useRef(false);
  const copyToEdit = useCallback((suggest: boolean) => {
    const source = gateSubject.current.document;
    if (!source || copying.current) return;
    copying.current = true;
    void makeCopy(source, suggest ? { suggest: true } : { edit: true }).finally(
      () => {
        copying.current = false;
      },
    );
  }, []);
  const decideEdit = useCallback(
    (): PublicEditStart =>
      publicEditStart({
        ...gateSubject.current,
        live: publicEditActions.isLive(id),
      }),
    [id],
  );
  // Asked to edit before the decision is known: edit starts (or asks) once it is.
  const pendingEdit = useRef(false);
  const waitForPlace = useCallback(() => {
    pendingEdit.current = true;
    setPlaceAttempt((n) => n + 1);
  }, []);
  useEffect(
    () =>
      provideEditGate(id, () => {
        const start = decideEdit();
        if (start === "ask") publicEditActions.ask(id);
        else if (start === "copy") copyToEdit(true);
        else if (start === "wait") waitForPlace();
        return start !== "proceed";
      }),
    [id, copyToEdit, decideEdit, waitForPlace],
  );
  const decisionKnown = gateInPublic !== null;
  useEffect(() => {
    if (!decisionKnown || !pendingEdit.current) return;
    pendingEdit.current = false;
    if (diagramStore.get().path === path) modeActions.setMode("edit");
  }, [decisionKnown, path]);
  // A page opened straight into edit mode (`openDoc`) skipped the gate: the same decision runs
  // here before anything can be typed. Edit mode stays only on "proceed"; otherwise the page
  // goes back to view and asks (an author), waits for the place, or stays in view (a reader:
  // only their own Edit makes their copy). Once allowed, it stays allowed until view mode.
  const editAllowed = useRef(false);
  useLayoutEffect(() => {
    if (
      storyIntentApplied.current ||
      document?.kind !== "story" ||
      !subjectLoaded
    )
      return;
    storyIntentApplied.current = true;
    if (editStoryOnOpen.current) {
      const scene = takeSceneEdit(id);
      if (scene || (!openIntent?.restorePlace && !hasStoryReturn(id)))
        openStoryEditor(path, scene);
      restoreStoryReturn(id);
      modeActions.setMode("edit");
    } else if (!managedEditing().dirty()) {
      // A bare document URL is a fresh reading entry, even after this story was edited.
      modeActions.dropEdit(path);
    }
  }, [document?.kind, subjectLoaded, openIntent, id, path, editStoryAsked]);
  useLayoutEffect(() => {
    if (mode !== "edit") {
      editAllowed.current = false;
      return;
    }
    if (editAllowed.current || !subjectLoaded) return;
    const opened = openedInEdit(decideEdit());
    if (opened === "stay") {
      editAllowed.current = true;
      return;
    }
    modeActions.dropEdit(path);
    if (opened === "ask") publicEditActions.ask(id);
    else if (opened === "wait") waitForPlace();
  }, [mode, subjectLoaded, gateInPublic, decideEdit, waitForPlace, path, id]);
  // "Edit live in Public" holds while the document's tab is open.
  const openPaths = useMode((s) => s.openPaths);
  useEffect(() => {
    publicEditActions.keepOpen(
      openPaths.flatMap((open) => {
        const openId = managedDocumentId(open);
        return openId === null ? [] : [openId];
      }),
    );
  }, [openPaths]);
  const choosePublicEdit = (choice: PublicEditChoice) => {
    if (choice === "copy") {
      publicEditActions.close();
      copyToEdit(false);
      return;
    }
    publicEditActions.chooseLive(id);
    modeActions.setMode("edit");
  };
  const editingLive = editsLive({
    inPublic,
    published: published !== null,
    canEdit: Boolean(permissions?.edit),
    editing: mode === "edit",
  });

  // The top bar's File menu, badges and save state read what this page shows.
  useEffect(() => {
    if (!document || !head || !permissions) return;
    managedDocumentActions.show({
      path,
      document,
      head,
      publication: published,
      permissions,
      settled,
    });
  }, [path, document, head, published, permissions, settled]);
  // Leaving: the top bar forgets it, and its Submit or Publish dialog closes (DG-153).
  useEffect(() => () => leaveManagedDocument(path), [path]);
  // DG-190: leaving the page closes its Details panel (another page opens its own).
  useEffect(() => detailsPanelActions.shownOn(id), [id]);
  // DG-190: the Inspector and the Details panel never stay open together.
  useEffect(() => bindExclusivePanels(id), [id]);

  // DG-534: a phone only reads (a whiteboard is edited on a larger screen).
  const phone = useIsMobile();
  const mayEditTables = tableCanEdit({
    permissions,
    readOnlyReason,
    published: Boolean(published),
    phone: Boolean(phone),
  });
  // Not editable: held in view mode, the reason in place of Edit. A conflict waits for a
  // decision that only the edit view offers.
  useEffect(() => {
    if (!ready) return;
    if (readOnlyReason)
      modeActions.lockMode(
        path,
        readerCopies
          ? {
              mode: "view",
              reason: PUBLIC_EDIT_LABELS.readerEdit,
              editsCopy: true,
            }
          : { mode: "view", reason: readOnlyReason },
      );
    // DG-534: a phone reads a whiteboard; its editor needs a larger screen.
    else if (document?.kind === "whiteboard" && phone)
      modeActions.lockMode(path, {
        mode: "view",
        reason: WHITEBOARD_LABELS.phoneViewOnly,
      });
    else if (saveStatus === "conflict")
      modeActions.lockMode(path, {
        mode: "edit",
        reason: labels.conflict,
      });
    else modeActions.lockMode(path, null);
  }, [
    ready,
    readOnlyReason,
    readerCopies,
    saveStatus,
    path,
    labels,
    document?.kind,
    phone,
  ]);
  useEffect(() => () => modeActions.lockMode(path, null), [path]);

  // Done (the button, `E`, dragging the editor shut) saves now.
  const previousMode = useRef(mode);
  useEffect(() => {
    if (previousMode.current === "edit" && mode === "view")
      void managedEditing().saveNow();
    previousMode.current = mode;
  }, [mode]);

  // A page shows its document once the shared store holds it, never a stale one. The story
  // page holds its text in the Markdown store: a diagram scene inside it loads its drawing into
  // the diagram store (`canvas-scene.tsx`), which must not cover the story it plays in.
  const shownHere =
    ready !== null &&
    (storyRoute && document?.kind === "story"
      ? heldTextPath === path
      : shownPath === path);
  const storyView =
    storyRoute?.view ?? (published ? "publication-live" : "revision-live");
  // DG-554: a story read in the story route publishes its head revision's stale pins to the
  // document bar's notice and Update pins (`stale-pins.ts`), as the Markdown workspace does for a
  // document and a story's editor. The server lists them only for a person who may save it.
  const storyPinsSource =
    shownHere &&
    document?.kind === "story" &&
    storyRoute &&
    !published &&
    permissions?.edit
      ? references
      : undefined;
  const storyPins = useDocumentReferencesState(storyPinsSource, "live")
    .references?.stalePins;
  useEffect(() => {
    if (!storyPinsSource || !("revisionId" in storyPinsSource)) return;
    const { documentId: pinsDocument, revisionId: pinsRevision } =
      storyPinsSource;
    stalePinsActions.show(pinsDocument, pinsRevision, storyPins);
    return () => stalePinsActions.clear(pinsDocument, pinsRevision);
  }, [storyPinsSource, storyPins]);
  useLayoutEffect(() => {
    if (!shownHere || document?.kind !== "story" || presentation || canvasOnly)
      return;
    const currentMode = modeStore.get().modes[path] ?? "view";
    if (storyRoute) {
      if (currentMode === "edit") {
        openStoryEditor(path, takeSceneEdit(id));
        navigate({ kind: "doc", path, editStory: true });
      } else if (!storyRoute.view) {
        navigate({ ...storyRoute, view: storyView }, { replace: true });
      }
      return;
    }
    if (currentMode === "edit") {
      if (editAllowed.current) {
        storyEditStarted.current = true;
        if (route.kind === "doc" && !route.editStory)
          navigate({ ...route, editStory: true }, { replace: true });
      }
      return;
    }
    // DG-364: the page's own address can lag the one it is drawn for. Each `useRoute` keeps
    // its own copy of the hash, and `hashchange` is a discrete event, so React draws the shell's
    // new route (this page without its story route) before the page's copy catches up. Wait for
    // it instead of sending the person to the storyline from a story route that has just ended.
    if (route.kind !== "doc" || route.path !== path) return;
    // DG-387: Compare versions (`&compare=`) is drawn over the document route; moving to the
    // story route would drop it. Closing the review leaves the plain route, which moves on.
    if (route.compare) return;
    // DG-446: a version link (`&history=`) followed on an open story page reaches this effect
    // before `HistoryLinkHost`'s own copy of the route has it; moving on now would drop it. The
    // host opens Versions and leaves the plain route, which moves on.
    if (route.history) return;
    // An explicit authoring link may be awaiting the Public edit decision. Do not unmount
    // its dialog; Done after real editing does return to reading.
    if (route.kind === "doc" && route.editStory && !storyEditStarted.current)
      return;
    if (pendingEdit.current) return;
    // DG-364: Done after Edit from a scene reads the story at that scene.
    const at = takeSceneReturn(id);
    navigate(
      { kind: "story", id, view: storyView, ...(at ? { at } : {}) },
      { replace: true },
    );
  }, [
    shownHere,
    document?.kind,
    presentation,
    canvasOnly,
    mode,
    path,
    storyRoute,
    storyView,
    route,
    decisionKnown,
    id,
  ]);
  useEffect(() => {
    if (document?.kind !== "story" || storyRoute) return;
    return registerStoryPreparation(id, async () => {
      if (!flushAuthoring())
        throw new Error("Finish the current edit before presenting.");
      const editor = managedEditing();
      await editor.saveNow();
      await editor.idle();
      const saved = editor.store.get();
      if (
        editor.dirty() ||
        (saved.documentId === id && saved.status.kind !== "saved")
      )
        throw new Error(
          "Save your changes before presenting. Resolve the save problem and try again.",
        );
      const current =
        !published && saved.documentId === id ? saved.loaded?.head : head;
      if (!current) throw new Error("The story has not finished opening.");
      return {
        view: published ? "publication-live" : "revision-live",
        revisionId: current.id,
        ...storyPresentationSelection(path),
      };
    });
  }, [document?.kind, storyRoute, id, published, head, path]);

  // DG-285 (A16/A17): the ground covers at once; the words wait 150 ms, and at 10 s the page
  // says it is taking longer and offers a retry, without claiming a failure.
  // DG-310: a remembered document waiting to show (another tab's edits saving first) waits too.
  const loadPhase = useLoadPhase(
    !shownHere && (state.kind === "loading" || state.kind === "ready"),
    `${id}:${attempt}`,
  );
  // DG-205: the embedded assets of a page really shown count as viewed (source embed:<page>).
  useEmbedViews(references, shownHere && !canvasOnly);
  useSaveShortcut(shownHere && !canvasOnly && Boolean(permissions?.edit));
  // DG-208: a comment on a document's draft saves its pending edits first; DG-541: so does one on
  // a whiteboard, whose object the server may not know yet.
  const commentsOnDraft =
    shownHere && !canvasOnly && !published && Boolean(permissions?.edit);
  const draftKind = commentsOnDraft ? ready?.document.kind : undefined;
  const savesFirst = draftKind === "doc" || draftKind === "whiteboard";
  useEffect(
    () => (savesFirst ? comments.beforePost(saveBeforeComment) : undefined),
    [savesFirst],
  );
  const savesBeforeComment = draftKind === "doc";
  // A comment under a heading written without its id: the ids the next save gives it first.
  useEffect(
    () =>
      savesBeforeComment
        ? provideSectionIds({
            text: () => {
              flushAuthoring();
              return markdownTextStore.get().text;
            },
            prepare: (text) =>
              prepareMarkdownForSave(
                text,
                managedEditing().store.get().savedText,
              ),
            write: markdownBinding.rewrite,
          })
        : undefined,
    [savesBeforeComment],
  );
  // DG-209: Suggest is offered on plain words of the Markdown this page shows.
  const showsMarkdown =
    shownHere && !canvasOnly && ready?.document.kind === "doc";
  useEffect(
    () =>
      showsMarkdown
        ? comments.suggestSource(() => {
            const shown = markdownTextStore.get();
            return shown.path === path ? shown.text : null;
          })
        : undefined,
    [showsMarkdown, path],
  );

  const leaveDialog = (
    <LeaveDialog
      path={path}
      labels={labels}
      onDiscarded={() => {
        discard.current = true;
        setAttempt((n) => n + 1);
      }}
    />
  );

  const close = (open: boolean) => {
    if (!open) managedDocumentActions.closeDialog();
  };
  // Access opens from the File menu, or from the Details panel's Access tab (DG-190): closing
  // it hands keyboard focus back to where it was opened from. The panel's button takes it once
  // the dialog has closed: focused while the dialog still traps focus, it would be pulled back
  // in and then dropped on the page when the dialog goes.
  const accessPanelReturn = useRef<HTMLElement | null>(null);
  const closeToFileMenu = (open: boolean) => {
    close(open);
    if (open) return;
    const panel = takeAccessReturn();
    accessPanelReturn.current = panel;
    if (!panel) focusFileMenu();
  };
  const accessCloseFocus = (event: Event) => {
    const panel = accessPanelReturn.current;
    accessPanelReturn.current = null;
    if (!panel?.isConnected) return;
    event.preventDefault();
    panel.focus();
  };

  const overlay = shownHere ? null : (
    <div
      data-slot="managed-document-cover"
      className="absolute inset-0 flex items-center justify-center bg-background p-6"
    >
      {state.kind === "blocked" ? (
        <StatePanel
          kind="error"
          titleAs="h1"
          title={labels.blocked(state.unsaved.title)}
          description={labels.blockedDetail(
            statusWords(state.unsaved.status, heldMarkdown),
          )}
          actions={
            <>
              <Button
                onClick={() =>
                  navigate({
                    kind: "doc",
                    path: managedPath(state.unsaved.documentId),
                  })
                }
              >
                {DOCUMENT_LABELS.goBack(state.unsaved.title)}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  discard.current = true;
                  setAttempt((n) => n + 1);
                }}
              >
                {DOCUMENT_LABELS.discard}
              </Button>
            </>
          }
        />
      ) : state.kind === "error" ? (
        <OpenFailurePanel
          failure={state.failure}
          labels={labels}
          message={state.message}
          onRetry={() => setAttempt((n) => n + 1)}
          onHome={() => navigate({ kind: "home" })}
        />
      ) : (
        <StatePanel
          kind="loading"
          title={labels.loading}
          className={loadPhase === "quiet" ? "invisible" : undefined}
          description={loadPhase === "slow" ? labels.slow : undefined}
          actions={
            loadPhase === "slow" ? (
              <Button
                variant="outline"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {DOCUMENT_LABELS.retry}
              </Button>
            ) : undefined
          }
        />
      )}
    </div>
  );

  const content = (
    <div
      data-slot="managed-document"
      data-managed-document-id={id}
      // The shared store holds this document: the page shows it, not a stale one.
      data-document-shown={shownHere ? "" : undefined}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col",
        canvasOnly && "h-svh",
      )}
    >
      {shownHere && document && !presentation && !canvasOnly ? (
        <EditingBanner documentId={id} />
      ) : null}
      {shownHere && editingLive && !presentation && !canvasOnly ? (
        <PublicLiveStrip
          held={liveHeld !== null}
          sentence={liveHeld?.message ?? null}
        />
      ) : null}
      {shownHere &&
      document &&
      !presentation &&
      !canvasOnly &&
      permissions?.edit ? (
        <>
          <ConflictBanner />
          <SaveProblemBanner documentId={id} title={document.title} />
        </>
      ) : null}
      {shownHere &&
      document &&
      head &&
      etag &&
      document.lineage &&
      // DG-547: a theme package and its designs never merge; the package's page says what to do.
      document.kind !== "design-package" &&
      packaged === null &&
      !presentation &&
      !canvasOnly ? (
        <SourceUpdateNotice
          document={document}
          head={head}
          etag={etag}
          canReconcile={Boolean(permissions?.edit) && settled}
          onReconciled={() => setAttempt((n) => n + 1)}
        />
      ) : null}
      {shownHere && document && !presentation && !canvasOnly ? (
        <WhatChangedNotice documentId={document.id} />
      ) : null}
      {shownHere &&
      document?.kind === "whiteboard" &&
      head &&
      !published &&
      !presentation &&
      !canvasOnly &&
      !phone ? (
        // DG-541: edits an earlier page of this person left unsaved.
        <WhiteboardRecovery
          documentId={id}
          title={document.title}
          headText={head.yaml}
          headId={head.id}
          canEdit={Boolean(permissions?.edit) && readOnlyReason === null}
          editing={mode === "edit"}
        />
      ) : null}
      {shownHere &&
      document?.kind === "whiteboard" &&
      permissions?.edit &&
      !published &&
      !presentation &&
      !canvasOnly ? (
        // DG-543: a merge under way, on the board that leaves and on the one it moves into.
        <WhiteboardMergeBanner
          key={`${document.id}:${mergeReads}`}
          documentId={document.id}
          title={document.title}
          folderId={document.folderId}
        />
      ) : null}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        {document?.kind === "story" && storyRoute && shownHere ? (
          <>
            <StoryRoute
              route={{ ...storyRoute, view: storyView }}
              modes={HOSTED_STORY_MODES}
              drawEmbeds={drawHostedSlideEmbeds}
              embedded
              expectedRevisionId={storyRoute.revision ?? head?.id}
              expectedPublicationId={published?.id}
              byline={{
                documentName: document.title,
                ...(document.owner?.displayName
                  ? { owner: document.owner.displayName }
                  : {}),
                ...(head?.createdAt ? { updated: head.createdAt } : {}),
              }}
            />
            {/* DG-229: the scene's comments, opened from the reader bar, read-only. */}
            {session ? <CommentsReader /> : null}
          </>
        ) : (document?.kind ?? listedKind) === "whiteboard" ? (
          // DG-533: the read-only board view; a reader without access gets the ordinary page.
          // DG-534: an author in edit mode gets the editor on the held text.
          <div
            data-slot="whiteboard-page"
            className="relative flex min-h-0 min-w-0 flex-1"
          >
            {shownHere && head ? (
              // DG-537: the previews of what the board places, for the view and the editor.
              <TileProvider boardId={id} publicationId={published?.id}>
                <ManagedWhiteboard
                  path={path}
                  savedText={head.yaml}
                  highestRetiredIds={head.highestRetiredIds}
                  editing={
                    mode === "edit" &&
                    Boolean(permissions?.edit) &&
                    readOnlyReason === null &&
                    !published &&
                    !phone
                  }
                  canEdit={
                    Boolean(permissions?.edit) &&
                    readOnlyReason === null &&
                    !published &&
                    !phone
                  }
                  title={document?.title}
                  onRetry={() => setAttempt((n) => n + 1)}
                  scope={scope}
                  places={!presentation && !canvasOnly}
                  onShare={() => {
                    if (document)
                      openAction({
                        kind: "access",
                        target: { kind: "document", document, place: true },
                      });
                  }}
                />
              </TileProvider>
            ) : state.kind === "error" && state.failure === "failed" ? (
              <WhiteboardView
                state={{ status: "failed" }}
                onRetry={() => setAttempt((n) => n + 1)}
              />
            ) : state.kind === "error" || state.kind === "blocked" ? (
              overlay
            ) : (
              <WhiteboardView state={{ status: "loading" }} />
            )}
          </div>
        ) : (document?.kind ?? listedKind) === "chart" ? (
          // DG-554: the chart page's body; a reader without access gets the ordinary page.
          <div
            data-slot="chart-page"
            className="relative flex min-h-0 min-w-0 flex-1 max-md:isolate"
          >
            {shownHere && head ? (
              // DG-555: a person who may save it edits it here; Done goes back to the sheet.
              <ChartAssetView
                state={{ status: "ready", text: head.yaml }}
                path={path}
                version={{
                  documentId: id,
                  revisionId: head.id,
                  publicationId: published?.id ?? null,
                }}
                edit={
                  mode === "edit" && !published && Boolean(permissions?.edit)
                }
                onRetry={() => setAttempt((n) => n + 1)}
              />
            ) : state.kind === "error" && state.failure === "failed" ? (
              <ChartAssetView
                state={{ status: "failed" }}
                onRetry={() => setAttempt((n) => n + 1)}
              />
            ) : state.kind === "error" || state.kind === "blocked" ? (
              overlay
            ) : (
              <ChartAssetView state={{ status: "loading" }} />
            )}
          </div>
        ) : (document?.kind ?? listedKind) === "table" ? (
          // DG-585: the table page's body; a reader without access gets the ordinary page.
          <TableFamilyFrame
            documentId={id}
            document={shownHere ? document : null}
            canEdit={mayEditTables}
            plain={presentation || Boolean(canvasOnly)}
            onAddFrom={openAddTables}
          >
            <div
              data-slot="table-page"
              className="relative flex min-h-0 min-w-0 flex-1 max-md:isolate"
            >
              {shownHere && head && document ? (
                <TableAssetView
                  state={{ status: "ready", text: head.yaml }}
                  tableId={document.id}
                  revisionId={head.id}
                  canEdit={mayEditTables}
                  onRetry={() => setAttempt((n) => n + 1)}
                />
              ) : state.kind === "error" && state.failure === "failed" ? (
                <TableAssetView
                  state={{ status: "failed" }}
                  onRetry={() => setAttempt((n) => n + 1)}
                />
              ) : state.kind === "error" || state.kind === "blocked" ? (
                overlay
              ) : (
                <TableAssetView state={{ status: "loading" }} />
              )}
            </div>
          </TableFamilyFrame>
        ) : (document?.kind ?? listedKind) === "workbook" &&
          state.kind !== "error" &&
          state.kind !== "blocked" ? (
          // DG-587: a workbook is the page of how its tables connect; it holds no rows itself.
          <div
            data-slot="workbook-page"
            className="relative flex min-h-0 min-w-0 flex-1"
          >
            <TableFamilyFrame
              documentId={id}
              document={shownHere ? document : null}
              canEdit={mayEditTables}
              plain={presentation || Boolean(canvasOnly)}
              workbookText={shownHere && head ? head.yaml : null}
              onAddFrom={openAddTables}
            />
          </div>
        ) : document && head && workspaceFor(document.kind) === "markdown" ? (
          // DG-218: an Image asset's picture draws and takes its comments.
          <MaybePictureComments on={document.kind === "image"}>
            {/* DG-557: the converted charts of the text a reader of a publication is shown. */}
            <ConvertedChartsProvider charts={head.convertedCharts}>
              <MarkdownDocumentWorkspace
                path={path}
                editable={!published && Boolean(permissions?.edit)}
                diagnostics={head.diagnostics}
                savedText={head.yaml}
                references={references}
                presentation={presentation}
                canvasOnly={canvasOnly}
                loading={!shownHere}
                busy={state.kind === "loading"}
                overlay={overlay}
                readingOverlay={
                  document.kind !== "doc"
                    ? undefined
                    : presentation
                      ? presentedComments
                      : readingComments
                }
                place={place}
                onPlace={onPlace}
                template={document.kind === "story-template" && !designDraft}
                // DG-260: a project's file is drawn as its page (Form, Source beside); DG-256 a
                // product's file shows alone until its page is redesigned.
                profile={
                  document.kind === "project"
                    ? PROJECT_PROFILE
                    : document.kind === "product"
                      ? PRODUCT_PROFILE
                      : document.kind === "theme"
                        ? designDraft
                          ? THEME_DRAFT_PROFILE
                          : THEME_FILE_PROFILE
                        : document.kind === "story-template" && designDraft
                          ? STORY_DESIGN_DRAFT_PROFILE
                          : document.kind === "document-design"
                            ? designDraft
                              ? DOCUMENT_DESIGN_DRAFT_PROFILE
                              : DOCUMENT_DESIGN_FILE_PROFILE
                            : document.kind === "design-package"
                              ? designDraft
                                ? DESIGN_PACKAGE_DRAFT_PROFILE
                                : DESIGN_PACKAGE_FILE_PROFILE
                              : null
                }
                picture={
                  document.kind === "image"
                    ? published
                      ? { kind: "publication", publicationId: published.id }
                      : {
                          kind: "revision",
                          documentId: document.id,
                          revisionId: head.id,
                        }
                    : null
                }
              />
            </ConvertedChartsProvider>
          </MaybePictureComments>
        ) : (
          // DG-207: the canvas draws the comment marks of the bound diagram.
          <CommentMarksProvider>
            <DocumentWorkspace
              presentation={presentation}
              canvasOnly={canvasOnly}
              loading={!shownHere}
              busy={state.kind === "loading"}
              into={into}
              overlay={overlay}
            />
          </CommentMarksProvider>
        )}
        {shownHere &&
        document &&
        permissions &&
        !presentation &&
        !canvasOnly ? (
          // DG-190: docked beside the canvas or document, which stays visible and scrollable.
          <DetailsPanel
            document={document}
            history={permissions.history && !published}
            etag={published ? null : etag}
            canRestore={offered(session, "history.restore") && settled}
            subjectId={session?.subject.id ?? null}
            onRestored={() => setAttempt((n) => n + 1)}
            overlay={phone}
          />
        ) : null}
        {shownHere &&
        document &&
        permissions &&
        commentable(document.kind) &&
        (document.kind !== "story" ||
          (!presentation && (!storyReading || session))) ? (
          // DG-207: comments on a diagram, docked as the Details panel is (exclusive with it).
          // DG-229: a story's reader binds them read-only, for a signed-in person only.
          <DiagramComments
            host={{
              documentId: document.id,
              subjectId: session?.subject.id ?? null,
              moderate:
                document.ownerId === session?.subject.id ||
                (!published && permissions.edit),
              shownPublication: published?.number ?? null,
              assetHash: toHash({ kind: "doc", path }),
              denied: `${labels.denied}.`,
            }}
            overlay={phone}
            panel={!presentation && !canvasOnly && !storyReading}
            readOnly={presentation || storyReading}
            surface={
              document.kind === "doc"
                ? "document"
                : document.kind === "whiteboard"
                  ? "board"
                  : document.kind === "story"
                    ? "story"
                    : "canvas"
            }
          />
        ) : null}
      </div>
      {leaveDialog}
      {shownHere && document?.kind === "story" && storyRoute && head ? (
        // Storyline replaces the Markdown workspace, so it owns the same read-only dialog.
        <DocumentPropertiesDialog
          text={head.yaml}
          readOnly={Boolean(published) || !permissions?.edit}
          editing={false}
          onChange={() => {}}
        />
      ) : null}
      {document ? (
        <PublicEditDialog
          documentId={id}
          title={document.title}
          canCopy={Boolean(permissions?.copy)}
          onChoose={choosePublicEdit}
          onCancel={() => {
            publicEditActions.close();
            if (
              document.kind === "story" &&
              route.kind === "doc" &&
              route.editStory
            )
              navigate({
                kind: "story",
                id,
                view: published ? "publication-live" : "revision-live",
              });
          }}
        />
      ) : null}
      {document && head && etag !== null && permissions && published ? (
        // A reader of the publication: its folder's access, nothing to write (its versions and
        // uses are in the Details panel).
        <>
          <AccessDialog
            target={dialog === "access" ? accessTarget(document) : null}
            onOpenChange={closeToFileMenu}
            onCloseAutoFocus={accessCloseFocus}
          />
          {/* DG-213: a version link opens Details as for an author; without History to read,
              the panel shows its first tab (`shownTab`) and the address drops the version. */}
          <HistoryLinkHost documentId={document.id} />
          {document.kind === "diagram" ? (
            <DiagramPropertiesDialog readOnly editing={false} />
          ) : null}
        </>
      ) : document && head && etag && permissions ? (
        <>
          {document.kind === "diagram" ? (
            <DiagramPropertiesDialog
              readOnly={!permissions.edit}
              editing={mode === "edit"}
            />
          ) : null}
          {dialog === "merge" && document.kind === "whiteboard" ? (
            // DG-543: Merge into another whiteboard…
            <MergeDialog
              source={{
                id: document.id,
                title: document.title,
                folderId: document.folderId,
                ...(head ? { text: head.yaml } : {}),
              }}
              onClose={() => {
                managedDocumentActions.closeDialog();
                setMergeReads((reads) => reads + 1);
              }}
            />
          ) : null}
          {/* Suggest changes and Publish to Public: the action host (DG-153). */}
          <MoveDialog
            target={
              dialog === "move"
                ? {
                    kind: "document",
                    id: document.id,
                    name: document.title,
                    currentFolderId: document.folderId,
                    documentKind: document.kind,
                  }
                : null
            }
            onOpenChange={close}
            onMoved={() => {
              setAttempt((n) => n + 1);
              void managedNavActions.refreshAll();
            }}
          />
          <CompareRouteHost
            document={document}
            etag={etag}
            canRestore={offered(session, "history.restore") && settled}
            onRestored={() => setAttempt((n) => n + 1)}
          />
          <HistoryLinkHost documentId={document.id} />
          <DeleteDocumentDialog
            target={
              dialog === "delete"
                ? {
                    id: document.id,
                    title: document.title,
                    folderId: document.folderId,
                    etag,
                    kind: document.kind,
                    publicationId: document.publicationId,
                  }
                : null
            }
            onOpenChange={close}
            onDeleted={() => {
              forgetExternalDocument(path);
              rememberedDocuments.forget(id);
              forgetRememberedPages(id);
              navigate({ kind: "home" });
            }}
          />
          <AccessDialog
            target={dialog === "access" ? accessTarget(document) : null}
            onOpenChange={closeToFileMenu}
            onCloseAutoFocus={accessCloseFocus}
          />
        </>
      ) : null}
    </div>
  );
  // DG-310: the shell is the route's (`app.tsx`), so it stays mounted from one tab to the next.
  return content;
}
