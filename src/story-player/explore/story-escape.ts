/**
 * The story page's own Escapes, in DG-186's order (`src/shell/layer-stack.ts`): an open menu,
 * popover or dialog first, then what the story itself has open, then an app layer such as a
 * search's find marks (DG-484), and only then does the reader leave the scene. The story hears
 * the key on the document, before the shell's keymap on the window, so it takes the layer
 * itself, as presenting does (`presentingEscape`).
 */
import {
  escapeOwnedByOverlay,
  keyUsed,
  popTopLayer,
  takeKey,
} from "../../shell/layer-stack";

type EscapeEvent = Pick<
  KeyboardEvent,
  "key" | "defaultPrevented" | "preventDefault"
> &
  Partial<Pick<KeyboardEvent, "stopPropagation">>;

/**
 * What the reader's `close-map` or `overview` key does: leave it to an `overlay`, close the
 * `map`, close the top app `layer`, or `leave` the scene for the story page.
 */
export function readerEscape(
  op: "close-map" | "overview",
  event: EscapeEvent,
  mapOpen: boolean,
): "overlay" | "map" | "layer" | "leave" {
  // `Esc` (owner ruling 2026-11-22) belongs to an open menu, popover or dialog first.
  if (event.key === "Escape" && escapeOwnedByOverlay(event)) return "overlay";
  // DG-413: then to the open flow, before it goes back to the story.
  if (op === "close-map" || mapOpen) return "map";
  // DG-484: then to an app layer opened over the scene (a search's marks).
  if (popTopLayer(event)) return "layer";
  return "leave";
}

/**
 * Whether Escape lets go of the story board's selected scene (editing rule 4): not when a field
 * or menu used it (a pass-through card's Escape is unused), or a field has the focus. The
 * selection is chosen after any app layer was opened, so it is above them: the key is used here
 * and the next Escape reaches the layers.
 */
export function boardSelectionEscape(
  event: EscapeEvent,
  typing: boolean,
): boolean {
  // DG-520: the board's hover tip passes its Escape through (owner ruling 2026-10-25); the
  // selection beneath it takes that key, so the marks wait for the next one.
  if (event.key !== "Escape" || keyUsed(event) || typing) return false;
  takeKey(event);
  return true;
}
