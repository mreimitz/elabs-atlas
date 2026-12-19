/**
 * DG-207 — the comments of the asset on screen, and the controller that keeps them current:
 *
 * - The page binds its asset (`bind`); the threads load at once and are read again every
 *   `SHARED_POLL_MS` (30 s, DG-338) while the marks show or the panel is open (no realtime, plan §1). The open thread
 *   is read again with them.
 * - The toggle (`visible`) persists per person in local settings. With no stored choice it is
 *   on when the asset has an open thread (plan §6); the person's own choice wins from then on.
 *   Off hides every mark and the panel.
 * - The panel opens only when asked: a thread opened (a mark, a deep link, a post), the toggle
 *   turned on, or a new comment started. It never opens on page load by itself.
 * - Commands (post, reply, resolve, reopen, re-attach, edit, delete, mute) update the cached
 *   threads from the server's answer; a refused command leaves the cache as it was and shows the
 *   server's reason (`notice`).
 *
 * - DG-209: a new thread on plain words of a document's text may be a suggestion (the page
 *   names the text, `suggestSource`); an owner's Accept saves its words into the draft (pending
 *   edits saved first, as for a post) and tells the page to read the document again
 *   (`onAccepted`); Reject resolves it and changes nothing.
 *
 * React free: the controller takes its client, storage and timers, so the rules run in the
 * unit tests (`scripts/tests/comments-store.test.mjs`). `comments` is the page's one instance.
 */
import { locatePlainQuote } from "../../server/managed/document-sections.mjs";
import { sharedPollCadence, type PollCadence } from "../state/poll-cadence";
import { createStore, type Store } from "../state/create-store";
import {
  commentErrorMessage,
  createCommentClient,
  isCommentError,
  type CommentClient,
  type EntryInput,
} from "./client";
import {
  DEFAULT_FILTER,
  filterThreads,
  isStoryAnchor,
  markThreads,
  orphanedThreads,
  participantsOf,
  sortThreads,
  statusShows,
  threadNumbers,
  type CommentAnchor,
  type CommentMode,
  type CommentPerson,
  type CommentThreadSummary,
  type CommentThreadView,
  type MarkThreadData,
  type ThreadFilter,
  type ThreadSort,
} from "./model";

export const VISIBLE_KEY = "atlas:comments-visible";

/** What the page tells the store about the asset and the person. */
export interface CommentsHost {
  documentId: string;
  subjectId: string | null;
  /** May resolve every thread here (see `CommentRights.moderate`). */
  moderate: boolean;
  /** The publication number on screen, `null` for the draft. */
  shownPublication: number | null;
  /** The asset's own hash, for Copy link (`toHash({ kind: "doc", path })`). */
  assetHash: string;
  /**
   * DG-218: a catalog file's page shows one entry at a time: only the threads on this entry
   * (an `entry` anchor with this key) are listed, counted and opened. Absent: every thread.
   */
  entryKey?: string | null;
  /** DG-541: what a new comment says when its asset may not be read any more. */
  denied?: string;
  /**
   * DG-229: the comments are read here and never written (a story's reader and presenter
   * view): no new comment starts, and the story's slides and map draw no pin.
   */
  readOnly?: boolean;
}

/**
 * DG-541: the notice says the asset may not be read any more. The panel shows it as an alert,
 * and the composer posts nothing while it stands.
 */
export function accessLost(
  state: Pick<CommentsState, "notice" | "host">,
): boolean {
  return (
    state.notice !== null &&
    state.host?.denied !== undefined &&
    state.notice === state.host.denied
  );
}

/** Whether a thread belongs to what the host shows (one catalog entry, or the whole asset). */
export function inHostScope(
  host: Pick<CommentsHost, "entryKey">,
  anchor: CommentAnchor,
): boolean {
  const key = host.entryKey ?? null;
  return key === null || (anchor.kind === "entry" && anchor.key === key);
}

export type LoadStatus = "idle" | "loading" | "ready" | "error";

export interface ThreadViewState {
  status: "loading" | "ready" | "error";
  data: CommentThreadView | null;
  error: string | null;
}

export interface CommentsState {
  host: CommentsHost | null;
  threads: CommentThreadSummary[];
  /** Every person a payload named, by id. */
  people: Record<string, CommentPerson>;
  load: LoadStatus;
  error: string | null;
  truncated: boolean;
  filter: ThreadFilter;
  sort: ThreadSort;
  /** The toolbar toggle: marks and panel may show. */
  visible: boolean;
  /** The person chose `visible` on this asset or an earlier one (stored). */
  chosen: boolean;
  panelOpen: boolean;
  /** The thread the panel shows; `null`: the list. */
  openThreadId: string | null;
  /**
   * DG-229: the thread this person has just posted here, open in the panel. Its place is where
   * they already are, so an editor that goes to an opened thread's place leaves the view alone.
   * Opening any thread from the list or a pin clears it.
   */
  postedThreadId?: string | null;
  view: ThreadViewState | null;
  /** The thread whose anchor is raised on the canvas (a hovered or focused card). */
  focusedThreadId: string | null;
  /** A cluster's threads: the list shows only these until Show all; `null`: no such limit. */
  only: string[] | null;
  /**
   * A new thread being written, and where. DG-208: `documentId` names another asset the thread
   * goes on (an embedded figure's own asset, "Comment on the figure"); absent, the bound one.
   */
  composer: {
    anchor: CommentAnchor;
    label: string;
    documentId?: string;
    /** DG-209: the anchor is plain words of the page's text, so Suggest is offered. */
    suggestable?: boolean;
    /** DG-209: the kind the composer starts with (Suggest change starts a suggestion). */
    mode?: CommentMode;
    /**
     * DG-273 (owner example 8.png): written in a card floating beside the passage
     * (`floating-composer.tsx`), not in the panel.
     */
    floating?: boolean;
  } | null;
  /**
   * DG-208: threads posted here on another asset (an embedded figure's), by id: the panel shows
   * one open with its own asset's number and link, and it never joins this asset's list.
   */
  elsewhere: Record<string, { documentId: string; number: number }>;
  /** The thread waiting for a new element (Re-attach…). */
  reattaching: string | null;
  /** A command is in flight. */
  busy: boolean;
  /** The last refused command's sentence. */
  notice: string | null;
}

const INITIAL: CommentsState = {
  host: null,
  threads: [],
  people: {},
  load: "idle",
  error: null,
  truncated: false,
  filter: DEFAULT_FILTER,
  sort: "position",
  visible: false,
  chosen: false,
  panelOpen: false,
  openThreadId: null,
  view: null,
  focusedThreadId: null,
  only: null,
  composer: null,
  elsewhere: {},
  reattaching: null,
  busy: false,
  notice: null,
};

export interface CommentsDeps {
  client: () => CommentClient;
  storage: () => Pick<Storage, "getItem" | "setItem"> | null;
  /**
   * DG-338: the page's shared poll cadence (30 s, visible pages only); DG-339: on the change
   * stream's `comment.changed` events for the bound document, with a 60 s fallback.
   */
  cadence: PollCadence;
}

// ── The stored toggle ──────────────────────────────────────────────────────────────────

/** The person's stored choice, or `null` when they never chose. */
export function readVisible(
  storage: Pick<Storage, "getItem"> | null,
  subjectId: string | null,
): boolean | null {
  if (!storage) return null;
  try {
    const all = JSON.parse(storage.getItem(VISIBLE_KEY) ?? "{}") as unknown;
    const value =
      typeof all === "object" && all !== null
        ? (all as Record<string, unknown>)[subjectId ?? ""]
        : undefined;
    return typeof value === "boolean" ? value : null;
  } catch {
    return null;
  }
}

export function writeVisible(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  subjectId: string | null,
  visible: boolean,
): void {
  if (!storage) return;
  try {
    const raw = JSON.parse(storage.getItem(VISIBLE_KEY) ?? "{}") as unknown;
    const all =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    storage.setItem(
      VISIBLE_KEY,
      JSON.stringify({ ...all, [subjectId ?? ""]: visible }),
    );
  } catch {
    // Storage full or refused: the choice lasts for this page only.
  }
}

// ── Derived views ──────────────────────────────────────────────────────────────────────

/** The summary a fresh thread answer stands for in the list. */
export function summaryOf(
  view: CommentThreadView,
  previous?: CommentThreadSummary,
): CommentThreadSummary {
  const first = view.entries[0] ?? previous?.firstEntry ?? null;
  return {
    ...view.thread,
    firstEntry: first,
    entryCount: Math.max(view.entries.length, previous?.entryCount ?? 0),
    ...participantsOf(view.entries),
    lastReadAt: view.lastReadAt,
    muted: view.muted,
  };
}

function merge(
  threads: readonly CommentThreadSummary[],
  next: CommentThreadSummary,
): CommentThreadSummary[] {
  const at = threads.findIndex((thread) => thread.id === next.id);
  if (at < 0) return [...threads, next];
  const copy = [...threads];
  copy[at] = next;
  return copy;
}

function peopleOf(
  known: Record<string, CommentPerson>,
  people: readonly CommentPerson[],
): Record<string, CommentPerson> {
  if (people.length === 0) return known;
  const next = { ...known };
  for (const person of people) next[person.id] = person;
  return next;
}

/** The panel's list: the filter applied (and a cluster's limit), in the chosen order. */
export function listedThreads(
  state: CommentsState,
  positionOf?: (anchor: CommentAnchor) => { x: number; y: number } | null,
): CommentThreadSummary[] {
  const only = state.only;
  return sortThreads(
    filterThreads(
      only ? state.threads.filter((t) => only.includes(t.id)) : state.threads,
      state.filter,
      state.host?.subjectId ?? null,
    ),
    state.sort,
    threadNumbers(state.threads),
    positionOf,
  );
}

export function orphanedList(state: CommentsState): CommentThreadSummary[] {
  return orphanedThreads(state.threads);
}

/** The threads the canvas draws (nothing while the toggle is off). */
export function drawnThreads(
  state: CommentsState,
  storyStep: number | null,
): MarkThreadData[] {
  if (!state.visible) return [];
  return markThreads(
    state.threads,
    state.filter.status,
    storyStep,
    threadNumbers(state.threads),
  );
}

/**
 * DG-541: the threads a whiteboard draws. One whose object is gone is among them: the board shows
 * it where the object last was (`anchorPlace`), as the panel lists it under "Orphaned".
 */
export function boardThreads(state: CommentsState): MarkThreadData[] {
  if (!state.visible || state.host === null) return [];
  return markThreads(
    state.threads
      .filter((thread) => thread.anchor.kind === "whiteboard")
      .map((thread) => ({ ...thread, orphaned: false })),
    state.filter.status,
    null,
    threadNumbers(state.threads),
  );
}

/**
 * DG-229: the threads a story's slides and map draw a pin for: its slides', scenes',
 * connections', slide elements' and slide areas' (orphaned ones only in the panel).
 */
export function storyThreads(state: CommentsState): MarkThreadData[] {
  if (!state.visible || state.host === null || state.host.readOnly) return [];
  return markThreads(
    state.threads.filter(
      (thread) =>
        isStoryAnchor(thread.anchor) ||
        thread.anchor.kind === "element" ||
        (thread.anchor.kind === "rect" && thread.anchor.slide !== undefined),
    ),
    state.filter.status,
    null,
    threadNumbers(state.threads),
  );
}

export function openCount(state: CommentsState): number {
  return state.threads.filter((t) => t.status === "open" && !t.orphaned).length;
}

// ── The controller ─────────────────────────────────────────────────────────────────────

/** DG-208: shown when the edits a comment quotes could not be saved first. */
export const SAVE_FIRST_NOTICE =
  "Your latest edits could not be saved, so the comment was not posted. Save, then post again.";

export interface CommentsController {
  store: Store<CommentsState>;
  bind(host: CommentsHost): void;
  unbind(documentId: string): void;
  refresh(): Promise<void>;
  setVisible(visible: boolean): void;
  openPanel(): void;
  closePanel(): void;
  openThread(threadId: string): void;
  /** A cluster: the panel lists only these threads. */
  openThreads(threadIds: readonly string[]): void;
  /** Show all: drop a cluster's limit. */
  showAll(): void;
  closeThread(): void;
  setFilter(filter: Partial<ThreadFilter>): void;
  setSort(sort: ThreadSort): void;
  focus(threadId: string | null): void;
  startComposer(
    anchor: CommentAnchor,
    label: string,
    options?: { documentId?: string; mode?: CommentMode; floating?: boolean },
  ): void;
  cancelComposer(): void;
  /**
   * DG-208: before a comment on this asset is sent, `save` writes its pending edits (a
   * document's draft: the server finds the quoted text only in the saved draft). It answers
   * whether everything is saved; when not, nothing is sent and the composer stays open with
   * `SAVE_FIRST_NOTICE`. Returns the release.
   */
  beforePost(save: () => Promise<boolean>): () => void;
  /**
   * DG-209: the Markdown text the page shows for the bound asset, so a text anchor on its plain
   * words offers Suggest (`locatePlainQuote`). Returns the release.
   */
  suggestSource(read: () => string | null): () => void;
  /** DG-209: whether this anchor's words can be suggested over (the right-click entry). */
  canSuggest(anchor: CommentAnchor): boolean;
  /** DG-209: called after an Accept saved a new draft revision. Returns the release. */
  onAccepted(listener: () => void): () => void;
  post(
    input: EntryInput & { mode: CommentMode; patch?: { replacement: string } },
  ): Promise<CommentThreadView | null>;
  /** DG-209: the open suggestion's words go into the draft, and it is resolved. */
  accept(): Promise<boolean>;
  /** DG-209: the open suggestion is resolved with an optional note; the draft stays. */
  reject(note?: string | null): Promise<boolean>;
  reply(input: EntryInput): Promise<boolean>;
  resolve(note?: string | null): Promise<boolean>;
  reopen(): Promise<boolean>;
  startReattach(threadId: string): void;
  cancelReattach(): void;
  reattach(anchor: CommentAnchor, label: string): Promise<boolean>;
  editEntry(
    entryId: string,
    input: Omit<EntryInput, "pictureId">,
  ): Promise<boolean>;
  deleteEntry(entryId: string): Promise<boolean>;
  mute(muted: boolean): Promise<boolean>;
  dismissNotice(): void;
  client(): CommentClient;
}

export function createCommentsController(
  deps: CommentsDeps,
): CommentsController {
  const store = createStore<CommentsState>(INITIAL);
  let poll: (() => void) | null = null;
  /** Bumped on every bind: an answer for an earlier asset is dropped. */
  let generation = 0;
  let listAbort: AbortController | null = null;
  let saveFirst: (() => Promise<boolean>) | null = null;
  let readSource: (() => string | null) | null = null;
  const acceptedListeners = new Set<() => void>();

  /** DG-209: Suggest is offered on plain words of the page's own text only. */
  const suggestable = (anchor: CommentAnchor): boolean => {
    if (anchor.kind !== "text") return false;
    const text = readSource?.() ?? null;
    return text !== null && locatePlainQuote(text, anchor) !== null;
  };

  /** DG-208: pending edits are saved before a command that needs the saved draft. */
  async function savedFirst(stillCurrent: () => boolean): Promise<boolean> {
    if (!saveFirst) return true;
    set({ busy: true, notice: null });
    const saved = await saveFirst().catch(() => false);
    if (!stillCurrent()) return false;
    if (!saved) {
      set({ busy: false, notice: SAVE_FIRST_NOTICE });
      return false;
    }
    return true;
  }

  const host = () => store.get().host;

  function syncPolling() {
    const { host: bound, visible, panelOpen } = store.get();
    const want = bound !== null && (visible || panelOpen);
    // DG-339: a `comment.changed` event naming this document reads the comments at once. DG-541:
    // so does its `document.changed`: a save that removes a commented object or section re-anchors
    // or orphans threads and announces only that (server/managed/comment-services.mjs).
    const ours = (event: { resourceId: string | null }) =>
      event.resourceId === host()?.documentId;
    if (want && poll === null)
      poll = deps.cadence.register(tick, {
        wake: [
          { type: "comment.changed", when: ours },
          { type: "document.changed", when: ours },
        ],
      });
    else if (!want && poll !== null) {
      poll();
      poll = null;
    }
  }

  function set(patch: Partial<CommentsState>) {
    store.set(patch);
    syncPolling();
  }

  async function tick() {
    await refresh();
    const { openThreadId } = store.get();
    if (openThreadId) await loadThread(openThreadId, false);
  }

  async function refresh(): Promise<void> {
    const bound = host();
    if (!bound) return;
    const mine = generation;
    listAbort?.abort();
    const abort = new AbortController();
    listAbort = abort;
    if (store.get().load === "idle") set({ load: "loading" });
    try {
      const list = await deps.client().list(bound.documentId, abort.signal);
      if (mine !== generation) return;
      const scoped = list.threads.filter((t) => inHostScope(bound, t.anchor));
      const state = store.get();
      const first = state.load !== "ready";
      // No stored choice: on when the asset has an open thread (plan §6), decided at the first
      // load of each asset.
      const visible =
        first && !state.chosen
          ? scoped.some((t) => t.status === "open" && !t.orphaned)
          : state.visible;
      set({
        threads: scoped,
        truncated: list.truncated,
        people: peopleOf(state.people, list.people),
        load: "ready",
        error: null,
        visible,
      });
    } catch (error) {
      if (abort.signal.aborted || mine !== generation) return;
      if (store.get().load !== "ready")
        set({ load: "error", error: commentErrorMessage(error) });
    }
  }

  async function loadThread(threadId: string, showLoading: boolean) {
    const mine = generation;
    if (showLoading)
      set({ view: { status: "loading", data: null, error: null } });
    try {
      const view = await deps.client().get(threadId);
      if (mine !== generation || store.get().openThreadId !== threadId) return;
      const state = store.get();
      const previous = state.threads.find((t) => t.id === threadId);
      set({
        view: { status: "ready", data: view, error: null },
        threads:
          threadId in state.elsewhere
            ? state.threads
            : merge(state.threads, summaryOf(view, previous)),
        people: peopleOf(state.people, view.people),
      });
    } catch (error) {
      if (mine !== generation || store.get().openThreadId !== threadId) return;
      // A poll that fails keeps what is shown.
      if (!showLoading && store.get().view?.status === "ready") return;
      set({
        view: {
          status: "error",
          data: null,
          error: commentErrorMessage(error),
        },
      });
    }
  }

  /** Applies a thread answer to the cache and the open view. */
  function applyView(view: CommentThreadView) {
    const state = store.get();
    const previous = state.threads.find((t) => t.id === view.thread.id);
    set({
      threads:
        view.thread.id in state.elsewhere
          ? state.threads
          : merge(state.threads, summaryOf(view, previous)),
      people: peopleOf(state.people, view.people),
      ...(state.openThreadId === view.thread.id
        ? { view: { status: "ready", data: view, error: null } }
        : {}),
    });
  }

  /** Runs one command; a refusal sets `notice` and answers `null`. A conflict reloads. */
  async function command<T>(
    run: () => Promise<T>,
    refusal: (error: unknown) => string = commentErrorMessage,
  ): Promise<T | null> {
    const mine = generation;
    set({ busy: true, notice: null });
    try {
      const result = await run();
      if (mine === generation) set({ busy: false });
      return result;
    } catch (error) {
      if (mine !== generation) return null;
      set({ busy: false, notice: refusal(error) });
      if (isCommentError(error) && error.code === "conflict") {
        const open = store.get().openThreadId;
        if (open) void loadThread(open, false);
        void refresh();
      }
      return null;
    }
  }

  const openView = (): CommentThreadView | null => {
    const view = store.get().view;
    return view?.status === "ready" ? view.data : null;
  };

  const controller: CommentsController = {
    store,
    client: () => deps.client(),
    bind(next) {
      const state = store.get();
      // Another entry of the same catalog file is another list: bound afresh.
      if (
        state.host?.documentId === next.documentId &&
        (state.host.entryKey ?? null) === (next.entryKey ?? null)
      ) {
        if (
          state.host.subjectId !== next.subjectId ||
          state.host.moderate !== next.moderate ||
          state.host.shownPublication !== next.shownPublication ||
          state.host.assetHash !== next.assetHash ||
          state.host.denied !== next.denied ||
          (state.host.readOnly ?? false) !== (next.readOnly ?? false)
        )
          set({ host: next });
        return;
      }
      generation += 1;
      listAbort?.abort();
      const stored = readVisible(deps.storage(), next.subjectId);
      set({
        ...INITIAL,
        host: next,
        visible: stored ?? false,
        chosen: stored !== null,
      });
      void refresh();
    },
    unbind(documentId) {
      if (store.get().host?.documentId !== documentId) return;
      generation += 1;
      listAbort?.abort();
      set({ ...INITIAL });
    },
    refresh,
    setVisible(visible) {
      writeVisible(deps.storage(), host()?.subjectId ?? null, visible);
      set(
        visible
          ? { visible: true, chosen: true, panelOpen: true }
          : {
              visible: false,
              chosen: true,
              panelOpen: false,
              openThreadId: null,
              view: null,
              composer: null,
              reattaching: null,
              focusedThreadId: null,
              only: null,
            },
      );
      if (visible) void refresh();
    },
    openPanel() {
      set({ panelOpen: true, visible: true });
    },
    closePanel() {
      set({
        panelOpen: false,
        openThreadId: null,
        view: null,
        composer: null,
        reattaching: null,
        focusedThreadId: null,
        only: null,
      });
    },
    openThread(threadId) {
      const state = store.get();
      const known = state.threads.find((t) => t.id === threadId);
      // A thread the filter hides: the filter follows it (plan §2.3).
      const filter =
        known && !statusShows(state.filter.status, known)
          ? { ...state.filter, status: known.status }
          : state.filter;
      set({
        panelOpen: true,
        visible: true,
        openThreadId: threadId,
        postedThreadId: null,
        composer: null,
        focusedThreadId: threadId,
        filter,
      });
      void loadThread(threadId, true).then(() => {
        const view = openView();
        if (view && !statusShows(store.get().filter.status, view.thread))
          set({
            filter: { ...store.get().filter, status: view.thread.status },
          });
      });
      void deps
        .client()
        .markRead(threadId)
        .catch(() => undefined);
    },
    openThreads(threadIds) {
      if (threadIds.length === 1) {
        controller.openThread(threadIds[0]!);
        return;
      }
      set({
        panelOpen: true,
        visible: true,
        openThreadId: null,
        view: null,
        composer: null,
        reattaching: null,
        only: [...threadIds],
      });
    },
    showAll() {
      set({ only: null });
    },
    closeThread() {
      set({ openThreadId: null, view: null, reattaching: null });
    },
    setFilter(filter) {
      // A card or chip the filter removes never tells that the pointer left it, so a hover's
      // focus ends here; an open thread keeps its own.
      const state = store.get();
      set({
        filter: { ...state.filter, ...filter },
        focusedThreadId: state.openThreadId,
      });
    },
    setSort(sort) {
      set({ sort });
    },
    focus(threadId) {
      if (store.get().focusedThreadId !== threadId)
        set({ focusedThreadId: threadId });
    },
    startComposer(anchor, label, options) {
      const elsewhere =
        options?.documentId !== undefined &&
        options.documentId !== host()?.documentId;
      set({
        panelOpen: true,
        visible: true,
        openThreadId: null,
        view: null,
        composer: elsewhere
          ? { anchor, label, documentId: options.documentId }
          : {
              anchor,
              label,
              ...(suggestable(anchor) ? { suggestable: true } : {}),
              ...(options?.mode &&
              (options.mode !== "suggestion" || suggestable(anchor))
                ? { mode: options.mode }
                : {}),
              ...(options?.floating ? { floating: true } : {}),
            },
        reattaching: null,
        only: null,
        notice: null,
      });
    },
    cancelComposer() {
      set({ composer: null });
    },
    beforePost(save) {
      saveFirst = save;
      return () => {
        if (saveFirst === save) saveFirst = null;
      };
    },
    async post(input) {
      const bound = host();
      const composer = store.get().composer;
      if (!bound || !composer) return null;
      // DG-208: unsaved text is saved first, so its quote is found (a figure is another asset).
      if (
        composer.documentId === undefined &&
        !(await savedFirst(
          () => host() === bound && store.get().composer === composer,
        ))
      )
        return null;
      const view = await command(
        () =>
          deps.client().create(composer.documentId ?? bound.documentId, {
            anchor: composer.anchor,
            anchorLabel: composer.label,
            ...input,
          }),
        // There is no thread yet, so what was not found is the asset itself.
        (error) =>
          bound.denied &&
          composer.documentId === undefined &&
          isCommentError(error) &&
          error.code === "not-found"
            ? bound.denied
            : commentErrorMessage(error),
      );
      if (!view) return null;
      // DG-208: a thread on another asset is not this one's: the list and its marks stay as
      // they are (the document draws the figure's threads, `document-comments.tsx`). The panel
      // opens it, as a thread posted here does, numbered as on its own asset.
      if (composer.documentId !== undefined) {
        const documentId = composer.documentId;
        const listed = await deps
          .client()
          .list(documentId)
          .catch(() => null);
        if (host() !== bound) return view;
        const number =
          (listed && threadNumbers(listed.threads).get(view.thread.id)) || 1;
        const state = store.get();
        set({
          composer: null,
          busy: false,
          elsewhere: {
            ...state.elsewhere,
            [view.thread.id]: { documentId, number },
          },
          people: peopleOf(state.people, view.people),
          openThreadId: view.thread.id,
          view: { status: "ready", data: view, error: null },
          focusedThreadId: view.thread.id,
        });
        return view;
      }
      const state = store.get();
      set({
        threads: merge(state.threads, summaryOf(view)),
        people: peopleOf(state.people, view.people),
        composer: null,
        openThreadId: view.thread.id,
        postedThreadId: view.thread.id,
        view: { status: "ready", data: view, error: null },
        focusedThreadId: view.thread.id,
        filter: statusShows(state.filter.status, view.thread)
          ? state.filter
          : { ...state.filter, status: "open" },
      });
      return view;
    },
    async reply(input) {
      const view = openView();
      if (!view) return false;
      const entry = await command(() =>
        deps.client().reply(view.thread.id, input),
      );
      if (!entry) return false;
      const now = openView();
      if (now && now.thread.id === view.thread.id)
        applyView({
          ...now,
          entries: [...now.entries, entry],
          people: entry.author ? [entry.author] : [],
        });
      return true;
    },
    canSuggest(anchor) {
      return suggestable(anchor);
    },
    suggestSource(read) {
      readSource = read;
      return () => {
        if (readSource === read) readSource = null;
      };
    },
    onAccepted(listener) {
      acceptedListeners.add(listener);
      return () => {
        acceptedListeners.delete(listener);
      };
    },
    async accept() {
      const view = openView();
      if (!view || view.thread.mode !== "suggestion") return false;
      const bound = host();
      if (
        !(await savedFirst(
          () => host() === bound && openView()?.thread.id === view.thread.id,
        ))
      )
        return false;
      const next = await command(() => deps.client().accept(view.thread.id));
      if (!next) return false;
      applyView(next);
      for (const listener of acceptedListeners) listener();
      return true;
    },
    async reject(note) {
      const view = openView();
      if (!view || view.thread.mode !== "suggestion") return false;
      const next = await command(() =>
        deps.client().reject(view.thread.id, note),
      );
      if (!next) return false;
      applyView(next);
      return true;
    },
    async resolve(note) {
      const view = openView();
      if (!view) return false;
      const next = await command(() =>
        deps.client().resolve(view.thread.id, note),
      );
      if (!next) return false;
      applyView(next);
      return true;
    },
    async reopen() {
      const view = openView();
      if (!view) return false;
      const next = await command(() => deps.client().reopen(view.thread.id));
      if (!next) return false;
      applyView(next);
      return true;
    },
    startReattach(threadId) {
      set({ reattaching: threadId, notice: null });
    },
    cancelReattach() {
      if (store.get().reattaching !== null) set({ reattaching: null });
    },
    async reattach(anchor, label) {
      const threadId = store.get().reattaching;
      if (!threadId) return false;
      const next = await command(() =>
        deps.client().reattach(threadId, anchor, label),
      );
      set({ reattaching: null });
      if (!next) return false;
      applyView(next);
      return true;
    },
    async editEntry(entryId, input) {
      const entry = await command(() =>
        deps.client().editEntry(entryId, input),
      );
      if (!entry) return false;
      const view = openView();
      if (view)
        applyView({
          ...view,
          entries: view.entries.map((e) => (e.id === entry.id ? entry : e)),
        });
      return true;
    },
    async deleteEntry(entryId) {
      const done = await command(async () => {
        await deps.client().deleteEntry(entryId);
        return true;
      });
      if (!done) return false;
      const view = openView();
      if (view) await loadThread(view.thread.id, false);
      return true;
    },
    async mute(muted) {
      const view = openView();
      if (!view) return false;
      const answer = await command(() =>
        deps.client().mute(view.thread.id, muted),
      );
      if (answer === null) return false;
      applyView({ ...view, muted: answer });
      return true;
    },
    dismissNotice() {
      if (store.get().notice !== null) set({ notice: null });
    },
  };
  return controller;
}

// ── The page's one instance ────────────────────────────────────────────────────────────

let realClient: CommentClient | null = null;

export const comments: CommentsController = createCommentsController({
  client: () => (realClient ??= createCommentClient()),
  storage: () => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  },
  cadence: sharedPollCadence,
});
