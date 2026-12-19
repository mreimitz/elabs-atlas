/**
 * DG-293 S1: the story studio's state per story (its page path), in memory: selection, camera,
 * which sections are open and which one is focused, the outline and right panel, the announced
 * status, and the Undo/Redo stacks. DG-365 (RS-32 D6): no change waits for a Confirm; every
 * change is made at once and Undo is the way back.
 *
 * Every structure change is a story operation (`src/spec/story-ops/story-ops.ts`, the same
 * operations the DG-227 MCP tools apply), run on the source the page holds; the result is written
 * through the caller's `write` (the document's text store, which saves with the head's etag like
 * any typed edit). Undo writes back the exact previous source; an entry whose result is no longer
 * the source (an edit made elsewhere since) is not undone over that edit: the stacks are cleared
 * and the status says so.
 */
import { useSyncExternalStore } from "react";
import {
  dispatchStoryOperations,
  type AnyStoryOpRefusal,
  type AnyStoryOpRefusalReason,
  type AnyStoryOperation,
} from "../spec/story-ops/dispatch";
import { createStore } from "../state/create-store";

export interface StudioCamera {
  x: number;
  y: number;
  zoom: number;
}

/** One undoable studio change: the exact source before and after it. */
export interface StudioHistoryEntry {
  label: string;
  before: string;
  after: string;
}

export interface StudioState {
  selection: string | null;
  /**
   * The cards picked together on the map (Shift or Cmd/Ctrl click, Shift drag a box) for Group;
   * empty unless two or more are picked. A new single selection clears it.
   */
  picked: string[];
  /** The section a Group just wrote: its frame animates in and opens its name for editing. */
  fresh: { id: string; request: number; rename: boolean } | null;
  /** The last `fresh` a map brought into view: a phone's map is not mounted until its tab opens. */
  freshShown: number;
  camera: StudioCamera | null;
  /** Per section: true when collapsed; a section not listed is collapsed. */
  collapsed: Record<string, boolean>;
  /** The focused section path, outermost first (the breadcrumb); empty for the whole story. */
  focus: string[];
  outlineOpen: boolean;
  /** The right panel's tab id, or null when the panel is closed. */
  panel: string | null;
  /**
   * A card's Details asked the panel to show itself (DG-385): focus goes to the panel's heading,
   * and `pulse` is true when the panel already showed that card, so the press still answers.
   */
  reveal: { request: number; pulse: boolean } | null;
  /** The last status message, for the live region; `request` grows with each. */
  status: { message: string; request: number };
  /** A request to frame a card on the map (outline selection, return from the slide editor). */
  frame: {
    id: string;
    request: number;
    focus: boolean;
    /** The smallest move that shows the card, not a centring. */
    gentle?: boolean;
    /** Presenter camera follows the live card, preserving zoom and keyboard focus. */
    follow?: boolean;
  } | null;
  /** The card to return to after the slide editor (gate 2's return contract). */
  returnTo: string | null;
  undo: StudioHistoryEntry[];
  redo: StudioHistoryEntry[];
  /** Grows with each Undo and Redo: what either removes can be what holds focus. */
  travels: number;
}

const INITIAL: StudioState = {
  selection: null,
  picked: [],
  fresh: null,
  freshShown: 0,
  camera: null,
  collapsed: {},
  focus: [],
  outlineOpen: true,
  panel: null,
  reveal: null,
  status: { message: "", request: 0 },
  frame: null,
  returnTo: null,
  undo: [],
  redo: [],
  travels: 0,
};

/** At most this many undo steps are kept per story. */
export const UNDO_LIMIT = 100;

export const STUDIO_MESSAGES = {
  undone: (label: string) => `Undone: ${label}.`,
  redone: (label: string) => `Redone: ${label}.`,
  nothingToUndo: "Nothing to undo in the studio.",
  nothingToRedo: "Nothing to redo in the studio.",
  stale:
    "The source changed outside the studio since; the studio’s undo steps were cleared.",
  refused: (message: string) => `Not changed: ${message}`,
  unchanged: "Nothing changed.",
} as const;

/**
 * A refusal in words an author reads: one plain sentence per reason, never the operation's own
 * message (which names ids) and never the reason's code.
 */
export const REFUSAL_SENTENCES: Record<AnyStoryOpRefusalReason, string> = {
  "no-front-matter": "This page is not a story yet.",
  "unreadable-envelope": "The story could not be read, so nothing was changed.",
  "unsupported-style":
    "This part of the story is written in a way the studio cannot change.",
  "invalid-id": "That name cannot be used.",
  "duplicate-id": "Something in the story already has that name.",
  "invalid-value": "That value cannot be used here.",
  "unknown-scene": "That stop is no longer in the story.",
  "unknown-route": "That route is no longer in the story.",
  "unknown-connection": "That connection is no longer in the story.",
  "not-on-route": "That stop is not on this route.",
  "already-on-route": "That stop is already on this route.",
  "out-of-range": "There is no such place on the route.",
  "implicit-route":
    "The main route is not written in the story yet, so it cannot be changed this way.",
  "last-stop": "A route needs at least one stop.",
  "in-use": "That is still in use elsewhere in the story.",
  "in-section": "That stop belongs to a section.",
  "exit-connection": "A section’s exit cannot be changed this way.",
  "undecided-crossing":
    "Choose what happens to the connections that cross this change.",
  "provisional-type": "That kind of stop is not available yet.",
  "unknown-operation": "The studio cannot make that change.",
  island:
    "Those stops are not connected to one another, so they cannot become one section.",
  "unknown-section": "That section is no longer in the story or its source.",
  "unknown-exit": "That section has no such way out.",
  "unknown-input": "That section has no such input.",
  "unmapped-exit":
    "Choose where each of the section’s ways out leads before making a copy.",
  "not-confirmed": "A copy stops following its source, so confirm it first.",
  "unknown-id": "That part of the slide is no longer in the story.",
  "fixed-chrome":
    "That part belongs to the template and cannot be changed on a slide.",
};

/** The sentence an author reads for a refused operation. */
export function refusalSentence(
  refusal: Pick<AnyStoryOpRefusal, "reason">,
): string {
  return REFUSAL_SENTENCES[refusal.reason] ?? "That change could not be made.";
}

export const studioStore = createStore<{
  stories: Record<string, StudioState>;
}>({ stories: {} });

export function studioState(path: string): StudioState {
  return studioStore.get().stories[path] ?? INITIAL;
}

function update(
  path: string,
  patch: Partial<StudioState> | ((s: StudioState) => Partial<StudioState>),
): void {
  studioStore.set((state) => {
    const current = state.stories[path] ?? INITIAL;
    const next = typeof patch === "function" ? patch(current) : patch;
    return { stories: { ...state.stories, [path]: { ...current, ...next } } };
  });
}

function announce(path: string, message: string): void {
  update(path, (s) => ({
    status: { message, request: s.status.request + 1 },
  }));
}

/** The result of a studio change: applied (with the new source) or refused with a reason. */
export type StudioApplyResult =
  | { ok: true; text: string; changed: boolean }
  | { ok: false; message: string; reason: AnyStoryOpRefusalReason };

export const studioActions = {
  /**
   * Selects a card (or none). `frame` pans the map to it; `"focus"` also moves keyboard focus to
   * the card (a scene added from the toolbar or the map), where plain `true` leaves focus where
   * it is (outline, chooser and panel selections).
   */
  select(
    path: string,
    id: string | null,
    frame: boolean | "focus" | "gentle" | "follow" = false,
  ): void {
    update(path, (s) => ({
      selection: id,
      picked: [],
      frame:
        frame && id
          ? {
              id,
              request: (s.frame?.request ?? 0) + 1,
              focus: frame === "focus",
              gentle: frame === "gentle",
              ...(frame === "follow" ? { follow: true } : {}),
            }
          : s.frame,
    }));
  },
  /** Picks cards together for Group (two or more; fewer clears the pick). */
  pick(path: string, ids: readonly string[]): void {
    const picked = [...new Set(ids)];
    update(path, { picked: picked.length >= 2 ? picked : [] });
  },
  /**
   * A Group wrote section `id`: it is selected and shows open, and the map greets it (`fresh`);
   * `rename` opens its name on the frame (a Group made on the map, not from the outline).
   */
  grouped(path: string, id: string, rename = true): void {
    update(path, (s) => ({
      picked: [],
      selection: id,
      collapsed: { ...s.collapsed, [id]: false },
      fresh: { id, request: (s.fresh?.request ?? 0) + 1, rename },
    }));
  },
  freshShown(path: string, request: number): void {
    update(path, { freshShown: request });
  },
  /** Asks the map to bring a card into view (it keeps the zoom). */
  frame(path: string, id: string): void {
    update(path, (s) => ({
      frame: { id, request: (s.frame?.request ?? 0) + 1, focus: false },
    }));
  },
  setCamera(path: string, camera: StudioCamera): void {
    // Only a real view is kept: a pan animated over a pane with no size yet comes back NaN from
    // d3's zoom interpolation, and a stored NaN would reopen the map on nothing.
    if (![camera.x, camera.y, camera.zoom].every(Number.isFinite)) return;
    const c = studioState(path).camera;
    if (c && c.x === camera.x && c.y === camera.y && c.zoom === camera.zoom)
      return;
    update(path, { camera });
  },
  setCollapsed(path: string, section: string, collapsed: boolean): void {
    update(path, (s) => ({
      collapsed: { ...s.collapsed, [section]: collapsed },
    }));
  },
  /**
   * Focuses a section (`chain` is its path of owned sections, outermost first, ending with it);
   * an empty chain is the whole story. The focused section opens; nothing else's state changes.
   */
  focus(path: string, chain: string[]): void {
    const last = chain[chain.length - 1];
    update(path, (s) => ({
      focus: chain,
      collapsed: last ? { ...s.collapsed, [last]: false } : s.collapsed,
    }));
  },
  setOutlineOpen(path: string, outlineOpen: boolean): void {
    update(path, { outlineOpen });
  },
  setPanel(path: string, panel: string | null): void {
    update(path, { panel });
  },
  /**
   * A card's Details (DG-385): selects the card, opens the panel on its scene tab and asks the
   * panel to move focus to its heading; when the panel already showed that card it pulses once.
   */
  details(path: string, id: string): void {
    update(path, (s) => ({
      reveal: {
        request: (s.reveal?.request ?? 0) + 1,
        pulse: s.selection === id && s.panel === "scene",
      },
      selection: id,
      picked: [],
      panel: "scene",
    }));
  },
  announce,
  /** Opens a scene in the slide editor: remembers the card to come back to. */
  leaveFor(path: string, id: string): void {
    update(path, { returnTo: id, selection: id });
  },
  /**
   * Forgets every pending return to the map: the author left the slide editor some other way (a
   * view switch, the map surface chosen directly), so no "Back to the story map" bar stays behind.
   */
  clearReturns(): void {
    const stories = studioStore.get().stories;
    if (!Object.values(stories).some((s) => s.returnTo !== null)) return;
    studioStore.set({
      stories: Object.fromEntries(
        Object.entries(stories).map(([p, s]) => [p, { ...s, returnTo: null }]),
      ),
    });
  },
  /** Back from the slide editor: the same card selected and framed, the camera as it was. */
  returned(path: string): string | null {
    const id = studioState(path).returnTo;
    update(path, (s) => ({
      returnTo: null,
      selection: id ?? s.selection,
      frame: id
        ? { id, request: (s.frame?.request ?? 0) + 1, focus: false }
        : s.frame,
    }));
    return id;
  },
  /**
   * Applies story operations to `text` as one undoable step and writes the result. A refusal
   * changes nothing and is announced with its reason.
   */
  apply(
    path: string,
    text: string,
    operations: AnyStoryOperation[],
    label: string,
    write: (text: string) => void,
    done?: string,
    /**
     * DG-612: a last change to the operations' result in the same undo step (naming a story
     * fills the `{{title}}` its template left in the slides); null keeps the result as it is.
     */
    finish?: (text: string) => string | null,
  ): StudioApplyResult {
    const dispatched = dispatchStoryOperations(text, operations);
    if (!dispatched.ok) {
      const message = refusalSentence(dispatched);
      announce(path, STUDIO_MESSAGES.refused(message));
      return { ok: false, message, reason: dispatched.reason };
    }
    const result = {
      ...dispatched,
      text: finish?.(dispatched.text) ?? dispatched.text,
    };
    if (result.text === text) {
      announce(path, STUDIO_MESSAGES.unchanged);
      return { ok: true, text, changed: false };
    }
    update(path, (s) => ({
      undo: [...s.undo, { label, before: text, after: result.text }].slice(
        -UNDO_LIMIT,
      ),
      redo: [],
    }));
    write(result.text);
    announce(path, done ?? `${label}.`);
    return { ok: true, text: result.text, changed: true };
  },
  undo(path: string, text: string, write: (text: string) => void): boolean {
    const { undo, redo, travels } = studioState(path);
    const entry = undo[undo.length - 1];
    if (!entry) {
      announce(path, STUDIO_MESSAGES.nothingToUndo);
      return false;
    }
    if (entry.after !== text) {
      update(path, { undo: [], redo: [] });
      announce(path, STUDIO_MESSAGES.stale);
      return false;
    }
    update(path, {
      undo: undo.slice(0, -1),
      redo: [...redo, entry],
      travels: travels + 1,
    });
    write(entry.before);
    announce(path, STUDIO_MESSAGES.undone(entry.label));
    return true;
  },
  redo(path: string, text: string, write: (text: string) => void): boolean {
    const { undo, redo, travels } = studioState(path);
    const entry = redo[redo.length - 1];
    if (!entry) {
      announce(path, STUDIO_MESSAGES.nothingToRedo);
      return false;
    }
    if (entry.before !== text) {
      update(path, { undo: [], redo: [] });
      announce(path, STUDIO_MESSAGES.stale);
      return false;
    }
    update(path, {
      redo: redo.slice(0, -1),
      undo: [...undo, entry],
      travels: travels + 1,
    });
    write(entry.after);
    announce(path, STUDIO_MESSAGES.redone(entry.label));
    return true;
  },
  /** Releases an ephemeral read-only map without disturbing any editor session. */
  forget(path: string): void {
    const { [path]: removed, ...stories } = studioStore.get().stories;
    if (removed) studioStore.set({ stories });
  },
  /** Forgets every story's studio state (tests). */
  reset(): void {
    studioStore.set({ stories: {} });
  },
};

export function useStudioState(path: string): StudioState {
  const read = () => studioState(path);
  return useSyncExternalStore(studioStore.subscribe, read, read);
}
