/**
 * DG-293: the studio's change messages, one helper for the map and the groups (critic
 * 2026-11-08). Every message stands bottom centre, clear of the map's zoom controls (bottom
 * right; on a phone's Map tab, above them: studio-groups.css) and the outline. A change made at
 * once (a reorder, a group, a group moved) says so with Undo, and that Undo is the studio's own
 * only while the change is still the last one: after a later change it undoes nothing and says so
 * (the toolbar's Undo stays the way back), so it never reverts a step the author did not mean.
 */
import { toast } from "@elabs-ai/components-ui";
import { createElement, type ReactNode } from "react";
import { placeStudioFocus } from "./studio-focus";
import { studioActions, studioState } from "./studio-store";

/**
 * What each mounted studio reads as its story's text (`bindStudioText`). The undo history is one
 * for Story, Slides and Source (DG-365 D6), so a later step made in another view leaves the
 * studio's own stack untouched; only the text shows that the change is no longer the last.
 */
const textReaders = new Map<string, () => string>();

/** The studio of the story at `path` tells the messages how to read its text; returns the unbind. */
export function bindStudioText(path: string, read: () => string): () => void {
  textReaders.set(path, read);
  return () => {
    if (textReaders.get(path) === read) textReaders.delete(path);
  };
}

/**
 * Whether `entry`, a change the studio just made, is still the last thing done to the story: no
 * later studio change is on top, and no view has changed the text since (the shared history's
 * newer step is not the studio's to take back). A message's Undo goes only while this holds.
 */
export function studioChangeStands(
  path: string,
  entry: { after: string } | null,
): boolean {
  if (studioState(path).undo.at(-1) !== entry) return false;
  const text = textReaders.get(path)?.();
  return text === undefined || entry === null || text === entry.after;
}

export const STUDIO_TOAST_POSITION = "bottom-center" as const;

/** Sonner's message list and its messages. */
const MESSAGES = "[data-sonner-toaster], [data-sonner-toast]";

/** The section removal's message, one per story (section-studio.tsx). */
export const sectionRemoveToastId = (path: string) => `section-remove:${path}`;

/**
 * Takes focus off a message's action before the action goes, when focus is on the messages (a
 * keyboard press, or a click that focused it). Sonner's list then hands focus back to whatever
 * held it before the messages; left on the action, focus would fall to the page as it goes.
 */
export function leaveMessages(): void {
  const at = document.activeElement;
  if (at instanceof HTMLElement && at.closest(MESSAGES)) at.blur();
}

/**
 * A change's message leaves on the fast rung, however it goes: undone, timed out or closed
 * (studio-groups.css). Undo is why; Sonner sets one class per toast and fades it when it is told
 * to go, so narrowing this to an undo would mean rewriting a toast mid-dismissal.
 */
export const STUDIO_CHANGE_TOAST_CLASS = "studio-change-toast";

export const STUDIO_TOAST_LABELS = {
  undo: "Undo",
  undoGone: (what: string) =>
    `The story changed since that ${what}, so it was not undone.`,
} as const;

export interface UndoToastArgs {
  path: string;
  message: string;
  /** The studio's Undo; without it the message has no action. */
  undo?: (() => unknown) | null;
  /** The change in the gone sentence ("move", "grouping"); a plain "step" when not named. */
  what?: string;
  /** One message per kind of change replaces the last (Sonner's id). */
  id?: string;
  duration?: number;
}

/**
 * Says a change that was just made, with an Undo that undoes it only while it is still the last
 * entry of the studio's history. Call right after the change was applied.
 */
export function studioUndoToast({
  path,
  message,
  undo,
  what = "step",
  id,
  duration,
}: UndoToastArgs): void {
  const entry = studioState(path).undo.at(-1) ?? null;
  const key = id ?? `studio-change:${path}`;
  toast(message, {
    id: key,
    className: STUDIO_CHANGE_TOAST_CLASS,
    position: STUDIO_TOAST_POSITION,
    ...(duration ? { duration } : {}),
    ...(undo && entry
      ? {
          action: {
            label: STUDIO_TOAST_LABELS.undo,
            onClick: (event: { preventDefault(): void }) => {
              if (!studioChangeStands(path, entry)) {
                sayUndoGone(event, {
                  path,
                  id: key,
                  sentence: STUDIO_TOAST_LABELS.undoGone(what),
                  announce: (said) => studioActions.announce(path, said),
                });
                return;
              }
              leaveMessages();
              undo();
            },
          },
        }
      : {}),
  });
}

/**
 * Takes down the message of a change that was undone, whichever key it stands under (the groups'
 * changes, the map's reorder, a section's removal): left up, it would say the change still stands
 * and offer an Undo that, pressed, says it was not undone.
 */
export function dismissStudioChangeToast(path: string): void {
  toast.dismiss(`studio-change:${path}`);
  toast.dismiss(`studio-reorder:${path}`);
  toast.dismiss(sectionRemoveToastId(path));
}

/** How long the gone sentence stands: long enough to read once the pointer leaves it. */
export const UNDO_GONE_DURATION = 6000;

/**
 * An Undo pressed after a later change undoes nothing, and its message stays to say so. Sonner
 * closes a toast after its action's click unless the click is prevented; here it is, and the same
 * toast loses its action and description and says the sentence for six seconds. Sonner restarts a
 * standing toast's clock only when its duration changes, and no change message lasts six seconds
 * (the default four, a group's eight), so the sentence gets its full time. The studio's live
 * region is its one voice. Focus goes back to where the author was before reaching the message,
 * and never to the toolbar's Undo, where a second or held Enter would undo the later change this
 * guard keeps (and which may be disabled). When nothing held focus, it goes to the outline's row,
 * else the map, else the studio itself, so it never falls to the page.
 */
export function sayUndoGone(
  event: { preventDefault(): void } | undefined,
  where: {
    path: string;
    id: string;
    sentence: string;
    announce(message: string): void;
  },
): void {
  event?.preventDefault();
  where.announce(where.sentence);
  toast(shownOnly(where.sentence), {
    id: where.id,
    action: undefined,
    description: undefined,
    duration: UNDO_GONE_DURATION,
    position: STUDIO_TOAST_POSITION,
  });
  // At once: focus must not stay on an action that goes. A click that never moved focus there
  // (Safari does not focus a clicked button) leaves it where it is. A frame later, if nothing
  // holds focus (nothing held it before the messages), the studio takes it.
  leaveMessages();
  requestAnimationFrame(() => {
    const at = document.activeElement;
    if (!at || at === document.body) placeStudioFocus();
  });
}

/**
 * A message the studio's live region already speaks: shown, but hidden from screen readers, so
 * Sonner's own polite region does not read it a second time (critic round 4, POLISH 3).
 */
export function shownOnly(message: string): ReactNode {
  return createElement(
    "span",
    { "aria-hidden": "true", className: "block text-pretty" },
    message,
  );
}

/** The one refusal message per story and reason: a repeat replaces it rather than stacking. */
export function studioRefusedToastId(path: string, reason: string): string {
  return `studio-refused:${path}:${reason}`;
}

/**
 * Says why nothing was written: to the live region, which is its one voice, and on screen,
 * bottom centre. The same refusal again (a held Delete, a second Ctrl+G) restarts the standing
 * message instead of adding another (critic round 4, POLISH 2).
 */
export function studioRefusedToast(
  where: { path: string; announce(message: string): void },
  reason: string,
): void {
  where.announce(reason);
  toast(shownOnly(reason), {
    id: studioRefusedToastId(where.path, reason),
    duration: 6000,
    position: STUDIO_TOAST_POSITION,
  });
}
