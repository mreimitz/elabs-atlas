/**
 * DG-365 (RS-32 D6): one undo and redo history per story, over its source text. Every view writes
 * the story through the same text store, so the history observes the text, whoever changed it:
 * a slot typed in Slides, an operation of the story page, a keystroke in Source. Changes closer
 * than `COALESCE_MS` are one step (a typed word); one operation run is one change, so one step.
 * An undo or redo writes the text it restores through the caller's `write` (the document's text
 * store, so autosave sees it), and that text is not recorded again as a new step.
 *
 * `observeStorySource` is the seam: the story's area in the host (`markdown-document-workspace.tsx`)
 * observes the text for every view (Story, Slides, Source) and binds the keys; the Slides pane and
 * the studio observe it too. Several bindings never undo twice: the first takes the key
 * (`preventDefault`) and the others skip a taken key. The source editor stops the keys in its own
 * frame (`routeStoryUndoKeys`), so its own undo stack is never used for a story.
 * Pure TypeScript apart from the hook; the store is module state, keyed by the story's path.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { claimUndoKeys } from "../state/undo-keys";

export const STORY_HISTORY_LIMIT = 200;
export const STORY_COALESCE_MS = 500;

interface History {
  past: string[];
  present: string;
  future: string[];
  /** When `present` was last changed by an observed edit (for coalescing); -Infinity: a step ended. */
  at: number;
}

const histories = new Map<string, History>();
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** Records `text` as the story's current source. The first call starts the history. */
export function observeStorySource(
  path: string,
  text: string,
  now: number = Date.now(),
): void {
  const history = histories.get(path);
  if (!history) {
    histories.set(path, { past: [], present: text, future: [], at: -Infinity });
    return notify();
  }
  if (history.present === text) return;
  if (now - history.at >= STORY_COALESCE_MS || !history.past.length)
    history.past.push(history.present);
  if (history.past.length > STORY_HISTORY_LIMIT) history.past.shift();
  history.present = text;
  history.future = [];
  history.at = now;
  notify();
}

/** Ends the current burst: the next observed change is a step of its own (an operation run). */
export function markStoryStep(path: string): void {
  const history = histories.get(path);
  if (history) history.at = -Infinity;
}

/**
 * One change made by an operation (a studio change, a slide action): `before` is the text it was
 * made on, `after` what it wrote. It is one step of its own, never merged with typing before or
 * after it. Starts the history at `before` when no view has observed the story yet.
 */
export function recordStoryChange(
  path: string,
  before: string,
  after: string,
  now: number = Date.now(),
): void {
  if (!histories.has(path)) observeStorySource(path, before, now);
  markStoryStep(path);
  observeStorySource(path, after, now);
  markStoryStep(path);
}

/** Forgets a story's history (a story loaded again, a test). */
export function resetStoryHistory(path?: string): void {
  if (path === undefined) histories.clear();
  else histories.delete(path);
  notify();
}

function step(
  path: string,
  current: string,
  direction: "undo" | "redo",
): string | null {
  const history = histories.get(path);
  if (!history) return null;
  // A change not observed yet (another view wrote it) is a step of its own first.
  if (current !== history.present) observeStorySource(path, current, Infinity);
  const from = direction === "undo" ? history.past : history.future;
  const to = direction === "undo" ? history.future : history.past;
  const restored = from.pop();
  if (restored === undefined) return null;
  to.push(history.present);
  history.present = restored;
  history.at = -Infinity;
  notify();
  return restored;
}

export const storyHistoryActions = {
  /** Takes back the last step: writes the text before it through `write`; false when none. */
  undo(path: string, current: string, write: (text: string) => void): boolean {
    const text = step(path, current, "undo");
    if (text === null) return false;
    write(text);
    return true;
  },
  /** Brings back the step last undone; false when none. */
  redo(path: string, current: string, write: (text: string) => void): boolean {
    const text = step(path, current, "redo");
    if (text === null) return false;
    write(text);
    return true;
  },
  counts(path: string): { undo: number; redo: number } {
    const history = histories.get(path);
    return {
      undo: history?.past.length ?? 0,
      redo: history?.future.length ?? 0,
    };
  },
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Whether the key event is undo (`undo`), redo (`redo`) or neither (null), on Mac and elsewhere. */
export function undoKeyOf(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): "undo" | "redo" | null {
  if (event.altKey || !(event.metaKey || event.ctrlKey)) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && event.ctrlKey && !event.shiftKey) return "redo";
  return null;
}

/**
 * A target with its own undo (a text field, the slot editor) keeps its keys. A story's source
 * editor routes its keys to this history itself (`routeStoryUndoKeys`), so they never get here.
 */
function ownsUndo(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest(
      "input, textarea, select, [contenteditable], .monaco-editor",
    ) !== null
  );
}

/**
 * Routes undo and redo keys pressed inside `node` (the source editor's frame) to the story's one
 * history, before the editor's own undo sees them: a capture listener on the frame, which stops
 * the key there, so one press is one step, never the editor's step and the story's. Returns the
 * unbind. `read` gives the text the story holds now, `write` stores a restored text.
 */
export function routeStoryUndoKeys(
  node: EventTarget,
  path: string,
  read: () => string,
  write: (text: string) => void,
): () => void {
  const onKey = (event: Event) => {
    const which = undoKeyOf(event as KeyboardEvent);
    if (!which) return;
    event.preventDefault();
    event.stopPropagation();
    if (which === "undo") storyHistoryActions.undo(path, read(), write);
    else storyHistoryActions.redo(path, read(), write);
  };
  node.addEventListener("keydown", onKey, true);
  return () => node.removeEventListener("keydown", onKey, true);
}

/**
 * The story's history in a view: records each source it is given, binds Cmd+Z / Shift+Cmd+Z
 * (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y elsewhere) while `keys` is on and focus is not in a field of
 * its own, and returns the undo and redo the view's buttons call.
 */
export function useStoryHistory(
  path: string,
  source: string,
  write: (text: string) => void,
  keys: boolean,
) {
  useEffect(() => {
    observeStorySource(path, source);
  }, [path, source]);
  const counts = useSyncExternalStore(
    subscribe,
    () => {
      const c = storyHistoryActions.counts(path);
      return `${c.undo}:${c.redo}`;
    },
    () => "0:0",
  );
  const [undoCount, redoCount] = counts.split(":").map(Number) as [
    number,
    number,
  ];
  const undo = useCallback(
    () => storyHistoryActions.undo(path, source, write),
    [path, source, write],
  );
  const redo = useCallback(
    () => storyHistoryActions.redo(path, source, write),
    [path, source, write],
  );
  useEffect(() => {
    if (!keys) return;
    // The diagram history's page listener is bound first and would take the key: claim it.
    const release = claimUndoKeys();
    const onKey = (event: KeyboardEvent) => {
      const which = undoKeyOf(event);
      if (!which || event.defaultPrevented || ownsUndo(event.target)) return;
      event.preventDefault();
      if (which === "undo") undo();
      else redo();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      release();
    };
  }, [keys, undo, redo]);
  return { undo, redo, canUndo: undoCount > 0, canRedo: redoCount > 0 };
}
