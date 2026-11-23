/**
 * The story keys as one hook (DG-412): the reader and the presenter mount it instead of their own
 * keydown handlers. Pure part first: `storyKeyAction` turns a keydown into a pad direction
 * (`→`/`Space`/`PageDown` Next, `←`/`PageUp` Back, `↑` Up, `↓` Down, `J` Link) or another
 * operation of the view (map, overview, leave a frame, the reader's `S`, `E` and `Esc`; blank,
 * notes, search). The focus rules are
 * the chrome's (`story-keys.ts`): the four arrows move the story also while a diagram has the
 * focus, and in the reader so do `S`, `E` and `M` (owner ruling 2026-11-23); every other key
 * stays with it.
 */
import { useEffect, useRef, type RefObject } from "react";
import type { KeyOperation, StoryDirection } from "../navigation";
import {
  presentKeyOperation,
  type PresentKeyOp,
} from "../present/present-keys";
import {
  storyHasKeys,
  storyKeyOperation,
  type FocusContext,
  type StoryKeyEvent,
} from "./story-keys";

/** Which view's keys: the reader's (`STORY_KEYS`) or the presenter's (adds clicker and letters). */
export type StoryKeyMode = "reader" | "presenter";

/** The reader's own letters (`S` presenter view, `E` edit this scene), as the reader had them. */
export type ReaderLetterOp = "presenter" | "edit";

/** The operations a view handles itself (everything that is not a pad direction). */
export type StoryKeyOther =
  | Exclude<KeyOperation, "continue" | "back" | "return" | "explore" | "link">
  | Exclude<PresentKeyOp, "continue" | "back" | "return" | "explore" | "link">
  | ReaderLetterOp;

const READER_LETTERS: Readonly<Record<string, ReaderLetterOp>> = {
  s: "presenter",
  e: "edit",
};

export type StoryKeyAction =
  | { readonly kind: "direction"; readonly direction: StoryDirection }
  | { readonly kind: "other"; readonly op: StoryKeyOther };

/** A key operation's pad direction, or null for an operation the view handles. */
export function directionOfOperation(
  op: KeyOperation | PresentKeyOp,
): StoryDirection | null {
  switch (op) {
    case "continue":
      return "next";
    case "back":
      return "back";
    case "explore":
      return "down";
    case "return":
      return "up";
    case "link":
      return "link";
    default:
      return null;
  }
}

/** What a keydown does in the story, or null when the key is someone else's. */
export function storyKeyAction(
  event: StoryKeyEvent,
  mode: StoryKeyMode,
  context: FocusContext = {},
): StoryKeyAction | null {
  const letter =
    mode === "reader" && !context.mapOpen
      ? READER_LETTERS[event.key.toLowerCase()]
      : undefined;
  // Owner ruling 2026-11-23: in the reader `S`, `E` and `M` reach the story also while a diagram
  // has the focus, as the arrows do. A field, a frame, media or a menu still keeps them.
  if (letter)
    return storyHasKeys(event, context, { diagram: true }) && !event.shiftKey
      ? { kind: "other", op: letter }
      : null;
  if (
    mode === "reader" &&
    !context.mapOpen &&
    (event.key === "m" || event.key === "M") &&
    storyHasKeys(event, context, { diagram: true })
  )
    return { kind: "other", op: "map" };
  // Owner ruling 2026-11-22: in the reader `Esc` goes back to the story page, as the bar's back
  // does. A menu, a dialog, a field, a frame or a focused diagram keeps it (`storyHasKeys`); with
  // the map open it closes the map, and a frame's own `Esc` leaves the frame (below).
  if (
    mode === "reader" &&
    event.key === "Escape" &&
    !context.mapOpen &&
    !event.shiftKey &&
    storyHasKeys(event, context)
  )
    return { kind: "other", op: "overview" };
  const op =
    mode === "presenter"
      ? presentKeyOperation(event, context)
      : storyKeyOperation(event, context);
  if (!op) return null;
  const direction = directionOfOperation(op);
  return direction
    ? { kind: "direction", direction }
    : { kind: "other", op: op as StoryKeyOther };
}

export interface StoryKeysOptions {
  readonly mode: StoryKeyMode;
  /** False: the hook listens to nothing (a dialog of the view is open, the session ended). */
  readonly enabled?: boolean;
  /**
   * Keys typed inside another part of the page (a host menu, a dialog) are not the story's: when
   * given, only keys whose target is this element's, the body, or the document count.
   */
  readonly scope?: RefObject<Element | null>;
  /** Read at each key: the map is open, the scene keeps its keys (native or frame). */
  context?(): FocusContext;
  /** A pad direction was pressed. */
  onDirection(direction: StoryDirection, event: KeyboardEvent): void;
  /**
   * Another operation was pressed. Return false to leave the key to the page (it is then not
   * prevented); anything else takes it.
   */
  onOther?(op: StoryKeyOther, event: KeyboardEvent): boolean | void;
}

/** Listens to `keydown` on the document while mounted and enabled; one handler per view. */
export function useStoryKeys(options: StoryKeysOptions): void {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const { mode, enabled = true } = options;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const current = latest.current;
      const context = current.context?.() ?? {};
      const scope = current.scope?.current ?? null;
      const target = event.target instanceof Element ? event.target : null;
      // The reader's `Esc` also counts from the document bar (its back and More sit outside the
      // reader's scope); `storyKeyAction` still leaves it to a menu, dialog or field there.
      const readerEscape = mode === "reader" && event.key === "Escape";
      if (
        scope &&
        target &&
        target !== target.ownerDocument.body &&
        !scope.contains(target) &&
        !context.mapOpen &&
        !readerEscape
      )
        return;
      const action = storyKeyAction(event, mode, context);
      if (!action) return;
      if (action.kind === "direction") {
        event.preventDefault();
        current.onDirection(action.direction, event);
        return;
      }
      if (current.onOther?.(action.op, event) === false) return;
      if (current.onOther) event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mode, enabled]);
}
