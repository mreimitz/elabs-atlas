/**
 * DG-22 — the shell's view state (plan V7, §3.3–3.4): the open document tabs, each document's
 * mode (`view` by default, `edit` slides the editor in), the editor's width, the
 * phone's Editor/Canvas pane, the ⌘K palette, and the two confirmations the shell asks. View
 * state, not document state: the text and its path live in `diagram-store`.
 * It folds DG-02's `editor-visibility.tsx` ("Canvas only" is now view mode).
 *
 * `inspectorOpen` stays DG-14's field in the diagram store (the inspector reads it there);
 * it opens explicitly and closes when leaving edit mode.
 *
 * DG-23 (Home), DG-25/DG-27 ("Open component", drill-down) and DG-29 (palette) call `openDoc`.
 */
import { useMemo, useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { flushAuthoring } from "../state/authoring-flush";
import {
  stopUploads,
  uploadCount,
  uploadFailures,
  uploadsPending,
  uploadSteps,
} from "../state/document-uploads"; // DG-536
import { diagramStore, editActions, useDiagram } from "../state/diagram-store";
import { docKey } from "../state/override-key";
import { provideCurrentMode, type DocMode } from "../state/current-mode"; // DG-219
import {
  isManagedPath,
  managedDocumentId,
  managedPath,
} from "../state/managed-path";
import { editBlockedByLock } from "../presence/lock-gate"; // DG-204
import { editTakenByGate } from "./edit-gate"; // DG-315
import {
  externalActionsFor,
  externalDocument,
  setExternalTabDropper,
  useExternalDocuments,
} from "../state/external-documents";
import {
  navigate,
  parseRoute,
  toHash,
  useRoute,
  type Route,
} from "../routes/use-hash";
import { focusWorkspace } from "./focus"; // DG-22 review
import { currentSavePending, hasUnsavedChanges } from "./save-pending";
import { viewOverrideActions } from "./view-overrides-store"; // view mode overrides (maintainer 2026-09-27)
import {
  restoreSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  sidebarMaxWidth,
} from "./sidebar-width"; // DG-153
import { tabCameras } from "../interaction/tab-camera"; // DG-310

export type { DocMode } from "../state/current-mode";

/** Phones show one pane at a time in edit mode (wave-2 review m7). */
export type PhonePane = "editor" | "canvas";

/**
 * A document held in one mode (owner decision of 2026-10-06): a managed document the person
 * may not edit stays in view mode, and one whose save conflicts stays in edit mode until the
 * conflict is answered. `reason` is what the Edit/Done control says instead.
 */
export interface ModeLock {
  mode: DocMode;
  reason: string;
  /**
   * DG-315: a view lock whose Edit still answers: a Public reader's Edit makes their copy in
   * Personal (`edit-gate.ts`). The top bar draws Edit, described by `reason`, not View only.
   */
  editsCopy?: boolean;
}

/** Reserved shell entry: it can never be sent to a workspace file API. */
export const HOME_TAB = "atlas:home";

/** The selected shell tab; collection browsing shares Home. */
export function routeTabPath(route: Route): string | null {
  if (
    route.kind === "home" ||
    route.kind === "catalog" ||
    route.kind === "settings"
  )
    return HOME_TAB;
  if (route.kind === "story") return managedPath(route.id);
  return route.kind === "doc" ? route.path : null;
}

/** One document tab of the strip. */
export interface OpenDoc {
  /** The workspace path (`examples/lakehouse-aws.yaml`). */
  path: string;
  /** The YAML `title:` (live for the open document), else the file name. */
  title: string;
  /** Unsaved: autosave is pending, failed, or held by a disk conflict (only the shown tab). */
  dirty: boolean;
}

/** Plan §3.4: the editor slides in at 40 % of the workspace. */
export const EDITOR_WIDTH_DEFAULT = 40;
export const EDITOR_WIDTH_MIN = 25;
export const EDITOR_WIDTH_MAX = 70;

/** localStorage keys: the tabs and the editor width survive a reload. */
const TABS_KEY = "atlas.shell.tabs";
const HOME_ROUTE_KEY = "atlas.shell.home-route";
const WIDTH_KEY = "atlas.shell.editor-width";
/**
 * DG-153 stored the sidebar's width here. GitHub #33 (owner 2026-11-10): every page load starts
 * at the default width, so the key is only removed.
 */
const SIDEBAR_WIDTH_KEY = "atlas.shell.sidebar-width";
try {
  localStorage.removeItem(SIDEBAR_WIDTH_KEY);
} catch {
  // No storage (static markup) or blocked: nothing was kept there either.
}

export interface ModeState {
  /** Open tabs, in strip order. */
  openPaths: string[];
  /** Most recent collection or landing view, restored when selecting Home. */
  homeHash: string;
  /** DG-310: each open document tab's lens and place, restored when its tab is selected. */
  tabPlaces: Record<string, TabPlace>;
  /** Each document's mode by path (`SHARED_DOC_KEY` for a share link); absent means view. */
  modes: Record<string, DocMode>;
  /** The editor's share of the workspace in edit mode, in %. */
  editorWidth: number;
  /**
   * The library's width in px: 280 on every page load, then 240 px to half the window as the
   * person drags it (GitHub #33). Never stored.
   */
  sidebarWidth: number;
  phonePane: PhonePane;
  /**
   * DG-284 (owner decision 2026-11-01, Q6): a diagram's Source shows beside the canvas in edit
   * mode until the person turns it off with the Source toggle (or drags the divider shut). Held
   * for this session only, and shown again whenever the mode changes or the editor is asked for.
   */
  sourceOpen: boolean;
  /** The ⌘K palette is open. */
  paletteOpen: boolean;
  /** `openDoc` is waiting for "Replace my edits" (a share-link document with edits). */
  pendingOpen: string | null;
  /** Preserve the requested mode across the unsaved share-link confirmation. */
  pendingOpenMode: DocMode | null;
  /** `requestClose` is waiting for a confirmation (the tab's autosave failed). */
  pendingClose: string | null;
  /**
   * `setMode("view")` is waiting for "Discard changes" (a managed document's edits cannot be
   * saved), or for "Leave" (files on their way, `pendingUploads`).
   */
  pendingLeave: string | null;
  /** DG-536: the address `pendingLeave` goes to (`askLeave`); null when it only leaves edit mode. */
  pendingLeaveTo: string | null;
  /**
   * DG-536: what the answer to `pendingLeave` or `pendingClose` drops: the number of files on their
   * way, and whether the unsaved text goes too. Set with the question, so a save that fails while
   * it is open never turns "Leave" into dropping text, and kept after the answer, so the words do
   * not change while the dialog fades out.
   */
  pendingUploads: number;
  pendingDiscard: boolean;
  /**
   * DG-186: Escape in edit mode with unsaved changes asks "Keep editing / Leave" first; the
   * document whose question is open.
   */
  pendingEscape: string | null;
  /** `finishEditing` is waiting for this document's last save before it leaves edit mode. */
  finishing: string | null;
  /** Documents held in one mode, by path (`lockMode`). */
  locks: Record<string, ModeLock>;
}

function readJson<T>(
  key: string,
  valid: (value: unknown) => value is T,
  fallback: T,
): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return valid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: tabs and width are a convenience.
  }
}

const isPathList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const isWidth = (value: unknown): value is number =>
  typeof value === "number" &&
  value >= EDITOR_WIDTH_MIN &&
  value <= EDITOR_WIDTH_MAX;

export const modeStore = createStore<ModeState>({
  openPaths: [...new Set(readJson(TABS_KEY, isPathList, []))],
  homeHash: readJson(
    HOME_ROUTE_KEY,
    (value): value is string =>
      typeof value === "string" &&
      routeTabPath(parseRoute(value)) === HOME_TAB &&
      parseRoute(value).kind !== "settings",
    "#home",
  ),
  tabPlaces: {},
  modes: {},
  editorWidth: readJson(WIDTH_KEY, isWidth, EDITOR_WIDTH_DEFAULT),
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  phonePane: "editor",
  sourceOpen: true,
  paletteOpen: false,
  pendingOpen: null,
  pendingOpenMode: null,
  pendingClose: null,
  pendingLeave: null,
  pendingLeaveTo: null,
  pendingUploads: 0,
  pendingDiscard: false,
  pendingEscape: null,
  finishing: null,
  locks: {},
});

/**
 * How long Done waits for the last save before giving up (the button stays usable), and for a file
 * on its way of which nothing is heard.
 */
const FINISH_WAIT_MS = 15_000;
/** Counts the waits: one that is no longer the newest has ended. */
let finishRun = 0;

/** Read one slice (a field or a primitive, never a new object: see `useDiagram`). */
export function useMode<T>(select: (state: ModeState) => T): T {
  return useSyncExternalStore(modeStore.subscribe, () =>
    select(modeStore.get()),
  );
}

/** The mode of the document the tab shows. */
export function currentMode(): DocMode {
  const route = parseRoute(window.location.hash);
  if (
    (route.kind === "doc" && route.into?.length) ||
    documentNavigationPending()
  )
    return "view";
  return modeStore.get().modes[shownDocumentKey()] ?? "view";
}

/**
 * The key of the document the tab shows. A story read on its story route is that story: its
 * page holds its text in the Markdown store, while a diagram scene on screen (or kept mounted
 * under the story page) draws its own diagram in the diagram store. That diagram is not the
 * document the bar's Edit, `E` and the mode belong to (DG-412 fallout: back from a diagram
 * scene, Edit opened nothing).
 *
 * A document route is the document it names. Its page installs that document in the diagram
 * store only once it opens; until then (loading, or held because another document's edits are
 * not saved) the store still holds the document before, whose Edit state (Done) is not this
 * route's (DG-534: the bar kept the earlier whiteboard's Done over the next one's page).
 */
export function shownDocumentKey(
  path: string | null = diagramStore.get().path,
  route: Route = parseRoute(window.location.hash),
): string {
  if (route.kind === "story") return managedPath(route.id);
  if (route.kind === "doc" && route.path !== null) return route.path;
  return docKey(path);
}

/** `shownDocumentKey`, re-read when the shown diagram or the route changes. */
export function useShownDocumentKey(): string {
  const path = useDiagram((s) => s.path);
  return shownDocumentKey(path, useRoute());
}

// Undo history reads the mode through `state/current-mode` (DG-219).
provideCurrentMode(currentMode);

/** A requested tab has not installed its document yet; document commands must wait. */
function documentNavigationPending(): boolean {
  const route = parseRoute(window.location.hash);
  return (
    route.kind === "doc" &&
    route.path !== null &&
    route.path !== diagramStore.get().path
  );
}

/** The shown document's mode. */
export function useDocMode(): DocMode {
  const key = useShownDocumentKey();
  return useMode((s) => s.modes[key] ?? "view");
}

/** The shown document's mode lock, if it has one. */
export function useModeLock(): ModeLock | undefined {
  const key = useShownDocumentKey();
  return useMode((s) => s.locks[key]);
}

/** The name a managed document goes by before its title is known. */
const MANAGED_FALLBACK_TITLE = "Diagram";

/** `examples/lakehouse-aws.yaml` → `lakehouse-aws`; a managed document → its server title. */
export function fileTitle(path: string): string {
  if (isManagedPath(path))
    return externalDocument(path).title?.trim() || MANAGED_FALLBACK_TITLE;
  return (path.split("/").pop() ?? path).replace(/\.ya?ml$/i, "");
}

/**
 * A document's best-known title, outside a component (`syncDocRoute`'s toast, a dialog that
 * only has the path): the shown document's own live title, else the file name. The same rule `useOpenDocs` uses for a tab, so a toast or a confirmation names the
 * document the way its tab already does, not the file slug. // DG-22 review 2 (n10)
 */
export function docTitle(path: string): string {
  const { path: shownPath, drawn } = diagramStore.get();
  if (path === shownPath) {
    const live = drawn.ast?.title?.trim();
    if (live) return live;
  }
  return fileTitle(path);
}

/** `path` itself, or a path inside the folder `path`. */
function isAt(path: string, from: string): boolean {
  return path === from || path.startsWith(`${from}/`);
}

/** DG-310: what a document tab's address keeps when the person comes back to it. */
export type TabPlace = Pick<
  Extract<Route, { kind: "doc" }>,
  "lens" | "into" | "part" | "section" | "editStory"
> & { story?: Extract<Route, { kind: "story" }> };

/**
 * The lens and place (`into`, a bundle's part and chapter) of a document tab's address. One-shot
 * parts — a focus link, a story step, history, compare, a figure — are not kept, and neither is
 * presenting or the canvas-only preview (they are not the tab's own address).
 */
export function tabPlaceOf(route: Route): TabPlace | null {
  if (route.kind === "story")
    return route.present || route.print ? null : { story: route };
  if (
    route.kind !== "doc" ||
    route.path === null ||
    route.present ||
    route.canvasOnly
  )
    return null;
  const { lens, into, part, section, editStory } = route;
  return {
    ...(lens ? { lens } : {}),
    ...(into?.length ? { into } : {}),
    ...(part !== undefined ? { part } : {}),
    ...(section !== undefined ? { section } : {}),
    ...(editStory ? { editStory } : {}),
  };
}

/** The route's document path, when the route is a workspace document. */
function routeDocPath(): string | null {
  const route = parseRoute(window.location.hash);
  return route.kind === "doc" ? route.path : null;
}

function setTabs(openPaths: string[]) {
  // Managed documents' tabs are stored per account (`managed/tabs-persistence.ts`), never in
  // the browser-wide list another account on this browser could read.
  writeJson(
    TABS_KEY,
    openPaths.filter((path) => !isManagedPath(path)),
  );
  const tabPlaces = Object.fromEntries(
    Object.entries(modeStore.get().tabPlaces).filter(([path]) =>
      openPaths.includes(path),
    ),
  );
  modeStore.set({ openPaths, tabPlaces });
}

/**
 * DG-536: ends a Done, `E` or Escape still waiting for `path`, because a question about leaving it
 * opens now. Its answer decides alone: "Keep editing" must not leave later by itself, and the wait
 * must not put its own question over this one.
 */
function endFinishWait(path: string) {
  if (modeStore.get().finishing !== docKey(path)) return;
  finishRun += 1;
  modeStore.set({ finishing: null });
}

/**
 * Done, `E` and Escape: when a save of `path` is still on its way, send it now and wait until it
 * is acknowledged (or fails, or `FINISH_WAIT_MS` passes). False when the caller should do
 * nothing more: another finish is already waiting, or a different document is shown now.
 * DG-536: files being sent into the document, also those added meanwhile, are waited for as long as
 * they move, then the save of the change they made. One that fails ends the wait: the person stays
 * and sees which. `setMode` asks when one waits for a connection, when nothing is heard of them for
 * `FINISH_WAIT_MS`, and at once when Done, `E` or Escape is pressed again.
 */
async function waitForPendingSave(path: string | null): Promise<boolean> {
  if (!currentSavePending()) return true;
  const key = docKey(path);
  if (modeStore.get().finishing === key) {
    if (path === null || uploadsPending(path) !== "sending") return false;
    endFinishWait(path);
    return true;
  }
  const run = (finishRun += 1);
  modeStore.set({ finishing: key });
  if (path !== null && isManagedPath(path)) externalActionsFor(path)?.saveNow();
  const failures = uploadFailures(path);
  const uploadFailed = () => uploadFailures(path) !== failures;
  let steps = uploadSteps(path);
  let deadline = Date.now() + FINISH_WAIT_MS;
  while (
    run === finishRun &&
    currentSavePending() &&
    !uploadFailed() &&
    uploadsPending(path) !== "waiting" &&
    diagramStore.get().path === path &&
    Date.now() < deadline
  ) {
    const sending = uploadsPending(path) === "sending";
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (uploadSteps(path) === steps) continue;
    steps = uploadSteps(path);
    deadline = Date.now() + FINISH_WAIT_MS;
    if (
      sending &&
      uploadsPending(path) === null &&
      run === finishRun &&
      diagramStore.get().path === path
    )
      externalActionsFor(path)?.saveNow();
  }
  if (run !== finishRun) return false;
  if (modeStore.get().finishing === key) modeStore.set({ finishing: null });
  return diagramStore.get().path === path && !uploadFailed();
}

export const modeActions = {
  /**
   * View or edit the shown document. The inspector opens explicitly; view closes it.
   * `keepDraft` (DG-186, "Leave" after Escape): view mode now, without the discard question;
   * the change that could not be saved stays as the draft.
   */
  setMode(
    mode: DocMode,
    options: { confirmed?: boolean; keepDraft?: boolean } = {},
  ) {
    const route = parseRoute(window.location.hash);
    if (
      documentNavigationPending() ||
      (route.kind === "doc" && route.into?.length)
    )
      return;
    const key = shownDocumentKey();
    // DG-315: a Public item asks how to edit it, and a Public reader's Edit makes their copy,
    // before edit mode starts (and before a reader's view lock refuses it).
    if (
      mode === "edit" &&
      (modeStore.get().modes[key] ?? "view") !== "edit" &&
      editTakenByGate(managedDocumentId(key))
    )
      return;
    const lock = modeStore.get().locks[key];
    if (lock && lock.mode !== mode) return;
    // DG-204: another person is editing; the lock banner offers Ask to take over instead.
    if (mode === "edit" && editBlockedByLock(managedDocumentId(key))) return;
    if (mode === "view" && !flushAuthoring()) return;
    const { modes } = modeStore.get();
    const leaves =
      mode === "view" &&
      !options.keepDraft &&
      (modes[key] ?? "view") === "edit" &&
      isManagedPath(key);
    // DG-536: files are still on their way, and the wait for them has ended: ask now, also while the
    // text waits for the same connection. Text that cannot be saved has its own question below.
    if (
      leaves &&
      !externalDocument(key).failed &&
      uploadsPending(key) !== null
    ) {
      modeStore.set({
        pendingLeave: key,
        pendingLeaveTo: null,
        pendingUploads: uploadCount(key),
        pendingDiscard: false,
      });
      return;
    }
    // Flushing a deferred editor can itself create a pending save. Done, E, Escape and
    // resizing the editor shut all wait until the latest text has been acknowledged.
    if (mode === "view" && !options.keepDraft && currentSavePending()) return;
    // QA 2026-10-07: Done on a shared diagram whose edits cannot be saved (it has problems)
    // would hide them; the text stays in the editor until the person confirms discarding it.
    if (leaves && !options.confirmed && externalDocument(key).failed) {
      modeStore.set({
        pendingLeave: key,
        pendingLeaveTo: null,
        pendingUploads: uploadCount(key),
        pendingDiscard: true,
      });
      return;
    }
    if ((modes[key] ?? "view") !== mode) {
      modeStore.set({
        modes: { ...modes, [key]: mode },
        phonePane: "editor",
        sourceOpen: true,
      });
    }
    if (mode === "view") editActions.setInspectorOpen(false);
  },
  cancelLeave() {
    heldOpen = null;
    modeStore.set({ pendingLeave: null, pendingLeaveTo: null });
  },
  /** DG-536: a move to `target` (a hash) would drop files still on their way into `path`. */
  askLeave(path: string, target: string) {
    endFinishWait(path);
    heldOpen = null;
    modeStore.set({
      pendingClose: null, // One question at a time: the last move asked for.
      pendingLeave: path,
      pendingLeaveTo: target,
      pendingUploads: uploadCount(path),
      pendingDiscard: false,
    });
  },
  /**
   * "Discard changes": drop the unsaved text in memory and any file on its way, then leave edit
   * mode. True when it did. "Leave" (DG-536, not `pendingDiscard`) is false: only the files are
   * dropped. The text stays in memory and is saved as after any other move or Done, and the held
   * move goes on.
   */
  confirmLeave(): boolean {
    const {
      pendingLeave: path,
      pendingLeaveTo: target,
      pendingDiscard: discard,
    } = modeStore.get();
    const open = heldOpen;
    modeActions.cancelLeave();
    if (path === null) return false;
    if (target === null && !discard) {
      modeActions.setMode("view", { keepDraft: true });
      // A conflict found meanwhile holds edit mode: the person stays, and so do the files.
      if (modeStore.get().modes[path] !== "edit") stopUploads(path);
      return false;
    }
    stopUploads(path);
    if (target !== null) {
      if (open) open();
      else window.location.hash = target;
      return false;
    }
    externalActionsFor(path)?.discard(path);
    modeActions.setMode("view", { confirmed: true });
    return true;
  },
  /**
   * DG-186 — Escape in edit mode (owner decision 2026-10-24): a change that could not be saved
   * (a failed save, a conflict, text that cannot be saved) asks "Keep editing / Leave"
   * (`pendingEscape`). A save still pending or in flight behaves like Done: it is sent now and
   * Escape leaves quietly once it is stored; nothing changed leaves at once.
   */
  async escapeEditing() {
    const { path } = diagramStore.get();
    if (path === null || currentMode() !== "edit") return;
    // DG-536: "Leave" keeps the text as the draft, but not a file still on its way.
    if (uploadsPending(path) !== null) return modeActions.finishEditing();
    if (!flushAuthoring()) return;
    const ask = () => {
      if (hasUnsavedChanges(path)) {
        modeStore.set({ pendingEscape: docKey(path) });
        return true;
      }
      return false;
    };
    if (ask()) return;
    // Nothing pending leaves in this same task (no await), as Done always has.
    if (currentSavePending() && !(await waitForPendingSave(path))) return;
    // The awaited save itself failed: ask now instead of leaving.
    if (currentMode() !== "edit" || ask()) return;
    modeActions.setMode("view");
  },
  /** "Keep editing": close the question, stay in edit mode. */
  keepEditing() {
    if (modeStore.get().pendingEscape !== null)
      modeStore.set({ pendingEscape: null });
  },
  /**
   * "Leave": view mode now, without the discard question and without dropping anything. The
   * change stays as the document's draft and the next Edit shows it again; text that could not
   * be saved stays in memory, and closing its tab still asks first (`requestClose`). True when
   * edit mode ended; false when it could not (a lock, a navigation): the question closes and
   * edit mode stays.
   */
  leaveKeepingDraft(): boolean {
    const key = modeStore.get().pendingEscape;
    const { path } = diagramStore.get();
    if (key !== null && key === docKey(path))
      modeActions.setMode("view", { keepDraft: true });
    if (modeStore.get().pendingEscape !== null)
      modeStore.set({ pendingEscape: null });
    return key !== null && key === docKey(path) && currentMode() === "view";
  },
  toggleMode() {
    if (currentMode() === "edit") void modeActions.finishEditing();
    else modeActions.setMode("edit");
  },
  /**
   * Done and `E` (Escape: `escapeEditing`): leave edit mode, and when a save is still on its way, save now and
   * leave once it is acknowledged. Done never greys out while the person types (owner report
   * 2026-10-10); a save that cannot happen (errors, a failure) ends the wait, and `setMode`
   * then asks before dropping the edits as before.
   */
  async finishEditing() {
    const { path } = diagramStore.get();
    if (!flushAuthoring()) return;
    if (currentSavePending() && !(await waitForPendingSave(path))) return;
    modeActions.setMode("view");
  },
  /**
   * DG-315: `path` back in view mode at once, before anything was edited: a page opened straight
   * into edit mode (`openDoc`) whose own decision says edit may not start yet (a Public item
   * asks first). Nothing to save or confirm, so no flush and no question.
   */
  dropEdit(path: string) {
    const { modes } = modeStore.get();
    if ((modes[path] ?? "view") !== "edit") return;
    modeStore.set({ modes: { ...modes, [path]: "view" } });
    if (diagramStore.get().path === path) editActions.setInspectorOpen(false);
  },
  /**
   * Hold `path` in one mode, or release it (`null`). Holding switches the document to that
   * mode now; `setMode` refuses the other one while the lock lasts.
   */
  lockMode(path: string, lock: ModeLock | null) {
    const { locks, modes } = modeStore.get();
    const current = locks[path];
    if (
      lock === null
        ? current === undefined
        : current?.mode === lock.mode &&
          current.reason === lock.reason &&
          current.editsCopy === lock.editsCopy
    )
      return;
    const { [path]: _released, ...kept } = locks;
    if (lock === null) {
      modeStore.set({ locks: kept });
      return;
    }
    modeStore.set({
      locks: { ...kept, [path]: lock },
      modes: { ...modes, [path]: lock.mode },
    });
    if (lock.mode === "view" && diagramStore.get().path === path)
      editActions.setInspectorOpen(false);
  },
  setEditorWidth(width: number) {
    const editorWidth = Math.min(
      EDITOR_WIDTH_MAX,
      Math.max(EDITOR_WIDTH_MIN, width),
    );
    if (editorWidth === modeStore.get().editorWidth) return;
    writeJson(WIDTH_KEY, editorWidth);
    modeStore.set({ editorWidth });
  },
  /**
   * A committed sidebar width (a release or a key), held to 240 px through half the window
   * (GitHub #33). Kept for this page load only: a reload starts at the default again. Only the
   * person's own drag or key sets a width: the automatic rail never does.
   */
  setSidebarWidth(width: number) {
    const windowWidth =
      typeof window === "undefined" ? Number.NaN : window.innerWidth;
    const sidebarWidth = restoreSidebarWidth(
      width,
      sidebarMaxWidth(windowWidth),
    );
    if (sidebarWidth === modeStore.get().sidebarWidth) return;
    modeStore.set({ sidebarWidth });
  },
  setPhonePane(phonePane: PhonePane) {
    // Asking for the editor (a problem to reveal, the phone's Editor pane) shows Source too.
    if (phonePane === "editor") modeActions.setSourceOpen(true);
    if (modeStore.get().phonePane !== phonePane) modeStore.set({ phonePane });
  },
  /** DG-284: show or hide a diagram's Source beside the canvas, staying in edit mode. */
  setSourceOpen(sourceOpen: boolean) {
    if (modeStore.get().sourceOpen !== sourceOpen)
      modeStore.set({ sourceOpen });
  },
  setPaletteOpen(paletteOpen: boolean) {
    if (modeStore.get().paletteOpen !== paletteOpen)
      modeStore.set({ paletteOpen });
  },

  /** Remember landing/collection location without changing navigation or document state. */
  rememberHomeRoute(route: Route) {
    if (route.kind !== "home" && route.kind !== "catalog") return;
    modeActions.addTab(HOME_TAB);
    const homeHash = window.location.hash || "#home";
    if (modeStore.get().homeHash === homeHash) return;
    writeJson(HOME_ROUTE_KEY, homeHash);
    modeStore.set({ homeHash });
  },
  /** DG-310: remember an open document tab's lens and place (`tabPlaceOf`). */
  rememberTabPlace(route: Route) {
    const place = tabPlaceOf(route);
    const path = routeTabPath(route);
    if (path === null || place === null) return;
    const { openPaths, tabPlaces } = modeStore.get();
    if (!openPaths.includes(path)) return;
    const kept = tabPlaces[path];
    if (kept && sameTabPlace(kept, place)) return;
    modeStore.set({ tabPlaces: { ...tabPlaces, [path]: place } });
  },
  /** Activate a shell tab without passing Home to the file reader. */
  selectTab(path: string) {
    if (path === HOME_TAB) {
      modeActions.addTab(HOME_TAB);
      navigate(parseRoute(modeStore.get().homeHash));
    } else openDoc(path, { restorePlace: true });
  },

  /** A tab for `path` (appended; an open one stays where it is). */
  addTab(path: string) {
    const { openPaths } = modeStore.get();
    if (!openPaths.includes(path)) setTabs([...openPaths, path]);
  },

  /**
   * Close a tab. When it is the one showing, the next tab to its right (else its left) shows,
   * or an empty workspace when it was the last. A pending autosave is written first — unless `discard`
   * ("Close without saving"): then the edits are dropped in memory instead (never written),
   * before the tab list changes or the route moves, so the neighbour opens clean.
   * // DG-22 review 2 (SF1): `discard` is new; the body always ran the autosave branch before.
   * The discard guard reads the path, not the route: tabs show on Home too ("Close without
   * saving" reached from there).
   */
  closeTab(path: string, options: { discard?: boolean } = {}) {
    if (!options.discard && !flushAuthoring()) return;
    const { openPaths, modes } = modeStore.get();
    const index = openPaths.indexOf(path);
    if (index < 0) return;
    const external = externalActionsFor(path);
    stopUploads(path); // Asked about before (`requestClose`), or the document goes.
    if (options.discard && isManagedPath(path)) external?.discard(path);
    const next = openPaths.filter((p) => p !== path);
    const { [path]: _closed, ...kept } = modes;
    setTabs(next);
    modeStore.set({ modes: kept, pendingClose: null });
    if (routeTabPath(parseRoute(window.location.hash)) !== path) return;
    // A managed document saves through its own editor (none open: nothing to save).
    if (path !== HOME_TAB && !options.discard && isManagedPath(path))
      external?.saveNow();
    const neighbour = next[Math.min(index, next.length - 1)];
    if (neighbour) modeActions.selectTab(neighbour);
    else navigate({ kind: "empty" });
    // The last tab took focus with it; the empty workspace receives focus.
    if (!neighbour) focusWorkspace();
  },

  /**
   * DG-587: show `to` in the tab that shows `from`, as the tables of one workbook take turns in its
   * tab: no tab more, and no step more for Back. A pending autosave is written first. False when
   * an edit cannot be saved: nothing moves.
   */
  replaceTab(from: string, to: string): boolean {
    if (from === to) return true;
    if (!flushAuthoring()) return false;
    if (isManagedPath(from)) externalActionsFor(from)?.saveNow();
    const { openPaths } = modeStore.get();
    setTabs(
      openPaths.includes(to)
        ? openPaths.filter((path) => path !== from)
        : openPaths.map((path) => (path === from ? to : path)),
    );
    navigate({ kind: "doc", path: to }, { replace: true });
    return true;
  },

  /**
   * Drop a tab `syncDocRoute` (`app.tsx`) added speculatively for an open attempt that failed
   * before anything loaded — unlike `closeTab`, this never saves or navigates: the tab was
   * never shown, so there is nothing on screen to keep and no reason to move the route.
   * // DG-22 review 2: restores dropping the phantom tab (removed with the old unconditional
   * `closeTab(path)` call, which the SF1 fix had to take out because `path` there is sometimes
   * an ALREADY-open tab — a neighbour reached mid-close — that must be left alone); the caller
   * tells them apart, this only ever removes a tab that did not exist before this attempt.
   */
  dropTab(path: string) {
    const { openPaths, modes } = modeStore.get();
    if (!openPaths.includes(path)) return;
    const { [path]: _dropped, ...kept } = modes;
    setTabs(openPaths.filter((p) => p !== path));
    modeStore.set({ modes: kept });
  },

  /**
   * ⌘W, the tab's ×, middle-click. Asks first only when the shown document's autosave failed
   * or is held by a disk conflict (plan V6: the file is the truth, so a saved tab just closes),
   * or files are still on their way into it (DG-536).
   */
  requestClose(path: string) {
    if (!flushAuthoring()) return;
    const shown = isManagedPath(path) && diagramStore.get().path === path;
    const failed = shown && externalDocument(path).failed;
    const uploads = shown ? uploadCount(path) : 0;
    if (failed || uploads > 0) {
      endFinishWait(path);
      modeActions.cancelLeave();
      modeStore.set({
        pendingClose: path,
        pendingUploads: uploads,
        pendingDiscard: failed,
      });
    } else modeActions.closeTab(path);
  },
  cancelClose() {
    modeStore.set({ pendingClose: null });
  },
  /**
   * "Close without saving". DG-536: "Close", asked only for files on their way, keeps the text and
   * saves it as when any tab closes.
   */
  confirmClose() {
    const { pendingClose: path, pendingDiscard: discard } = modeStore.get();
    if (path === null) return;
    modeActions.closeTab(path, { discard });
  },

  /** ⌘⇧] / ⌘⇧[: the next or previous shell tab, wrapping. */
  cycleTab(delta: 1 | -1) {
    const { openPaths } = modeStore.get();
    if (openPaths.length === 0) return;
    const index = openPaths.indexOf(
      routeTabPath(parseRoute(window.location.hash)) ?? "",
    );
    const next =
      index < 0
        ? openPaths[delta > 0 ? 0 : openPaths.length - 1]
        : openPaths[(index + delta + openPaths.length) % openPaths.length];
    if (next) modeActions.selectTab(next);
  },

  /**
   * A file or folder moved (rename, drag, "Move to"): tabs and modes follow it, and so does
   * any open view-mode override (direction, node style) — a rename must not read as "reset my
   * view choice".
   */
  moved(from: string, to: string) {
    const follow = (p: string) =>
      isAt(p, from) ? to + p.slice(from.length) : p;
    viewOverrideActions.moved(follow);
    const { openPaths, modes, tabPlaces } = modeStore.get();
    modeStore.set({
      tabPlaces: Object.fromEntries(
        Object.entries(tabPlaces).map(([path, place]) => [follow(path), place]),
      ),
    });
    setTabs(openPaths.map(follow));
    modeStore.set({
      modes: Object.fromEntries(
        Object.entries(modes).map(([k, v]) => [follow(k), v]),
      ),
    });
    const shown = routeDocPath();
    if (shown !== null && isAt(shown, from)) {
      navigate({ kind: "doc", path: follow(shown) }, { replace: true });
    }
  },

  /**
   * A file or folder is about to be trashed: its tabs close, and so does any open view-mode
   * override on record for it (or for a file under it) — nothing left to apply an override
   * TO once the file is gone, and a later file at the same path (an undo of the trash, a new
   * file with the same name) must not inherit a stranger's stale choice.
   */
  closeTabsAt(path: string) {
    modeStore
      .get()
      .openPaths.filter((p) => isAt(p, path))
      .forEach((p) => modeActions.closeTab(p));
    viewOverrideActions.forgetAt(path);
  },

  /** "Replace my edits" answered: open the pending document, or stay. */
  confirmOpen() {
    const { pendingOpen, pendingOpenMode } = modeStore.get();
    modeStore.set({ pendingOpen: null, pendingOpenMode: null });
    if (pendingOpen !== null) show(pendingOpen, pendingOpenMode ?? undefined);
  },
  cancelOpen() {
    modeStore.set({ pendingOpen: null, pendingOpenMode: null });
  },
};

// A deleted managed document's tab leaves (its modules do not import this store).
setExternalTabDropper((path) => modeActions.dropTab(path));

function sameTabPlace(a: TabPlace, b: TabPlace): boolean {
  return (
    a.lens === b.lens &&
    (a.into ?? []).join(".") === (b.into ?? []).join(".") &&
    a.part === b.part &&
    a.section === b.section &&
    a.editStory === b.editStory &&
    JSON.stringify(a.story) === JSON.stringify(b.story)
  );
}

export interface DocumentOpenIntent {
  readonly mode?: DocMode;
  readonly restorePlace: boolean;
}
let pendingDocumentIntent: { path: string; intent: DocumentOpenIntent } | null =
  null;
/** Read during initialization without consuming it (React may initialize twice). */
export function documentOpenIntent(path: string): DocumentOpenIntent | null {
  return pendingDocumentIntent?.path === path
    ? pendingDocumentIntent.intent
    : null;
}
/** One-shot navigation intent; a copied URL has none and therefore opens for reading. */
export function takeDocumentOpenIntent(
  path: string,
): DocumentOpenIntent | null {
  const pending = pendingDocumentIntent;
  pendingDocumentIntent = null;
  return pending?.path === path ? pending.intent : null;
}

/** DG-536: the opening that the question of `askLeave` holds; "Leave" goes on with it. */
let heldOpen: (() => void) | null = null;

function show(path: string, mode?: DocMode, restorePlace = false) {
  const place = restorePlace ? modeStore.get().tabPlaces[path] : undefined;
  const route: Route = place?.story ?? { kind: "doc", path, ...place };
  // DG-536: files on their way into the shown document hold the opening. Asked here, before the
  // tab and its mode exist: "Keep editing" must not leave a tab for a document never opened.
  const here = routeTabPath(parseRoute(window.location.hash));
  if (here !== null && here !== path && uploadsPending(here) !== null) {
    if (!flushAuthoring()) return;
    modeActions.askLeave(here, toHash(route));
    heldOpen = () => show(path, mode, restorePlace);
    return;
  }
  pendingDocumentIntent = { path, intent: { mode, restorePlace } };
  modeActions.addTab(path);
  if (mode) {
    const { modes } = modeStore.get();
    modeStore.set({ modes: { ...modes, [path]: mode } });
  }
  if (mode === "view") editActions.setInspectorOpen(false);
  // DG-310: its canvas takes back the camera the person left it with (`tab-camera.ts`).
  if (restorePlace) tabCameras.arm(path);
  navigate(route);
}

/**
 * Open a workspace document in a tab and show it (tree, Home, palette, DG-27's drill-down and
 * "Open component"). `mode` sets its mode first (default: it keeps its own, view when new).
 * The route does the loading (`app.tsx`). A share-link document with edits is not a file, so
 * leaving it asks first (the destructive-action rule).
 */
export function openDoc(
  path: string,
  options: {
    mode?: DocMode;
    /** DG-310: a tab selected again shows its own lens and place (`tabPlaces`). */
    restorePlace?: boolean;
  } = {},
): void {
  if (path === HOME_TAB) {
    modeActions.selectTab(HOME_TAB);
    return;
  }
  const { path: current, text, loadedText } = diagramStore.get();
  if (current === null && text !== loadedText) {
    modeStore.set({ pendingOpen: path, pendingOpenMode: options.mode ?? null });
    return;
  }
  // Opening an existing story means reading its storyline. Selecting its already-open tab
  // preserves authoring and unsaved work; explicit New/Edit remains an authoring request.
  const mode =
    options.mode ??
    (!options.restorePlace && externalDocument(path).kind === "story"
      ? "view"
      : undefined);
  show(path, mode, options.restorePlace);
}

/** The strip's tabs, with live titles and the shown document's unsaved state. */
export function useOpenDocs(): OpenDoc[] {
  const openPaths = useMode((s) => s.openPaths);
  const shownPath = useDiagram((s) => s.path);
  const shownTitle = useDiagram((s) => s.drawn.ast?.title);
  // Managed documents (2026-10-06): titles and save state from the managed modules.
  const external = useExternalDocuments();
  return useMemo(
    () =>
      openPaths
        .filter((path) => path !== HOME_TAB)
        .map((path) => {
          const shown = path === shownPath;
          const managed = isManagedPath(path);
          const title =
            (!managed && shown ? shownTitle?.trim() : undefined) ||
            (managed ? external[path]?.title?.trim() : undefined) ||
            fileTitle(path);
          const dirty =
            managed &&
            shown &&
            Boolean(external[path]?.dirty || external[path]?.failed);
          return { path, title, dirty };
        }),
    [openPaths, shownPath, shownTitle, external],
  );
}

/** Ordered shell tabs, while document consumers keep their file-only list. */
export function useShellTabs(): OpenDoc[] {
  const paths = useMode((state) => state.openPaths);
  const docs = useOpenDocs();
  return useMemo(
    () =>
      paths.flatMap((path) =>
        path === HOME_TAB
          ? [{ path, title: "Home", dirty: false }]
          : docs.filter((doc) => doc.path === path),
      ),
    [paths, docs],
  );
}
