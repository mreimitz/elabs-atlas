/**
 * DG-225: the one stacking order of the slide editor's layers inside the stage's overlay
 * (`SlideStage`'s `overlay`, where `SlidesPane` mounts the slot layer and the box layer).
 *
 * Neither layer's root makes a stacking context, so their children interleave by these levels
 * alone; every layer takes its level from here, never a number of its own.
 *
 * - `chrome`: the fixed template zones' lock targets (box layer). Lowest, so a press on a slot
 *   where a fixed zone overlaps it (the title's top edge) reaches the slot.
 * - `slot`: the text-slot and embed targets (slot layer).
 * - `box`: the box frames and their handles (box layer). A frame takes every press inside its
 *   box (drag, resize); a double-click on it hands over to the text slot under the pointer
 *   (`SlidesPane`).
 * - `editor`: the one open slot editor, over every frame while it is open.
 * - `notice`: snap guides, notices and refusals of either layer, over everything.
 *
 * The values are whole class names, so the stylesheet build finds them.
 */
export const OVERLAY_Z = {
  chrome: "z-[1]",
  slot: "z-[2]",
  box: "z-[3]",
  editor: "z-[4]",
  notice: "z-[5]",
} as const;

export type OverlayLevel = keyof typeof OVERLAY_Z;
