/**
 * Owner ruling 2026-11-22 ("Reader, back to edit"): in Edit, a route's Play saves the story, opens
 * the reader on that route (the reader reading's Play opens) and leaving the reader comes back to
 * Edit where the author was.
 *
 * The editor cannot start the reader itself: the reader's session lives on the story's reading
 * route. So Play records the route (`playFromEdit`) and leaves Edit as Done does; the reader takes
 * the record once its session exists (`takeEditPlay`) and starts the route. When the reader
 * leaves the scene (its close, Back, Escape, the ending), it records the route to return to
 * (`holdEditReturn`) and opens the story's authoring address; the editor takes that record
 * (`takeEditReturn`) to bring the route's row back into view and select again the scene the
 * author had selected.
 *
 * Kept per tab and per account in memory only, like `story-scene-edit.ts`: a reload or another
 * account forgets it (the account change clears both records), and the page then behaves as it
 * always did. A Play whose reader never opened (a save that took the author elsewhere) lapses
 * after `EDIT_PLAY_LIFETIME_MS`, so a later visit to the reader does not play it.
 */
import { onStorageAccount } from "../../managed/account-storage";

/** Where the author was on the Edit board: the route played and the scene selected, if any. */
export interface EditPlace {
  readonly routeId: string;
  /** The board's selected scene (`route` null: a card on the Scenes tab). */
  readonly selection: {
    readonly route: string | null;
    readonly key: string;
  } | null;
}

/** How long Edit's Play waits for the reader to open before it lapses. */
export const EDIT_PLAY_LIFETIME_MS = 60_000;

/** Play pressed in Edit, the reader not yet started. */
const asked = new Map<
  string,
  { readonly place: EditPlace; readonly at: number }
>();
/** The reader left, Edit not yet shown again. */
const returning = new Map<string, EditPlace>();
onStorageAccount(() => {
  asked.clear();
  returning.clear();
});

/** Records that Edit's Play asked the reader to play `place.routeId` of `storyId`. */
export function playFromEdit(
  storyId: string,
  place: EditPlace,
  now: number = Date.now(),
): void {
  returning.delete(storyId);
  asked.set(storyId, { place, at: now });
}

/** Edit stayed (a save that could not finish): nothing is asked of the reader. */
export function dropEditPlay(storyId: string): void {
  asked.delete(storyId);
}

/** What Edit's Play asked the reader to play, once; null when none was asked or it lapsed. */
export function takeEditPlay(
  storyId: string,
  now: number = Date.now(),
): EditPlace | null {
  const held = asked.get(storyId);
  asked.delete(storyId);
  return held && now - held.at <= EDIT_PLAY_LIFETIME_MS ? held.place : null;
}

/** The reader played `place.routeId` for Edit and has left it: Edit shows that place again. */
export function holdEditReturn(storyId: string, place: EditPlace): void {
  returning.set(storyId, place);
}

/** The place Edit shows again after the reader, without taking it (safe during render). */
export function peekEditReturn(storyId: string): EditPlace | null {
  return returning.get(storyId) ?? null;
}

/** The place to show again when Edit opens after the reader, once; null otherwise. */
export function takeEditReturn(storyId: string): EditPlace | null {
  const held = returning.get(storyId) ?? null;
  returning.delete(storyId);
  return held;
}
